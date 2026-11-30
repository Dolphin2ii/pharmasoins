import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { sha256 } from '../cloudflare/worker/util.mjs';
import { consultationWorker, fixtureOtp, origin, prefix } from './helpers/consultation-handoff.mjs';

let runner;
const SECRET = 'a'.repeat(64);
const request = (action, body, cookie) => new Request(origin + (action.startsWith('/relay/v1/') ? action : prefix + action), {
  method: body ? 'POST' : 'GET',
  headers: { ...(body && { origin, 'content-type': 'application/json' }), ...(cookie && { cookie }) },
  body: body && JSON.stringify(body),
});
const send = (action, body, cookie) => runner.proxy(request(action, body, cookie));
const cookieFrom = (response) => response.headers.get('set-cookie')?.split(';')[0];
let owner;
let staff;

before(async () => {
  runner = await consultationWorker();
  await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' });
  owner = cookieFrom(await send('session', {}));
});

after(async () => { await runner?.mf.dispose(); });

function profile(overrides = {}) {
  return {
    phone: '5145550100', flow: 'signup', channel: 'voice',
    branch: { name: 'Pharmacie Fictive Nord', street: '100 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A1' },
    email: 'fictional@example.invalid', fax: '', password: 'fictional-pass-2026', applicantName: 'Fictional Applicant',
    authority: true, termsVersion: '2026-11-20-draft-1', ...overrides,
  };
}

async function signup(overrides = {}) {
  const phone = overrides.phone ?? '5145550100';
  const response = await send('pharmacy-start', profile({
    email: `fixture-${String(phone).replace(/\D/g, '')}@example.invalid`, ...overrides,
  }));
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  return response.json();
}

async function verify(challenge, code) {
  return send('pharmacy-verify', {
    challenge, code: code ?? await fixtureOtp(SECRET, challenge), authorized: true,
  });
}

const clearChallenge = (phone) => runner.db.prepare('DELETE FROM consultation_phone_challenges WHERE phone = ?').bind(phone).run();

function patientForm() {
  return {
    attempt: randomBytes(32).toString('hex'), locale: 'fr', intent: 'prevention', storageConsent: true, shareConsent: true,
    identity: { fullName: 'Fictional Secret Name', phone: '5145550199', ramq: 'ABCD95031500', dateOfBirth: '1995-03-15' },
    answers: { reason: 'Fictional free text with Fictional Secret Name and ABCD95031500', course: 'sudden', intensity: 7 },
  };
}

test('migration 0007 upgrades a populated 0006 database and preserves existing sessions', async () => {
  const upgraded = await consultationWorker({
    async beforeMigration(file, db) {
      if (file !== '0007_consultation_s5a.sql') return;
      await db.batch([
        db.prepare("INSERT INTO consultation_pharmacies (id, phone, address, created_at, eligible) VALUES ('fx-qc-founder', '5141111111', 'Montréal, QC', ?, 1)")
          .bind(Date.now()),
        db.prepare("INSERT INTO consultation_staff_sessions (token_hash, pharmacy_id, expires_at) VALUES (?, 'fx-qc-founder', ?)")
          .bind('a'.repeat(64), Date.now() + 60_000),
      ]);
    },
  });
  try {
    const pharmacy = await upgraded.db.prepare("SELECT verification_status, phone_control FROM consultation_pharmacies WHERE id = 'fx-qc-founder'").first();
    assert.equal(pharmacy.verification_status, 'verified');
    assert.equal(pharmacy.phone_control, 'unverified');
    const session = await upgraded.db.prepare('SELECT last_seen_at, created_at FROM consultation_staff_sessions').first();
    assert.ok(session.last_seen_at > Date.now());
    assert.ok(session.created_at < session.last_seen_at);
  } finally {
    await upgraded.mf.dispose();
  }
});

test('registration stores a pending profile, verifies the fixture OTP and never returns the code', async () => {
  const started = await signup();
  assert.ok(started.challenge);
  assert.equal('code' in started, false);
  assert.equal(started.branch.name, 'Pharmacie Fictive Nord');
  const pending = await runner.db.prepare("SELECT eligible, verification_status, password_hash, password_salt FROM consultation_pharmacies WHERE phone = '5145550100'").first();
  assert.equal(pending.eligible, 0);
  assert.equal(pending.verification_status, 'pending');
  assert.notEqual(pending.password_hash, 'fictional-pass-2026');
  assert.ok(pending.password_hash && pending.password_salt);
  const verified = await verify(started.challenge);
  assert.equal(verified.status, 200);
  staff = cookieFrom(verified);
  const terms = await (await send('pharmacy-terms', null, staff)).json();
  assert.equal((await send('pharmacy-settings', { callbacks: false, accept: terms.hash }, staff)).status, 200);
  const self = await (await send('pharmacy-self', null, staff)).json();
  assert.equal(self.ok, true);
  assert.equal(self.pharmacy.verificationStatus, 'verified');
  const activated = await runner.db.prepare("SELECT eligible, verification_status, phone_verified_at FROM consultation_pharmacies WHERE phone = '5145550100'").first();
  assert.equal(activated.eligible, 1);
  assert.equal(activated.verification_status, 'verified');
  assert.ok(activated.phone_verified_at > 0);
});

test('wrong branch, invalid password, sign-in lockout and good sign-in are deterministic', async () => {
  const manual = await send('pharmacy-start', profile({ phone: '5145550100', branch: { name: 'Wrong', street: '999 Wrong', city: 'Laval', province: 'QC', postalCode: 'H7A 1A1' } }));
  assert.equal(manual.status, 422);
  assert.equal((await manual.json()).code, 'manual-review');

  const started = await signup({
    phone: '5145550102',
    branch: { name: 'Pharmacie Fictive Sud', street: '200 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A2' },
  });
  assert.equal((await send('pharmacy-verify', { challenge: started.challenge, code: '000000', authorized: true })).status, 403);
  for (let index = 0; index < 5; index += 1) {
    assert.equal((await send('pharmacy-signin', { phone: '5145550100', password: 'wrong-password' })).status, 401);
  }
  assert.equal((await send('pharmacy-signin', { phone: '5145550100', password: 'wrong-password' })).status, 429);
  await runner.db.prepare("DELETE FROM consultation_signin_attempts WHERE pharmacy_id = 'fx-qc-nord'").run();
  const signedIn = await send('pharmacy-signin', { phone: '5145550100', password: 'fictional-pass-2026' });
  assert.equal(signedIn.status, 200);
  const body = await signedIn.json();
  assert.equal('password_hash' in body.pharmacy, false);
  assert.equal('password_salt' in body.pharmacy, false);
  assert.equal('eligible' in body.pharmacy, false);
});

test('preview grants are hashed, single-use, allowlisted and close on claim', async () => {
  const created = await send('requests', patientForm(), owner);
  assert.equal(created.status, 201);
  const { ref } = await created.json();
  const enabled = await send('preview-enable', { ref, consent: true }, owner);
  assert.equal(enabled.status, 200);
  const grant = await enabled.json();
  assert.match(grant.previewUrl, /#r=[a-f0-9]{64}&p=[a-f0-9]{64}$/);
  assert.equal(grant.previewMatrix.length, 57);
  const stored = await runner.db.prepare('SELECT token_hash FROM consultation_preview_grants').first();
  assert.notEqual(stored.token_hash, grant.previewUrl.split('&p=')[1]);
  const token = grant.previewUrl.split('&p=')[1];
  const preview = await send('/relay/v1/preview', { previewToken: token });
  assert.equal(preview.status, 200);
  const body = await preview.json();
  assert.deepEqual(Object.keys(body.preview).sort(), ['category', 'categoryLabel', 'course', 'courseLabel', 'intensity']);
  assert.equal(body.preview.intensity, 7);
  const serialized = JSON.stringify(body);
  assert.ok(!serialized.includes('Fictional Secret Name'));
  assert.ok(!serialized.includes('ABCD95031500'));
  assert.ok(!serialized.includes('reason'));
  assert.equal((await send('/relay/v1/preview', { previewToken: token })).status, 404);

  const again = await send('preview-enable', { ref, consent: true }, owner);
  const againToken = (await again.json()).previewUrl.split('&p=')[1];
  const claimed = await send('pharmacy-claim', { ref, confirm: true }, staff);
  assert.equal(claimed.status, 200);
  assert.equal((await send('/relay/v1/preview', { previewToken: againToken })).status, 404);
});

test('preview-enable requires consent and rejects unknown keys', async () => {
  const created = await send('requests', patientForm(), owner);
  const { ref } = await created.json();
  assert.equal((await send('preview-enable', { ref }, owner)).status, 400);
  assert.equal((await send('preview-enable', { ref, consent: false }, owner)).status, 400);
  assert.equal((await send('preview-enable', { ref, consent: true, extra: 1 }, owner)).status, 400);
  assert.equal((await send('preview-enable', { ref, consent: true }, owner)).status, 200);
});

test('the handoff preview path cannot fall through to revoke', async () => {
  const created = await send('requests', patientForm(), owner);
  const { ref } = await created.json();
  assert.equal((await send('preview', { ref }, owner)).status, 404);
  assert.equal((await send('patient', { ref }, owner)).status, 200, 'the request is still readable, not revoked');
});

test('preview-close and expiry close access; another owner cannot enable', async () => {
  const created = await send('requests', patientForm(), owner);
  const { ref } = await created.json();
  const enabled = await (await send('preview-enable', { ref, consent: true }, owner)).json();
  const token = enabled.previewUrl.split('&p=')[1];
  assert.equal((await send('preview-close', { ref }, owner)).status, 200);
  assert.equal((await send('/relay/v1/preview', { previewToken: token })).status, 404);
  assert.equal((await send('preview-enable', { ref, consent: true }, cookieFrom(await send('session', {})))).status, 409);
  await runner.db.prepare('UPDATE consultation_preview_grants SET expires_at = ?').bind(Date.now() - 1).run();
  const other = await send('requests', patientForm(), owner);
  const otherRef = (await other.json()).ref;
  const expiredToken = (await (await send('preview-enable', { ref: otherRef, consent: true }, owner)).json()).previewUrl.split('&p=')[1];
  await runner.db.prepare('UPDATE consultation_preview_grants SET expires_at = ? WHERE expires_at > ?').bind(Date.now() - 1, Date.now()).run();
  assert.equal((await send('/relay/v1/preview', { previewToken: expiredToken })).status, 404);
});

test('SMS fixture, OTP attempt cap and expiry fail closed', async () => {
  const sms = await signup({
    phone: '5145550109', channel: 'sms',
    branch: { name: 'Pharmacie Fictive SMS', street: '375 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A4' },
  });
  assert.equal(sms.channel, 'sms');
  for (let index = 0; index < 5; index += 1) {
    assert.equal((await send('pharmacy-verify', { challenge: sms.challenge, code: '000000', authorized: true })).status, 403);
  }
  assert.equal((await verify(sms.challenge)).status, 403);

  const voice = await signup({
    phone: '5145550103',
    branch: { name: 'Pharmacie Fictive Voix', street: '350 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A3' },
  });
  await runner.db.prepare('UPDATE consultation_phone_challenges SET expires_at = ? WHERE challenge_hash = ?')
    .bind(1, await sha256(voice.challenge)).run();
  assert.equal((await verify(voice.challenge)).status, 403);
});

test('runtime demo phone follows the full fixture OTP flow only with the local env value', async () => {
  await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures', LOCAL_PREVIEW_DEMO_PHONES: '5145550199' });
  const started = await signup({
    phone: '5145550199',
    branch: { name: 'Pharmacie Démo', street: '42 Rue Démo', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A1' },
    applicantName: 'Demo Applicant', email: 'demo@example.invalid',
  });
  assert.ok(started.challenge);
  assert.equal('code' in started, false);
  assert.equal((await verify(started.challenge)).status, 200);
});

test('SMS requests fall back to voice for lines that are not SMS-capable', async () => {
  await clearChallenge('5145550103');
  const voiceOnly = await signup({
    phone: '5145550103', channel: 'sms',
    branch: { name: 'Pharmacie Fictive Voix', street: '350 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A3' },
  });
  assert.equal(voiceOnly.channel, 'voice');
  await clearChallenge('5145550102');
  const location = await signup({
    phone: '5145550102', channel: 'sms',
    branch: { name: 'Pharmacie Fictive Sud', street: '200 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A2' },
  });
  assert.equal(location.channel, 'voice');
});

test('a password over 128 characters is rejected as too long', async () => {
  const response = await send('pharmacy-start', profile({ password: 'x'.repeat(129) }));
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, 'password-too-long');
});

test('a duplicate pharmacy email is refused without replacing the first account', async () => {
  await clearChallenge('5145550103');
  await signup({
    phone: '5145550103',
    branch: { name: 'Pharmacie Fictive Voix', street: '350 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A3' },
    email: 'shared-address@example.invalid',
  });
  const duplicate = await send('pharmacy-start', profile({
    phone: '5145550109', email: 'shared-address@example.invalid',
    branch: { name: 'Pharmacie Fictive SMS', street: '375 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A4' },
  }));
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json()).code, 'email-in-use');
});
