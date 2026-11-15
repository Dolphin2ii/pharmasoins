// Persistent, synthetic-only collecte service for one authenticated pharmacy. It owns identity
// resolution, single-use invitations, resumable sessions, the versioned form and staff notes.
// No HTTP, no graph, no production clinical store and no provider adapter is used here.
import { createHash, randomBytes as nodeRandomBytes, randomUUID } from 'node:crypto';
import {
  fail, isObject, normalizeName, ramqIdentity, birthDateKey,
} from './identity.mjs';
import {
  FORM_VERSION, validatePayload, formDefinition,
} from './collecte-schema.mjs';
import { qrMatrix } from './qr.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const SUBMISSION = /^[A-Za-z0-9-]{8,64}$/;
const OPERATION = /^[A-Za-z0-9-]{8,64}$/;
const NOTE_MAX = 500;
const ANNOTATION_MAX = 500;
const MISMATCH_MAX = 10;
const INVITATION_TTL = 15 * 60 * 1000;
const INVITATION_TTL_MAX = 60 * 60 * 1000;
const SESSION_TTL = 2 * 60 * 60 * 1000;
const SESSION_TTL_MAX = 12 * 60 * 60 * 1000;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

// Canonical binding: same operation id only succeeds for the exact normalized answers, narrative
// and original revision that produced it.
function canonicalAnswers(answers) {
  return Object.fromEntries(Object.entries(answers).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function saveBindingHash(revision, answers, narrative) {
  return sha256(JSON.stringify({ revision, answers: canonicalAnswers(answers), narrative }));
}

// Submission idempotency is bound to the normalized payload, not to the id alone.
function submissionBindingHash(answers, narrative) {
  return sha256(JSON.stringify({ answers: canonicalAnswers(answers), narrative }));
}

export function createCollecteService({
  pharmacyId, name, displayBaseUrl, store, now = () => new Date(),
  randomBytes = nodeRandomBytes, invitationTtlMs = INVITATION_TTL, sessionTtlMs = SESSION_TTL,
} = {}) {
  if (typeof pharmacyId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(pharmacyId)) throw new Error('Invalid pharmacy binding');
  if (typeof name !== 'string' || !name.trim() || name.length > 120) throw new Error('Invalid pharmacy display name');
  if (!store || typeof store.tx !== 'function') throw new Error('Persistent store required');
  let base;
  try { base = new URL(displayBaseUrl); } catch { throw new Error('Invalid display base URL'); }
  if (base.protocol !== 'https:' || base.search || base.hash || base.username || base.password) throw new Error('Display base URL must be a plain https path');
  if (!Number.isInteger(invitationTtlMs) || invitationTtlMs < 60_000 || invitationTtlMs > INVITATION_TTL_MAX) throw new Error('Invalid invitation TTL');
  if (!Number.isInteger(sessionTtlMs) || sessionTtlMs < 60_000 || sessionTtlMs > SESSION_TTL_MAX) throw new Error('Invalid session TTL');
  if (typeof now !== 'function' || typeof randomBytes !== 'function') throw new Error('Invalid clock or token source');

  const stamp = () => now().toISOString();
  const secret = () => randomBytes(32).toString('base64url');
  const expires = (ms) => new Date(now().getTime() + ms).toISOString();

  function staffPatient(patient) {
    return {
      id: patient.id,
      displayName: patient.name.display,
      dateOfBirth: patient.dateOfBirth,
      ramq: patient.ramq,
      attribution: patient.attribution,
      identity: { level: patient.ramq ? 'ramq-exact' : 'technician-no-ramq', individualVerified: false },
    };
  }

  function createPatient({ name: rawName, dateOfBirth = null, ramq = null, attribution }) {
    const patient = {
      id: randomUUID(), pharmacyId, name: rawName, dateOfBirth: dateOfBirth?.dateOfBirth ?? null,
      birthKey: dateOfBirth?.key ?? ramq.birthKey, ramq: ramq?.normalized ?? null, attribution, createdAt: stamp(),
    };
    store.insertPatient(patient);
    return patient;
  }

  function isBusy(error) {
    return error?.code === 'SQLITE_BUSY' || /SQLITE_BUSY|database is locked/i.test(String(error?.message || ''));
  }

  // Lookup and creation must be one serialized unit across connections. BEGIN IMMEDIATE makes the
  // second worker wait, then see the first record as a candidate/match instead of duplicating it.
  function resolvePatient(input) {
    if (!isObject(input)) return fail('invalid-input');
    try {
      return store.tx(() => resolvePatientInTransaction(input));
    } catch (error) {
      if (isBusy(error)) return fail('busy');
      throw error;
    }
  }

  function resolvePatientInTransaction(input) {
    const namePart = input.name === undefined ? null : normalizeName(input.name);
    if (input.name !== undefined && !namePart) return fail('invalid-name');
    if (input.confirmPatientId !== undefined && !UUID.test(String(input.confirmPatientId))) return fail('invalid-input');

    if (input.ramq !== undefined && input.ramq !== null && input.ramq !== '') {
      if (typeof input.ramq !== 'string') return fail('invalid-ramq');
      const identity = ramqIdentity(input.ramq);
      if (!identity) return fail('invalid-ramq');
      let dob = null;
      if (input.dateOfBirth !== undefined && input.dateOfBirth !== null && input.dateOfBirth !== '') {
        dob = birthDateKey(input.dateOfBirth, now());
        if (!dob) return fail('invalid-date-of-birth');
        if (dob.key !== identity.birthKey) return fail('identity-conflict');
      }
      const existing = store.findPatientByRamq(pharmacyId, identity.normalized);
      if (existing) {
        if (dob && existing.dateOfBirth && existing.dateOfBirth !== dob.dateOfBirth) return fail('identity-conflict');
        const matched = { ok: true, status: 'matched', patient: staffPatient(existing) };
        if (dob && !existing.dateOfBirth) matched.centuryAmbiguous = true;
        if (namePart) matched.nameMismatch = existing.name.key !== namePart.key;
        return matched;
      }
      if (!namePart) return fail('invalid-name');
      if (input.createConfirmed !== true) return fail('confirmation-required');
      const patient = createPatient({ name: namePart, dateOfBirth: dob, ramq: identity, attribution: 'ramq-exact' });
      return { ok: true, status: 'created', patient: staffPatient(patient) };
    }

    if (!namePart) return fail('invalid-name');
    if (!input.dateOfBirth) return fail('invalid-date-of-birth');
    const dob = birthDateKey(input.dateOfBirth, now());
    if (!dob) return fail('invalid-date-of-birth');
    const candidates = store.patientsByName(pharmacyId, namePart.key).filter((patient) => {
      if (patient.dateOfBirth) return patient.dateOfBirth === dob.dateOfBirth;
      return patient.birthKey === dob.key;
    });
    if (candidates.length > 1) return fail('ambiguous-identity');
    if (candidates.length === 1) {
      const patient = candidates[0];
      if (input.confirmPatientId === patient.id) {
        const matched = { ok: true, status: 'matched', patient: staffPatient(patient) };
        if (!patient.dateOfBirth) matched.centuryAmbiguous = true;
        return matched;
      }
      return {
        ok: false, code: 'confirmation-required',
        candidate: { patientId: patient.id, dateMatch: patient.dateOfBirth ? 'exact' : 'yyyymmdd-only' },
      };
    }
    if (input.confirmPatientId !== undefined) return fail('patient-not-found');
    if (input.createConfirmed !== true) return fail('confirmation-required');
    const patient = createPatient({ name: namePart, dateOfBirth: dob, attribution: 'technician-no-ramq' });
    return { ok: true, status: 'created', patient: staffPatient(patient) };
  }

  function freshInvitation(invitation) {
    if (invitation.state === 'pending' && now().getTime() >= Date.parse(invitation.expiresAt)) {
      store.setInvitationState(invitation.id, 'expired', { from: 'pending' });
      invitation.state = 'expired';
    }
    return invitation;
  }

  function freshSession(session) {
    if (session.state === 'open' && now().getTime() >= Date.parse(session.expiresAt)) {
      store.setSessionState(session.id, 'expired', { at: null, by: null });
      session.state = 'expired';
    }
    return session;
  }

  function issueInvitation({ patientId } = {}) {
    const patient = store.getPatient(pharmacyId, String(patientId ?? ''));
    if (!patient) return fail('patient-not-found');
    const token = secret();
    const issuedAt = now();
    const invitation = {
      id: randomUUID(), pharmacyId, patientId: patient.id, tokenHash: sha256(token), state: 'pending',
      createdAt: issuedAt.toISOString(), expiresAt: new Date(issuedAt.getTime() + invitationTtlMs).toISOString(),
    };
    store.tx(() => {
      for (const existing of store.listInvitations(pharmacyId, patient.id)) {
        if (freshInvitation(existing).state === 'pending') {
          store.setInvitationState(existing.id, 'revoked', { at: issuedAt.toISOString(), reason: 'regenerated', from: 'pending' });
        }
      }
      store.insertInvitation(invitation);
    });
    return {
      ok: true, token,
      invitation: { id: invitation.id, expiresAt: invitation.expiresAt, displayUrl: `${displayBaseUrl}#${token}` },
    };
  }

  function revokeInvitation({ invitationId } = {}) {
    const invitation = store.getInvitation(pharmacyId, String(invitationId ?? ''));
    if (!invitation) return fail('invitation-not-found');
    if (freshInvitation(invitation).state !== 'pending') return fail('invitation-not-pending');
    store.setInvitationState(invitation.id, 'revoked', { at: stamp(), reason: 'staff', from: 'pending' });
    return { ok: true };
  }

  function sessionView(session) {
    // Deliberately no patient name, DOB, RAMQ or clinical content: the patient-facing surface
    // shows only the pharmacy identity, expiry and the session token.
    return { id: session.id, expiresAt: session.expiresAt, pharmacyName: name.trim() };
  }

  function redeem({ token } = {}) {
    if (typeof token !== 'string' || !TOKEN.test(token)) return fail('invitation-unavailable');
    return store.tx(() => {
      const found = store.findInvitationByHash(sha256(token));
      if (!found || found.pharmacyId !== pharmacyId) return fail('invitation-unavailable');
      const invitation = freshInvitation(found);
      if (invitation.state !== 'pending') return fail('invitation-unavailable');
      const sessionToken = secret();
      const session = {
        id: randomUUID(), pharmacyId, patientId: invitation.patientId, invitationId: invitation.id,
        secretHash: sha256(sessionToken), state: 'open', createdAt: stamp(), expiresAt: expires(sessionTtlMs),
      };
      if (!store.redeemInvitation(invitation.id, session.createdAt, session.id)) return fail('invitation-unavailable');
      store.insertSession(session);
      store.insertForm({
        sessionId: session.id, pharmacyId, patientId: invitation.patientId, schemaVersion: FORM_VERSION,
        revision: 0, status: 'draft', answers: {}, narrative: '', updatedAt: session.createdAt,
      });
      return { ok: true, sessionToken, session: sessionView(session) };
    });
  }

  function resume({ sessionToken } = {}) {
    if (typeof sessionToken !== 'string' || !TOKEN.test(sessionToken)) return fail('session-unavailable');
    return store.tx(() => {
      const found = store.findSessionByHash(sha256(sessionToken));
      if (!found || found.pharmacyId !== pharmacyId) return fail('session-unavailable');
      const session = freshSession(found);
      if (session.state !== 'open') return fail('session-unavailable');
      return { ok: true, sessionToken, session: sessionView(session) };
    });
  }

  function openSessionByToken(sessionToken) {
    if (typeof sessionToken !== 'string' || !TOKEN.test(sessionToken)) return null;
    const found = store.findSessionByHash(sha256(sessionToken));
    if (!found || found.pharmacyId !== pharmacyId) return null;
    const session = freshSession(found);
    return session.state === 'open' ? session : null;
  }

  function formView(form) {
    return {
      version: form.schemaVersion, revision: form.revision, status: form.status,
      answers: form.answers, narrative: form.narrative, lastSaveId: form.lastSaveId ?? null,
      submissionId: form.submissionId ?? null, updatedAt: form.updatedAt, submittedAt: form.submittedAt,
    };
  }

  function form({ sessionToken } = {}) {
    return store.tx(() => {
      const session = openSessionByToken(sessionToken);
      if (!session) return fail('session-unavailable');
      const saved = store.getForm(pharmacyId, session.id);
      return { ok: true, form: formView(saved), definition: formDefinition() };
    });
  }

  function save({ sessionToken, revision, answers, narrative, operationId } = {}) {
    const payload = validatePayload({ answers, narrative });
    if (!payload.ok) return fail(payload.code);
    if (!Number.isInteger(revision) || revision < 0) return fail('invalid-revision');
    if (operationId !== undefined && (typeof operationId !== 'string' || !OPERATION.test(operationId))) {
      return fail('invalid-operation');
    }
    const binding = operationId ? saveBindingHash(revision, payload.answers, payload.narrative) : null;
    return store.tx(() => {
      const session = openSessionByToken(sessionToken);
      if (!session) return fail('session-unavailable');
      const current = store.getForm(pharmacyId, session.id);
      const existing = operationId ? store.getSaveOperation(session.id, operationId) : null;
      if (existing) {
        if (existing.bindingHash !== binding) return fail('operation-conflict');
        if (current.lastSaveId === operationId && current.status === 'draft') {
          return {
            ok: true, revision: current.revision, status: 'draft', idempotent: true, updatedAt: current.updatedAt,
          };
        }
        // An older operation replayed after a later operation is not a current persistence claim.
        return fail('operation-already-used');
      }
      // Legacy rows written before the operation ledger existed.
      if (operationId && current.lastSaveId === operationId) {
        if (current.lastSaveHash === binding && current.lastSaveBaseRevision === revision && current.status === 'draft') {
          return {
            ok: true, revision: current.revision, status: 'draft', idempotent: true, updatedAt: current.updatedAt,
          };
        }
        return fail('operation-conflict');
      }
      if (current.status === 'submitted') return fail('already-submitted');
      const at = stamp();
      if (!store.updateDraftForm(pharmacyId, session.id, revision, payload.answers, payload.narrative, operationId ?? null, binding, at)) {
        const latest = store.getForm(pharmacyId, session.id);
        return fail(latest.status === 'submitted' ? 'already-submitted' : 'revision-conflict');
      }
      if (operationId) {
        store.insertSaveOperation(session.id, operationId, binding, revision, revision + 1, at);
      }
      return { ok: true, revision: revision + 1, status: 'draft', updatedAt: at };
    });
  }

  function submit({ sessionToken, revision, answers, narrative, submissionId } = {}) {
    const payload = validatePayload({ answers, narrative });
    if (!payload.ok) return fail(payload.code);
    if (!Number.isInteger(revision) || revision < 0) return fail('invalid-revision');
    if (typeof submissionId !== 'string' || !SUBMISSION.test(submissionId)) return fail('invalid-submission');
    const binding = submissionBindingHash(payload.answers, payload.narrative);
    // A repeated submission id replays only the exact normalized payload; anything else is refused so
    // an id can never acknowledge text that was not stored.
    const replay = (form) => {
      if (form.submissionId !== submissionId) return fail('already-submitted');
      // Legacy rows predate the binding column: derive it from the authoritative stored payload,
      // never from the incoming request, so exact replay still works and altered reuse is refused.
      const storedBinding = form.submissionHash ?? submissionBindingHash(form.answers, form.narrative);
      if (storedBinding !== binding) return fail('submission-conflict');
      return { ok: true, status: 'submitted', idempotent: true, revision: form.revision, submittedAt: form.submittedAt };
    };
    return store.tx(() => {
      const session = openSessionByToken(sessionToken);
      if (!session) return fail('session-unavailable');
      const current = store.getForm(pharmacyId, session.id);
      if (current.status === 'submitted') return replay(current);
      const at = stamp();
      if (!store.submitForm(pharmacyId, session.id, revision, payload.answers, payload.narrative, submissionId, binding, at)) {
        const latest = store.getForm(pharmacyId, session.id);
        return latest.status === 'submitted' ? replay(latest) : fail('revision-conflict');
      }
      return { ok: true, status: 'submitted', revision: revision + 1, submittedAt: at };
    });
  }

  function endSession({ sessionToken } = {}) {
    return store.tx(() => {
      const session = openSessionByToken(sessionToken);
      if (!session) {
        const found = typeof sessionToken === 'string' && TOKEN.test(sessionToken)
          ? store.findSessionByHash(sha256(sessionToken)) : null;
        if (!found || found.pharmacyId !== pharmacyId) return fail('session-unavailable');
        return { ok: true };
      }
      store.setSessionState(session.id, 'ended', { at: stamp(), by: 'patient' });
      return { ok: true };
    });
  }

  function endSessionById({ sessionId } = {}) {
    const session = store.getSession(pharmacyId, String(sessionId ?? ''));
    if (!session) return fail('session-not-found');
    freshSession(session);
    if (session.state === 'open') store.setSessionState(session.id, 'ended', { at: stamp(), by: 'staff' });
    return { ok: true };
  }

  function reportMismatch({ sessionToken, note } = {}) {
    const session = openSessionByToken(sessionToken);
    if (!session) return fail('session-unavailable');
    if (typeof note !== 'string') return fail('invalid-note');
    const bounded = note.trim();
    if (!bounded || bounded.length > NOTE_MAX || /[\u0000-\u001f\u007f]/u.test(bounded)) return fail('invalid-note');
    if (store.listMismatches(pharmacyId, session.id).length >= MISMATCH_MAX) return fail('mismatch-limit');
    store.addMismatch(pharmacyId, session.id, bounded, stamp());
    return { ok: true, reported: true };
  }

  function invitationView(invitation) {
    return {
      id: invitation.id, state: invitation.state, createdAt: invitation.createdAt, expiresAt: invitation.expiresAt,
      redeemedAt: invitation.redeemedAt, revokedAt: invitation.revokedAt, revokeReason: invitation.revokeReason,
      sessionId: invitation.sessionId,
    };
  }

  function sessionListView(session) {
    return {
      id: session.id, state: session.state, createdAt: session.createdAt, expiresAt: session.expiresAt,
      endedAt: session.endedAt, endedBy: session.endedBy,
    };
  }

  function patientState({ patientId } = {}) {
    const patient = store.getPatient(pharmacyId, String(patientId ?? ''));
    if (!patient) return fail('patient-not-found');
    return store.tx(() => {
      const invitations = store.listInvitations(pharmacyId, patient.id).map((invitation) => invitationView(freshInvitation(invitation)));
      const sessions = store.listSessions(pharmacyId, patient.id).map((session) => sessionListView(freshSession(session)));
      return { ok: true, patient: staffPatient(patient), invitations, sessions };
    });
  }

  // State only, never the raw token: the token is returned once at issue and kept by the
  // authenticated staff browser. A restarted server cannot re-display an old QR, so staff
  // regenerate instead of the server storing a recoverable token.
  function displayState({ invitationId } = {}) {
    const invitation = store.getInvitation(pharmacyId, String(invitationId ?? ''));
    if (!invitation) return fail('invitation-not-found');
    freshInvitation(invitation);
    return {
      ok: true, invitation: invitationView(invitation),
      pharmacyName: name.trim(), expiresAt: invitation.expiresAt,
    };
  }

  function staffSession({ sessionId } = {}) {
    const session = store.getSession(pharmacyId, String(sessionId ?? ''));
    if (!session) return fail('session-not-found');
    return store.tx(() => {
      freshSession(session);
      const patient = store.getPatient(pharmacyId, session.patientId);
      const saved = store.getForm(pharmacyId, session.id);
      return {
        ok: true,
        session: sessionListView(session),
        patient: staffPatient(patient),
        form: formView(saved),
        definition: formDefinition(),
        annotations: store.listAnnotations(pharmacyId, session.id),
        mismatches: store.listMismatches(pharmacyId, session.id),
      };
    });
  }

  function addAnnotation({ sessionId, note, author = 'staff' } = {}) {
    const session = store.getSession(pharmacyId, String(sessionId ?? ''));
    if (!session) return fail('session-not-found');
    if (typeof note !== 'string') return fail('invalid-note');
    const bounded = note.trim();
    if (!bounded || bounded.length > ANNOTATION_MAX || /[\u0000-\u001f\u007f]/u.test(bounded)) return fail('invalid-note');
    store.addAnnotation(pharmacyId, session.id, String(author).slice(0, 60), bounded, stamp());
    return { ok: true };
  }

  function backupTo(filename) {
    store.backupTo(filename);
    return { ok: true };
  }

  // The raw token is returned once at issue and kept by the authenticated staff browser. This
  // route renders the QR only when the supplied token still matches this tenant's pending
  // invitation, so it cannot be used to encode arbitrary content.
  function qrForInvitation({ invitationId, token } = {}) {
    const invitation = store.getInvitation(pharmacyId, String(invitationId ?? ''));
    if (!invitation) return fail('invitation-not-found');
    if (typeof token !== 'string' || !TOKEN.test(token)) return fail('invitation-unavailable');
    if (freshInvitation(invitation).state !== 'pending') return fail('invitation-not-pending');
    if (sha256(token) !== invitation.tokenHash) return fail('invitation-unavailable');
    return { ok: true, matrix: qrMatrix(`${displayBaseUrl}#${token}`).rows, manualUrl: `${displayBaseUrl}#${token}` };
  }

  return {
    pharmacyId, displayName: name.trim(),
    resolvePatient, issueInvitation, revokeInvitation, redeem, resume, form, save, submit,
    endSession, endSessionById, reportMismatch, patientState, displayState, staffSession,
    addAnnotation, backupTo, qrForInvitation,
  };
}
