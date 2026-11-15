import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  createInvitationService, normalizeRamq, normalizeName, ramqIdentity,
} from '../clinical/invitation.mjs';

const PAD = 'https://pad.example.test/session';
const hash = (value) => createHash('sha256').update(value).digest('hex');

function clock(start = '2030-01-01T12:00:00.000Z') {
  let time = Date.parse(start);
  return { now: () => new Date(time), advance: (ms) => { time += ms; } };
}
function service(options = {}) {
  const time = options.time ?? clock();
  return {
    time,
    api: createInvitationService({
      pharmacyId: options.pharmacyId ?? 'alpha-pharmacy', name: options.name ?? 'Pharmacie Alpha',
      padBaseUrl: PAD, now: time.now, invitationTtlMs: options.invitationTtlMs, sessionTtlMs: options.sessionTtlMs,
    }),
  };
}
const ramq = 'ABCD 8504 12 34';
const name = 'Synthetic Patient';

test('RAMQ normalization keeps the documented 12-character convention and rejects malformed values', () => {
  assert.equal(normalizeRamq(' abcd-8504 1234 '), 'ABCD85041234');
  assert.deepEqual(ramqIdentity(ramq), { normalized: 'ABCD85041234', birthKey: '850412' });
  assert.equal(ramqIdentity('ABCD 8513 12 34'), null);
  assert.equal(ramqIdentity('ABCD 8504 32 34'), null);
  assert.equal(ramqIdentity('ABC 8504 12 34'), null);
  assert.equal(ramqIdentity('ABCD8504123'), null);
  assert.equal(ramqIdentity('ABCD850412349'), null);
  assert.deepEqual(ramqIdentity('WXYZ 0402 29 01').birthKey, '040229');
  assert.deepEqual(ramqIdentity('WXYZ 0002 29 01').birthKey, '000229');
  assert.equal(ramqIdentity('WXYZ 8502 29 01'), null);
  assert.equal(ramqIdentity('WXYZ 0102 29 01'), null);
});

test('names are accent-preserving, whitespace-collapsed and case-folded', () => {
  assert.deepEqual(normalizeName('  José   Tremblay '), { display: 'José Tremblay', key: 'josé tremblay' });
  assert.notEqual(normalizeName('Jose Tremblay').key, normalizeName('José Tremblay').key);
  assert.equal(normalizeName(' \u0000bad'), null);
  assert.equal(normalizeName('A\u202eB'), null);
  assert.equal(normalizeName('x'.repeat(121)), null);
});

test('RAMQ profiles require confirmation, resolve exactly and flag a name mismatch without fabricating fields', () => {
  const { api } = service();
  const first = api.resolvePatient({ ramq, name });
  assert.deepEqual(first, { ok: false, code: 'confirmation-required' });
  const created = api.resolvePatient({ ramq, name, createConfirmed: true });
  assert.equal(created.status, 'created');
  assert.equal(created.patient.identity.level, 'ramq-exact');
  assert.equal(created.patient.identity.individualVerified, false);
  assert.equal(JSON.stringify(created).includes('850412'), false);
  assert.equal(JSON.stringify(created).includes('ABCD'), false);

  const again = api.resolvePatient({ ramq: 'abcd85041234', name });
  assert.equal(again.status, 'matched');
  assert.equal(again.patient.id, created.patient.id);
  assert.equal(again.nameMismatch, false);

  const ramqOnly = api.resolvePatient({ ramq });
  assert.equal(ramqOnly.status, 'matched');
  assert.equal(ramqOnly.patient.id, created.patient.id);
  assert.equal('nameMismatch' in ramqOnly, false);

  const renamed = api.resolvePatient({ ramq, name: 'Different Person' });
  assert.equal(renamed.status, 'matched');
  assert.equal(renamed.nameMismatch, true);

  assert.deepEqual(api.resolvePatient({ ramq, name, dateOfBirth: '1985-04-13' }), { ok: false, code: 'identity-conflict' });
  assert.deepEqual(api.resolvePatient({ ramq: 'ABCD 8504 12 3', name }), { ok: false, code: 'invalid-ramq' });
});

test('no-RAMQ resolution requires technician confirmation, refuses silent merge and keeps accents distinct', () => {
  const { api } = service();
  assert.deepEqual(api.resolvePatient({ name, dateOfBirth: '1985-04-12' }), { ok: false, code: 'confirmation-required' });
  const created = api.resolvePatient({ name, dateOfBirth: '1985-04-12', createConfirmed: true });
  assert.equal(created.patient.identity.level, 'technician-no-ramq');
  assert.equal(created.patient.displayName, name);

  const pending = api.resolvePatient({ name: '  SYNTHETIC  PATIENT ', dateOfBirth: '1985-04-12' });
  assert.equal(pending.code, 'confirmation-required');
  assert.equal(pending.candidate.patientId, created.patient.id);
  assert.equal(pending.candidate.dateMatch, 'exact');
  assert.equal('displayName' in pending.candidate, false);

  const matched = api.resolvePatient({ name, dateOfBirth: '1985-04-12', confirmPatientId: created.patient.id });
  assert.equal(matched.status, 'matched');
  assert.equal(matched.patient.identity.level, 'name-dob-confirmed');

  const accented = api.resolvePatient({ name: 'Synthetic Patiént', dateOfBirth: '1985-04-12', createConfirmed: true });
  assert.notEqual(accented.patient.id, created.patient.id);

  const duplicate = api.resolvePatient({ name, dateOfBirth: '1985-04-12', createConfirmed: true });
  assert.equal(duplicate.code, 'confirmation-required');
});

test('two same-name same-DOB records with different RAMQ produce an ambiguous fallback refusal', () => {
  const { api } = service();
  const first = api.resolvePatient({ ramq: 'ABCD 8504 12 34', name, createConfirmed: true });
  const second = api.resolvePatient({ ramq: 'WXYZ 8504 12 34', name, createConfirmed: true });
  assert.notEqual(first.patient.id, second.patient.id);
  assert.deepEqual(api.resolvePatient({ name, dateOfBirth: '1985-04-12' }), { ok: false, code: 'ambiguous-identity' });
  assert.deepEqual(api.resolvePatient({ name, dateOfBirth: '1985-04-12', confirmPatientId: first.patient.id }), { ok: false, code: 'ambiguous-identity' });
});

test('a YYMMDD match never merges distinct full birth dates', () => {
  const { api } = service();
  const older = api.resolvePatient({ name: 'Date Twin', dateOfBirth: '1920-04-12', createConfirmed: true }).patient;
  const wrongOnly = api.resolvePatient({ name: 'Date Twin', dateOfBirth: '2020-04-12', confirmPatientId: older.id });
  assert.equal(wrongOnly.code, 'patient-not-found');

  const newer = api.resolvePatient({ name: 'Date Twin', dateOfBirth: '2020-04-12', createConfirmed: true }).patient;
  assert.notEqual(older.id, newer.id);

  const candidate = api.resolvePatient({ name: 'Date Twin', dateOfBirth: '2020-04-12' });
  assert.equal(candidate.code, 'confirmation-required');
  assert.equal(candidate.candidate.patientId, newer.id);
  assert.equal(candidate.candidate.dateMatch, 'exact');

  const wrong = api.resolvePatient({ name: 'Date Twin', dateOfBirth: '2020-04-12', confirmPatientId: older.id });
  assert.equal(wrong.code, 'confirmation-required');
  assert.equal(wrong.candidate.patientId, newer.id);

  const confirmed = api.resolvePatient({ name: 'Date Twin', dateOfBirth: '2020-04-12', confirmPatientId: newer.id });
  assert.equal(confirmed.patient.id, newer.id);

  const missing = api.resolvePatient({ name: 'Date Twin', dateOfBirth: '1930-04-12', confirmPatientId: older.id });
  assert.equal(missing.code, 'patient-not-found');
});

test('RAMQ exact lookup rejects a contradictory known DOB and flags unknown-century matches', () => {
  const { api } = service();
  const known = api.resolvePatient({ ramq: 'ABCD 2004 12 34', name: 'Known Century', dateOfBirth: '1920-04-12', createConfirmed: true }).patient;
  assert.equal(api.resolvePatient({ ramq: 'ABCD 2004 12 34', name: 'Known Century', dateOfBirth: '2020-04-12' }).code, 'identity-conflict');
  const knownMatch = api.resolvePatient({ ramq: 'ABCD 2004 12 34', name: 'Known Century', dateOfBirth: '1920-04-12' });
  assert.equal(knownMatch.patient.id, known.id);
  assert.equal(knownMatch.centuryAmbiguous, undefined);

  const only = api.resolvePatient({ ramq: 'WXYZ 2004 12 34', name: 'Unknown Century', createConfirmed: true }).patient;
  const ambiguous = api.resolvePatient({ name: 'Unknown Century', dateOfBirth: '2020-04-12' });
  assert.equal(ambiguous.code, 'confirmation-required');
  assert.equal(ambiguous.candidate.patientId, only.id);
  assert.equal(ambiguous.candidate.dateMatch, 'yyyymmdd-only');
  const confirmed = api.resolvePatient({ name: 'Unknown Century', dateOfBirth: '2020-04-12', confirmPatientId: only.id });
  assert.equal(confirmed.status, 'matched');
  assert.equal(confirmed.centuryAmbiguous, true);
  assert.equal(api.resolvePatient({ ramq: 'WXYZ 2004 12 34', name: 'Unknown Century', dateOfBirth: '2020-04-12' }).centuryAmbiguous, true);
});

test('patient records and invitations never cross pharmacy boundaries', () => {
  const time = clock();
  const alpha = service({ time }).api;
  const beta = service({ time, pharmacyId: 'beta-pharmacy', name: 'Pharmacie Beta' }).api;
  const a = alpha.resolvePatient({ ramq, name, createConfirmed: true });
  const b = beta.resolvePatient({ ramq, name, createConfirmed: true });
  assert.notEqual(a.patient.id, b.patient.id);
  assert.deepEqual(alpha.issueInvitation({ patientId: b.patient.id }), { ok: false, code: 'patient-not-found' });
  assert.deepEqual(beta.listSessions({ patientId: a.patient.id }), { ok: false, code: 'patient-not-found' });
});

test('an invitation is a hashed, bounded, patient-bound single-use token with a fragment-only URL', () => {
  const { api, time } = service();
  const patient = api.resolvePatient({ ramq, name, createConfirmed: true }).patient;
  const issued = api.issueInvitation({ patientId: patient.id });
  assert.equal(issued.token.length, 43);
  assert.match(issued.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(issued.invitation.padUrl, `${PAD}#${issued.token}`);
  for (const secret of [name, 'ABCD', '850412', patient.id]) assert.equal(issued.invitation.padUrl.includes(secret), false);
  assert.equal(Date.parse(issued.invitation.expiresAt) - Date.parse(time.now().toISOString()), 15 * 60 * 1000);

  const stored = api.inspect();
  assert.equal(JSON.stringify(stored).includes(issued.token), false);
  assert.equal(JSON.stringify(stored).includes(hash(issued.token)), true);
  assert.equal(JSON.stringify(stored).includes(name), false);
  assert.equal(JSON.stringify(stored).includes('ABCD85041234'), false);

  const redeemed = api.redeem({ token: issued.token });
  assert.equal(redeemed.ok, true);
  assert.equal(redeemed.session.displayName, name);
  assert.equal(JSON.stringify(redeemed.session).includes('ABCD'), false);
  assert.equal(JSON.stringify(redeemed.session).includes('1985'), false);
  assert.equal(api.redeem({ token: issued.token }).code, 'invitation-unavailable');
  const after = api.inspect();
  assert.equal(JSON.stringify(after).includes(redeemed.sessionToken), false);
  assert.equal(JSON.stringify(after).includes(hash(redeemed.sessionToken)), true);
});

test('redemption is atomic: concurrent attempts produce one session and one refusal', async () => {
  const { api } = service();
  const patient = api.resolvePatient({ ramq, name, createConfirmed: true }).patient;
  const { token } = api.issueInvitation({ patientId: patient.id });
  const results = await Promise.all([api.redeem({ token }), api.redeem({ token })]);
  assert.equal(results.filter((result) => result.ok).length, 1);
  assert.equal(results.filter((result) => !result.ok).length, 1);
  assert.equal(api.listSessions({ patientId: patient.id }).sessions.length, 1);
});

test('the session resumes after refresh without redeeming the invitation again', () => {
  const { api } = service();
  const patient = api.resolvePatient({ ramq, name, createConfirmed: true }).patient;
  const { token } = api.issueInvitation({ patientId: patient.id });
  const redeemed = api.redeem({ token });
  const resumed = api.resume({ sessionToken: redeemed.sessionToken });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.session.id, redeemed.session.id);
  assert.equal(resumed.sessionToken, redeemed.sessionToken);
  assert.equal(api.redeem({ token }).ok, false);
});

test('expiry, revocation and regeneration are explicit; an active session survives regeneration', () => {
  const { api, time } = service();
  const patient = api.resolvePatient({ ramq, name, createConfirmed: true }).patient;

  const expired = api.issueInvitation({ patientId: patient.id });
  time.advance(15 * 60 * 1000 + 1);
  assert.equal(api.redeem({ token: expired.token }).code, 'invitation-unavailable');
  assert.equal(api.listInvitations({ patientId: patient.id }).invitations[0].state, 'expired');

  const revoked = api.issueInvitation({ patientId: patient.id });
  assert.equal(api.revokeInvitation({ invitationId: revoked.invitation.id }).ok, true);
  assert.equal(api.redeem({ token: revoked.token }).code, 'invitation-unavailable');

  const first = api.issueInvitation({ patientId: patient.id });
  const redeemed = api.redeem({ token: first.token });
  const second = api.issueInvitation({ patientId: patient.id });
  assert.equal(api.resume({ sessionToken: redeemed.sessionToken }).ok, true);
  const third = api.issueInvitation({ patientId: patient.id });
  assert.equal(api.redeem({ token: second.token }).ok, false);
  assert.equal(api.redeem({ token: third.token }).ok, true);
});

test('sessions expire, end explicitly and never rebind on a reported identity mismatch', () => {
  const { api, time } = service();
  const patient = api.resolvePatient({ ramq, name, createConfirmed: true }).patient;
  const { token } = api.issueInvitation({ patientId: patient.id });
  const redeemed = api.redeem({ token });

  assert.equal(api.reportMismatch({ sessionToken: redeemed.sessionToken, note: '  Name does not match my card  ' }).ok, true);
  const state = api.listSessions({ patientId: patient.id });
  assert.equal(state.sessions[0].mismatches.length, 1);
  assert.equal(state.sessions[0].mismatches[0].note, 'Name does not match my card');
  assert.equal(api.inspect().sessions[0].patientId, patient.id);
  assert.equal(api.resume({ sessionToken: redeemed.sessionToken }).ok, true);

  assert.equal(api.reportMismatch({ sessionToken: redeemed.sessionToken, note: 'x'.repeat(501) }).code, 'invalid-note');
  for (let index = 0; index < 9; index += 1) api.reportMismatch({ sessionToken: redeemed.sessionToken, note: `report ${index}` });
  assert.equal(api.reportMismatch({ sessionToken: redeemed.sessionToken, note: 'overflow' }).code, 'mismatch-limit');

  assert.equal(api.endSession({ sessionToken: redeemed.sessionToken }).ok, true);
  assert.equal(api.resume({ sessionToken: redeemed.sessionToken }).code, 'session-unavailable');
  assert.equal(api.reportMismatch({ sessionToken: redeemed.sessionToken, note: 'after end' }).code, 'session-unavailable');

  const other = api.issueInvitation({ patientId: patient.id });
  const session = api.redeem({ token: other.token });
  time.advance(2 * 60 * 60 * 1000 + 1);
  assert.equal(api.listSessions({ patientId: patient.id }).sessions.at(-1).state, 'expired');
  assert.equal(api.inspect().sessions.at(-1).state, 'expired');
  assert.equal(api.reportMismatch({ sessionToken: session.sessionToken, note: 'late report' }).code, 'session-unavailable');
  assert.equal(api.resume({ sessionToken: session.sessionToken }).code, 'session-unavailable');
});

test('service configuration refuses unsafe pad URLs and unbounded TTLs', () => {
  const base = { pharmacyId: 'alpha-pharmacy', name: 'Alpha' };
  assert.throws(() => createInvitationService({ ...base, padBaseUrl: 'http://pad.example.test/' }), /plain https/);
  assert.throws(() => createInvitationService({ ...base, padBaseUrl: 'https://pad.example.test/?x=1' }), /plain https/);
  assert.throws(() => createInvitationService({ ...base, padBaseUrl: PAD, invitationTtlMs: 60 * 60 * 1000 + 1 }), /TTL/);
  assert.throws(() => createInvitationService({ ...base, padBaseUrl: PAD, sessionTtlMs: 12 * 60 * 60 * 1000 + 1 }), /TTL/);
});

test('patient content is refused for knowledge-graph export', () => {
  const { api } = service();
  api.resolvePatient({ ramq, name, createConfirmed: true });
  assert.throws(() => api.toKnowledgeGraph(), (error) => error.code === 'patient-data-export-refused');
});
