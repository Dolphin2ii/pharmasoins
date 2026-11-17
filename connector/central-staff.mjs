// Central staff gateway. The central page sends only encrypted operations; this module authenticates
// the staff member locally (never at the relay), issues an opaque session token, and calls the existing
// consultation service with the session's verified tenant and role. Session metadata lives in the
// transient intake database, separate from clinical rows: token hash, username, pharmacy, role and
// timestamps only. No central server and no relay ever holds a staff session or a clinical payload.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { qrMatrix } from '../clinical/qr.mjs';
import { validatePublicProfile } from './config.mjs';
import { localMeasures, buildAggregate, localDayBounds } from './analytics.mjs';

const TOKEN = /^[A-Za-z0-9_-]{40,128}$/;
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_SESSIONS = 50;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_FAILURES = 8;
const INVITE_REDEEM_LIMIT = 30;
const sha256 = (value) => createHash('sha256').update(String(value)).digest('hex');
const fail = (code) => ({ ok: false, code });

function qrSvg(value) {
  const { size, rows } = qrMatrix(String(value));
  const quiet = 4;
  const total = size + quiet * 2;
  const path = rows.map((row, y) => [...row].map((cell, x) => (cell === '1' ? `M${x + quiet},${y + quiet}h1v1h-1z` : '')).join('')).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" role="img" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

function keyCode(keyId) {
  // Full 32-hex fingerprint in groups; the OOB comparison value, not a protocol proof.
  return String(keyId ?? '').toUpperCase().match(/.{1,4}/g)?.join('-') ?? '';
}

/**
 * Builds the staff/invite operation surface for one pharmacy connector.
 * `sessions` is the intake store (auth metadata only), `profileStore` the same store.
 */
export function createCentralGateway({
  service, store, intake, sessions, staffAccounts, staffVerifyMiss = null,
  pharmacy, relayOrigin, keyId, analyticsAuthorization = null,
  now = () => new Date(), randomBytesImpl = randomBytes, publishProfile = null,
} = {}) {
  if (!service || !sessions || !pharmacy?.id) throw new Error('central-gateway-required');
  if (!staffAccounts || typeof staffAccounts !== 'object') throw new Error('staff-accounts-required');
  if (typeof keyId !== 'string' || !/^[a-f0-9]{16,64}$/.test(keyId)) throw new Error('identity-key-required');
  const stamp = () => now().toISOString();
  const attempts = new Map();
  const inviteAttempts = { count: 0, until: 0 };
  const profile = () => {
    const stored = sessions.getProfile?.() ?? null;
    return stored ?? {
      pharmacyId: pharmacy.id,
      name: pharmacy.name,
      address: pharmacy.address ?? '',
      city: pharmacy.city ?? '',
      postalCode: pharmacy.postalCode ?? '',
      phone: pharmacy.phone ?? '',
      fax: pharmacy.fax ?? '',
      timezone: pharmacy.timezone ?? 'America/Toronto',
      weeklyHours: pharmacy.weeklyHours ?? Array(7).fill(null),
      closedDays: pharmacy.closedDays ?? [],
      publish: pharmacy.publish === true,
    };
  };

  function throttleLogin(username) {
    const at = now().getTime();
    if (attempts.size > 500) for (const [key, value] of attempts) if (value.until <= at) attempts.delete(key);
    const key = `login:${username}`;
    const current = attempts.get(key);
    if (!current) {
      attempts.set(key, { count: 0, until: at + LOGIN_WINDOW_MS });
      return null;
    }
    if (current.count >= LOGIN_MAX_FAILURES) return 'rate-limited';
    if (current.until <= at) attempts.set(key, { count: 0, until: at + LOGIN_WINDOW_MS });
    return null;
  }

  function recordFailure(username) {
    const key = `login:${username}`;
    const at = now().getTime();
    const current = attempts.get(key) ?? { count: 0, until: at + LOGIN_WINDOW_MS };
    attempts.set(key, { count: current.count + 1, until: current.until });
  }

  function activeSessionCount() {
    const row = sessions.db.prepare(
      "SELECT COUNT(*) AS count FROM central_staff_sessions WHERE pharmacy_id = ? AND revoked_at IS NULL AND expires_at > ?",
    ).get(pharmacy.id, stamp());
    return Number(row.count);
  }

  function login({ username, password, keyVerification } = {}) {
    // Staff credentials are only accepted after the caller proved the pharmacy key out of band (the
    // connector checked the full fingerprint). Without that token there is no authenticated key.
    if (!intake.keyVerificationValid(keyVerification)) return fail('key-verification-required');
    const name = String(username ?? '').trim().slice(0, 64);
    if (!name || typeof password !== 'string' || password.length > 1024) return fail('invalid-credentials');
    const limited = throttleLogin(name);
    if (limited) return fail(limited);
    const account = Object.hasOwn(staffAccounts, name) ? staffAccounts[name] : null;
    let valid = false;
    if (!account || account.pharmacyId !== pharmacy.id) {
      // Same local cost as a real verification for an unknown user of this pharmacy.
      if (typeof staffVerifyMiss === 'function') staffVerifyMiss(password);
    } else {
      valid = account.verify(password);
    }
    if (!valid) {
      recordFailure(name);
      return fail('invalid-credentials');
    }
    attempts.delete(`login:${name}`);
    sessions.purgeStaffSessions(stamp());
    if (activeSessionCount() >= MAX_SESSIONS) return fail('session-limit');
    const token = randomBytesImpl(32).toString('base64url');
    const createdAt = stamp();
    const expiresAt = new Date(now().getTime() + SESSION_TTL_MS).toISOString();
    sessions.insertStaffSession({
      tokenHash: sha256(token), username: name, pharmacyId: pharmacy.id,
      role: account.role ?? null, createdAt, expiresAt,
    });
    return {
      ok: true, token, csrf: '', pharmacyId: pharmacy.id, username: name,
      pharmacyName: profile().name, role: account.role ?? null, expiresAt,
    };
  }

  function authenticate(payload) {
    const token = String(payload?.token ?? '');
    if (!TOKEN.test(token)) return null;
    const row = sessions.findStaffSessionByHash(sha256(token));
    if (!row || row.pharmacy_id !== pharmacy.id || row.revoked_at) return null;
    if (Date.parse(row.expires_at) <= now().getTime()) return null;
    // Re-read the current account: a deleted account or a changed role takes effect immediately.
    const account = Object.hasOwn(staffAccounts, row.username) ? staffAccounts[row.username] : null;
    if (!account || account.pharmacyId !== pharmacy.id) return null;
    sessions.touchStaffSession(sha256(token), stamp());
    return {
      tokenHash: sha256(token), username: row.username, pharmacyId: pharmacy.id,
      role: account.role ?? null, expiresAt: row.expires_at, pharmacyName: profile().name,
    };
  }

  function sessionView(session) {
    return {
      ok: true, csrf: '', pharmacyId: session.pharmacyId, username: session.username,
      pharmacyName: session.pharmacyName, role: session.role, expiresAt: session.expiresAt,
    };
  }

  function profileView(role) {
    return { ok: true, profile: profile(), keyCode: keyCode(keyId), editable: role === 'pharmacist' };
  }

  function updateProfile(role, nextProfile) {
    if (role !== 'pharmacist') return fail('role-unverified');
    let next;
    try {
      next = validatePublicProfile(nextProfile, { pharmacyId: pharmacy.id, pharmacyName: nextProfile?.name });
    } catch (error) {
      return fail(error?.message || 'profile-invalid');
    }
    sessions.setProfile(next, stamp());
    Object.assign(pharmacy, next);
    try {
      store.db.prepare('UPDATE pharmacies SET name = ? WHERE id = ?').run(next.name, pharmacy.id);
    } catch { /* the local row keeps its previous name if the update is refused */ }
    if (typeof publishProfile === 'function') publishProfile(next);
    return { ok: true, profile: next, keyCode: keyCode(keyId) };
  }

  function analyticsFor({ day = null, from = null, to = null } = {}) {
    const bounds = typeof day === 'string' && day
      ? localDayBounds(day, profile().timezone)
      : { from, to };
    return { ...localMeasures({ store, intake: sessions, pharmacyId: pharmacy.id, from: bounds.from, to: bounds.to }), timeZone: profile().timezone };
  }

  function aggregateFor(payload = {}) {
    if (!analyticsAuthorization || analyticsAuthorization.approved !== true) return fail('analytics-unauthorized');
    const bounds = typeof payload.day === 'string' && payload.day
      ? localDayBounds(payload.day, profile().timezone)
      : { from: payload.from, to: payload.to };
    return buildAggregate({
      store, intake: sessions, pharmacyId: pharmacy.id,
      from: bounds.from, to: bounds.to, timeZone: profile().timezone,
      authorization: analyticsAuthorization,
      batchId: payload.batchId, revision: Number(payload.revision ?? 1),
      supersedes: payload.supersedes ?? null,
    });
  }

  function dispatch(operation, payload = {}) {
    if (operation === 'staff.login') return login(payload);
    if (operation === 'staff.logout') {
      const session = authenticate(payload);
      if (!session) return fail('unauthenticated');
      sessions.revokeStaffSession(session.tokenHash, stamp());
      return { ok: true };
    }
    if (operation === 'staff.session') {
      const session = authenticate(payload);
      return session ? sessionView(session) : fail('unauthenticated');
    }
    const session = authenticate(payload);
    if (!session) return fail('unauthenticated');
    const pid = pharmacy.id;
    const actor = session.username;
    switch (operation) {
      case 'staff.queue':
        return service.staffQueue({
          pharmacyId: pid,
          statuses: Array.isArray(payload.statuses) ? payload.statuses : undefined,
          followUp: payload.followUp === true,
          kind: typeof payload.kind === 'string' ? payload.kind : null,
          q: typeof payload.q === 'string' ? payload.q : '',
        });
      case 'staff.case':
        return service.staffCase({ pharmacyId: pid, consultationId: payload.id });
      case 'staff.note':
        return service.staffAddNote({ pharmacyId: pid, consultationId: payload.id, staffUser: actor, body: payload.body });
      case 'staff.complete':
        return service.staffComplete({
          pharmacyId: pid, consultationId: payload.id, staffUser: actor,
          note: payload.note, followUp: payload.followUp === true,
        });
      case 'staff.assist':
        return service.staffAssist({
          pharmacyId: pid, consultationId: payload.id, staffUser: actor, revision: payload.revision,
          publicAnswers: payload.publicAnswers, privateAnswers: payload.privateAnswers,
          operationId: payload.operationId, finalComment: payload.finalComment,
        });
      case 'staff.createCase':
        return service.staffCreateCase({ pharmacyId: pid, staffUser: actor, locale: payload.locale });
      case 'staff.addLab':
        return service.staffAddLab({
          pharmacyId: pid, consultationId: payload.id, actor,
          analyte: payload.analyte, value: payload.value, unit: payload.unit,
          collectedOn: payload.collectedOn, referenceRange: payload.referenceRange,
          source: payload.source, availability: payload.availability, note: payload.note,
        });
      case 'staff.removeLab':
        return service.staffRemoveLab({ pharmacyId: pid, consultationId: payload.id, labId: payload.labId });
      case 'staff.review':
        return service.staffAttestReview({
          pharmacyId: pid, consultationId: payload.id, staffUser: actor, role: session.role,
        });
      case 'staff.createFollowUp':
        return service.staffCreateFollowUp({
          pharmacyId: pid, consultationId: payload.id, staffUser: actor,
          dueOn: payload.dueOn, priority: payload.priority, note: payload.note,
        });
      case 'staff.updateFollowUp':
        return service.staffUpdateFollowUp({
          pharmacyId: pid, followUpId: payload.id, revision: payload.revision,
          dueOn: payload.dueOn, priority: payload.priority, note: payload.note,
        });
      case 'staff.completeFollowUp':
        return service.staffCompleteFollowUp({
          pharmacyId: pid, followUpId: payload.id, revision: payload.revision, note: payload.note,
        });
      case 'staff.cancelFollowUp':
        return service.staffCancelFollowUp({ pharmacyId: pid, followUpId: payload.id, revision: payload.revision });
      case 'staff.bookFollowUp':
        return service.staffBookFollowUp({ pharmacyId: pid, followUpId: payload.id, blockId: payload.blockId });
      case 'staff.book':
        return service.staffBookConsultation({ pharmacyId: pid, consultationId: payload.id, blockId: payload.blockId });
      case 'staff.invitation': {
        const result = service.staffCreateInvitation({
          pharmacyId: pid, consultationId: payload.id, staffUser: actor, ttlMs: payload.ttlMs,
        });
        if (!result.ok) return result;
        // The link carries the pharmacy and the key fingerprint, so the phone can bind its first
        // contact to the key the technician's screen actually displayed. The relay cannot alter it.
        const url = `${relayOrigin}/invite.html#t=${pharmacy.id}:${keyId}:${result.token}`;
        return { ...result, url, qrSvg: qrSvg(url), keyCode: keyCode(keyId) };
      }
      case 'staff.revokeInvitation':
        return service.staffRevokeInvitation({ pharmacyId: pid, consultationId: payload.id });
      case 'staff.notificationsCount':
        return service.notificationCount({ pharmacyId: pid });
      case 'staff.notifications':
        return { ok: true, notifications: store.listNotifications(pid) };
      case 'staff.notificationsRead':
        return service.markNotificationsRead({ pharmacyId: pid, consultationId: payload.id ?? null });
      case 'staff.blocks':
        return service.staffBlocks({ pharmacyId: pid, from: payload.from, to: payload.to });
      case 'staff.createBlocks':
        return service.staffCreateBlocks({ pharmacyId: pid, staffUser: actor, startsAt: payload.startsAt, count: payload.count });
      case 'staff.cancelBlock':
        return service.staffCancelBlock({ pharmacyId: pid, blockId: payload.id });
      case 'staff.moveBooking':
        return service.staffMoveBooking({ pharmacyId: pid, consultationId: payload.id, blockId: payload.blockId });
      case 'staff.backup.status':
        return service.backupStatus();
      case 'staff.backup.export':
        return service.createBackup({ pharmacyId: pid });
      case 'staff.backup.restore':
        return service.restoreBackup({
          pharmacyId: pid, envelope: payload.envelope,
          preview: payload.preview === true, confirm: payload.confirm === true,
        });
      case 'staff.intakeList':
        return intake.staffList({ pharmacyId: pid });
      case 'staff.intakeExtend':
        return intake.staffExtend({ pharmacyId: pid, caseId: payload.id, ttlMs: payload.ttlMs });
      case 'staff.intakeRevoke':
        return intake.staffRevoke({ pharmacyId: pid, caseId: payload.id });
      case 'staff.intakeTracking':
        return intake.staffReissueTracking({ pharmacyId: pid, caseId: payload.id });
      case 'staff.profile':
        return profileView(session.role);
      case 'staff.profileUpdate':
        return updateProfile(session.role, payload.profile);
      case 'staff.analytics':
        return analyticsFor(payload);
      case 'staff.aggregateExport':
        return aggregateFor(payload);
      default:
        return fail('operation-refused');
    }
  }

  function redeem({ token } = {}) {
    const at = now().getTime();
    if (inviteAttempts.until <= at) { inviteAttempts.count = 0; inviteAttempts.until = at + 60_000; }
    if (inviteAttempts.count >= INVITE_REDEEM_LIMIT) return fail('rate-limited');
    inviteAttempts.count += 1;
    return service.redeemInvitation({ token });
  }

  return {
    dispatch,
    redeem,
    sessionView,
    keyCode: keyCode(keyId),
    profile,
    profileView,
    updateProfile,
    analyticsFor,
    aggregateFor,
    invitationCase: ({ sessionToken } = {}) => service.invitationCase({ sessionToken }),
    invitationSave: (payload = {}) => service.invitationSave(payload),
    invitationSubmit: (payload = {}) => service.invitationSubmit(payload),
    operations: {
      publicInvite: ['invite.redeem', 'invite.case', 'invite.save', 'invite.submit'],
    },
  };
}
