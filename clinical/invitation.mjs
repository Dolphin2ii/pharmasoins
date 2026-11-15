// Synthetic-only, undeployed invitation domain for the AI PharmAgent collecte module.
// It is not a patient service, not clinical authorization and stores nothing on disk.
import { createHash, randomBytes as nodeRandomBytes, randomUUID } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const RAMQ = /^[A-Z]{4}\d{8}$/;
const NAME_MAX = 120;
const NOTE_MAX = 500;
const INVITATION_TTL = 15 * 60 * 1000;
const INVITATION_TTL_MAX = 60 * 60 * 1000;
const SESSION_TTL = 2 * 60 * 60 * 1000;
const SESSION_TTL_MAX = 12 * 60 * 60 * 1000;
const MISMATCH_MAX = 10;

const fail = (code) => ({ ok: false, code });
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

// Existing documented convention: 4 letters + YYMMDD + 2 sequence digits (month > 50 = female).
export function normalizeRamq(value) {
  return typeof value === 'string' ? value.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
}

function ramqBirthKey(normalized) {
  if (!RAMQ.test(normalized)) return null;
  let month = Number(normalized.slice(6, 8));
  const yy = Number(normalized.slice(4, 6));
  const day = Number(normalized.slice(8, 10));
  if (month > 50) month -= 50;
  if (month < 1 || month > 12) return null;
  // RAMQ carries YY only. Accept a day valid in either plausible century and never infer one.
  const daysIn = (year) => new Date(Date.UTC(year, month, 0)).getUTCDate();
  const maxDay = Math.max(daysIn(1900 + yy), daysIn(2000 + yy));
  if (day < 1 || day > maxDay) return null;
  return `${String(yy).padStart(2, '0')}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
}

export function ramqIdentity(value) {
  const normalized = normalizeRamq(value);
  const birthKey = ramqBirthKey(normalized);
  return birthKey ? { normalized, birthKey } : null;
}

// NFC, whitespace-collapsed, case-folded, accents preserved: distinct names must not collapse.
export function normalizeName(value) {
  if (typeof value !== 'string') return null;
  const display = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!display || display.length > NAME_MAX || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(display)) return null;
  return { display, key: display.toLowerCase() };
}

function birthKey(value, now) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  if (month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  const age = now.getTime() - date.getTime();
  if (age < 0 || age > 120 * 365.25 * 24 * 60 * 60 * 1000) return null;
  return { dateOfBirth: value, key: `${String(year).slice(-2)}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}` };
}

export function createInvitationService({
  pharmacyId, name, padBaseUrl, now = () => new Date(), randomBytes = nodeRandomBytes,
  invitationTtlMs = INVITATION_TTL, sessionTtlMs = SESSION_TTL,
} = {}) {
  if (typeof pharmacyId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(pharmacyId)) throw new Error('Invalid pharmacy binding');
  if (typeof name !== 'string' || !name.trim() || name.length > 120) throw new Error('Invalid pharmacy display name');
  if (typeof padBaseUrl !== 'string') throw new Error('Pad base URL required');
  let pad;
  try { pad = new URL(padBaseUrl); } catch { throw new Error('Invalid pad base URL'); }
  if (pad.protocol !== 'https:' || pad.search || pad.hash || pad.username || pad.password) throw new Error('Pad base URL must be a plain https origin/path');
  if (!Number.isInteger(invitationTtlMs) || invitationTtlMs < 60_000 || invitationTtlMs > INVITATION_TTL_MAX) throw new Error('Invalid invitation TTL');
  if (!Number.isInteger(sessionTtlMs) || sessionTtlMs < 60_000 || sessionTtlMs > SESSION_TTL_MAX) throw new Error('Invalid session TTL');
  if (typeof now !== 'function' || typeof randomBytes !== 'function') throw new Error('Invalid clock or token source');

  const patients = new Map();
  const ramqIndex = new Map();
  const nameIndex = new Map();
  const invitations = new Map();
  const invitationByHash = new Map();
  const sessions = new Map();
  const sessionByHash = new Map();
  const stamp = () => now().toISOString();
  const secret = () => randomBytes(32).toString('base64url');

  const view = (patient, level) => ({
    id: patient.id, displayName: patient.name.display,
    identity: { level, individualVerified: false },
  });

  function addToNameIndex(patient) {
    if (!nameIndex.has(patient.name.key)) nameIndex.set(patient.name.key, new Set());
    nameIndex.get(patient.name.key).add(patient.id);
  }

  function createPatient({ name: rawName, dateOfBirth = null, ramq = null, attribution }) {
    const patient = {
      id: randomUUID(), pharmacyId, name: { display: rawName.display, key: rawName.key },
      dateOfBirth: dateOfBirth?.dateOfBirth ?? null, birthKey: dateOfBirth?.key ?? ramq.birthKey,
      ramq: ramq?.normalized ?? null, attribution, createdAt: stamp(),
    };
    patients.set(patient.id, patient);
    if (patient.ramq) ramqIndex.set(patient.ramq, patient.id);
    addToNameIndex(patient);
    return patient;
  }

  function resolvePatient(input) {
    if (!isObject(input)) return fail('invalid-input');
    const name = input.name === undefined ? null : normalizeName(input.name);
    if (input.name !== undefined && !name) return fail('invalid-name');
    if (input.confirmPatientId !== undefined && !UUID.test(String(input.confirmPatientId))) return fail('invalid-input');

    if (input.ramq !== undefined && input.ramq !== null && input.ramq !== '') {
      if (typeof input.ramq !== 'string') return fail('invalid-ramq');
      const identity = ramqIdentity(input.ramq);
      if (!identity) return fail('invalid-ramq');
      let dob = null;
      if (input.dateOfBirth !== undefined && input.dateOfBirth !== null && input.dateOfBirth !== '') {
        dob = birthKey(input.dateOfBirth, now());
        if (!dob) return fail('invalid-date-of-birth');
        if (dob.key !== identity.birthKey) return fail('identity-conflict');
      }
      const existingId = ramqIndex.get(identity.normalized);
      if (existingId) {
        const patient = patients.get(existingId);
        // A full known DOB must agree exactly; YYMMDD equality alone is not enough.
        if (dob && patient.dateOfBirth && patient.dateOfBirth !== dob.dateOfBirth) return fail('identity-conflict');
        const matched = { ok: true, status: 'matched', patient: view(patient, 'ramq-exact') };
        if (dob && !patient.dateOfBirth) matched.centuryAmbiguous = true;
        if (name) matched.nameMismatch = patient.name.key !== name.key;
        return matched;
      }
      if (!name) return fail('invalid-name');
      if (input.createConfirmed !== true) return fail('confirmation-required');
      const patient = createPatient({ name, dateOfBirth: dob, ramq: identity, attribution: 'ramq-exact' });
      return { ok: true, status: 'created', patient: view(patient, 'ramq-exact') };
    }

    if (!name) return fail('invalid-name');
    if (!input.dateOfBirth) return fail('invalid-date-of-birth');
    const dob = birthKey(input.dateOfBirth, now());
    if (!dob) return fail('invalid-date-of-birth');
    // Exact full dates only; a RAMQ-only record can only offer an explicitly ambiguous candidate.
    const candidates = [];
    for (const id of nameIndex.get(name.key) ?? []) {
      const patient = patients.get(id);
      if (patient.dateOfBirth) {
        if (patient.dateOfBirth === dob.dateOfBirth) candidates.push(patient);
      } else if (patient.birthKey === dob.key) candidates.push(patient);
    }
    if (candidates.length > 1) return fail('ambiguous-identity');
    if (candidates.length === 1) {
      const patient = candidates[0];
      const centuryAmbiguous = !patient.dateOfBirth;
      if (input.confirmPatientId === patient.id) {
        const matched = { ok: true, status: 'matched', patient: view(patient, 'name-dob-confirmed') };
        if (centuryAmbiguous) matched.centuryAmbiguous = true;
        return matched;
      }
      return {
        ok: false, code: 'confirmation-required',
        candidate: { patientId: patient.id, dateMatch: centuryAmbiguous ? 'yyyymmdd-only' : 'exact' },
      };
    }
    if (input.confirmPatientId !== undefined) return fail('patient-not-found');
    if (input.createConfirmed !== true) return fail('confirmation-required');
    const patient = createPatient({ name, dateOfBirth: dob, attribution: 'technician-no-ramq' });
    return { ok: true, status: 'created', patient: view(patient, 'technician-no-ramq') };
  }

  function activeInvitation(invitation) {
    if (invitation.state === 'pending' && now().getTime() >= Date.parse(invitation.expiresAt)) invitation.state = 'expired';
    return invitation;
  }

  function activeSession(session) {
    if (session.state === 'open' && now().getTime() >= Date.parse(session.expiresAt)) session.state = 'expired';
    return session;
  }

  function issueInvitation({ patientId } = {}) {
    const patient = patients.get(patientId);
    if (!patient) return fail('patient-not-found');
    const issuedAt = now();
    for (const invitation of invitations.values()) {
      if (invitation.patientId === patientId && activeInvitation(invitation).state === 'pending') {
        invitation.state = 'revoked'; invitation.revokedAt = issuedAt.toISOString(); invitation.revokeReason = 'regenerated';
      }
    }
    const token = secret();
    const invitation = {
      id: randomUUID(), pharmacyId, patientId, tokenHash: sha256(token), createdAt: issuedAt.toISOString(),
      expiresAt: new Date(issuedAt.getTime() + invitationTtlMs).toISOString(), state: 'pending',
      redeemedAt: null, revokedAt: null, revokeReason: null, sessionId: null,
    };
    invitations.set(invitation.id, invitation);
    invitationByHash.set(invitation.tokenHash, invitation.id);
    return {
      ok: true, token, invitation: { id: invitation.id, expiresAt: invitation.expiresAt, padUrl: `${padBaseUrl}#${token}` },
    };
  }

  function revokeInvitation({ invitationId } = {}) {
    const invitation = invitations.get(invitationId);
    if (!invitation) return fail('invitation-not-found');
    if (activeInvitation(invitation).state !== 'pending') return fail('invitation-not-pending');
    invitation.state = 'revoked'; invitation.revokedAt = stamp(); invitation.revokeReason = 'staff';
    return { ok: true };
  }

  function sessionView(session) {
    const patient = patients.get(session.patientId);
    return {
      id: session.id, displayName: patient.name.display,
      identity: { level: patient.ramq ? 'ramq-exact' : 'technician-no-ramq', individualVerified: false },
      expiresAt: session.expiresAt,
    };
  }

  function openSession(session, requested) {
    if (activeSession(session).state !== 'open') return fail('session-unavailable');
    return { ok: true, sessionToken: requested, session: sessionView(session) };
  }

  function redeem({ token } = {}) {
    if (typeof token !== 'string' || !TOKEN.test(token)) return fail('invitation-unavailable');
    const invitation = invitations.get(invitationByHash.get(sha256(token)));
    if (!invitation || activeInvitation(invitation).state !== 'pending') return fail('invitation-unavailable');
    const issuedAt = now();
    const sessionToken = secret();
    const session = {
      id: randomUUID(), pharmacyId, patientId: invitation.patientId, invitationId: invitation.id,
      secretHash: sha256(sessionToken), createdAt: issuedAt.toISOString(),
      expiresAt: new Date(issuedAt.getTime() + sessionTtlMs).toISOString(), state: 'open',
      endedAt: null, endedBy: null, mismatches: [],
    };
    sessions.set(session.id, session);
    sessionByHash.set(session.secretHash, session.id);
    invitation.state = 'redeemed'; invitation.redeemedAt = issuedAt.toISOString(); invitation.sessionId = session.id;
    return { ok: true, sessionToken, session: sessionView(session) };
  }

  function resume({ sessionToken } = {}) {
    if (typeof sessionToken !== 'string' || !TOKEN.test(sessionToken)) return fail('session-unavailable');
    const session = sessions.get(sessionByHash.get(sha256(sessionToken)));
    if (!session) return fail('session-unavailable');
    return openSession(session, sessionToken);
  }

  function endSession({ sessionToken } = {}) {
    if (typeof sessionToken !== 'string' || !TOKEN.test(sessionToken)) return fail('session-unavailable');
    const session = sessions.get(sessionByHash.get(sha256(sessionToken)));
    if (!session) return fail('session-unavailable');
    if (activeSession(session).state === 'open') { session.state = 'ended'; session.endedAt = stamp(); session.endedBy = 'patient'; }
    return { ok: true };
  }

  function endSessionById({ sessionId } = {}) {
    const session = sessions.get(sessionId);
    if (!session) return fail('session-not-found');
    if (activeSession(session).state === 'open') { session.state = 'ended'; session.endedAt = stamp(); session.endedBy = 'staff'; }
    return { ok: true };
  }

  function reportMismatch({ sessionToken, note } = {}) {
    if (typeof sessionToken !== 'string' || !TOKEN.test(sessionToken)) return fail('session-unavailable');
    const session = sessions.get(sessionByHash.get(sha256(sessionToken)));
    if (!session) return fail('session-unavailable');
    if (activeSession(session).state !== 'open') return fail('session-unavailable');
    if (typeof note !== 'string') return fail('invalid-note');
    const bounded = note.trim();
    if (!bounded || bounded.length > NOTE_MAX || /[\u0000-\u001f\u007f]/u.test(bounded)) return fail('invalid-note');
    if (session.mismatches.length >= MISMATCH_MAX) return fail('mismatch-limit');
    session.mismatches.push({ note: bounded, reportedAt: stamp(), reportedBy: 'patient' });
    return { ok: true, reported: true };
  }

  function listInvitations({ patientId } = {}) {
    if (!patients.has(patientId)) return fail('patient-not-found');
    return {
      ok: true,
      invitations: [...invitations.values()].filter((invitation) => invitation.patientId === patientId)
        .map((invitation) => ({
          id: invitation.id, state: activeInvitation(invitation).state, createdAt: invitation.createdAt,
          expiresAt: invitation.expiresAt, redeemedAt: invitation.redeemedAt, revokedAt: invitation.revokedAt,
          revokeReason: invitation.revokeReason, sessionId: invitation.sessionId,
        })),
    };
  }

  function listSessions({ patientId } = {}) {
    if (!patients.has(patientId)) return fail('patient-not-found');
    return {
      ok: true,
      sessions: [...sessions.values()].filter((session) => session.patientId === patientId)
        .map((session) => ({
          id: session.id, state: activeSession(session).state, createdAt: session.createdAt, expiresAt: session.expiresAt,
          endedAt: session.endedAt, endedBy: session.endedBy, mismatches: session.mismatches.map((item) => ({ ...item })),
        })),
    };
  }

  // Diagnostics only: ids, states and hashes, never raw tokens, names, RAMQ or DOB.
  function inspect() {
    return {
      pharmacyId,
      patients: [...patients.values()].map((patient) => ({ id: patient.id, attribution: patient.attribution })),
      invitations: [...invitations.values()].map((invitation) => ({
        id: invitation.id, patientId: invitation.patientId, state: activeInvitation(invitation).state,
        tokenHash: invitation.tokenHash, expiresAt: invitation.expiresAt,
      })),
      sessions: [...sessions.values()].map((session) => ({
        id: session.id, patientId: session.patientId, state: activeSession(session).state, secretHash: session.secretHash, expiresAt: session.expiresAt,
      })),
    };
  }

  // Patient content never leaves for shared knowledge, including private WM.
  function toKnowledgeGraph() {
    const error = new Error('Patient content is refused for graph export');
    error.code = 'patient-data-export-refused';
    throw error;
  }

  return {
    pharmacyId, displayName: name.trim(),
    resolvePatient, issueInvitation, revokeInvitation, redeem, resume, endSession, endSessionById,
    reportMismatch, listInvitations, listSessions, inspect, toKnowledgeGraph,
  };
}
