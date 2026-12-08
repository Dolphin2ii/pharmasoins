// Local staff authentication authority: password reset by a pharmacist, account disable, session
// epochs and the owner recovery procedure. Synthetic accounts and HTTP only; no central service.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { randomBytes, scryptSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { createConsultationApp } from '../clinical/consultation/http.mjs';
import { STAFF_FILE_FORMAT, STAFF_FILE_VERSION, loadStaffAccounts } from '../clinical/consultation/staff-accounts.mjs';
import { createStaffAuth, STAFF_RESET_TTL_MS } from '../clinical/consultation/staff-auth.mjs';

const PASSWORD = 'synthetic-local-pass';
const PHARMACY = 'pharmacie-locale';
const OTHER = 'pharmacie-voisine';
const PARAMS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function account(username, pharmacyId, role = null) {
  const salt = randomBytes(16);
  const hash = scryptSync(PASSWORD, salt, 32, PARAMS);
  return {
    username, pharmacyId, pharmacyName: pharmacyId,
    salt: salt.toString('hex'), hash: hash.toString('hex'), ...(role ? { role } : {}),
  };
}

async function setup(t, { secureCookies = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aipharmagent-local-auth-'));
  const file = path.join(dir, 'staff.json');
  fs.writeFileSync(file, JSON.stringify({
    format: STAFF_FILE_FORMAT, version: STAFF_FILE_VERSION,
    accounts: [
      account('pharmacist-a', PHARMACY, 'pharmacist'),
      account('tech-a', PHARMACY),
      account('pharmacist-b', OTHER, 'pharmacist'),
    ],
  }), { mode: 0o600 });
  const loaded = loadStaffAccounts(file);
  const store = new ConsultationStore(':memory:');
  for (const id of [PHARMACY, OTHER]) store.ensurePharmacy(id, id);
  const clock = { at: new Date('2026-11-17T12:00:00.000Z') };
  const staffAuth = createStaffAuth({ store, accounts: loaded.accounts, verifyMiss: loaded.verifyMiss, now: () => new Date(clock.at) });
  const service = createConsultationService({ store, now: () => new Date(clock.at) });
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const origin = secureCookies ? `https://127.0.0.1:${port}` : base;
  const app = express();
  app.use('/consultation', createConsultationApp({
    store, service, staffAccounts: loaded.accounts, staffVerifyMiss: loaded.verifyMiss,
    staffAuth, sessionKey: randomBytes(32), origin, secureCookies, now: () => new Date(clock.at),
  }));
  const server = app.listen(port, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { base, origin, store, staffAuth, clock, loaded };
}

const json = (body) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

async function login(base, origin, username, password = PASSWORD) {
  const response = await fetch(`${base}/consultation/api/staff/login`, {
    ...json({ username, password }), headers: { 'content-type': 'application/json', origin },
  });
  const body = await response.json();
  return { response, body, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? null };
}

test('local login uses a host-only session cookie and refuses wrong or foreign credentials', async (t) => {
  const { base, origin } = await setup(t);
  const accepted = await login(base, origin, 'pharmacist-a');
  assert.equal(accepted.response.status, 200);
  const cookieHeader = accepted.response.headers.get('set-cookie');
  assert.match(cookieHeader, /HttpOnly/);
  assert.match(cookieHeader, /SameSite=Strict/);
  assert.match(cookieHeader, /Path=\/consultation/);
  assert.doesNotMatch(cookieHeader, /Domain=/i);
  assert.doesNotMatch(cookieHeader, /Secure/); // loopback synthetic http
  assert.equal((await login(base, origin, 'pharmacist-a', 'wrong-password')).response.status, 401);
  assert.equal((await login(base, origin, 'unknown-user')).response.status, 401);
  // Another pharmacy's valid credential cannot be used here, but the account is local to its tenant.
  const other = await login(base, origin, 'pharmacist-b');
  assert.equal(other.response.status, 200);
  assert.equal(other.body.pharmacyId, OTHER);
});

test('a secure origin sets Secure and a cross-origin login is refused', async (t) => {
  const { base, origin } = await setup(t, { secureCookies: true });
  const secure = await login(base, origin, 'pharmacist-a');
  assert.match(secure.response.headers.get('set-cookie'), /Secure/);
  const cross = await fetch(`${base}/consultation/api/staff/login`, {
    ...json({ username: 'pharmacist-a', password: PASSWORD }),
    headers: { 'content-type': 'application/json', origin: 'https://attacker.example' },
  });
  assert.equal(cross.status, 403);
  assert.equal((await cross.json()).code, 'origin-refused');
});

test('a pharmacist issues one single-use expiring reset for another local account', async (t) => {
  const { base, origin, store, clock } = await setup(t);
  const admin = await login(base, origin, 'pharmacist-a');
  const issue = (username) => fetch(`${base}/consultation/api/staff/password-resets`, {
    ...json({ username }),
    headers: { 'content-type': 'application/json', cookie: admin.cookie, origin, 'x-consultation-csrf': admin.body.csrf },
  });

  // Unknown, self and non-pharmacist callers get one bounded refusal, with nothing written.
  assert.equal((await issue('nobody')).status, 403);
  assert.equal((await issue('pharmacist-a')).status, 403);
  const tech = await login(base, origin, 'tech-a');
  assert.equal((await fetch(`${base}/consultation/api/staff/password-resets`, {
    ...json({ username: 'pharmacist-a' }),
    headers: { 'content-type': 'application/json', cookie: tech.cookie, origin, 'x-consultation-csrf': tech.body.csrf },
  })).status, 403);

  const issued = await issue('tech-a');
  assert.equal(issued.status, 200);
  const code = await issued.json();
  assert.equal(code.username, 'tech-a');
  assert.match(code.token, /^[A-Za-z0-9_-]{40,128}$/);
  const stored = store.db.prepare('SELECT token_hash FROM staff_password_resets WHERE username = ?').get('tech-a');
  assert.notEqual(stored.token_hash, code.token, 'only a hash of the code is stored');

  // The recipient chooses the new password without being signed in.
  const redeem = (token, password = 'new-local-password') => fetch(`${base}/consultation/api/staff/password-resets/redeem`, {
    ...json({ token, password }), headers: { 'content-type': 'application/json', origin },
  });
  assert.equal((await redeem(code.token, 'short')).status, 400);
  assert.equal((await redeem(code.token)).status, 200);
  assert.equal((await redeem(code.token)).status, 409, 'the code is single use');
  assert.equal((await login(base, origin, 'tech-a', 'new-local-password')).response.status, 200);
  assert.equal((await login(base, origin, 'tech-a')).response.status, 401);

  // Expiry is decided against the clock sampled inside the store transaction, not at issue time.
  clock.at = new Date(clock.at.getTime() + 1);
  const second = await issue('tech-a');
  const secondCode = await second.json();
  clock.at = new Date(Date.now() + STAFF_RESET_TTL_MS + 60_000);
  assert.equal((await redeem(secondCode.token)).status, 409);
});

test('concurrent redemption and reset both consume a code exactly once', async (t) => {
  const store = new ConsultationStore(':memory:');
  t.after(() => store.close());
  store.ensurePharmacy(PHARMACY, PHARMACY);
  const { hashPassword } = await import('../clinical/consultation/service.mjs');
  store.insertStaffReset({
    id: 'reset-once', pharmacyId: PHARMACY, username: 'tech-a', tokenHash: 'a'.repeat(64),
    issuedBy: 'pharmacist-a', createdAt: '2026-11-17T11:00:00.000Z', expiresAt: '2026-11-17T13:00:00.000Z',
  });
  const first = store.redeemStaffReset({ tokenHash: 'a'.repeat(64), passwordHash: hashPassword('first-password'), clock: () => new Date('2026-11-17T12:00:00.000Z') });
  const second = store.redeemStaffReset({ tokenHash: 'a'.repeat(64), passwordHash: hashPassword('second-password'), clock: () => new Date('2026-11-17T12:00:01.000Z') });
  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  assert.equal(store.staffCredentialByUsername('tech-a').sessionEpoch, 1);
});

test('a reset invalidation ends live sessions; disable blocks login and enable does not revive them', async (t) => {
  const { base, origin } = await setup(t);
  const loginTech = await login(base, origin, 'tech-a');
  assert.equal((await fetch(`${base}/consultation/api/staff/session`, { headers: { cookie: loginTech.cookie } })).status, 200);

  const admin = await login(base, origin, 'pharmacist-a');
  const code = await (await fetch(`${base}/consultation/api/staff/password-resets`, {
    ...json({ username: 'tech-a' }),
    headers: { 'content-type': 'application/json', cookie: admin.cookie, origin, 'x-consultation-csrf': admin.body.csrf },
  })).json();
  await fetch(`${base}/consultation/api/staff/password-resets/redeem`, {
    ...json({ token: code.token, password: 'changed-local-password' }), headers: { 'content-type': 'application/json', origin },
  });
  assert.equal((await fetch(`${base}/consultation/api/staff/session`, { headers: { cookie: loginTech.cookie } })).status, 401);

  const disabled = await fetch(`${base}/consultation/api/staff/accounts/tech-a`, {
    ...json({ disabled: true }),
    headers: { 'content-type': 'application/json', cookie: admin.cookie, origin, 'x-consultation-csrf': admin.body.csrf },
  });
  assert.equal(disabled.status, 200);
  assert.equal((await login(base, origin, 'tech-a', 'changed-local-password')).response.status, 401);
  // Another pharmacist cannot disable their own account through this route.
  assert.equal((await fetch(`${base}/consultation/api/staff/accounts/pharmacist-a`, {
    ...json({ disabled: true }),
    headers: { 'content-type': 'application/json', cookie: admin.cookie, origin, 'x-consultation-csrf': admin.body.csrf },
  })).status, 403);

  assert.equal((await fetch(`${base}/consultation/api/staff/accounts/tech-a`, {
    ...json({ disabled: false }),
    headers: { 'content-type': 'application/json', cookie: admin.cookie, origin, 'x-consultation-csrf': admin.body.csrf },
  })).status, 200);
  // Re-enabling restores login but never the cookie issued before the reset.
  assert.equal((await login(base, origin, 'tech-a', 'changed-local-password')).response.status, 200);
  assert.equal((await fetch(`${base}/consultation/api/staff/session`, { headers: { cookie: loginTech.cookie } })).status, 401);
});

test('owner recovery is local-only, single use, and leaves passwords and records intact', async (t) => {
  const { base, origin, store, staffAuth } = await setup(t);
  const issued = staffAuth.issueRecovery({ pharmacyId: PHARMACY });
  assert.equal(issued.ok, true);
  assert.ok(issued.credential.length >= 32);
  const stored = store.getStaffRecovery(PHARMACY);
  assert.notEqual(stored.credentialHash, issued.credential);
  assert.equal(staffAuth.recoveryAvailable(PHARMACY), true);

  // No HTTP route can use a recovery credential or issue one without an authenticated session.
  assert.equal((await fetch(`${base}/consultation/api/staff/recovery`, {
    ...json({ credential: issued.credential, username: 'pharmacist-a', password: 'x'.repeat(14) }),
    headers: { 'content-type': 'application/json', origin },
  })).status, 404);

  assert.equal(staffAuth.recoverPassword({ pharmacyId: PHARMACY, credential: 'wrong-credential-value-xxxxxxxx', username: 'pharmacist-a', password: 'recovered-local-pass' }).ok, false);
  assert.equal(staffAuth.recoverPassword({ pharmacyId: PHARMACY, credential: issued.credential, username: 'pharmacist-a', password: 'recovered-local-pass' }).ok, true);
  // Replay of the same owner credential is refused, and the new password works.
  assert.equal(staffAuth.recoverPassword({ pharmacyId: PHARMACY, credential: issued.credential, username: 'pharmacist-a', password: 'other-local-pass' }).ok, false);
  assert.equal((await login(base, origin, 'pharmacist-a', 'recovered-local-pass')).response.status, 200);

  // The audit keeps facts only, never the credential or password.
  const audit = store.listStaffAuthAudit(PHARMACY);
  assert.ok(audit.some((row) => row.action === 'recovery-used'));
  assert.equal(JSON.stringify(audit).includes(issued.credential), false);
});

test('bootstrap sets a local password only for an imported account of the same pharmacy', async (t) => {
  const { staffAuth, store, base, origin } = await setup(t);
  assert.equal(staffAuth.bootstrapPassword({ pharmacyId: PHARMACY, username: 'tech-a', password: 'bootstrapped-pass' }).ok, true);
  assert.equal(staffAuth.bootstrapPassword({ pharmacyId: OTHER, username: 'tech-a', password: 'wrong-pharmacy-pass' }).ok, false);
  assert.equal((await login(base, origin, 'tech-a', 'bootstrapped-pass')).response.status, 200);
  assert.equal(store.staffCredentialByUsername('tech-a').pharmacyId, PHARMACY);
});

test('an encrypted pharmacy backup restores local staff authentication without central help', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aipharmagent-auth-backup-'));
  let source;
  let targetStore;
  t.after(() => {
    try { source?.store?.close(); } catch { /* already closed */ }
    try { targetStore?.store?.close(); } catch { /* already closed */ }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const file = path.join(dir, 'staff.json');
  fs.writeFileSync(file, JSON.stringify({
    format: STAFF_FILE_FORMAT, version: STAFF_FILE_VERSION,
    accounts: [account('tech-a', PHARMACY), account('pharmacist-a', PHARMACY, 'pharmacist')],
  }), { mode: 0o600 });
  const loaded = loadStaffAccounts(file);
  const key = randomBytes(32);
  const backupDir = path.join(dir, 'backups');
  const open = () => {
    const store = new ConsultationStore(path.join(dir, `db-${Math.random().toString(16).slice(2)}.sqlite`));
    store.ensurePharmacy(PHARMACY, PHARMACY);
    const service = createConsultationService({ store, backupKey: key, backupDir });
    const staffAuth = createStaffAuth({ store, accounts: loaded.accounts, verifyMiss: loaded.verifyMiss });
    return { store, service, staffAuth };
  };
  source = open();
  assert.equal(source.staffAuth.bootstrapPassword({ pharmacyId: PHARMACY, username: 'tech-a', password: 'backup-local-pass' }).ok, true);
  const exported = source.service.createBackup({ pharmacyId: PHARMACY });
  assert.equal(exported.ok, true, JSON.stringify(exported));
  const raw = JSON.stringify(exported.envelope);
  assert.equal(raw.includes('backup-local-pass'), false);
  assert.equal(raw.includes('local-pass'), false, 'no password or hash marker is visible in the encrypted envelope');

  targetStore = open();
  assert.equal(targetStore.staffAuth.bootstrapPassword({ pharmacyId: PHARMACY, username: 'tech-a', password: 'other-local-pass' }).ok, true);
  const restored = targetStore.service.restoreBackup({ pharmacyId: PHARMACY, envelope: exported.envelope, confirm: true });
  assert.equal(restored.ok, true, JSON.stringify(restored));
  const restoredAuth = createStaffAuth({ store: targetStore.store, accounts: loaded.accounts });
  assert.equal(restoredAuth.get('tech-a').verify('backup-local-pass'), true, 'the backed-up local password is restored');
  assert.equal(restoredAuth.get('tech-a').verify('other-local-pass'), false);

  // A malformed auth block refuses the whole restore before any write, leaving the current login intact.
  const { decryptBackup } = await import('../clinical/consultation/backup.mjs');
  const payload = decryptBackup(key, PHARMACY, exported.envelope);
  payload.data.staff.credentials[0].password_hash = 'plaintext-password';
  const { encryptBackup } = await import('../clinical/consultation/backup.mjs');
  const malformed = encryptBackup(key, PHARMACY, payload);
  assert.equal(targetStore.service.restoreBackup({ pharmacyId: PHARMACY, envelope: malformed, confirm: true }).code, 'backup-invalid');
  assert.equal(targetStore.staffAuth.get('tech-a').verify('backup-local-pass'), true, 'the refused restore wrote nothing');
});

test('repeated failures are rate limited and private operational routes require a session', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aipharmagent-auth-limit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'staff.json');
  fs.writeFileSync(file, JSON.stringify({
    format: STAFF_FILE_FORMAT, version: STAFF_FILE_VERSION, accounts: [account('pharmacist-a', PHARMACY, 'pharmacist')],
  }), { mode: 0o600 });
  const loaded = loadStaffAccounts(file);
  const store = new ConsultationStore(':memory:');
  store.ensurePharmacy(PHARMACY, PHARMACY);
  const service = createConsultationService({ store });
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const app = express();
  app.use('/consultation', createConsultationApp({
    store, service, staffAccounts: loaded.accounts, staffVerifyMiss: loaded.verifyMiss,
    staffAuth: createStaffAuth({ store, accounts: loaded.accounts, verifyMiss: loaded.verifyMiss }),
    sessionKey: randomBytes(32), origin, secureCookies: false, loginLimit: 2,
  }));
  const server = app.listen(port, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); store.close(); });

  const attempt = () => fetch(`${origin}/consultation/api/staff/login`, {
    ...json({ username: 'pharmacist-a', password: 'wrong-password' }), headers: { 'content-type': 'application/json', origin },
  });
  assert.equal((await attempt()).status, 401);
  assert.equal((await attempt()).status, 401);
  assert.equal((await attempt()).status, 429, 'the third attempt in the window is limited');

  // Operational data is behind the session and never exposed as a static file.
  assert.equal((await fetch(`${origin}/consultation/api/staff/backup/status`)).status, 401);
  assert.equal((await fetch(`${origin}/consultation/api/staff/backup/export`, {
    ...json({}), headers: { 'content-type': 'application/json', origin },
  })).status, 401);
  for (const path of ['/consultation/config.json', '/consultation/../../package.json', '/consultation/staff.sqlite', '/consultation/backup.json']) {
    assert.equal((await fetch(`${origin}${path}`)).status, 404, path);
  }
});

test('the local operator CLI bootstraps and recovers without putting a secret in argv', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aipharmagent-auth-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'staff.json');
  const db = path.join(dir, 'consultation.sqlite');
  fs.writeFileSync(file, JSON.stringify({
    format: STAFF_FILE_FORMAT, version: STAFF_FILE_VERSION, source: 'reclamacie-clinical-auth',
    accounts: [account('tech-a', PHARMACY), account('pharmacist-a', PHARMACY, 'pharmacist')],
  }), { mode: 0o600 });
  const cli = fileURLToPath(new URL('../clinical/consultation/staff-cli.mjs', import.meta.url));
  const run = (args, input) => execFileSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' });
  // The imported snapshot is accepted as a bootstrap mapping (its source label must not be mistaken
  // for a format check), and the password arrives on stdin.
  const boot = run(['bootstrap', '--db', db, '--accounts', file, '--pharmacy', PHARMACY, '--username', 'tech-a'], 'cli-bootstrap-pass\n');
  assert.match(boot, /local password set/);
  let store = new ConsultationStore(db);
  store.ensurePharmacy(PHARMACY, PHARMACY);
  const loaded = loadStaffAccounts(file);
  let auth = createStaffAuth({ store, accounts: loaded.accounts });
  assert.equal(auth.get('tech-a').verify('cli-bootstrap-pass'), true);
  store.close();

  const issued = run(['issue-recovery', '--db', db, '--accounts', file, '--pharmacy', PHARMACY], '');
  const credential = /recovery-credential ([A-Za-z0-9_-]{40,})/.exec(issued)?.[1];
  assert.ok(credential, 'the recovery credential is printed once');
  assert.equal(issued.includes('cli-bootstrap-pass'), false);
  const recovered = run(['recover', '--db', db, '--accounts', file, '--pharmacy', PHARMACY, '--username', 'pharmacist-a'], `${credential}\ncli-recovered-pass\n`);
  assert.match(recovered, /password reset/);
  store = new ConsultationStore(db);
  store.ensurePharmacy(PHARMACY, PHARMACY);
  auth = createStaffAuth({ store, accounts: loaded.accounts });
  assert.equal(auth.get('pharmacist-a').verify('cli-recovered-pass'), true);
  assert.equal(auth.recoverPassword({ pharmacyId: PHARMACY, credential, username: 'pharmacist-a', password: 'replay-pass-123' }).ok, false);
  store.close();
});

test('a technician keeps the preparatory workflow but every pharmacist-only route is refused', async (t) => {
  const { base, origin } = await setup(t);
  const tech = await login(base, origin, 'tech-a');
  const admin = await login(base, origin, 'pharmacist-a');
  const call = (session, path, body) => fetch(`${base}/consultation${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', cookie: session.cookie, origin,
      'x-consultation-csrf': session.body.csrf,
    },
    body: JSON.stringify(body ?? {}),
  });
  const get = (session, path) => fetch(`${base}/consultation${path}`, {
    headers: { cookie: session.cookie, origin },
  });

  const caseResult = await (await call(tech, '/api/staff/cases', { kind: 'new-rx', locale: 'fr' })).json();
  assert.equal(caseResult.ok, true, JSON.stringify(caseResult));
  const caseId = caseResult.consultation.id;
  // Preparatory actions stay available to a technician.
  assert.equal((await get(tech, '/api/staff/queue')).status, 200);
  assert.equal((await call(tech, `/api/staff/consultations/${caseId}/notes`, { body: 'Note technicien.' })).status, 200);
  // Assignment and contact logging are not role-refused for a technician (this case is still a draft,
  // so the service answers with its lifecycle code rather than 403).
  assert.notEqual((await call(tech, `/api/staff/consultations/${caseId}/assign`, {})).status, 403);
  assert.notEqual((await call(tech, `/api/staff/consultations/${caseId}/contact-attempt`, { outcome: 'no-answer' })).status, 403);

  // Every clinical/administrative action is a server-side refusal, not a hidden button.
  for (const [path, body] of [
    ['/api/staff/backup/export', {}],
    ['/api/staff/backup/restore', { envelope: {}, confirm: true }],
    ['/api/staff/password-resets', { username: 'pharmacist-a' }],
    ['/api/staff/accounts', { username: 'tech-b', role: 'technician', password: 'long-enough-password' }],
    ['/api/staff/accounts/pharmacist-a/role', { role: 'technician' }],
    [`/api/staff/consultations/${caseId}/review`, {}],
    [`/api/staff/consultations/${caseId}/complete`, { note: 'Fermeture technicien.' }],
    [`/api/staff/consultations/${caseId}/status`, { status: 'cancelled' }],
  ]) {
    const refused = await call(tech, path, body);
    assert.equal(refused.status, 403, path);
    assert.equal((await refused.json()).code, 'role-unverified', path);
  }
  assert.equal((await get(tech, '/api/staff/accounts')).status, 403);
  assert.equal((await get(tech, '/api/staff/audit')).status, 403);
  assert.equal((await get(admin, '/api/staff/audit')).status, 200);
});

test('own password change refreshes this tab, ends earlier cookies and never needs a pharmacist', async (t) => {
  const { base, origin } = await setup(t);
  const tech = await login(base, origin, 'tech-a');
  const change = (body, session = tech) => fetch(`${base}/consultation/api/staff/password-change`, {
    ...json(body),
    headers: { 'content-type': 'application/json', cookie: session.cookie, origin, 'x-consultation-csrf': session.body.csrf },
  });
  assert.equal((await change({ currentPassword: 'wrong-password', newPassword: 'changed-local-password' })).status, 401);
  assert.equal((await change({ currentPassword: PASSWORD, newPassword: 'short' })).status, 400);
  const changed = await change({ currentPassword: PASSWORD, newPassword: 'changed-local-password' });
  assert.equal(changed.status, 200);
  const refreshed = await changed.json();
  assert.match(refreshed.csrf, /^[A-Za-z0-9_-]{20,}$/);
  const cookie = changed.headers.get('set-cookie').split(';')[0];
  // The refreshed cookie works; the cookie issued before the change does not.
  assert.equal((await fetch(`${base}/consultation/api/staff/session`, { headers: { cookie } })).status, 200);
  assert.equal((await fetch(`${base}/consultation/api/staff/session`, { headers: { cookie: tech.cookie } })).status, 401);
  assert.equal((await login(base, origin, 'tech-a', 'changed-local-password')).response.status, 200);
});

test('a pharmacist creates and appoints a local account; the last pharmacist cannot be demoted', async (t) => {
  const { base, origin } = await setup(t);
  const admin = await login(base, origin, 'pharmacist-a');
  const call = (path, body) => fetch(`${base}/consultation${path}`, {
    ...json(body),
    headers: { 'content-type': 'application/json', cookie: admin.cookie, origin, 'x-consultation-csrf': admin.body.csrf },
  });
  const created = await call('/api/staff/accounts', {
    username: 'tech-b', role: 'technician', password: 'tech-b-local-pass',
  });
  assert.equal(created.status, 200, await created.clone().text());
  assert.equal((await login(base, origin, 'tech-b', 'tech-b-local-pass')).response.status, 200);
  // Duplicate and foreign-looking creations are refused without touching the existing account.
  assert.equal((await call('/api/staff/accounts', { username: 'tech-b', role: 'pharmacist', password: 'another-local-pass' })).status, 409);

  // Role succession: promoting then demoting another pharmacist is allowed; demoting the last
  // enabled pharmacist of the pharmacy is refused.
  assert.equal((await call('/api/staff/accounts/tech-b/role', { role: 'pharmacist' })).status, 200);
  assert.equal((await call('/api/staff/accounts/tech-b/role', { role: 'technician' })).status, 200);
  const refused = await call('/api/staff/accounts/pharmacist-a/role', { role: 'technician' });
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).code, 'last-pharmacist-required');
  assert.equal((await login(base, origin, 'pharmacist-a')).response.status, 200, 'the last pharmacist still signs in');

  // The audit log lists the facts without any password or reset secret.
  const audit = await (await fetch(`${base}/consultation/api/staff/audit`, { headers: { cookie: admin.cookie } })).json();
  assert.equal(audit.ok, true);
  assert.ok(audit.audit.some((row) => row.action === 'account-created'));
  assert.equal(JSON.stringify(audit).includes('tech-b-local-pass'), false);
});

test('the local operator CLI opens an encrypted-at-rest database only with its key file', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const { randomUUID } = await import('node:crypto');
  const { writeFileSync } = await import('node:fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aipharmagent-auth-cli-key-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'staff.json');
  writeFileSync(file, JSON.stringify({
    format: STAFF_FILE_FORMAT, version: STAFF_FILE_VERSION,
    accounts: [account('tech-a', PHARMACY), account('pharmacist-a', PHARMACY, 'pharmacist')],
  }), { mode: 0o600 });
  const db = path.join(dir, 'consultation.sqlite');
  const keyFile = path.join(dir, 'db.key');
  const key = randomBytes(32);
  writeFileSync(keyFile, key.toString('base64'), { mode: 0o600 });
  const store = new ConsultationStore(db, { dbEncryptionKey: key });
  store.ensurePharmacy(PHARMACY, PHARMACY);
  const accountId = randomUUID();
  store.insertSystemAccount({
    id: accountId, emailNormalized: `cli+${accountId}@invalid.local`, passwordHash: `disabled:${accountId}`,
    locale: 'fr', createdAt: '2026-11-18T12:00:00.000Z', disabledAt: '2026-11-18T12:00:00.000Z',
  });
  store.insertConsultation({
    id: randomUUID(), accountId, locale: 'fr', publicAnswers: { reason: 'Motif fictif CLI.' },
    privateAnswers: { fullName: 'Patient Fictif CLI', phone: '5145550100' },
    createdAt: '2026-11-18T12:00:00.000Z',
  });
  store.reencryptAtRest();
  store.close();
  const cli = fileURLToPath(new URL('../clinical/consultation/staff-cli.mjs', import.meta.url));
  const run = (args) => execFileSync(process.execPath, [cli, ...args], { input: '', encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  assert.throws(
    () => run(['issue-recovery', '--db', db, '--accounts', file, '--pharmacy', PHARMACY]),
    /db-encryption-key-required|Command failed/,
  );
  const issued = run(['issue-recovery', '--db', db, '--accounts', file, '--pharmacy', PHARMACY, '--key-file', keyFile]);
  assert.match(issued, /recovery-credential [A-Za-z0-9_-]{40,}/);
});
