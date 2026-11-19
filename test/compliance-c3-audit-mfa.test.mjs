// C3: tamper-evident clinical access audit, staff TOTP second factor and persistent rate limiting.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import express from 'express';
import { once } from 'node:events';
import { ConsultationStore, AUDIT_GENESIS, verifyClinicalAuditRows } from '../clinical/consultation/store.mjs';
import { createConsultationService, hashPassword } from '../clinical/consultation/service.mjs';
import { createConsultationApp } from '../clinical/consultation/http.mjs';
import { createStaffAuth, base32Encode, totpCode, hashBackupCode } from '../clinical/consultation/staff-auth.mjs';
import { encryptBackup } from '../clinical/consultation/backup.mjs';

const PHARMACY = 'pharmacie-c3';
const ORIGIN = 'https://aipharmagent.com';
const PASSWORD = 'synthetic-c3-pass-1';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'c3-audit-'));
}

async function startApp({ mfaRequired = false, username = 'owner', role = 'pharmacist' } = {}) {
  const dir = tempDir();
  const store = new ConsultationStore(path.join(dir, 'db.sqlite'));
  store.ensurePharmacy(PHARMACY, 'Pharmacie C3');
  const passwordHash = hashPassword(PASSWORD);
  store.setStaffPassword({ pharmacyId: PHARMACY, username, role, passwordHash, at: new Date().toISOString() });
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
  const fixture = {
    store, service, staffAuth, base,
    async get(pathname, cookie) {
      return fetch(`${base}/consultation${pathname}`, { headers: cookie ? { cookie } : {} });
    },
    async post(pathname, body, { cookie, csrf } = {}) {
      const headers = { 'content-type': 'application/json', origin: ORIGIN };
      if (cookie) headers.cookie = cookie;
      if (csrf) headers['x-consultation-csrf'] = csrf;
      return fetch(`${base}/consultation${pathname}`, { method: 'POST', headers, body: JSON.stringify(body) });
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
  return fixture;
}

async function login(fixture, username = 'owner') {
  const response = await fixture.post('/api/staff/login', { username, password: PASSWORD });
  const result = await response.json();
  const setCookie = response.headers.get('set-cookie');
  return { response, result, cookie: setCookie ? setCookie.split(';')[0] : null };
}

test('RFC 6238 TOTP matches the published vectors and enrollment stays pending until proven', async () => {
  const secretVector = base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(totpCode(secretVector, { step: 1 }), '287082');
  assert.equal(totpCode(secretVector, { step: 37037036 }), '081804');
  const fixture = await startApp();
  try {
    const { result, cookie } = await login(fixture);
    assert.equal(result.mfaRequired, undefined);
    assert.equal(result.mfaEnabled, false);
    const setup = await fixture.post('/api/staff/mfa/setup', {}, { cookie, csrf: result.csrf });
    const enrolled = await setup.json();
    assert.equal(enrolled.ok, true, JSON.stringify(enrolled));
    assert.match(enrolled.secret, /^[A-Z2-7]{32}$/);
    assert.equal(enrolled.backupCodes.length, 8);
    assert.match(enrolled.otpauth, /^otpauth:\/\/totp\//);
    assert.match(enrolled.qrSvg, /^data:image\/svg\+xml;base64,/);
    const stored = fixture.staffAuth.mfaState('owner');
    assert.equal(stored.enabled, false, 'a pending enrollment is not enforced yet');
    assert.deepEqual(stored.backupHashes, enrolled.backupCodes.map(hashBackupCode));
  } finally {
    await fixture.close();
  }
});

test('an enrolled account requires the second factor before any staff session cookie is issued', async () => {
  const fixture = await startApp();
  try {
    const first = await login(fixture);
    const setup = await fixture.post('/api/staff/mfa/setup', {}, { cookie: first.cookie, csrf: first.result.csrf });
    const { secret } = await setup.json();
    const enabled = await fixture.post('/api/staff/mfa/enable', { code: totpCode(secret) }, {
      cookie: first.cookie, csrf: first.result.csrf,
    });
    assert.equal((await enabled.json()).mfaEnabled, true);

    // The password alone now yields a short-lived challenge, not a staff session cookie.
    const challenge = await login(fixture);
    assert.equal(challenge.response.status, 200);
    assert.equal(challenge.result.mfaRequired, true);
    assert.equal(typeof challenge.result.challengeToken, 'string');
    assert.equal(challenge.cookie, null, 'no staff session cookie before the second factor');
    const unauth = await fixture.get('/api/staff/session', `consultation_staff=${challenge.result.challengeToken}`);
    assert.equal(unauth.status, 401, 'the challenge is not a staff session token');

    const wrong = await fixture.post('/api/staff/mfa/verify', {
      challengeToken: challenge.result.challengeToken, code: '000000',
    });
    assert.equal(wrong.status, 401);
    const ok = await fixture.post('/api/staff/mfa/verify', {
      challengeToken: challenge.result.challengeToken, code: totpCode(secret),
    });
    assert.equal(ok.status, 200, await ok.clone().text());
    const session = ok.headers.get('set-cookie').split(';')[0];
    const info = await (await fixture.get('/api/staff/session', session)).json();
    assert.equal(info.mfaEnabled, true);
  } finally {
    await fixture.close();
  }
});

test('a backup code works once and the policy flag refuses an unenrolled account', async () => {
  const fixture = await startApp();
  try {
    const first = await login(fixture);
    const setup = await fixture.post('/api/staff/mfa/setup', {}, { cookie: first.cookie, csrf: first.result.csrf });
    const { secret, backupCodes } = await setup.json();
    await fixture.post('/api/staff/mfa/enable', { code: totpCode(secret) }, {
      cookie: first.cookie, csrf: first.result.csrf,
    });
    const challenge = await login(fixture);
    const used = await fixture.post('/api/staff/mfa/verify', {
      challengeToken: challenge.result.challengeToken, code: backupCodes[0],
    });
    assert.equal(used.status, 200, await used.clone().text());
    assert.equal((await used.json()).method, 'backup-code');
    const replay = await login(fixture);
    const again = await fixture.post('/api/staff/mfa/verify', {
      challengeToken: replay.result.challengeToken, code: backupCodes[0],
    });
    assert.equal(again.status, 401, 'a consumed backup code is refused');
  } finally {
    await fixture.close();
  }

  const policy = await startApp({ mfaRequired: true, username: 'tech', role: 'technician' });
  try {
    // Policy on and no factor: the proven password yields a bounded enrollment claim, never a session
    // and never a permanent lockout.
    const response = await policy.post('/api/staff/login', { username: 'tech', password: PASSWORD });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.mfaEnrollmentRequired, true);
    assert.equal(typeof body.enrollmentToken, 'string');
    assert.equal(body.challengeToken, undefined);
    assert.equal(response.headers.get('set-cookie'), null);
  } finally {
    await policy.close();
  }
});

test('staff reads and mutations are chained, and tampering or deletion is detected', async () => {
  const fixture = await startApp();
  try {
    const { result, cookie } = await login(fixture);
    const created = await fixture.post('/api/staff/cases', { locale: 'fr' }, { cookie, csrf: result.csrf });
    const caseBody = await created.json();
    assert.equal(caseBody.ok, true, JSON.stringify(caseBody));
    const id = caseBody.consultation.id;
    assert.equal((await fixture.get(`/api/staff/consultations/${id}`, cookie)).status, 200);
    assert.equal((await fixture.get('/api/staff/patients', cookie)).status, 200);
    assert.equal((await fixture.get('/api/staff/patients/nope', cookie)).status, 404);
    assert.equal((await fixture.get('/api/staff/consultations/x', 'consultation_staff=bogus.signature')).status, 401);

    const audit = await (await fixture.get('/api/staff/clinical-audit', cookie)).json();
    assert.equal(audit.ok, true);
    assert.equal(audit.chainValid, true, JSON.stringify(audit.entries));
    const actions = audit.entries.map((entry) => entry.action);
    assert.ok(actions.includes('case-create'), actions.join(','));
    assert.ok(actions.includes('case-read'));
    assert.ok(actions.includes('patient-list'));
    assert.ok(actions.includes('patient-dossier'));
    assert.equal(audit.total, audit.entries.length);

    const ordered = [...audit.entries].reverse();
    assert.equal(ordered[0].prevHash, AUDIT_GENESIS);
    assert.equal(verifyClinicalAuditRows(ordered).ok, true);

    // Editing one stored field breaks that entry and every later hash.
    fixture.store.db.prepare('UPDATE clinical_access_audit SET actor = ? WHERE seq = ?').run('intruder', ordered[0].seq);
    assert.equal(fixture.store.verifyClinicalAuditChain(PHARMACY).ok, false);
    fixture.store.db.prepare('UPDATE clinical_access_audit SET actor = ? WHERE seq = ?').run('owner', ordered[0].seq);
    assert.equal(fixture.store.verifyClinicalAuditChain(PHARMACY).ok, true);
    // Deleting an entry leaves the next entry's carried previous hash unmatched.
    fixture.store.db.prepare('DELETE FROM clinical_access_audit WHERE seq = ?').run(ordered[1].seq);
    const broken = fixture.store.verifyClinicalAuditChain(PHARMACY);
    assert.equal(broken.ok, false);
    assert.equal(typeof broken.brokenAt, 'number');
  } finally {
    await fixture.close();
  }
});

test('access denials are recorded when a signed staff cookie no longer resolves', async () => {
  const fixture = await startApp();
  try {
    const { cookie } = await login(fixture);
    // Disabling the account leaves a valid signature that no longer resolves to an active session.
    fixture.store.setStaffDisabled({ pharmacyId: PHARMACY, username: 'owner', disabled: true, at: new Date().toISOString() });
    const denied = await fixture.get('/api/staff/consultations/x', cookie);
    assert.equal(denied.status, 401);
    assert.equal(fixture.store.verifyClinicalAuditChain(PHARMACY).ok, true);
    const entries = fixture.store.listClinicalAudit({ pharmacyId: PHARMACY, limit: 10 });
    assert.ok(entries.some((entry) => entry.action === 'access-denied' && entry.outcome === 'denied:401'));
  } finally {
    await fixture.close();
  }
});

test('rate-limit buckets survive a store reopen', () => {
  const dir = tempDir();
  const file = path.join(dir, 'db.sqlite');
  try {
    const first = new ConsultationStore(file);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      assert.equal(first.rateLimited({ key: 'staff-login:127.0.0.1', limit: 3, atMs: 1_000_000 }), false);
    }
    assert.equal(first.rateLimited({ key: 'staff-login:127.0.0.1', limit: 3, atMs: 1_000_001 }), true);
    first.close();
    // A restart must not clear a brute-force window.
    const second = new ConsultationStore(file);
    assert.equal(second.rateLimited({ key: 'staff-login:127.0.0.1', limit: 3, atMs: 1_000_002 }), true);
    // The fixed window expires and the bucket is pruned.
    assert.equal(second.rateLimited({ key: 'staff-login:127.0.0.1', limit: 3, atMs: 1_061_000 }), false);
    second.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('backup export carries the audit chain and a restore keeps it verifiable', () => {
  const backupDir = tempDir();
  const key = randomBytes(32);
  try {
    const store = new ConsultationStore(':memory:');
    store.ensurePharmacy(PHARMACY, 'Pharmacie C3');
    const service = createConsultationService({ store, backupKey: key, backupDir });
    store.insertClinicalAudit({
      id: randomBytes(8).toString('hex'), at: '2026-11-19T10:00:00.000Z', pharmacyId: PHARMACY,
      actor: 'owner', actorRole: 'pharmacist', action: 'case-read', objectType: 'consultation',
      objectId: 'x', outcome: 'success',
    });
    const exported = service.createBackup({ pharmacyId: PHARMACY });
    assert.equal(exported.ok, true, JSON.stringify(exported));

    const target = new ConsultationStore(':memory:');
    target.ensurePharmacy(PHARMACY, 'Pharmacie C3');
    const targetService = createConsultationService({ store: target, backupKey: key, backupDir });
    const restored = targetService.restoreBackup({ pharmacyId: PHARMACY, envelope: exported.envelope, confirm: true });
    assert.equal(restored.ok, true, JSON.stringify(restored));
    assert.equal(restored.restored.clinicalAudit, 1);
    assert.equal(target.verifyClinicalAuditChain(PHARMACY).ok, true);

    // An older backup without the block leaves the current local log untouched.
    const payload = {
      kind: 'pharmacy-data', version: 4, pharmacyId: PHARMACY,
      createdAt: '2026-11-19T10:00:00.000Z', data: store.exportPharmacyScope(PHARMACY),
    };
    delete payload.data.clinicalAudit;
    const legacy = targetService.restoreBackup({
      pharmacyId: PHARMACY, envelope: encryptBackup(key, PHARMACY, payload), confirm: true,
    });
    assert.equal(legacy.ok, true, JSON.stringify(legacy));
    assert.equal(target.countClinicalAudit(PHARMACY), 1, 'a missing block is never destructive');
    store.close();
    target.close();
  } finally {
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
});
