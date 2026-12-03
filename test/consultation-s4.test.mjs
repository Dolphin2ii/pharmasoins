// Slice S4: 48-hour claim window with separate clocks, patient delete, pre-claim edit with ref
// rotation, post-claim immutable copy with dated addendum, and claim-attempt rate limiting.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { handleConsultation } from '../cloudflare/worker/consultation-handoff.mjs';
import { normalizeHandoff } from '../clinical/consultation/handoff-definition.mjs';
import { consultationWorker, derivationKey, fixtureOtp, origin, prefix, expires } from './helpers/consultation-handoff.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;
let runner;
let staff;
const owner = '__Host-ps_consultation_owner=' + '1'.repeat(64);
const cookieFrom = (response) => response.headers.get('set-cookie').split(';')[0];

before(async () => {
  runner = await consultationWorker();
  await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' });
  const began = await (await send('pharmacy-start', { phone: '5141111111', flow: 'signup' })).json();
  staff = cookieFrom(await send('pharmacy-verify', { challenge: began.challenge, code: await fixtureOtp(derivationKey, began.challenge), authorized: true }));
  const terms = await (await send('pharmacy-terms', null, staff)).json();
  assert.equal((await send('pharmacy-settings', { callbacks: false, accept: terms.hash }, staff)).status, 200);
});
after(async () => { await runner?.mf.dispose(); });

function request(action, body, cookie) {
  return new Request(origin + prefix + action, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body && { origin, 'content-type': 'application/json' }), ...(cookie && { cookie }) },
    body: body && JSON.stringify(body),
  });
}
const send = (action, body, cookie) => runner.proxy(request(action, body, cookie));

function env(now, overrides = {}) {
  return {
    CONSULTATION_DB: runner.db, CONSULTATION_MODE: 'open', CONSULTATION_EXPIRES_AT: expires,
    CONSULTATION_DERIVATION_KEY: 'a'.repeat(64), CONSULTATION_ENCRYPTION_KEY: 'b'.repeat(64),
    CONSULTATION_PHARMACY_MODE: 'isolated-fixtures',
    CONSULTATION_FIXTURE_DRAFT_MINUTES: '2880', CONSULTATION_FIXTURE_CASE_MINUTES: '8000',
    CONSULTATION_FIXTURE_RECOVERY_MINUTES: '10', ...overrides,
  };
}
const call = (now, action, body, cookie = owner, overrides) =>
  handleConsultation(request(action, body, cookie), env(now, overrides), new URL(origin + prefix + action), prefix + action, now);

function form(reason = 'Fictional reason') {
  return {
    attempt: randomBytes(32).toString('hex'), locale: 'fr', intent: null, storageConsent: true,
    identity: { firstName: 'Fictional', lastName: 'Patient', phone: '5145550199', ramq: 'ABCD95031500', sex: 'female', dateOfBirth: '1995-03-15' },
    answers: { reason },
  };
}

async function createAt(now, body = form(), overrides) {
  const response = await call(now, 'requests', body, owner, overrides);
  assert.equal(response.status, 201);
  return response.json();
}

async function clean() {
  await runner.db.batch([
    runner.db.prepare('DELETE FROM consultation_addenda'),
    runner.db.prepare('DELETE FROM consultation_status_history'),
    runner.db.prepare('DELETE FROM consultation_handoffs'),
    runner.db.prepare('DELETE FROM consultation_claim_attempts'),
  ]);
}

test('real mode uses a 48-hour QR window, a 48-hour draft clock and a cookie capped at 48 hours', async () => {
  const now = Date.now();
  const session = await call(now, 'session', {}, null, { CONSULTATION_PHARMACY_MODE: undefined });
  assert.equal(session.status, 200);
  const maxAge = Number(/Max-Age=(\d+)/.exec(session.headers.get('set-cookie'))[1]);
  assert.ok(maxAge <= 48 * 3600, 'owner cookie never becomes 96 hours');
  const created = await createAt(now, form(), { CONSULTATION_PHARMACY_MODE: undefined });
  assert.equal(created.expiresAt, now + 48 * HOUR);
  const row = await runner.db.prepare('SELECT expires_at, draft_expires_at, case_expires_at FROM consultation_handoffs WHERE creation_hash = ?')
    .bind(created.caseId).first();
  assert.equal(row.expires_at, now + 48 * HOUR);
  assert.equal(row.draft_expires_at, now + 48 * HOUR);
  assert.equal(row.case_expires_at, null);
  await clean();
});

test('fixture mode keeps QR, draft and case clocks separate and rejects out-of-range clocks', async () => {
  const now = Date.now();
  const session = await call(now, 'session', {}, null);
  assert.ok(Number(/Max-Age=(\d+)/.exec(session.headers.get('set-cookie'))[1]) <= 48 * 3600);
  const created = await createAt(now);
  const row = await runner.db.prepare('SELECT expires_at, draft_expires_at FROM consultation_handoffs WHERE creation_hash = ?')
    .bind(created.caseId).first();
  assert.equal(row.expires_at, now + 48 * HOUR);
  assert.equal(row.draft_expires_at, now + 48 * HOUR);
  const claim = await call(now, 'pharmacy-claim', { ref: created.ref, confirm: true }, staff);
  assert.equal(claim.status, 200);
  const claimed = await runner.db.prepare('SELECT case_expires_at FROM consultation_handoffs WHERE creation_hash = ?')
    .bind(created.caseId).first();
  assert.equal(claimed.case_expires_at, now + 8000 * MIN);
  assert.equal((await call(now, 'config', null, owner, { CONSULTATION_FIXTURE_DRAFT_MINUTES: '2881' })).status, 404);
  assert.equal((await call(now, 'config', null, owner, { CONSULTATION_FIXTURE_CASE_MINUTES: '10081' })).status, 404);
  await clean();
});

test('unclaimed delete purges the row and its QR, while a claimed copy refuses silent deletion', async () => {
  const now = Date.now();
  const created = await createAt(now);
  assert.equal((await call(now, 'delete', { ref: created.ref })).status, 200);
  assert.equal((await runner.db.prepare('SELECT count(*) AS n FROM consultation_handoffs').first()).n, 0);
  assert.equal((await call(now, 'patient', { ref: created.ref })).status, 403);
  assert.equal((await call(now, 'pharmacy-claim', { ref: created.ref, confirm: true }, staff)).status, 409);

  const kept = await createAt(now);
  assert.equal((await call(now, 'pharmacy-claim', { ref: kept.ref, confirm: true }, staff)).status, 200);
  assert.equal((await call(now, 'addendum', { ref: kept.ref, text: 'Fictional retained addition' })).status, 200);
  const refused = await call(now, 'delete', { ref: kept.ref });
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).code, 'claimed-locked');
  assert.equal((await runner.db.prepare('SELECT count(*) AS n FROM consultation_handoffs').first()).n, 1);
  assert.equal((await runner.db.prepare('SELECT count(*) AS n FROM consultation_addenda').first()).n, 1);
  await clean();
});

test('archive reopens a revoked code before retention but refuses decryption after it', async () => {
  const now = Date.now();
  const revoked = await createAt(now);
  assert.equal((await call(now, 'revoke', { ref: revoked.ref })).status, 200);
  const reopened = await call(now + MIN, 'archive', { ref: revoked.ref });
  assert.equal(reopened.status, 200);
  const reopenedBody = await reopened.json();
  assert.equal(reopenedBody.revoked, true);
  assert.equal(reopenedBody.form, undefined);

  const retained = await createAt(now);
  await runner.db.prepare('UPDATE consultation_handoffs SET draft_expires_at = ? WHERE creation_hash = ?')
    .bind(now - 1, retained.caseId).run();
  const refused = await call(now, 'archive', { ref: retained.ref });
  assert.equal(refused.status, 410);
  assert.equal((await refused.json()).code, 'expired');

  const claimed = await createAt(now);
  assert.equal((await call(now, 'pharmacy-claim', { ref: claimed.ref, confirm: true }, staff)).status, 200);
  await runner.db.prepare('UPDATE consultation_handoffs SET case_expires_at = ? WHERE creation_hash = ?')
    .bind(now - 1, claimed.caseId).run();
  const claimedArchive = await call(now, 'archive', { ref: claimed.ref });
  assert.equal(claimedArchive.status, 409);
  assert.equal((await claimedArchive.json()).code, 'claimed-immutable');
  await clean();
});

test('pre-claim edit rotates the reference, keeps the original expiry and refuses after a claim', async () => {
  const now = Date.now();
  const created = await createAt(now, form('First fictional reason'));
  const original = await runner.db.prepare('SELECT ciphertext, expires_at, draft_expires_at FROM consultation_handoffs WHERE creation_hash = ?')
    .bind(created.caseId).first();
  const edited = await call(now + MIN, 'edit', { ...form('Second fictional reason'), caseId: created.caseId });
  assert.equal(edited.status, 200);
  const next = await edited.json();
  assert.notEqual(next.ref, created.ref);
  assert.equal((await call(now + MIN, 'patient', { ref: created.ref })).status, 403);
  const reopened = await (await call(now + MIN, 'patient', { ref: next.ref })).json();
  assert.equal(reopened.form.answers.reason, 'Second fictional reason');
  const row = await runner.db.prepare('SELECT ciphertext, expires_at, draft_expires_at FROM consultation_handoffs WHERE creation_hash = ?')
    .bind(created.caseId).first();
  assert.notEqual(row.ciphertext, original.ciphertext);
  assert.equal(row.expires_at, original.expires_at);
  assert.equal(row.draft_expires_at, original.draft_expires_at);
  assert.equal((await call(now + MIN, 'pharmacy-claim', { ref: created.ref, confirm: true }, staff)).status, 409);
  assert.equal((await call(now + MIN, 'pharmacy-claim', { ref: next.ref, confirm: true }, staff)).status, 200);
  assert.equal((await call(now + MIN, 'edit', { ...form('Third'), caseId: created.caseId })).status, 409);
  await clean();
});

test('post-claim addendum is encrypted at rest and readable by the patient and the claiming pharmacy', async () => {
  const now = Date.now();
  const created = await createAt(now);
  assert.equal((await call(now, 'addendum', { ref: created.ref, text: 'Too early' })).status, 409);
  assert.equal((await call(now, 'pharmacy-claim', { ref: created.ref, confirm: true }, staff)).status, 200);
  const added = await call(now + MIN, 'addendum', { ref: created.ref, text: 'Fictional dated addition' });
  assert.equal(added.status, 200);
  const patient = await (await call(now + MIN, 'patient', { ref: created.ref })).json();
  assert.equal(patient.addenda.length, 1);
  assert.equal(patient.addenda[0].text, 'Fictional dated addition');
  assert.equal(patient.addenda[0].author, 'patient');
  assert.ok(patient.addenda[0].createdAt >= now + MIN);
  const list = await (await call(now + MIN, 'pharmacy-cases', null, staff)).json();
  assert.ok(list.cases.some((entry) => entry.id === created.caseId));
  const pharmacy = await (await call(now + MIN, 'pharmacy-case', { id: created.caseId }, staff)).json();
  assert.equal(pharmacy.addenda[0].text, 'Fictional dated addition');
  const stored = JSON.stringify(await runner.db.prepare('SELECT ciphertext FROM consultation_addenda').first());
  assert.ok(!stored.includes('Fictional dated addition'));
  await clean();
});

test('claim attempts are limited per pharmacy without blocking that pharmacy\'s idempotent retry', async () => {
  const now = Date.now();
  const terms = await (await send('pharmacy-terms', null, staff)).json();
  const created = await createAt(now);
  assert.equal((await call(now, 'pharmacy-claim', { ref: created.ref, confirm: true }, staff)).status, 200);
  for (let index = 0; index < 10; index += 1) {
    const failed = await call(now, 'pharmacy-claim', { ref: randomBytes(32).toString('hex'), confirm: true }, staff);
    assert.equal(failed.status, 409, `attempt ${index + 1}`);
  }
  assert.equal((await call(now, 'pharmacy-claim', { ref: created.ref, confirm: true }, staff)).status, 200);
  const limited = await call(now, 'pharmacy-claim', { ref: randomBytes(32).toString('hex'), confirm: true }, staff);
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).code, 'rate-limited');
  assert.ok(terms.hash);
  await clean();
});

test('same-pharmacy concurrent claim retries are idempotent and do not spend the failure budget', async () => {
  const now = Date.now();
  const created = await createAt(now);
  const results = await Promise.all([1, 2].map(() => call(now, 'pharmacy-claim', { ref: created.ref, confirm: true }, staff)));
  assert.deepEqual(results.map((response) => response.status), [200, 200]);
  const bodies = await Promise.all(results.map((response) => response.json()));
  assert.equal(bodies[0].id, created.caseId);
  assert.equal(bodies[1].id, created.caseId);
  assert.equal((await runner.db.prepare('SELECT count(*) AS n FROM consultation_claim_attempts WHERE pharmacy_id = ?').bind('fx-qc-founder').first()).n, 0);
  await clean();
});

test('concurrent claim failures cannot exceed the per-pharmacy limit', async () => {
  await clean();
  const now = Date.now();
  const results = await Promise.all(Array.from({ length: 12 }, () =>
    call(now, 'pharmacy-claim', { ref: randomBytes(32).toString('hex'), confirm: true }, staff)));
  const statuses = results.map((response) => response.status);
  assert.ok(statuses.includes(429), statuses.join(','));
  assert.ok(statuses.filter((status) => status === 409).length <= 10, statuses.join(','));
  const count = await runner.db.prepare('SELECT count(*) AS n FROM consultation_claim_attempts WHERE pharmacy_id = ?')
    .bind('fx-qc-founder').first();
  assert.ok(count.n <= 10, String(count.n));
  await clean();
});

test('renew rechecks the source case at creation and refuses after the retention cutoff', async () => {
  const now = Date.now();
  const attempt = () => randomBytes(32).toString('hex');
  const renewedSource = await createAt(now);
  await runner.db.prepare('UPDATE consultation_handoffs SET expires_at = ? WHERE creation_hash = ?')
    .bind(now - 1, renewedSource.caseId).run();
  const renewed = await call(now, 'renew', { ref: renewedSource.ref, attempt: attempt() });
  assert.equal(renewed.status, 201);
  const renewedBody = await renewed.json();
  assert.notEqual(renewedBody.ref, renewedSource.ref);
  assert.equal((await call(now, 'patient', { ref: renewedBody.ref })).status, 200);

  const claimed = await createAt(now);
  assert.equal((await call(now, 'pharmacy-claim', { ref: claimed.ref, confirm: true }, staff)).status, 200);
  await runner.db.prepare('UPDATE consultation_handoffs SET expires_at = ? WHERE creation_hash = ?')
    .bind(now - 1, claimed.caseId).run();
  assert.equal((await call(now, 'renew', { ref: claimed.ref, attempt: attempt() })).status, 409);

  const foreign = await createAt(now);
  await runner.db.prepare('UPDATE consultation_handoffs SET expires_at = ? WHERE creation_hash = ?')
    .bind(now - 1, foreign.caseId).run();
  const otherOwner = '__Host-ps_consultation_owner=' + '2'.repeat(64);
  assert.equal((await call(now, 'renew', { ref: foreign.ref, attempt: attempt() }, otherOwner)).status, 403);

  const retained = await createAt(now);
  assert.equal((await call(now, 'revoke', { ref: retained.ref })).status, 200);
  assert.equal((await call(now, 'archive', { ref: retained.ref })).status, 200);
  await runner.db.prepare('UPDATE consultation_handoffs SET draft_expires_at = ? WHERE creation_hash = ?')
    .bind(now - 1, retained.caseId).run();
  const before = (await runner.db.prepare('SELECT count(*) AS n FROM consultation_handoffs').first()).n;
  assert.equal((await call(now, 'archive', { ref: retained.ref })).status, 410);
  const refused = await call(now, 'renew', { ref: retained.ref, attempt: attempt() });
  assert.equal(refused.status, 410);
  assert.equal((await refused.json()).code, 'expired');
  assert.equal((await runner.db.prepare('SELECT count(*) AS n FROM consultation_handoffs').first()).n, before);
  await clean();
});

test('a pharmacy sets and clears one dated appointment on its own claimed case', async () => {
  const now = Date.now();
  const claimed = await createAt(now);
  assert.equal((await call(now, 'pharmacy-claim', { ref: claimed.ref, confirm: true }, staff)).status, 200);
  const at = Date.UTC(2026, 11, 15, 14, 30);
  assert.equal((await call(now, 'pharmacy-appointment', { id: claimed.caseId, appointmentAt: at }, staff)).status, 200);
  const listed = await (await call(now, 'pharmacy-cases', null, staff)).json();
  assert.equal(listed.cases.find((row) => row.id === claimed.caseId).appointmentAt, at);
  const detail = await (await call(now, 'pharmacy-case', { id: claimed.caseId }, staff)).json();
  assert.equal(detail.appointmentAt, at);
  assert.equal((await call(now, 'pharmacy-appointment', { id: claimed.caseId, appointmentAt: at }, null)).status, 401);
  assert.equal((await call(now, 'pharmacy-appointment', { id: claimed.caseId, appointmentAt: null }, staff)).status, 200);
  const cleared = await (await call(now, 'pharmacy-cases', null, staff)).json();
  assert.equal(cleared.cases.find((row) => row.id === claimed.caseId).appointmentAt, null);
  await clean();
});

test('renew keeps a retained legacy payload with obsolete consent and no invented due date', async () => {
  const now = Date.now();
  const attempt = () => randomBytes(32).toString('hex');
  const created = await createAt(now);
  const encoder = new TextEncoder();
  const bytes = (value) => new Uint8Array(Buffer.from(value, 'hex'));
  const key = await crypto.subtle.importKey('raw', bytes('b'.repeat(64)), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(created.caseId) },
    key, encoder.encode(JSON.stringify({
      locale: 'fr', intent: null, storageConsent: true, shareConsent: true,
      identity: {
        fullName: 'Legacy Fictif', phone: '5145550199', address: '1 rue Fictive', postalCode: 'H2X 1A1',
        dateOfBirth: '1995-03-15', pregnant: 'yes',
      },
      answers: { reason: 'Legacy retained reason' },
    })));
  await runner.db.prepare('UPDATE consultation_handoffs SET ciphertext = ?, expires_at = ? WHERE creation_hash = ?')
    .bind(Buffer.from(iv).toString('hex') + Buffer.from(sealed).toString('hex'), now - 1, created.caseId).run();
  const renewed = await call(now, 'renew', { ref: created.ref, attempt: attempt() });
  assert.equal(renewed.status, 201);
  const renewedBody = await renewed.json();
  const view = await (await call(now, 'patient', { ref: renewedBody.ref })).json();
  assert.equal(view.form.identity.fullName, 'Legacy Fictif');
  assert.equal(view.form.identity.firstName, 'Legacy');
  assert.equal(view.form.identity.lastName, 'Fictif');
  assert.equal(view.form.identity.pregnant, 'yes');
  assert.equal('dueDate' in view.form.identity, false);
  await clean();
});

test('local draft and saved contact never keep the RAMQ number or sex marker and expire after 7 days', async () => {
  const map = new Map();
  globalThis.localStorage = {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key),
  };
  const local = await import('../site/consultation-local.js');
  const now = Date.now();
  local.saveDraft({
    stage: 3, answers: { reason: 'Fictional' }, intent: 'prevention', noRamq: true, includeDob: true,
    identity: { firstName: 'Fictional', lastName: 'Patient', phone: '5145550199', ramq: 'ABCD95031500', sex: 'female', dateOfBirth: '1995-03-15' },
  }, now);
  const draft = local.readDraft(now + 1000);
  assert.equal(draft.stage, 3);
  assert.equal(draft.intent, 'prevention');
  assert.equal(draft.noRamq, true);
  assert.equal(draft.identity.ramq, undefined);
  assert.equal(draft.identity.sex, undefined);
  assert.equal(draft.identity.dateOfBirth, '1995-03-15');
  assert.equal(local.readDraft(now + 7 * 24 * 60 * 60_000 + 1), null);
  assert.equal(map.has(local.DRAFT_KEY), false);

  local.saveContact({ fullName: 'Fictional', phone: '5145550199', ramq: 'ABCD95031500', sex: 'female' }, now);
  assert.equal(local.readContact(), null);
  assert.equal(map.has(local.CONTACT_KEY), false);
  assert.equal(local.saveContact({ firstName: 'Fictional', phone: '5145550199' }), null);
  assert.equal(map.has(local.CONTACT_KEY), false);
  local.clearContact();
  assert.equal(local.readContact(), null);

  // A value left behind by the removed opt-in feature is deleted on the next read, not kept or parsed.
  map.set(local.CONTACT_KEY, JSON.stringify({ fullName: 'Stale Fictif', phone: '5145550199' }));
  assert.equal(map.has(local.CONTACT_KEY), true);
  assert.equal(local.readContact(), null);
  assert.equal(map.has(local.CONTACT_KEY), false);
  map.set(local.CONTACT_KEY, JSON.stringify({ fullName: 'Stale Fictif', phone: '5145550199' }));
  assert.equal(local.saveContact({ firstName: 'Fictional', phone: '5145550199' }), null);
  assert.equal(map.has(local.CONTACT_KEY), false);
});

function pregnantForm(dueDate) {
  const body = {
    attempt: randomBytes(32).toString('hex'), locale: 'fr', intent: null, storageConsent: true,
    identity: {
      firstName: 'Fictional', lastName: 'Patient', phone: '5145550199', ramq: 'ABCD95031500',
      sex: 'female', dateOfBirth: '1995-03-15', pregnant: 'yes',
    },
    answers: { reason: 'Fictional reason' },
  };
  if (dueDate !== undefined) body.identity.dueDate = dueDate;
  return body;
}

test('strict handoff normalization refuses a pregnant answer without a valid due date', () => {
  for (const dueDate of [undefined, '', 'invalid', '2027-02-30']) {
    assert.equal(normalizeHandoff(pregnantForm(dueDate)), null, `dueDate=${String(dueDate)}`);
  }
  const valid = normalizeHandoff(pregnantForm('2027-06-15'));
  assert.equal(valid.identity.pregnant, 'yes');
  assert.equal(valid.identity.dueDate, '2027-06-15');

  const notPregnant = pregnantForm('2027-06-15');
  notPregnant.identity.pregnant = 'no';
  assert.equal('dueDate' in normalizeHandoff(notPregnant).identity, false);
  const omitted = pregnantForm('2027-06-15');
  delete omitted.identity.pregnant;
  assert.equal('dueDate' in normalizeHandoff(omitted).identity, false);
});

test('legacy retention keeps a pregnant answer and drops a missing or invalid due date without inventing one', () => {
  for (const dueDate of [undefined, '', 'invalid', '2027-02-30']) {
    const kept = normalizeHandoff(pregnantForm(dueDate), { retainLegacy: true });
    assert.ok(kept, `retained dueDate=${String(dueDate)}`);
    assert.equal(kept.identity.pregnant, 'yes');
    assert.equal('dueDate' in kept.identity, false);
  }
  const valid = normalizeHandoff(pregnantForm('2027-06-15'), { retainLegacy: true });
  assert.equal(valid.identity.pregnant, 'yes');
  assert.equal(valid.identity.dueDate, '2027-06-15');
});

test('the live Worker rejects a pregnant answer without a valid due date and accepts a valid one', async () => {
  const missing = await send('requests', pregnantForm(), owner);
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).code, 'request-invalid');

  const invalid = await send('requests', pregnantForm('2027-02-30'), owner);
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).code, 'request-invalid');

  const accepted = await send('requests', pregnantForm('2027-06-15'), owner);
  assert.equal(accepted.status, 201);
  const created = await accepted.json();
  assert.ok(created.ref);
  await clean();
});
