import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { CollecteStore } from '../clinical/collecte-store.mjs';
import { createCollecteService } from '../clinical/collecte.mjs';
import { qrMatrix } from '../clinical/qr.mjs';
import { normalizeAnswers, FORM_VERSION, LANGUAGES, QUESTIONS } from '../clinical/collecte-schema.mjs';
import { CATALOG } from '../clinical/i18n.mjs';

const BASE = 'https://aipharmagent.com/collecte/p';
const RAMQ = 'ABCD 8504 1234';
const NAME = 'Patient Fictif Test';

function clock(start = '2030-01-01T12:00:00.000Z') {
  let time = Date.parse(start);
  return { now: () => new Date(time), advance: (ms) => { time += ms; } };
}

function fixture({ pharmacyId = 'alpha-pharmacy', file = ':memory:', now = clock().now, store, name = 'Pharmacie Alpha' } = {}) {
  const shared = store ?? new CollecteStore(file);
  const service = createCollecteService({
    pharmacyId, name, displayBaseUrl: BASE, store: shared, now,
  });
  return { store: shared, service, now };
}

function createPatient(service, extra = {}) {
  const result = service.resolvePatient({
    ramq: RAMQ, name: NAME, dateOfBirth: '1985-04-12', createConfirmed: true, ...extra,
  });
  assert.equal(result.ok, true);
  return result.patient;
}

function redeemInvitation(service, patient) {
  const issued = service.issueInvitation({ patientId: patient.id });
  assert.equal(issued.ok, true);
  const redeemed = service.redeem({ token: issued.token });
  assert.equal(redeemed.ok, true);
  return { issued, redeemed };
}

test('RAMQ resolution creates once, matches exactly, and refuses a contradictory date', () => {
  const { service, store } = fixture();
  const created = service.resolvePatient({ ramq: RAMQ, name: NAME, dateOfBirth: '1985-04-12', createConfirmed: true });
  assert.equal(created.status, 'created');
  assert.match(created.patient.id, /^[0-9a-f-]{36}$/);
  assert.equal(created.patient.ramq, 'ABCD85041234');

  const matched = service.resolvePatient({ ramq: 'abcd-8504-1234', name: NAME, dateOfBirth: '1985-04-12' });
  assert.equal(matched.ok, true);
  assert.equal(matched.status, 'matched');
  assert.equal(matched.patient.id, created.patient.id);

  const conflict = service.resolvePatient({ ramq: RAMQ, name: NAME, dateOfBirth: '1985-04-13' });
  assert.deepEqual(conflict, { ok: false, code: 'identity-conflict' });

  const malformed = service.resolvePatient({ ramq: 'ABCD 8504 12', name: NAME });
  assert.equal(malformed.code, 'invalid-ramq');

  const impossible = service.resolvePatient({ ramq: 'ABCD 8502 30', name: NAME });
  assert.equal(impossible.code, 'invalid-ramq');
  const leap1984 = service.resolvePatient({ ramq: 'ZZZZ 8402 2901', name: 'Né Un 29 Février', dateOfBirth: '1984-02-29', createConfirmed: true });
  assert.equal(leap1984.ok, true);
  const leap1985 = service.resolvePatient({ ramq: 'YYYY 8502 2902', name: 'Jour Impossible' });
  assert.equal(leap1985.code, 'invalid-ramq');
  store.close();
});

test('full known birth dates must match exactly; a same-YYMMDD different year is not a match', () => {
  const { service, store } = fixture();
  service.resolvePatient({ ramq: 'EFGH 8504 1234', name: 'Date Anniversaire', dateOfBirth: '1985-04-12', createConfirmed: true });
  service.resolvePatient({ ramq: 'IJKL 8504 1212', name: 'Date Anniversaire', dateOfBirth: '1985-04-12', createConfirmed: true });
  const lookup = service.resolvePatient({ name: 'Date Anniversaire', dateOfBirth: '1985-04-12' });
  assert.equal(lookup.code, 'ambiguous-identity');

  service.resolvePatient({ ramq: 'MNOP 2504 1234', name: 'Année Différente', dateOfBirth: '1925-04-12', createConfirmed: true });
  const otherYear = service.resolvePatient({ name: 'Année Différente', dateOfBirth: '2025-04-12' });
  assert.equal(otherYear.code, 'confirmation-required');
  assert.equal(otherYear.candidate, undefined);
  store.close();
});

test('a RAMQ-only record offers an explicit yyyymmdd-only candidate and never infers a century', () => {
  const { service, store } = fixture();
  const created = service.resolvePatient({ ramq: RAMQ, name: NAME, createConfirmed: true });
  assert.equal(created.patient.dateOfBirth, null);
  const candidate = service.resolvePatient({ name: NAME, dateOfBirth: '1985-04-12' });
  assert.equal(candidate.code, 'confirmation-required');
  assert.equal(candidate.candidate.dateMatch, 'yyyymmdd-only');
  const confirmed = service.resolvePatient({
    name: NAME, dateOfBirth: '1985-04-12', confirmPatientId: candidate.candidate.patientId,
  });
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.status, 'matched');
  assert.equal(confirmed.centuryAmbiguous, true);
  store.close();
});

test('two plausible profiles refuse automatic merge and keep names out of errors', () => {
  const { service, store } = fixture();
  service.resolvePatient({ ramq: 'AAAA 8504 1211', name: 'Nom Ambigu', dateOfBirth: '1985-04-12', createConfirmed: true });
  service.resolvePatient({ ramq: 'BBBB 8504 1222', name: 'Nom Ambigu', dateOfBirth: '1985-04-12', createConfirmed: true });
  const result = service.resolvePatient({ name: 'Nom Ambigu', dateOfBirth: '1985-04-12' });
  assert.equal(result.code, 'ambiguous-identity');
  assert.equal(JSON.stringify(result).includes('Nom Ambigu'), false);
  assert.equal(JSON.stringify(result).includes('1985-04-12'), false);
  store.close();
});

test('a duplicate identical create is refused instead of silently merged', () => {
  const { service, store } = fixture();
  service.resolvePatient({ name: 'Création Unique', dateOfBirth: '1970-01-02', createConfirmed: true });
  const second = service.resolvePatient({ name: 'Création Unique', dateOfBirth: '1970-01-02', createConfirmed: true });
  assert.equal(second.code, 'confirmation-required');
  assert.equal(second.candidate.dateMatch, 'exact');
  const state = service.patientState({ patientId: second.candidate.patientId });
  assert.equal(state.ok, true);
  store.close();
});

test('one invitation redeems atomically once and the session resumes without identity leakage', () => {
  const { service, store } = fixture();
  const patient = createPatient(service);
  const issued = service.issueInvitation({ patientId: patient.id });
  assert.match(issued.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(issued.invitation.displayUrl, `${BASE}#${issued.token}`);

  const first = service.redeem({ token: issued.token });
  assert.equal(first.ok, true);
  assert.equal(JSON.stringify(first).includes(NAME), false);
  assert.equal(JSON.stringify(first).includes('8504'), false);
  assert.deepEqual(Object.keys(first.session).sort(), ['expiresAt', 'id', 'pharmacyName']);

  const second = service.redeem({ token: issued.token });
  assert.deepEqual(second, { ok: false, code: 'invitation-unavailable' });

  const resumed = service.resume({ sessionToken: first.sessionToken });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.session.id, first.session.id);
  assert.equal(JSON.stringify(resumed).includes(NAME), false);
  store.close();
});

test('regeneration revokes pending invitations but never hijacks an open session', () => {
  const { service, store } = fixture();
  const patient = createPatient(service);
  const first = service.issueInvitation({ patientId: patient.id });
  const second = service.issueInvitation({ patientId: patient.id });
  let state = service.patientState({ patientId: patient.id });
  assert.deepEqual(state.invitations.map((invitation) => invitation.state).sort(), ['pending', 'revoked']);
  assert.equal(service.redeem({ token: first.token }).ok, false);

  const session = service.redeem({ token: second.token });
  assert.equal(session.ok, true);
  const third = service.issueInvitation({ patientId: patient.id });
  state = service.patientState({ patientId: patient.id });
  assert.equal(state.invitations.filter((invitation) => invitation.state === 'pending').length, 1);
  assert.equal(service.resume({ sessionToken: session.sessionToken }).ok, true);
  assert.equal(service.redeem({ token: third.token }).ok, true);
  store.close();
});

test('expiry is reflected on invitations and sessions before any resume or save', () => {
  const time = clock();
  const { service, store } = fixture({ now: time.now });
  const patient = createPatient(service);
  const issued = service.issueInvitation({ patientId: patient.id });
  time.advance(16 * 60 * 1000);
  assert.deepEqual(service.redeem({ token: issued.token }), { ok: false, code: 'invitation-unavailable' });
  assert.equal(service.displayState({ invitationId: issued.invitation.id }).invitation.state, 'expired');

  const second = service.issueInvitation({ patientId: patient.id });
  const session = service.redeem({ token: second.token });
  time.advance(3 * 60 * 60 * 1000);
  assert.deepEqual(service.resume({ sessionToken: session.sessionToken }), { ok: false, code: 'session-unavailable' });
  assert.deepEqual(service.save({ sessionToken: session.sessionToken, revision: 0, answers: {}, narrative: '' }), { ok: false, code: 'session-unavailable' });
  assert.equal(service.staffSession({ sessionId: session.session.id }).session.state, 'expired');
  store.close();
});

test('revoke, end and mismatch reporting are bounded and do not rebind the session', () => {
  const { service, store } = fixture();
  const patient = createPatient(service);
  const pending = service.issueInvitation({ patientId: patient.id });
  assert.equal(service.revokeInvitation({ invitationId: pending.invitation.id }).ok, true);
  assert.deepEqual(service.redeem({ token: pending.token }), { ok: false, code: 'invitation-unavailable' });

  const { redeemed } = redeemInvitation(service, patient);
  assert.equal(service.reportMismatch({ sessionToken: redeemed.sessionToken, note: 'Identity differs from the pad.' }).ok, true);
  const detail = service.staffSession({ sessionId: redeemed.session.id });
  assert.equal(detail.mismatches.length, 1);
  assert.equal(detail.session.state, 'open');
  assert.equal(detail.patient.id, patient.id);

  assert.equal(service.endSession({ sessionToken: redeemed.sessionToken }).ok, true);
  assert.deepEqual(service.resume({ sessionToken: redeemed.sessionToken }), { ok: false, code: 'session-unavailable' });
  store.close();
});

test('two sessions never share form answers, even for the same patient', () => {
  const { service, store } = fixture();
  const patient = createPatient(service);
  const first = redeemInvitation(service, patient).redeemed;
  const second = redeemInvitation(service, patient).redeemed;
  service.save({ sessionToken: first.sessionToken, revision: 0, answers: { onset: 'days' }, narrative: 'premier' });
  const other = service.form({ sessionToken: second.sessionToken });
  assert.equal(other.form.revision, 0);
  assert.deepEqual(other.form.answers, {});
  assert.equal(service.form({ sessionToken: first.sessionToken }).form.answers.onset, 'days');
  store.close();
});

test('two tenants cannot read, revoke or redeem each other records', () => {
  const store = new CollecteStore(':memory:');
  const alpha = createCollecteService({ pharmacyId: 'alpha-pharmacy', name: 'Alpha', displayBaseUrl: BASE, store });
  const beta = createCollecteService({ pharmacyId: 'beta-pharmacy', name: 'Beta', displayBaseUrl: BASE, store });
  const patient = createPatient(alpha);
  const issued = alpha.issueInvitation({ patientId: patient.id });
  const redeemed = alpha.redeem({ token: issued.token });

  assert.equal(beta.patientState({ patientId: patient.id }).code, 'patient-not-found');
  assert.equal(beta.revokeInvitation({ invitationId: issued.invitation.id }).code, 'invitation-not-found');
  assert.equal(beta.staffSession({ sessionId: redeemed.session.id }).code, 'session-not-found');
  assert.equal(beta.resume({ sessionToken: redeemed.sessionToken }).code, 'session-unavailable');
  const crossToken = beta.issueInvitation({ patientId: patient.id });
  assert.equal(crossToken.code, 'patient-not-found');
  assert.equal(alpha.patientState({ patientId: patient.id }).ok, true);
  store.close();
});

test('tokens and session secrets are stored only as SHA-256 hashes', () => {
  const { service, store } = fixture();
  const patient = createPatient(service);
  const { issued, redeemed } = redeemInvitation(service, patient);
  const invitation = store.db.prepare('SELECT token_hash FROM invitations').get();
  const session = store.db.prepare('SELECT secret_hash FROM sessions').get();
  assert.match(invitation.token_hash, /^[a-f0-9]{64}$/);
  assert.match(session.secret_hash, /^[a-f0-9]{64}$/);
  assert.notEqual(invitation.token_hash, issued.token);
  assert.notEqual(session.secret_hash, redeemed.sessionToken);
  assert.equal(invitation.token_hash, createHash('sha256').update(issued.token).digest('hex'));
  store.close();
});

test('form saves are revision-bound, unknown/no/refused/unanswered stay distinct, and submit is idempotent', () => {
  const { service, store } = fixture();
  const patient = createPatient(service);
  const { redeemed } = redeemInvitation(service, patient);
  const token = redeemed.sessionToken;

  const initial = service.form({ sessionToken: token });
  assert.equal(initial.ok, true);
  assert.equal(initial.form.revision, 0);
  assert.equal(initial.definition.version, FORM_VERSION);

  const saved = service.save({
    sessionToken: token, revision: 0,
    answers: { onset: 'days', symptoms: 'unknown', allergies: 'refused' }, narrative: 'Récit fictif de test.',
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.revision, 1);

  const stale = service.save({ sessionToken: token, revision: 0, answers: { onset: 'longer' }, narrative: '' });
  assert.equal(stale.code, 'revision-conflict');

  const submitted = service.submit({
    sessionToken: token, revision: 1, answers: { onset: 'days', symptoms: 'unknown', allergies: 'refused' },
    narrative: 'Récit fictif de test.', submissionId: '11111111-2222-3333-4444-555555555555',
  });
  assert.equal(submitted.ok, true);
  assert.equal(submitted.status, 'submitted');

  const exactReplay = service.submit({
    sessionToken: token, revision: 1, answers: { onset: 'days', symptoms: 'unknown', allergies: 'refused' },
    narrative: 'Récit fictif de test.', submissionId: '11111111-2222-3333-4444-555555555555',
  });
  assert.equal(exactReplay.ok, true);
  assert.equal(exactReplay.idempotent, true);

  // The same id must never acknowledge a payload that was not stored.
  const alteredNarrative = service.submit({
    sessionToken: token, revision: 1, answers: { onset: 'days', symptoms: 'unknown', allergies: 'refused' },
    narrative: 'Texte substitué après coup.', submissionId: '11111111-2222-3333-4444-555555555555',
  });
  assert.equal(alteredNarrative.ok, false);
  assert.equal(alteredNarrative.code, 'submission-conflict');

  const alteredAnswer = service.submit({
    sessionToken: token, revision: 1, answers: { onset: 'days', symptoms: 'refused' },
    narrative: 'Récit fictif de test.', submissionId: '11111111-2222-3333-4444-555555555555',
  });
  assert.equal(alteredAnswer.code, 'submission-conflict');

  const reordered = service.submit({
    sessionToken: token, revision: 1,
    answers: { allergies: 'refused', onset: 'days', symptoms: 'unknown' },
    narrative: 'Récit fictif de test.', submissionId: '11111111-2222-3333-4444-555555555555',
  });
  assert.equal(reordered.ok, true, 'key order is normalized, so the same payload is idempotent');

  const different = service.submit({
    sessionToken: token, revision: 1, answers: {}, narrative: '',
    submissionId: '99999999-2222-3333-4444-555555555555',
  });
  assert.equal(different.code, 'already-submitted');

  const afterSubmit = service.save({ sessionToken: token, revision: 2, answers: {}, narrative: '' });
  assert.equal(afterSubmit.code, 'already-submitted');

  const detail = service.staffSession({ sessionId: redeemed.session.id });
  assert.equal(detail.form.answers.symptoms, 'unknown');
  assert.equal(detail.form.answers.allergies, 'refused');
  assert.equal(Object.hasOwn(detail.form.answers, 'expectations'), false);
  assert.equal(detail.form.narrative, 'Récit fictif de test.');
  store.close();
});

test('a legacy submitted row without a binding hash replays only its exact stored payload', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collecte-legacy-'));
  const file = path.join(dir, 'db.sqlite');
  const payload = { answers: { onset: 'days', symptoms: 'itch' }, narrative: 'Récit historique.' };
  const id = 'eeeeeeee-ffff-4aaa-8bbb-cccccccccccc';
  let store = new CollecteStore(file);
  let { service } = fixture({ store });
  const patient = createPatient(service);
  const { redeemed } = redeemInvitation(service, patient);
  const token = redeemed.sessionToken;
  assert.equal(service.submit({ sessionToken: token, revision: 0, ...payload, submissionId: id }).ok, true);
  // Emulate an R5-era database: the row was submitted before the binding column existed.
  store.db.exec('ALTER TABLE forms DROP COLUMN submission_hash');
  store.close();

  store = new CollecteStore(file);
  ({ service } = fixture({ store }));
  assert.equal(store.db.prepare('SELECT submission_hash FROM forms WHERE session_id = ?').get(redeemed.session.id).submission_hash, null);
  assert.equal(service.form({ sessionToken: token }).form.narrative, 'Récit historique.');

  const exact = service.submit({ sessionToken: token, revision: 0, ...payload, submissionId: id });
  assert.equal(exact.ok, true);
  assert.equal(exact.idempotent, true);
  const reordered = service.submit({
    sessionToken: token, revision: 0, answers: { symptoms: 'itch', onset: 'days' },
    narrative: 'Récit historique.', submissionId: id,
  });
  assert.equal(reordered.ok, true);
  const alteredNarrative = service.submit({ sessionToken: token, revision: 0, ...payload, narrative: 'Substitué.', submissionId: id });
  assert.equal(alteredNarrative.code, 'submission-conflict');
  const alteredAnswer = service.submit({
    sessionToken: token, revision: 0, answers: { onset: 'longer', symptoms: 'itch' },
    narrative: 'Récit historique.', submissionId: id,
  });
  assert.equal(alteredAnswer.code, 'submission-conflict');
  assert.equal(service.form({ sessionToken: token }).form.narrative, 'Récit historique.');
  store.close();

  store = new CollecteStore(file);
  ({ service } = fixture({ store }));
  assert.equal(service.submit({ sessionToken: token, revision: 0, ...payload, submissionId: id }).ok, true);
  assert.equal(service.submit({
    sessionToken: token, revision: 0, answers: {}, narrative: 'Substitué après réouverture.', submissionId: id,
  }).code, 'submission-conflict');
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('submission idempotency is payload-bound and a later session can submit normally', () => {
  const { service, store } = fixture();
  const patient = createPatient(service);
  const { redeemed } = redeemInvitation(service, patient);
  const token = redeemed.sessionToken;
  const payload = { answers: { onset: 'days', symptoms: 'itch' }, narrative: 'Récit scellé.' };
  const first = service.submit({ sessionToken: token, revision: 0, ...payload, submissionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' });
  assert.equal(first.ok, true);
  const again = service.submit({ sessionToken: token, revision: 0, ...payload, submissionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' });
  assert.equal(again.ok, true);
  assert.equal(again.idempotent, true);
  assert.equal(again.revision, first.revision);

  const second = redeemInvitation(service, patient);
  const fresh = service.submit({
    sessionToken: second.redeemed.sessionToken, revision: 0,
    answers: { onset: 'longer' }, narrative: 'Deuxième session.',
    submissionId: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
  });
  assert.equal(fresh.ok, true);
  assert.equal(service.form({ sessionToken: second.redeemed.sessionToken }).form.narrative, 'Deuxième session.');
  assert.equal(service.form({ sessionToken: token }).form.narrative, 'Récit scellé.');
  store.close();
});

test('a lost save response is idempotent by operation id and never silently overwrites a newer revision', () => {
  const { service, store } = fixture();
  const patient = createPatient(service);
  const { redeemed } = redeemInvitation(service, patient);
  const token = redeemed.sessionToken;
  const first = service.save({
    sessionToken: token, revision: 0, answers: { onset: 'days' }, narrative: 'premier',
    operationId: 'operation-1111',
  });
  assert.equal(first.ok, true);
  assert.equal(first.revision, 1);
  const replay = service.save({
    sessionToken: token, revision: 0, answers: { onset: 'days' }, narrative: 'premier',
    operationId: 'operation-1111',
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.idempotent, true);
  assert.equal(replay.revision, 1);
  assert.equal(service.form({ sessionToken: token }).form.revision, 1);

  const tampered = service.save({
    sessionToken: token, revision: 0, answers: { onset: 'longer' }, narrative: 'premier',
    operationId: 'operation-1111',
  });
  assert.equal(tampered.code, 'operation-conflict');
  const differentRevision = service.save({
    sessionToken: token, revision: 1, answers: { onset: 'days' }, narrative: 'premier',
    operationId: 'operation-1111',
  });
  assert.equal(differentRevision.code, 'operation-conflict');
  assert.equal(service.form({ sessionToken: token }).form.narrative, 'premier');

  const second = service.save({
    sessionToken: token, revision: 1, answers: { onset: 'longer' }, narrative: 'deuxieme',
    operationId: 'operation-2222',
  });
  assert.equal(second.ok, true);
  assert.equal(second.revision, 2);
  const olderReplay = service.save({
    sessionToken: token, revision: 0, answers: { onset: 'days' }, narrative: 'premier',
    operationId: 'operation-1111',
  });
  assert.equal(olderReplay.code, 'operation-already-used');
  const olderReplayCurrentRevision = service.save({
    sessionToken: token, revision: 2, answers: { onset: 'days' }, narrative: 'premier',
    operationId: 'operation-1111',
  });
  assert.equal(olderReplayCurrentRevision.code, 'operation-conflict');
  const currentReplay = service.save({
    sessionToken: token, revision: 1, answers: { onset: 'longer' }, narrative: 'deuxieme',
    operationId: 'operation-2222',
  });
  assert.equal(currentReplay.ok, true);
  assert.equal(currentReplay.idempotent, true);
  assert.equal(currentReplay.revision, 2);
  const after = service.form({ sessionToken: token }).form;
  assert.equal(after.answers.onset, 'longer');
  assert.equal(after.narrative, 'deuxieme');
  assert.equal(after.revision, 2);

  const stale = service.save({
    sessionToken: token, revision: 0, answers: { onset: 'longer' }, narrative: 'deuxieme',
    operationId: 'operation-3333',
  });
  assert.equal(stale.code, 'revision-conflict');
  assert.equal(service.form({ sessionToken: token }).form.answers.onset, 'longer');
  store.close();
});

test('concurrent saves from two store handles leave exactly one winner per revision', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collecte-concurrency-'));
  const file = path.join(dir, 'db.sqlite');
  const firstStore = new CollecteStore(file);
  const secondStore = new CollecteStore(file);
  const alpha = createCollecteService({ pharmacyId: 'alpha-pharmacy', name: 'Alpha', displayBaseUrl: BASE, store: firstStore });
  const alpha2 = createCollecteService({ pharmacyId: 'alpha-pharmacy', name: 'Alpha', displayBaseUrl: BASE, store: secondStore });
  const patient = createPatient(alpha);
  const { redeemed } = redeemInvitation(alpha, patient);
  const one = alpha.save({ sessionToken: redeemed.sessionToken, revision: 0, answers: { onset: 'days' }, narrative: '' });
  const two = alpha2.save({ sessionToken: redeemed.sessionToken, revision: 0, answers: { onset: 'longer' }, narrative: '' });
  assert.equal([one.ok, two.ok].filter(Boolean).length, 1);
  assert.equal([one, two].find((result) => !result.ok).code, 'revision-conflict');
  firstStore.close();
  secondStore.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('staff session revocation persists across a restart of the isolated store', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collecte-revoke-'));
  const file = path.join(dir, 'db.sqlite');
  let store = new CollecteStore(file);
  store.revokeStaffSession('staff-session-id', '2030-01-01T00:00:00.000Z');
  assert.equal(store.isStaffSessionRevoked('staff-session-id'), true);
  store.close();
  store = new CollecteStore(file);
  assert.equal(store.isStaffSessionRevoked('staff-session-id'), true);
  assert.equal(store.isStaffSessionRevoked('other-session-id'), false);
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('SQLite state survives restart and a VACUUM INTO backup restores the same session and form', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collecte-persist-'));
  const file = path.join(dir, 'db.sqlite');
  const backup = path.join(dir, 'backup.sqlite');
  let store = new CollecteStore(file);
  let service = createCollecteService({ pharmacyId: 'alpha-pharmacy', name: 'Alpha', displayBaseUrl: BASE, store });
  const patient = createPatient(service);
  const { redeemed } = redeemInvitation(service, patient);
  service.save({ sessionToken: redeemed.sessionToken, revision: 0, answers: { onset: 'days' }, narrative: 'texte fictif' });
  service.backupTo(backup);
  store.close();

  store = new CollecteStore(file);
  service = createCollecteService({ pharmacyId: 'alpha-pharmacy', name: 'Alpha', displayBaseUrl: BASE, store });
  const resumed = service.resume({ sessionToken: redeemed.sessionToken });
  assert.equal(resumed.ok, true);
  assert.equal(service.form({ sessionToken: redeemed.sessionToken }).form.answers.onset, 'days');
  store.close();

  const restored = new CollecteStore(backup);
  const restoredService = createCollecteService({ pharmacyId: 'alpha-pharmacy', name: 'Alpha', displayBaseUrl: BASE, store: restored });
  assert.equal(restoredService.resume({ sessionToken: redeemed.sessionToken }).ok, true);
  assert.equal(restoredService.form({ sessionToken: redeemed.sessionToken }).form.narrative, 'texte fictif');
  restored.close();
  assert.equal(fs.statSync(backup).mode & 0o777, 0o600);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('QR generation is offline, deterministic and bound to one pending invitation token', () => {
  const { service, store } = fixture();
  const patient = createPatient(service);
  const { issued } = redeemInvitation(service, patient);
  assert.equal(service.qrForInvitation({ invitationId: issued.invitation.id, token: issued.token }).code, 'invitation-not-pending');

  const second = service.issueInvitation({ patientId: patient.id });
  const wrong = service.qrForInvitation({ invitationId: second.invitation.id, token: 'A'.repeat(43) });
  assert.equal(wrong.code, 'invitation-unavailable');
  const qr = service.qrForInvitation({ invitationId: second.invitation.id, token: second.token });
  assert.equal(qr.ok, true);
  assert.equal(qr.matrix.length, 57);
  assert.ok(qr.matrix.every((row) => row.length === 57 && /^[01]+$/.test(row)));

  const known = qrMatrix('https://aipharmagent.com/collecte/p#ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq');
  assert.equal(known.mask, 2);
  assert.equal(createHash('sha256').update(known.rows.join('')).digest('hex'),
    'abae0c89dffafc336a57b6f5f4f33c5e6d646be3aa26bf9850cd0bf222ec88a0');
  const short = qrMatrix('hello world');
  assert.equal(short.mask, 0);
  assert.equal(createHash('sha256').update(short.rows.join('')).digest('hex'),
    '38a2eb9d6fcb821db258bbe6ebf324c103e2a87b2612233696c9955f90d65610');
  store.close();
});

test('all eight language catalogs cover the same stable codes and label draft translations', () => {
  assert.deepEqual(LANGUAGES, ['fr', 'en', 'vi', 'es', 'el', 'it', 'zh-Hans', 'zh-Hant']);
  for (const lang of LANGUAGES) {
    const catalog = CATALOG[lang];
    assert.ok(catalog, lang);
    assert.equal(catalog.banner, '', `${lang}: no repeated test banner`);
    assert.ok(catalog.patient.notice.length > 0, lang);
    assert.ok(catalog.patient.states.unknown && catalog.patient.states.refused && catalog.patient.states.unanswered, lang);
    for (const question of QUESTIONS) {
      const entry = catalog.questions[question.id];
      assert.ok(entry, `${lang}:${question.id}`);
      for (const code of question.codes) assert.ok(entry.options[code], `${lang}:${question.id}:${code}`);
    }
    assert.equal(catalog.review === 'authored', lang === 'fr' || lang === 'en', lang);
  }
  assert.match(CATALOG.el.patient.formTitle, /[\u0370-\u03ff]/);
  assert.match(CATALOG['zh-Hans'].patient.formTitle, /[\u4e00-\u9fff]/);
  assert.match(CATALOG['zh-Hant'].patient.formTitle, /[\u4e00-\u9fff]/);
});

test('answer normalization rejects unknown codes and drops a branch that no longer applies', () => {
  assert.deepEqual(normalizeAnswers({ onset: 'days', notAQuestion: 'x' }), null);
  assert.deepEqual(normalizeAnswers({ onset: 'days', symptoms: 'unknown', allergies: 'refused' }),
    { onset: 'days', symptoms: 'unknown', allergies: 'refused' });
  assert.deepEqual(normalizeAnswers({ treatments: 'stable', change: 'demo-change' }), { treatments: 'stable' });
  assert.deepEqual(normalizeAnswers({ treatments: 'change', change: 'demo-change' }),
    { treatments: 'change', change: 'demo-change' });
});
