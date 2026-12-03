import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { handleConsultation, purgeConsultations } from '../cloudflare/worker/consultation-handoff.mjs';
import { consultationWorker, derivationKey, fixtureOtp, origin, prefix, expires } from './helpers/consultation-handoff.mjs';

let runner;
let staff;
const request = (action, body, cookie) => new Request(origin + prefix + action, {
  method: body ? 'POST' : 'GET',
  headers: { ...(body && { origin, 'content-type': 'application/json' }), ...(cookie && { cookie }) },
  body: body && JSON.stringify(body),
});
const send = (action, body, cookie) => runner.proxy(request(action, body, cookie));
const cookieFrom = (response) => response.headers.get('set-cookie').split(';')[0];

before(async () => {
  runner = await consultationWorker();
  await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' });
  staff = await pharmacy('5141111111');
});
after(async () => { await runner?.mf.dispose(); });

async function prepared(callback, transport = send) {
  const owner = cookieFrom(await send('session', {}));
  const response = await transport('requests', {
    attempt: randomBytes(32).toString('hex'),
    locale: 'en', intent: null, storageConsent: true,
    identity: { firstName: 'Fictional', lastName: 'Patient', phone: '5145550199', ramq: 'ABCD95031500', sex: 'female', dateOfBirth: '1995-03-15', email: 'qa@example.invalid' },
    answers: { reason: 'Fictional consultation' },
    ...(callback && { callbackPharmacy: 'fx-qc-founder' }),
  }, owner);
  assert.equal(response.status, 201);
  return { owner, ...await response.json() };
}

async function pharmacy(phone) {
  const start = await (await send('pharmacy-start', { phone, flow: 'signup' })).json();
  const cookie = cookieFrom(await send('pharmacy-verify', { challenge: start.challenge, code: await fixtureOtp(derivationKey, start.challenge), authorized: true }));
  const terms = await (await send('pharmacy-terms', null, cookie)).json();
  assert.equal((await send('pharmacy-settings', { callbacks: true, accept: terms.hash }, cookie)).status, 200);
  return cookie;
}

test('received QR case survives the end of the QR window', async () => {
  const otherStaff = await pharmacy('5145550102');
  const otherPatient = cookieFrom(await send('session', {}));
  const start = Date.now();
  const minute = 60_000;
  const env = {
    CONSULTATION_DB: runner.db, CONSULTATION_MODE: 'open', CONSULTATION_EXPIRES_AT: expires,
    CONSULTATION_DERIVATION_KEY: 'a'.repeat(64), CONSULTATION_ENCRYPTION_KEY: 'b'.repeat(64),
    CONSULTATION_PHARMACY_MODE: 'isolated-fixtures', CONSULTATION_FIXTURE_DRAFT_MINUTES: '2880',
    CONSULTATION_FIXTURE_CASE_MINUTES: '8000',
    CONSULTATION_FIXTURE_RECOVERY_MINUTES: '10',
  };
  const at = (now) => (action, body, cookie) =>
    handleConsultation(request(action, body, cookie), env, new URL(origin + prefix + action), prefix + action, now);
  const initial = at(start);
  const { ref, owner, caseId, expiresAt } = await prepared(false, initial);
  const detached = await prepared(false, initial);
  const callback = await prepared(true, initial);
  assert.equal(expiresAt, start + 48 * 60 * 60_000);
  // Staff sessions last one hour, so the 48-hour clock needs a fresh sign-in for later checks.
  const signInAt = async (clock, phone) => {
    const began = await (await at(clock)('pharmacy-start', { phone, flow: 'signin' })).json();
    return cookieFrom(await at(clock)('pharmacy-verify', { challenge: began.challenge, code: await fixtureOtp(derivationKey, began.challenge), authorized: true }));
  };
  const lateStaff = await signInAt(expiresAt - 60_000, '5141111111');
  const lateOther = await signInAt(expiresAt - 60_000, '5145550102');
  const claim = await initial('pharmacy-claim', { ref, confirm: true }, lateStaff);
  assert.equal(claim.status, 200);
  const { id } = await claim.json();
  assert.equal(id, caseId);
  assert.equal((await at(expiresAt - 1)('patient', { ref }, owner)).status, 200);
  const expiredQr = at(expiresAt);
  assert.equal((await expiredQr('patient', { ref }, owner)).status, 410);
  assert.equal((await expiredQr('pharmacy-claim', { ref: detached.ref, confirm: true }, lateStaff)).status, 409);
  assert.equal((await expiredQr('pharmacy-claim', { ref, confirm: true }, lateStaff)).status, 200);
  assert.equal((await expiredQr('pharmacy-claim', { ref, confirm: true }, lateOther)).status, 409);
  assert.equal((await expiredQr('pharmacy-case', { id }, lateStaff)).status, 200);
  assert.equal((await expiredQr('pharmacy-case', { id: callback.caseId }, lateStaff)).status, 200);
  assert.equal((await expiredQr('pharmacy-case', { id }, lateOther)).status, 404);
  assert.equal((await expiredQr('followup', { caseId }, otherPatient)).status, 403);
  await runner.db.prepare("UPDATE consultation_pharmacies SET eligible = 0 WHERE id = 'fx-qc-founder'").run();
  assert.equal((await expiredQr('pharmacy-state', { id, status: 'done' }, lateStaff)).status, 401);
  assert.equal((await expiredQr('pharmacy-start', { phone: '5141111111', flow: 'signin' })).status, 403);
  await runner.db.prepare("UPDATE consultation_pharmacies SET eligible = 1 WHERE id = 'fx-qc-founder'").run();
  await purgeConsultations(env, expiresAt - 1);
  assert.equal((await at(expiresAt - 1)('followup', { caseId: detached.caseId }, detached.owner)).status, 200);
  assert.equal((await at(expiresAt - 1)('followup', { caseId }, owner)).status, 200);
  const recovery = await (await expiredQr('recover', { caseId }, owner)).json();
  assert.match(recovery.proof, /^[a-f0-9]{64}$/);
  const draftDeadline = start + 2880 * minute;
  assert.equal((await at(expiresAt + 10 * minute)('redeem', { proof: recovery.proof }, otherPatient)).status, 410);
  assert.equal((await at(draftDeadline - 1)('followup', { caseId }, owner)).status, 200);
  await purgeConsultations(env, draftDeadline);
  assert.equal((await at(draftDeadline)('followup', { caseId: detached.caseId }, detached.owner)).status, 403);
  const caseDeadline = Math.min(Date.parse(expires), start + 8000 * minute);
  const finalStaff = await signInAt(caseDeadline - 60_000, '5141111111');
  assert.equal((await at(caseDeadline - 1)('pharmacy-case', { id }, finalStaff)).status, 200);
  assert.equal((await at(caseDeadline)('pharmacy-case', { id }, finalStaff)).status, 404);
  assert.equal((await at(caseDeadline)('followup', { caseId }, owner)).status, 410);
  await purgeConsultations(env, caseDeadline);
  assert.equal((await at(caseDeadline)('followup', { caseId }, owner)).status, 403);
  assert.equal((await runner.db.prepare('SELECT COUNT(*) AS n FROM consultation_status_history WHERE creation_hash = ?').bind(id).first()).n, 0);
  // finalStaff still has a live session, so the next test can list closed callback cases.
  staff = finalStaff;
});

test('replacing and revoking the QR keeps a completed callback in closed cases', async () => {
  const { ref, owner, caseId } = await prepared(true);
  const list = await (await send('pharmacy-cases', null, staff)).json();
  const { id } = list.cases.find((entry) => entry.id === caseId && entry.callback);
  assert.equal((await send('pharmacy-state', { id, status: 'done' }, staff)).status, 200);
  const replacement = await (await send('replace', { ref }, owner)).json();
  assert.equal((await send('revoke', { ref: replacement.ref }, owner)).status, 200);
  assert.equal((await send('patient', { ref: replacement.ref }, owner)).status, 410);
  const closed = await (await send('pharmacy-cases', null, staff)).json();
  assert.ok(closed.cases.some((entry) => entry.id === id && entry.status === 'done'));
  const timeline = await (await send('followup', { caseId }, owner)).json();
  assert.deepEqual(timeline.history.map(({ state }) => state), ['callback-requested', 'received', 'done']);
  assert.equal(timeline.pharmacy.name, 'Pharmacie du Centre');
});
