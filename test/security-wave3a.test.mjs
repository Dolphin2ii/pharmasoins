// Regression tests for Security Audit Wave 3A (H2, H5, M6, M7, M8, M9, M10, M11, L5, L6, L7, L8, L9).
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { randomBytes, scryptSync } from 'node:crypto';
import { CollecteStore } from '../clinical/collecte-store.mjs';
import { createCollecteService } from '../clinical/collecte.mjs';
import { createCollecteApp } from '../clinical/collecte-http.mjs';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import {
  createConsultationService, hashPassword, verifyPassword, verifyPasswordAsync,
} from '../clinical/consultation/service.mjs';
import { createConsultationApp } from '../clinical/consultation/http.mjs';
import { createStaffAuth, totpCode } from '../clinical/consultation/staff-auth.mjs';
import { RelayStore } from '../relay/store.mjs';
import { createRelayApp } from '../relay/server.mjs';

const ORIGIN = 'https://aipharmagent.com';
const PHARMACY = 'pharmacie-test-synthetique';
const STAFF_PASS = 'synthetic-wave3a-pass-1';

async function listenApp(t, app, extraClose = () => {}) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    extraClose();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function callJson(url, { method = 'GET', body, cookie, csrf, origin = ORIGIN, headers = {} } = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(origin === null ? {} : { origin }),
      ...(cookie ? { cookie } : {}),
      ...(csrf ? { 'x-consultation-csrf': csrf } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  const cookies = res.headers.getSetCookie?.() ?? (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
  return { res, data, cookie: cookies[0]?.split(';')[0] ?? null };
}

test('H2: createConsultationApp fails closed without staffAuth and blocks non-pharmacists', async (t) => {
  const store = new ConsultationStore(':memory:');
  t.after(() => store.close());
  const service = createConsultationService({ store });
  const passHash = hashPassword(STAFF_PASS);
  const staffAccounts = {
    tech: { pharmacyId: PHARMACY, hash: passHash, role: 'technician' },
    untyped: { pharmacyId: PHARMACY, hash: passHash },
  };
  assert.throws(() => createConsultationApp({
    store, service, staffAccounts, sessionKey: randomBytes(32), origin: ORIGIN, secureCookies: false,
  }), /Staff auth authority required/);

  const app = express();
  app.use('/consultation', createConsultationApp({
    store, service, staffAccounts,
    staffAuth: createStaffAuth({ store, accounts: staffAccounts }),
    sessionKey: randomBytes(32), origin: ORIGIN, secureCookies: false,
  }));
  const base = await listenApp(t, app);

  for (const username of ['tech', 'untyped']) {
    const login = await callJson(`${base}/consultation/api/staff/login`, {
      method: 'POST', body: { username, password: STAFF_PASS },
    });
    assert.equal(login.res.status, 200);
    const hours = await callJson(`${base}/consultation/api/staff/opening-hours`, {
      method: 'POST', cookie: login.cookie, csrf: login.data.csrf,
      body: { slotMinutes: 30, days: {} },
    });
    assert.equal(hours.res.status, 403);
    assert.equal(hours.data.code, 'role-unverified');
    const audit = await callJson(`${base}/consultation/api/staff/clinical-audit`, { cookie: login.cookie });
    assert.equal(audit.res.status, 403);
    assert.equal(audit.data.code, 'role-unverified');
  }
});

test('M6: bucket map eviction avoids global 429 lockout and normalizes IPv6 to /64', async (t) => {
  // 1) Collecte app
  const collecteStore = new CollecteStore(':memory:');
  t.after(() => collecteStore.close());
  const collecteSvc = createCollecteService({
    pharmacyId: PHARMACY, name: 'Test', displayBaseUrl: `${ORIGIN}/collecte/p`, store: collecteStore,
  });
  const collecteApp = createCollecteApp({
    services: { [PHARMACY]: collecteSvc },
    staffAccounts: { owner: { pharmacyId: PHARMACY, hash: hashPassword(STAFF_PASS), role: 'pharmacist' } },
    sessionKey: randomBytes(32), origin: ORIGIN, secureCookies: false, loginLimit: 2,
  });
  const collecteBase = await listenApp(t, collecteApp);
  for (let i = 0; i < 2050; i += 1) {
    const ip = `10.${(i >> 8) & 255}.${i & 255}.1`;
    const r = await callJson(`${collecteBase}/collecte/api/session`, { headers: { 'x-real-ip': ip } });
    assert.equal(r.res.status, 401);
  }
  const freshCollecte = await callJson(`${collecteBase}/collecte/api/login`, {
    method: 'POST', headers: { 'x-real-ip': '203.0.113.42' },
    body: { username: 'owner', password: 'wrong-password-test' },
  });
  assert.equal(freshCollecte.res.status, 401, 'collecte map overflow must not 429 a fresh IP');

  // IPv6 /64 grouping on collecte
  const v6a = await callJson(`${collecteBase}/collecte/api/login`, {
    method: 'POST', headers: { 'x-real-ip': '2001:db8:abcd:1::1' }, body: { username: 'owner', password: 'wrong' },
  });
  const v6b = await callJson(`${collecteBase}/collecte/api/login`, {
    method: 'POST', headers: { 'x-real-ip': '2001:db8:abcd:1::ffff' }, body: { username: 'owner', password: 'wrong' },
  });
  const v6c = await callJson(`${collecteBase}/collecte/api/login`, {
    method: 'POST', headers: { 'x-real-ip': '2001:db8:abcd:1::2' }, body: { username: 'owner', password: 'wrong' },
  });
  assert.equal(v6a.res.status, 401);
  assert.equal(v6b.res.status, 401);
  assert.equal(v6c.res.status, 429);
  const v6Other = await callJson(`${collecteBase}/collecte/api/login`, {
    method: 'POST', headers: { 'x-real-ip': '2001:db8:abcd:2::1' }, body: { username: 'owner', password: 'wrong' },
  });
  assert.equal(v6Other.res.status, 401);

  // 2) Consultation app fallback buckets map (store without rateLimited)
  const rawStore = new ConsultationStore(':memory:');
  t.after(() => rawStore.close());
  const noDbLimitStore = new Proxy(rawStore, {
    get(target, prop) {
      if (prop === 'rateLimited') return undefined;
      const val = Reflect.get(target, prop, target);
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
  const cSvc = createConsultationService({ store: noDbLimitStore });
  const cAccounts = { owner: { pharmacyId: PHARMACY, hash: hashPassword(STAFF_PASS), role: 'pharmacist' } };
  const cApp = express();
  cApp.use('/consultation', createConsultationApp({
    store: noDbLimitStore, service: cSvc, staffAccounts: cAccounts,
    staffAuth: createStaffAuth({ store: noDbLimitStore, accounts: cAccounts }),
    sessionKey: randomBytes(32), origin: ORIGIN, secureCookies: false,
  }));
  const cBase = await listenApp(t, cApp);
  for (let i = 0; i < 2050; i += 1) {
    const ip = `198.51.${(i >> 8) & 255}.${i & 255}`;
    const r = await callJson(`${cBase}/consultation/api/session`, { headers: { 'x-real-ip': ip } });
    assert.equal(r.res.status, 401);
  }
  const freshConsult = await callJson(`${cBase}/consultation/api/accounts/login`, {
    method: 'POST', headers: { 'x-real-ip': '192.0.2.77' }, body: { email: 'none@example.test', password: 'wrong-password-1' },
  });
  assert.equal(freshConsult.res.status, 401, 'consultation fallback map must not 429 a fresh IP');

  // 3) Relay app
  const rDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-m6-'));
  const rFile = path.join(rDir, 'relay.sqlite');
  const rStore = new RelayStore(rFile);
  const { app: relayApp, stop } = createRelayApp({
    config: { databaseFile: rFile, publicOrigin: ORIGIN, limits: {} }, store: rStore,
  });
  const relayBase = await listenApp(t, relayApp, () => {
    stop();
    rStore.close();
    fs.rmSync(rDir, { recursive: true, force: true });
  });
  for (let i = 0; i < 4050; i += 1) {
    const ip = `172.16.${(i >> 8) & 255}.${i & 255}`;
    const r = await fetch(`${relayBase}/relay/v1/health`, { headers: { 'x-real-ip': ip } });
    assert.equal(r.status, 200);
  }
  const afterOverflow = await fetch(`${relayBase}/relay/v1/directory`, { headers: { 'x-real-ip': '203.0.113.88' } });
  assert.equal(afterOverflow.status, 200);
});

test('M7, M8, M9, L5, L6: per-account rate limit, single-use enrollment, abandoned MFA recovery, scrypt$ & dual-proof disableMfa', async (t) => {
  const store = new ConsultationStore(':memory:');
  t.after(() => store.close());
  const service = createConsultationService({ store });
  const staffAccounts = { owner: { pharmacyId: PHARMACY, hash: hashPassword(STAFF_PASS), role: 'pharmacist' } };
  const staffAuth = createStaffAuth({ store, accounts: staffAccounts });

  // M8 format & legacy compatibility + rehash on patient loginAsync
  const emitted = hashPassword(STAFF_PASS);
  assert.match(emitted, /^scrypt\$N=32768\$r=8\$p=1\$dkLen=64\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.equal(verifyPassword(STAFF_PASS, emitted), true);
  assert.equal(await verifyPasswordAsync(STAFF_PASS, emitted), true);
  const legacySalt = randomBytes(16).toString('hex');
  const legacyHash = `${legacySalt}:${scryptSync(STAFF_PASS, legacySalt, 64).toString('hex')}`;
  assert.equal(verifyPassword(STAFF_PASS, legacyHash), true);
  assert.equal(await verifyPasswordAsync(STAFF_PASS, legacyHash), true);

  store.insertAccount({
    id: '00000000-0000-4000-8000-000000000099',
    emailNormalized: 'legacy@example.test',
    passwordHash: legacyHash,
    locale: 'fr',
    createdAt: new Date().toISOString(),
  });
  const upgradedLogin = await service.loginAsync({ email: 'legacy@example.test', password: STAFF_PASS });
  assert.equal(upgradedLogin.ok, true);
  assert.match(store.findAccountByEmail('legacy@example.test').passwordHash, /^scrypt\$N=32768\$/);

  // App 1: M9 + L6 (mfaRequired: true with abandoned setup, enrollment revocation & single-use consume)
  const appReq = express();
  appReq.use('/consultation', createConsultationApp({
    store, service, staffAccounts, staffAuth,
    sessionKey: randomBytes(32), origin: ORIGIN, secureCookies: false, mfaRequired: true, loginLimit: 50,
  }));
  const reqBase = await listenApp(t, appReq);

  const l1 = await callJson(`${reqBase}/consultation/api/staff/login`, {
    method: 'POST', body: { username: 'owner', password: STAFF_PASS },
  });
  assert.equal(l1.data.mfaEnrollmentRequired, true);
  const enroll1 = l1.data.enrollmentToken;
  const setup1 = await callJson(`${reqBase}/consultation/api/staff/mfa/enroll`, {
    method: 'POST', body: { enrollmentToken: enroll1 },
  });
  assert.equal(setup1.res.status, 200);

  // User abandons enrollment now (secret is set in DB, mfa_enabled=0). Next login MUST still offer enrollment (L6)!
  const l2 = await callJson(`${reqBase}/consultation/api/staff/login`, {
    method: 'POST', body: { username: 'owner', password: STAFF_PASS },
  });
  assert.equal(l2.data.mfaEnrollmentRequired, true);
  const enroll2 = l2.data.enrollmentToken;

  // M7/M9: issuing enroll2 revokes unused enroll1!
  const staleEnroll = await callJson(`${reqBase}/consultation/api/staff/mfa/enroll`, {
    method: 'POST', body: { enrollmentToken: enroll1 },
  });
  assert.equal(staleEnroll.res.status, 401);

  const setup2 = await callJson(`${reqBase}/consultation/api/staff/mfa/enroll`, {
    method: 'POST', body: { enrollmentToken: enroll2 },
  });
  assert.equal(setup2.res.status, 200);

  // Wrong code during enroll/enable fails & counts attempts toward lock
  const wrongEnable = await callJson(`${reqBase}/consultation/api/staff/mfa/enroll/enable`, {
    method: 'POST', body: { enrollmentToken: enroll2, code: '000000' },
  });
  assert.equal(wrongEnable.res.status, 401);

  const goodEnable = await callJson(`${reqBase}/consultation/api/staff/mfa/enroll/enable`, {
    method: 'POST', body: { enrollmentToken: enroll2, code: totpCode(setup2.data.secret) },
  });
  assert.equal(goodEnable.res.status, 200);
  const backupCodes = setup2.data.backupCodes;

  // L5 unit checks: password-only, code-only, wrong-password+valid-code (must NOT burn backup code!)
  assert.equal(staffAuth.disableMfa({ username: 'owner', password: STAFF_PASS }).code, 'mfa-invalid');
  assert.equal(staffAuth.disableMfa({ username: 'owner', code: backupCodes[0] }).code, 'mfa-invalid');
  assert.equal(staffAuth.disableMfa({ username: 'owner', password: 'wrong-password', code: backupCodes[0] }).code, 'mfa-invalid');
  assert.equal(staffAuth.mfaState('owner').backupHashes.length, backupCodes.length, 'wrong password must not burn backup code');
  assert.equal(staffAuth.disableMfa({ username: 'owner', password: STAFF_PASS, code: backupCodes[0] }).ok, true);

  // Replaying enroll2 even AFTER MFA is disabled is refused because enroll2 was consumed server-side (M9)!
  const replayAfterDisable = await callJson(`${reqBase}/consultation/api/staff/mfa/enroll`, {
    method: 'POST', body: { enrollmentToken: enroll2 },
  });
  assert.equal(replayAfterDisable.res.status, 401);

  // Re-enable to test M7 per-account challenge revocation + MFA & login rate limits across rotating IPs
  const l3 = await callJson(`${reqBase}/consultation/api/staff/login`, {
    method: 'POST', body: { username: 'owner', password: STAFF_PASS },
  });
  const s3 = await callJson(`${reqBase}/consultation/api/staff/mfa/enroll`, {
    method: 'POST', body: { enrollmentToken: l3.data.enrollmentToken },
  });
  const e3 = await callJson(`${reqBase}/consultation/api/staff/mfa/enroll/enable`, {
    method: 'POST', body: { enrollmentToken: l3.data.enrollmentToken, code: totpCode(s3.data.secret) },
  });
  assert.equal(e3.res.status, 200);

  // Mint challenge c1 then c2 -> c1 is revoked!
  const c1 = await callJson(`${reqBase}/consultation/api/staff/login`, {
    method: 'POST', body: { username: 'owner', password: STAFF_PASS },
  });
  const c2 = await callJson(`${reqBase}/consultation/api/staff/login`, {
    method: 'POST', body: { username: 'owner', password: STAFF_PASS },
  });
  const staleChallenge = await callJson(`${reqBase}/consultation/api/staff/mfa/verify`, {
    method: 'POST', body: { challengeToken: c1.data.challengeToken, code: s3.data.backupCodes[1] },
  });
  assert.equal(staleChallenge.res.status, 401);
  assert.equal(staffAuth.mfaState('owner').backupHashes.length, s3.data.backupCodes.length);

  // App 2 with tight loginLimit: 2 to test M7 per-account login limit across rotating IPs
  const store2 = new ConsultationStore(':memory:');
  t.after(() => store2.close());
  const svc2 = createConsultationService({ store: store2 });
  const acc2 = { owner: { pharmacyId: PHARMACY, hash: hashPassword(STAFF_PASS), role: 'pharmacist' } };
  const app2 = express();
  app2.use('/consultation', createConsultationApp({
    store: store2, service: svc2, staffAccounts: acc2,
    staffAuth: createStaffAuth({ store: store2, accounts: acc2 }),
    sessionKey: randomBytes(32), origin: ORIGIN, secureCookies: false, loginLimit: 2,
  }));
  const base2 = await listenApp(t, app2);
  for (let i = 0; i < 2; i += 1) {
    const failTry = await callJson(`${base2}/consultation/api/staff/login`, {
      method: 'POST', headers: { 'x-real-ip': `10.9.9.${i + 1}` }, body: { username: 'owner', password: 'wrong' },
    });
    assert.equal(failTry.res.status, 401);
  }
  const acctLocked = await callJson(`${base2}/consultation/api/staff/login`, {
    method: 'POST', headers: { 'x-real-ip': '10.9.9.99' }, body: { username: 'owner', password: STAFF_PASS },
  });
  assert.equal(acctLocked.res.status, 429);
});

test('M10, M11, L7, L8, L9: non-enumerating signup, internal-error sanitization, print CSP, and staff idle timeout', async (t) => {
  const clock = { at: Date.parse('2026-11-20T12:00:00.000Z') };
  const store = new ConsultationStore(':memory:');
  t.after(() => store.close());
  const service = createConsultationService({ store, now: () => new Date(clock.at) });
  const staffAccounts = { owner: { pharmacyId: PHARMACY, hash: hashPassword(STAFF_PASS), role: 'pharmacist' } };
  const staffAuth = createStaffAuth({ store, accounts: staffAccounts, now: () => new Date(clock.at) });

  // Inject an unexpected error handler test route via wrapped service method
  let explodePharmacies = false;
  const wrappedService = new Proxy(service, {
    get(target, prop) {
      if (prop === 'listPharmacies' && explodePharmacies) {
        return () => { throw new Error('secret-db-stack-leak'); };
      }
      const v = Reflect.get(target, prop, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });

  const app = express();
  app.use('/consultation', createConsultationApp({
    store, service: wrappedService, staffAccounts, staffAuth,
    sessionKey: randomBytes(32), origin: ORIGIN, secureCookies: false,
    now: () => new Date(clock.at), staffIdleTtlMs: 30 * 60_000,
  }));
  const base = await listenApp(t, app);

  // M10: duplicate registration returns generic 400 registration-refused
  const reg1 = await callJson(`${base}/consultation/api/accounts/register`, {
    method: 'POST', body: { email: 'dup@example.test', password: STAFF_PASS, locale: 'fr' },
  });
  assert.equal(reg1.res.status, 200);
  const reg2 = await callJson(`${base}/consultation/api/accounts/register`, {
    method: 'POST', body: { email: 'dup@example.test', password: STAFF_PASS, locale: 'fr' },
  });
  assert.equal(reg2.res.status, 400);
  assert.equal(reg2.data.code, 'registration-refused');

  // L7: unexpected runtime error returns 500 internal-error with zero internal details
  explodePharmacies = true;
  const errRes = await callJson(`${base}/consultation/api/pharmacies`, { origin: null });
  assert.equal(errRes.res.status, 500);
  assert.deepEqual(errRes.data, { ok: false, code: 'internal-error' });
  explodePharmacies = false;

  // L8: print document has no inline onclick and serves print.js cleanly
  const staffLogin = await callJson(`${base}/consultation/api/staff/login`, {
    method: 'POST', body: { username: 'owner', password: STAFF_PASS },
  });
  assert.equal(staffLogin.res.status, 200);
  const created = service.staffCreateCase({
    pharmacyId: PHARMACY, staffUser: 'owner', locale: 'fr', kind: 'consultation',
    channel: 'counter', publicAnswers: { reason: 'Motif impression' }, privateAnswers: { fullName: 'Patient Print' },
  });
  const printRes = await fetch(`${base}/consultation/print/${created.consultation.id}`, {
    headers: { cookie: staffLogin.cookie },
  });
  assert.equal(printRes.status, 200);
  const csp = printRes.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'/);
  const printHtml = await printRes.text();
  assert.equal(/onclick=/i.test(printHtml), false);
  assert.match(printHtml, /<script src="\/consultation\/assets\/print\.js" defer><\/script>/);
  const printJsRes = await fetch(`${base}/consultation/assets/print.js`);
  assert.equal(printJsRes.status, 200);
  assert.match(await printJsRes.text(), /window\.print\(\)/);

  // L9: staff session stays alive if active within 30m idle window, expires after 31m idle
  clock.at += 20 * 60_000;
  const stillActive = await callJson(`${base}/consultation/api/staff/session`, { cookie: staffLogin.cookie, origin: null });
  assert.equal(stillActive.res.status, 200);
  clock.at += 20 * 60_000;
  const touchedAgain = await callJson(`${base}/consultation/api/staff/session`, { cookie: staffLogin.cookie, origin: null });
  assert.equal(touchedAgain.res.status, 200);

  // Password change rotates session cleanly via issueStaffSession
  const newPass = 'new-rotated-pass-2';
  const changed = await callJson(`${base}/consultation/api/staff/password-change`, {
    method: 'POST', cookie: staffLogin.cookie, csrf: touchedAgain.data.csrf,
    body: { currentPassword: STAFF_PASS, newPassword: newPass },
  });
  assert.equal(changed.res.status, 200);
  assert.equal((await callJson(`${base}/consultation/api/staff/session`, { cookie: staffLogin.cookie, origin: null })).res.status, 401);
  assert.equal((await callJson(`${base}/consultation/api/staff/session`, { cookie: changed.cookie, origin: null })).res.status, 200);

  // Now leave rotated session idle past 30 minutes
  clock.at += 31 * 60_000;
  const expiredIdle = await callJson(`${base}/consultation/api/staff/session`, { cookie: changed.cookie, origin: null });
  assert.equal(expiredIdle.res.status, 401);

  // M11 + L7 on collecte-http
  const cStore = new CollecteStore(':memory:');
  t.after(() => cStore.close());
  const cSvc = createCollecteService({
    pharmacyId: PHARMACY, name: 'Test', displayBaseUrl: `${ORIGIN}/collecte/p`, store: cStore,
  });
  let explodeCollecte = false;
  const cSvcProxy = new Proxy(cSvc, {
    get(target, prop) {
      if (prop === 'patientState' && explodeCollecte) {
        return () => { throw new Error('secret-collecte-stack'); };
      }
      const v = Reflect.get(target, prop, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  const cHttp = createCollecteApp({
    services: { [PHARMACY]: cSvcProxy },
    staffAccounts: { owner: { pharmacyId: PHARMACY, hash: hashPassword(STAFF_PASS), role: 'pharmacist' } },
    sessionKey: randomBytes(32), origin: ORIGIN, secureCookies: false,
  });
  const cHttpBase = await listenApp(t, cHttp);
  const badUser = await callJson(`${cHttpBase}/collecte/api/login`, {
    method: 'POST', body: { username: 'unknown-user', password: STAFF_PASS },
  });
  assert.equal(badUser.res.status, 401);
  const goodUser = await callJson(`${cHttpBase}/collecte/api/login`, {
    method: 'POST', body: { username: 'owner', password: STAFF_PASS },
  });
  assert.equal(goodUser.res.status, 200);
  explodeCollecte = true;
  const cErr = await callJson(`${cHttpBase}/collecte/api/patients/p1/state`, { cookie: goodUser.cookie, origin: null });
  assert.equal(cErr.res.status, 500);
  assert.deepEqual(cErr.data, { ok: false, code: 'internal-error' });
});

test('H5: relay registration-voice enforces Origin, Turnstile, per-phone daily cap, global hourly cap, and failed send refund', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-h5-'));
  const file = path.join(dir, 'relay.sqlite');
  const store = new RelayStore(file);
  let failSend = false;
  let sendCount = 0;
  let clockMs = Date.parse('2026-11-20T12:00:00.000Z');
  const { app, stop } = createRelayApp({
    config: {
      databaseFile: file,
      publicOrigin: ORIGIN,
      limits: {},
      turnstileSecretKey: 'test-turnstile-secret',
      voicePerPhoneDailyLimit: 2,
      voiceGlobalHourlyLimit: 3,
      fetchImpl: async (_url, init) => {
        const params = new URLSearchParams(init.body);
        const ok = params.get('response') === 'good-token';
        return new Response(JSON.stringify({ success: ok }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    },
    store,
    now: () => clockMs,
    voiceProvider: {
      name: 'synthetic-voice',
      async send() {
        sendCount += 1;
        if (failSend) throw new Error('upstream-down');
      },
    },
  });
  const base = await listenApp(t, app, () => {
    stop();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // Foreign Origin refused
  const foreign = await callJson(`${base}/relay/v1/registration-voice`, {
    method: 'POST', origin: 'https://evil.example', body: { phone: '5145550101', turnstileToken: 'good-token' },
  });
  assert.equal(foreign.res.status, 403);
  assert.equal(foreign.data.code, 'origin-refused');

  // Missing / invalid Turnstile refused
  const noTurnstile = await callJson(`${base}/relay/v1/registration-voice`, {
    method: 'POST', headers: { 'x-real-ip': '198.51.100.1' }, body: { phone: '5145550101' },
  });
  assert.equal(noTurnstile.res.status, 403);
  assert.equal(noTurnstile.data.code, 'auth-required');
  const badTurnstile = await callJson(`${base}/relay/v1/registration-voice`, {
    method: 'POST', headers: { 'x-real-ip': '198.51.100.2' }, body: { phone: '5145550101', turnstileToken: 'bad-token' },
  });
  assert.equal(badTurnstile.res.status, 403);
  assert.equal(badTurnstile.data.code, 'auth-required');

  // Failed provider send refunds daily & global quota
  failSend = true;
  const failedSend = await callJson(`${base}/relay/v1/registration-voice`, {
    method: 'POST', headers: { 'x-real-ip': '198.51.100.3' }, body: { phone: '5145550101', turnstileToken: 'good-token' },
  });
  assert.equal(failedSend.res.status, 502);
  assert.equal(store.countAllVoiceChallenges('2026-11-20T00:00:00.000Z'), 0);

  // Two allowed sends for phone 1, 3rd hits per-phone daily cap
  failSend = false;
  const ok1 = await callJson(`${base}/relay/v1/registration-voice`, {
    method: 'POST', headers: { 'x-real-ip': '198.51.100.4' }, body: { phone: '5145550101', turnstileToken: 'good-token' },
  });
  assert.equal(ok1.res.status, 201);
  const ok2 = await callJson(`${base}/relay/v1/registration-voice`, {
    method: 'POST', headers: { 'x-real-ip': '198.51.100.5' }, body: { phone: '5145550101', turnstileToken: 'good-token' },
  });
  assert.equal(ok2.res.status, 201);
  const phoneCapped = await callJson(`${base}/relay/v1/registration-voice`, {
    method: 'POST', headers: { 'x-real-ip': '198.51.100.6' }, body: { phone: '5145550101', turnstileToken: 'good-token' },
  });
  assert.equal(phoneCapped.res.status, 429);
  assert.equal(phoneCapped.data.code, 'phone-rate-limited');

  // Distinct phone hits 3rd global call, then 4th hits global hourly cap
  const ok3 = await callJson(`${base}/relay/v1/registration-voice`, {
    method: 'POST', headers: { 'x-real-ip': '198.51.100.7' }, body: { phone: '5145550102', turnstileToken: 'good-token' },
  });
  assert.equal(ok3.res.status, 201);
  const globalCapped = await callJson(`${base}/relay/v1/registration-voice`, {
    method: 'POST', headers: { 'x-real-ip': '198.51.100.8' }, body: { phone: '5145550103', turnstileToken: 'good-token' },
  });
  assert.equal(globalCapped.res.status, 429);
  assert.equal(globalCapped.data.code, 'voice-rate-limited');
  assert.equal(sendCount, 4);
});
