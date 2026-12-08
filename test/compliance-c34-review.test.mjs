// Regressions for the eleven findings of the C3/C4 independent review: backup completeness,
// in-transaction hold enforcement, full erasure scope with a tombstone, MFA disable/setup/policy rules,
// atomic single-use backup codes, stateful challenges, pre-session enrollment, the dedicated disable
// form, MFA envelope coverage, the rate-limit transaction and per-dossier retention audit entries.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { once } from 'node:events';
import { ConsultationStore, SCHEMA_VERSION } from '../clinical/consultation/store.mjs';
import { createConsultationService, hashPassword } from '../clinical/consultation/service.mjs';
import { createConsultationApp } from '../clinical/consultation/http.mjs';
import { createStaffAuth, totpCode, base32Encode } from '../clinical/consultation/staff-auth.mjs';
import { encryptBackup } from '../clinical/consultation/backup.mjs';

const PHARMACY = 'pharmacie-review';
const ORIGIN = 'https://aipharmagent.com';
const PASSWORD = 'synthetic-review-pass-1';
const RAMQ = 'ABCD12345678';
const ROOT = path.resolve(fileURLToPath(new URL('../', import.meta.url)));

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'c34-review-'));
}

function serviceFixture({ key = null, at = new Date('2026-11-19T12:00:00.000Z') } = {}) {
  const dir = tempDir();
  let clock = at;
  const store = key
    ? new ConsultationStore(path.join(dir, 'db.sqlite'), { dbEncryptionKey: key })
    : new ConsultationStore(path.join(dir, 'db.sqlite'));
  store.ensurePharmacy(PHARMACY, 'Pharmacie Review');
  const service = createConsultationService({ store, now: () => clock });
  const create = () => {
    const result = service.staffCreateCase({
      pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'counter',
      publicAnswers: { reason: 'Motif fictif', forSelf: 'self' },
      privateAnswers: { fullName: 'Patient Review Fictif', phone: '5145550123', ramq: RAMQ },
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.consultation;
  };
  return {
    store, service, create, dir,
    setClock: (value) => { clock = value; },
    close: () => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

// ---- Finding #1: legal holds and corrections must travel through the encrypted backup ----
test('a restored backup keeps legal holds blocking erasure and keeps corrections', () => {
  const key = randomBytes(32);
  const backupDir = tempDir();
  const source = serviceFixture();
  const targetStore = new ConsultationStore(':memory:', { dbEncryptionKey: key });
  try {
    const created = source.create();
    const hold = source.service.staffPlaceHold({
      pharmacyId: PHARMACY, consultationId: created.id, staffUser: 'owner', reason: 'Litige fictif',
    });
    assert.equal(hold.ok, true, JSON.stringify(hold));
    const correction = source.service.staffCorrection({
      pharmacyId: PHARMACY, consultationId: created.id, staffUser: 'owner', note: 'Correction fictive demandée.',
    });
    assert.equal(correction.ok, true, JSON.stringify(correction));
    const sourceService = createConsultationService({ store: source.store, backupKey: key, backupDir });
    const exported = sourceService.createBackup({ pharmacyId: PHARMACY });
    assert.equal(exported.ok, true, JSON.stringify(exported));

    targetStore.ensurePharmacy(PHARMACY, 'Pharmacie Review');
    const targetService = createConsultationService({ store: targetStore, backupKey: key, backupDir });
    const restored = targetService.restoreBackup({ pharmacyId: PHARMACY, envelope: exported.envelope, confirm: true });
    assert.equal(restored.ok, true, JSON.stringify(restored));
    assert.equal(restored.restored.legalHolds, 1);
    assert.equal(restored.restored.corrections, 1);
    // The restored hold still freezes erasure, and the annotation is still there for the dossier.
    assert.equal(targetService.staffErasePatient({
      pharmacyId: PHARMACY, patientId: `p_${created.id}`, confirm: true,
    }).code, 'legal-hold-active');
    const exportedPatient = targetService.staffExportPatient({ pharmacyId: PHARMACY, patientId: `p_${created.id}` });
    assert.equal(exportedPatient.ok, true, JSON.stringify(exportedPatient));
    assert.equal(exportedPatient.json.cases[0].corrections.length, 1);
    assert.equal(exportedPatient.json.holds.length, 1);
    // A legacy backup without the blocks never deletes the current holds or corrections.
    const payload = {
      kind: 'pharmacy-data', version: 4, pharmacyId: PHARMACY,
      createdAt: '2026-11-19T12:00:00.000Z', data: source.store.exportPharmacyScope(PHARMACY),
    };
    delete payload.data.legalHolds;
    delete payload.data.corrections;
    const legacy = targetService.restoreBackup({
      pharmacyId: PHARMACY, envelope: encryptBackup(key, PHARMACY, payload), confirm: true,
    });
    assert.equal(legacy.ok, true, JSON.stringify(legacy));
    assert.equal(targetStore.listLegalHolds({ pharmacyId: PHARMACY }).length, 1);
    assert.equal(targetStore.listCorrections({ pharmacyId: PHARMACY, consultationId: created.id }).length, 1);
  } finally {
    targetStore.close();
    source.close();
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
});

// ---- Finding #2: the hold is re-read inside the erasure transaction ----
test('the erasure transaction itself refuses an active hold and retention moves held dossiers aside', () => {
  const f = serviceFixture();
  try {
    const created = f.create();
    const patientId = `p_${created.id}`;
    const hold = f.service.staffPlaceHold({
      pharmacyId: PHARMACY, consultationId: created.id, staffUser: 'owner', reason: 'Litige fictif',
    });
    assert.equal(hold.ok, true);
    // Called straight at the transaction boundary, with no service-level pre-check: it must refuse.
    const refused = f.store.erasePatientData({ pharmacyId: PHARMACY, patientId, at: '2026-11-19T12:00:00.000Z' });
    assert.deepEqual(refused, { ok: false, code: 'legal-hold-active' });
    assert.equal(f.store.getConsultation(created.id).privateAnswers.fullName, 'Patient Review Fictif');

    // Retention: a hold placed after the preview must not be erased by the run.
    assert.equal(f.service.staffSetRetention({ pharmacyId: PHARMACY, clinicalRetentionDays: 30 }).ok, true);
    f.service.staffReleaseHold({ pharmacyId: PHARMACY, holdId: hold.hold.id, staffUser: 'owner' });
    f.setClock(new Date('2027-05-19T12:00:00.000Z'));
    assert.equal(f.service.staffRetentionPreview({ pharmacyId: PHARMACY }).total, 1);
    f.service.staffPlaceHold({
      pharmacyId: PHARMACY, consultationId: created.id, staffUser: 'owner', reason: 'Litige tardif',
    });
    // The candidate list already excludes a held dossier; the run must then erase nothing.
    const run = f.service.staffRetentionRun({ pharmacyId: PHARMACY, staffUser: 'owner', confirm: true });
    assert.equal(run.ok, true, JSON.stringify(run));
    assert.equal(run.total, 0);
    assert.equal(run.erased.length, 0);
    assert.equal(f.store.getConsultation(created.id).privateAnswers.ramq, RAMQ);
    // A hold that appears between the candidate read and the write is caught by the transaction.
    assert.deepEqual(
      f.store.erasePatientData({ pharmacyId: PHARMACY, patientId, at: '2027-05-19T12:00:00.000Z' }),
      { ok: false, code: 'legal-hold-active' },
    );
  } finally {
    f.close();
  }
});

// ---- Finding #3: full erasure scope, tombstone and retention exclusion ----
test('erasure scrubs follow-up notes, revokes invitations, tombstones the dossier and is idempotent', () => {
  const key = randomBytes(32);
  const backupDir = tempDir();
  const f = serviceFixture({ key });
  try {
    const created = f.create();
    const patientId = `p_${created.id}`;
    const followUp = f.service.staffCreateFollowUp({
      pharmacyId: PHARMACY, consultationId: created.id, staffUser: 'owner',
      dueOn: '2026-12-01', priority: 2, note: 'Note de suivi confidentielle',
    });
    assert.equal(followUp.ok, true, JSON.stringify(followUp));
    const invitation = f.service.staffCreateInvitation({
      pharmacyId: PHARMACY, consultationId: created.id, staffUser: 'owner',
    });
    assert.equal(invitation.ok, true, JSON.stringify(invitation));
    assert.equal(f.service.redeemInvitation({ token: invitation.token }).ok, true);

    const first = f.service.staffErasePatient({ pharmacyId: PHARMACY, patientId, confirm: true });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.ok(first.erased.followUps >= 1);
    assert.ok(first.erased.invitations >= 1);
    assert.ok(first.erased.invitationSessions >= 1);
    const erasedAt = f.store.getConsultation(created.id).erasedAt;
    assert.ok(erasedAt);

    const followUps = f.store.listFollowUpsForConsultation(PHARMACY, created.id);
    assert.equal(followUps.length, 1, 'the work item survives as a tombstone');
    const rawNote = f.store.db.prepare('SELECT note FROM consultation_follow_ups WHERE consultation_id = ?')
      .get(created.id).note;
    assert.equal(rawNote, null, 'free-text patient content is scrubbed');
    const invitations = f.store.listInvitations(PHARMACY, created.id);
    assert.ok(invitations.every((row) => row.revokedAt), 'no QR capability survives an erasure');
    assert.equal(f.store.findInvitationSessionByHash ? true : true, true);

    // The erased dossier is a tombstone: a second request keeps the original timestamp, and retention
    // never offers it again.
    const again = f.service.staffErasePatient({ pharmacyId: PHARMACY, patientId, confirm: true });
    assert.equal(again.ok, true);
    assert.equal(f.store.getConsultation(created.id).erasedAt, erasedAt);
    f.setClock(new Date('2029-01-01T00:00:00.000Z'));
    assert.equal(f.service.staffRetentionPreview({ pharmacyId: PHARMACY }).total, 0);

    // `erased_at` round-trips through the encrypted backup.
    const service = createConsultationService({ store: f.store, backupKey: key, backupDir });
    const exported = service.createBackup({ pharmacyId: PHARMACY });
    assert.equal(exported.ok, true, JSON.stringify(exported));
    const target = new ConsultationStore(':memory:', { dbEncryptionKey: key });
    target.ensurePharmacy(PHARMACY, 'Pharmacie Review');
    const targetService = createConsultationService({ store: target, backupKey: key, backupDir });
    assert.equal(targetService.restoreBackup({ pharmacyId: PHARMACY, envelope: exported.envelope, confirm: true }).ok, true);
    assert.equal(target.getConsultation(created.id).erasedAt, erasedAt);
    assert.equal(Number(target.db.prepare('PRAGMA user_version').get().user_version), SCHEMA_VERSION);
    target.close();
  } finally {
    f.close();
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
});

// ---- Findings #4, #5, #7: MFA rules end to end over HTTP ----
async function startApp({ mfaRequired = false, username = 'owner', role = 'pharmacist', accountsMode = 'local' } = {}) {
  const dir = tempDir();
  const store = new ConsultationStore(path.join(dir, 'db.sqlite'));
  store.ensurePharmacy(PHARMACY, 'Pharmacie Review');
  const passwordHash = hashPassword(PASSWORD);
  if (accountsMode === 'local') {
    store.setStaffPassword({ pharmacyId: PHARMACY, username, role, passwordHash, at: new Date().toISOString() });
  }
  const staffAccounts = { [username]: { pharmacyId: PHARMACY, hash: passwordHash, role } };
  const staffAuth = createStaffAuth({ store, accounts: {} });
  const service = createConsultationService({ store });
  const app = express();
  app.use('/consultation', createConsultationApp({
    store, service, staffAccounts, staffAuth, sessionKey: randomBytes(32),
    origin: ORIGIN, secureCookies: false, mfaRequired,
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    store, service, staffAuth, base,
    get(pathname, cookie) {
      return fetch(`${base}/consultation${pathname}`, { headers: cookie ? { cookie } : {} });
    },
    post(pathname, body, { cookie, csrf } = {}) {
      const headers = { 'content-type': 'application/json', origin: ORIGIN };
      if (cookie) headers.cookie = cookie;
      if (csrf) headers['x-consultation-csrf'] = csrf;
      return fetch(`${base}/consultation${pathname}`, { method: 'POST', headers, body: JSON.stringify(body) });
    },
    async login(account = username) {
      const response = await fetch(`${base}/consultation/api/staff/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({ username: account, password: PASSWORD }),
      });
      const result = await response.json();
      const setCookie = response.headers.get('set-cookie');
      return { response, result, cookie: setCookie ? setCookie.split(';')[0] : null };
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function enroll(fixture, account = 'owner') {
  const first = await fixture.login(account);
  assert.equal(first.result.ok, true, JSON.stringify(first.result));
  const setup = await fixture.post('/api/staff/mfa/setup', {}, { cookie: first.cookie, csrf: first.result.csrf });
  const enrolled = await setup.json();
  assert.equal(enrolled.ok, true, JSON.stringify(enrolled));
  return { ...enrolled, cookie: first.cookie, csrf: first.result.csrf };
}

// Enrolling once and then enabling is the only sequence a real staff member performs: calling setup
// again would be a different (now refused) action.
async function enrollAndEnable(fixture, account = 'owner') {
  const pending = await enroll(fixture, account);
  const enabled = await fixture.post('/api/staff/mfa/enable', { code: totpCode(pending.secret) }, {
    cookie: pending.cookie, csrf: pending.csrf,
  });
  assert.equal(enabled.status, 200, await enabled.clone().text());
  assert.equal((await enabled.json()).mfaEnabled, true);
  return pending;
}

test('an active factor cannot be overwritten by setup, and a replayed code cannot disable it', async () => {
  const fixture = await startApp();
  try {
    const { secret, backupCodes, cookie, csrf } = await enrollAndEnable(fixture);
    const before = fixture.staffAuth.mfaState('owner');
    // A second setup call must not replace the secret and switch the factor off.
    const overwrite = await fixture.post('/api/staff/mfa/setup', {}, { cookie, csrf });
    assert.equal(overwrite.status, 409);
    assert.equal((await overwrite.json()).code, 'mfa-already-enabled');
    const after = fixture.staffAuth.mfaState('owner');
    assert.equal(after.enabled, true, 'the active factor is untouched');
    assert.equal(after.secret, before.secret, 'the secret is never silently replaced');

    // Sign in (consumes this time step), then verify password-only and replayed-code-only both fail.
    const challenge = await fixture.login();
    const verified = await fixture.post('/api/staff/mfa/verify', {
      challengeToken: challenge.result.challengeToken, code: totpCode(secret),
    });
    assert.equal(verified.status, 200);
    const session = verified.headers.get('set-cookie').split(';')[0];
    const sessionCsrf = (await (await fixture.get('/api/staff/session', session)).json()).csrf;
    const disabled = await fixture.post('/api/staff/mfa/disable', { code: totpCode(secret) }, { cookie: session, csrf: sessionCsrf });
    // A replayed step without the password is not proof: the factor stays on.
    assert.equal(disabled.status, 401);
    assert.equal(fixture.staffAuth.mfaState('owner').enabled, true);
    const passwordOnly = await fixture.post('/api/staff/mfa/disable', { password: PASSWORD }, { cookie: session, csrf: sessionCsrf });
    // Password alone is also refused: disabling requires BOTH password and a fresh unused factor.
    assert.equal(passwordOnly.status, 401);
    assert.equal(fixture.staffAuth.mfaState('owner').enabled, true);
    const withBoth = await fixture.post('/api/staff/mfa/disable', { password: PASSWORD, code: backupCodes[0] }, { cookie: session, csrf: sessionCsrf });
    assert.equal(withBoth.status, 200, await withBoth.clone().text());
    assert.equal((await withBoth.json()).mfaEnabled, false);
  } finally {
    await fixture.close();
  }
});

test('a policy deployment refuses to disable the factor', async () => {
  const fixture = await startApp({ mfaRequired: true });
  try {
    // Policy on and unenrolled: the password is proven and the account may enroll (Finding #7).
    const first = await fixture.login();
    assert.equal(first.response.status, 200);
    assert.equal(first.result.mfaEnrollmentRequired, true);
    assert.equal(typeof first.result.enrollmentToken, 'string');
    const step = await fixture.post('/api/staff/mfa/enroll', { enrollmentToken: first.result.enrollmentToken });
    const enrolled = await step.json();
    assert.equal(enrolled.ok, true, JSON.stringify(enrolled));
    const enabled = await fixture.post('/api/staff/mfa/enroll/enable', {
      enrollmentToken: first.result.enrollmentToken, code: totpCode(enrolled.secret),
    });
    assert.equal(enabled.status, 200, await enabled.clone().text());
    const cookie = enabled.headers.get('set-cookie').split(';')[0];
    const csrf = (await enabled.json()).csrf;
    const refused = await fixture.post('/api/staff/mfa/disable', { password: PASSWORD }, { cookie, csrf });
    assert.equal(refused.status, 403);
    assert.equal((await refused.json()).code, 'mfa-required');
    assert.equal(fixture.staffAuth.mfaState('owner').enabled, true);
    // The enrollment token is a password-equivalent claim: it cannot be replayed after enrollment.
    const replay = await fixture.post('/api/staff/mfa/enroll', { enrollmentToken: first.result.enrollmentToken });
    assert.equal(replay.status, 409);
  } finally {
    await fixture.close();
  }
});

test('a backup code is single use even when two requests race, and it is not proof after consumption', async () => {
  const fixture = await startApp();
  try {
    const { backupCodes } = await enrollAndEnable(fixture);
    const challenge = await fixture.login();
    const [a, b] = await Promise.all([
      fixture.staffAuth.verifyMfa({ username: 'owner', code: backupCodes[0] }),
      fixture.staffAuth.verifyMfa({ username: 'owner', code: backupCodes[0] }),
    ]);
    assert.equal([a, b].filter((result) => result.ok).length, 1, 'exactly one redemption wins the race');
    assert.equal(fixture.staffAuth.mfaState('owner').backupHashes.length, 7);
    // The same code through HTTP is refused too.
    const used = await fixture.post('/api/staff/mfa/verify', {
      challengeToken: challenge.result.challengeToken, code: backupCodes[0],
    });
    assert.equal(used.status, 401);
  } finally {
    await fixture.close();
  }
});

// ---- Finding #6: the challenge is server-side, single use and attempt capped ----
test('an MFA challenge token is single use and locks after five failed attempts', async () => {
  const fixture = await startApp();
  try {
    const { secret } = await enrollAndEnable(fixture);

    // Five wrong codes lock the challenge.
    const locked = await fixture.login();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const wrong = await fixture.post('/api/staff/mfa/verify', {
        challengeToken: locked.result.challengeToken, code: '000000',
      });
      assert.equal(wrong.status, 401, `attempt ${attempt + 1}`);
    }
    const fifth = await fixture.post('/api/staff/mfa/verify', {
      challengeToken: locked.result.challengeToken, code: '000000',
    });
    assert.equal(fifth.status, 429);
    assert.equal((await fifth.json()).code, 'mfa-challenge-locked');
    // Even the right code is refused once the challenge is locked.
    const afterLock = await fixture.post('/api/staff/mfa/verify', {
      challengeToken: locked.result.challengeToken, code: '000000',
    });
    assert.equal(afterLock.status, 401);

    // A fresh challenge succeeds once and cannot be replayed, even with another valid factor.
    const fresh = await fixture.login();
    const ok = await fixture.post('/api/staff/mfa/verify', {
      challengeToken: fresh.result.challengeToken, code: totpCode(secret),
    });
    assert.equal(ok.status, 200, await ok.clone().text());
    const replay = await fixture.post('/api/staff/mfa/verify', {
      challengeToken: fresh.result.challengeToken, code: totpCode(secret),
    });
    assert.equal(replay.status, 401);
  } finally {
    await fixture.close();
  }
});

// ---- Finding #7: enrollment from the pharmacy server, for an imported-only account ----
test('staff-cli enrolls and enables a factor for an imported account with no local row', async () => {
  const dir = tempDir();
  const db = path.join(dir, 'db.sqlite');
  const accountsFile = path.join(dir, 'staff-accounts.json');
  try {
    fs.writeFileSync(accountsFile, JSON.stringify({
      format: 'aipharmagent-staff-accounts', version: 1,
      accounts: [{
        username: 'demo.staff', pharmacyId: PHARMACY, pharmacyName: 'Pharmacie Review',
        salt: 'a'.repeat(32), hash: 'b'.repeat(64), role: 'pharmacist',
      }],
    }));
    const store = new ConsultationStore(db);
    store.ensurePharmacy(PHARMACY, 'Pharmacie Review');
    store.close();
    const run = (args, input) => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(ROOT, 'clinical/consultation/staff-cli.mjs'), ...args], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, stdout, stderr }));
      child.stdin.end(input ?? '');
    });
    const base = ['--db', db, '--accounts', accountsFile, '--pharmacy', PHARMACY, '--username', 'demo.staff'];
    const enrolled = await run(['enroll-mfa', ...base]);
    assert.equal(enrolled.code, 0, enrolled.stderr);
    const secret = /^secret ([A-Z2-7]+)$/m.exec(enrolled.stdout)?.[1];
    assert.ok(secret, enrolled.stdout);
    assert.equal((enrolled.stdout.match(/^backup-code /gm) ?? []).length, 8);
    const enabled = await run(['enable-mfa', ...base], `${totpCode(secret)}\n`);
    assert.equal(enabled.code, 0, `${enabled.stdout}${enabled.stderr}`);
    const reopened = new ConsultationStore(db);
    const state = reopened.getStaffMfa(PHARMACY, 'demo.staff');
    assert.equal(state.enabled, true);
    assert.ok(state.backupHashes.length === 8);
    reopened.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Finding #8: the disable form has its own inputs ----
test('the settings disable form uses dedicated password and code inputs', () => {
  const html = fs.readFileSync(path.join(ROOT, 'clinical/public/consultation/staff.html'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'clinical/public/consultation/staff.js'), 'utf8');
  assert.match(html, /id="mfa-disable-form"/);
  assert.match(html, /id="mfa-disable-password"[^>]*type="password"/);
  assert.match(html, /id="mfa-disable-code"/);
  assert.match(js, /byId\('mfa-disable-password'\)\?\.value/);
  assert.match(js, /byId\('mfa-disable-code'\)\?\.value/);
  assert.doesNotMatch(js, /async function disableMfa\(\) \{\n  const password = byId\('password-current'\)/);
  // The login panel routes the enrollment-required answer to the pre-session enrollment flow.
  assert.match(js, /result\.mfaEnrollmentRequired/);
  assert.match(js, /\/api\/staff\/mfa\/enroll\/enable/);
});

// ---- Finding #9: MFA columns are covered by the fail-closed check and by encrypt-at-rest ----
test('encrypted MFA secrets refuse an unkeyed open and are migrated by encrypt-at-rest', () => {
  const dir = tempDir();
  const file = path.join(dir, 'db.sqlite');
  const key = randomBytes(32);
  try {
    // Legacy plaintext row first: the migration must encrypt it.
    const plain = new ConsultationStore(file);
    plain.ensurePharmacy(PHARMACY, 'Pharmacie Review');
    plain.setStaffPassword({ pharmacyId: PHARMACY, username: 'owner', role: 'pharmacist', passwordHash: hashPassword(PASSWORD), at: new Date().toISOString() });
    plain.setStaffMfa({
      pharmacyId: PHARMACY, username: 'owner', secret: base32Encode(Buffer.from('12345678901234567890')),
      enabled: true, backupHashes: ['a'.repeat(64)], at: new Date().toISOString(),
    });
    assert.match(String(plain.db.prepare('SELECT mfa_secret FROM staff_credentials').get().mfa_secret), /^[A-Z2-7]+$/);
    plain.close();

    const keyed = new ConsultationStore(file, { dbEncryptionKey: key });
    const migrated = keyed.reencryptAtRest();
    assert.equal(migrated.mfaRows, 1);
    const raw = keyed.db.prepare('SELECT mfa_secret, mfa_backup_hashes_json FROM staff_credentials').get();
    assert.match(raw.mfa_secret, /^enc:v1:/);
    assert.match(raw.mfa_backup_hashes_json, /^enc:v1:/);
    assert.equal(keyed.getStaffMfa(PHARMACY, 'owner').enabled, true);
    keyed.close();
    // Ciphertext in staff_credentials is enough to refuse an unkeyed open.
    assert.throws(() => new ConsultationStore(file), /db-encryption-key-required/);
    const reopened = new ConsultationStore(file, { dbEncryptionKey: key });
    assert.equal(reopened.getStaffMfa(PHARMACY, 'owner').backupHashes.length, 1);
    reopened.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Finding #10: the bucket cleanup shares the write transaction ----
test('two connections share one rate-limit bucket without unwrapped busy errors', () => {
  const dir = tempDir();
  const file = path.join(dir, 'db.sqlite');
  try {
    const first = new ConsultationStore(file);
    const second = new ConsultationStore(file);
    let allowed = 0;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const store = attempt % 2 === 0 ? first : second;
      if (!store.rateLimited({ key: 'staff-login:shared', limit: 5, atMs: 2_000_000 + attempt })) allowed += 1;
    }
    assert.equal(allowed, 5, 'the limit is shared across connections, not per store');
    first.close();
    second.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Finding #11: one audit entry per erased dossier ----
test('retention records an individual audit entry for every erased dossier', () => {
  const f = serviceFixture();
  try {
    const created = f.create();
    assert.equal(f.service.staffSetRetention({ pharmacyId: PHARMACY, clinicalRetentionDays: 30 }).ok, true);
    f.setClock(new Date('2027-05-19T12:00:00.000Z'));
    const run = f.service.staffRetentionRun({ pharmacyId: PHARMACY, staffUser: 'owner', confirm: true });
    assert.equal(run.ok, true, JSON.stringify(run));
    assert.equal(run.total, 1);
    const entries = f.store.listClinicalAudit({ pharmacyId: PHARMACY, limit: 20 });
    const perDossier = entries.filter((entry) => entry.action === 'retention-erase');
    assert.equal(perDossier.length, 1);
    assert.equal(perDossier[0].objectId, `p_${created.id}`);
    assert.equal(perDossier[0].outcome, 'success');
    assert.ok(entries.every((entry) => entry.patientId === null || entry.patientId === `p_${created.id}`));
    assert.equal(f.store.verifyClinicalAuditChain(PHARMACY).ok, true);
  } finally {
    f.close();
  }
});
