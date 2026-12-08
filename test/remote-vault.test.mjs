import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as vaultCrypto from '../clinical/shared/vault-crypto.mjs';
import * as clinicalMetrics from '../clinical/shared/clinical-metrics.mjs';
import * as vaccDomain from '../clinical/shared/vaccination-domain.mjs';
import { standaloneDefinition } from '../clinical/consultation/handoff-definition.mjs';
import {
  createSharedMemoryStore,
  MemoryVaultAdapter,
  RemoteCloudAdapter,
  HybridMirrorAdapter,
  detectCloudSyncedFolderName,
  readIdlePrefs,
  writeIdlePrefs,
  setActiveVaultSession,
  peekActiveVaultSession,
  VAULT_ACTIVE_SESSION_KEY,
} from '../site/vault-adapters.js';
import { PharmacyVault } from '../site/pharmacy-vault.js';
import {
  createMemoryRemoteVaultStore,
  createFsRemoteVaultStore,
  createD1RemoteVaultStore,
  handleRemoteVaultRequest,
} from '../cloudflare/worker/remote-vault-core.mjs';
import { resetPagesRateLimits } from '../cloudflare/worker/pages-guard.mjs';

const MODULES = {
  crypto: vaultCrypto,
  metrics: clinicalMetrics,
  definitions: { fr: standaloneDefinition('fr') },
  vaccDomain,
};

const SAMPLE_FORM = {
  version: 1,
  locale: 'fr',
  intent: 'symptoms',
  identity: {
    firstName: 'Camille',
    lastName: 'Distante',
    phone: '5145550177',
    ramq: 'DISC89051200',
    sex: 'female',
    dateOfBirth: '1989-05-12',
  },
  answers: {
    reason: 'Renouvellement ordonnance',
    forSelf: 'yes',
  },
};

function memorySessionStorageMock() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function makeCookieJarFetch(handler) {
  const cookies = new Map();
  return async (url, init = {}) => {
    const u = new URL(url, 'https://pharmasoins.ca');
    const hdrs = new Headers(init.headers || {});
    if (init.method && init.method !== 'GET' && init.method !== 'HEAD') {
      hdrs.set('origin', u.origin);
    }
    if (cookies.size) {
      hdrs.set('cookie', [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; '));
    }
    const req = new Request(u.href, {
      method: init.method || 'GET',
      headers: hdrs,
      body: init.body,
    });
    const res = await handler(req);
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const sc of setCookies) {
      const [pair] = sc.split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) {
        const name = pair.slice(0, eq).trim();
        const val = pair.slice(eq + 1).trim();
        if (!val || /Max-Age=0\b/i.test(sc)) cookies.delete(name);
        else cookies.set(name, val);
      }
    }
    return res;
  };
}

test('split-key derivation, sync token sealing, recovery rotation, and direct-mode remote guard', async () => {
  assert.throws(() => vaultCrypto.normalizeRemoteEmail('invalid-email'), /remote-email-invalid/);
  assert.equal(vaultCrypto.normalizeRemoteEmail('  Pharma@Example.CA  '), 'pharma@example.ca');

  const saltA = vaultCrypto.generateRemoteAuthSalt();
  const saltB = vaultCrypto.generateRemoteAuthSalt();
  assert.notEqual(saltA, saltB);

  const authA1 = await vaultCrypto.deriveRemoteAuthKey({
    email: 'Pharma@Example.CA',
    passphrase: 'StrongPharmacyPassword2026!',
    authSalt: saltA,
    iterations: 310_000,
  });
  const authA2 = await vaultCrypto.deriveRemoteAuthKey({
    email: 'pharma@example.ca',
    passphrase: 'StrongPharmacyPassword2026!',
    authSalt: saltA,
    iterations: 310_000,
  });
  const authWrong = await vaultCrypto.deriveRemoteAuthKey({
    email: 'other@example.ca',
    passphrase: 'StrongPharmacyPassword2026!',
    authSalt: saltA,
    iterations: 310_000,
  });
  assert.equal(authA1, authA2);
  assert.notEqual(authA1, authWrong);

  const adapter = new MemoryVaultAdapter(createSharedMemoryStore());
  const { vault } = await PharmacyVault.create({
    adapter,
    pharmacy: { name: 'Pharmacie Test' },
    accessMode: 'direct',
    modules: MODULES,
  });
  assert.equal(vault.idleTimeoutMs, 0, 'inactivity timeout is off by default');

  const pwRes = await vault.setPasswordProtection({
    enabled: true,
    currentSecret: '',
    newPassphrase: 'RemotePassword2026!',
    iterations: 310_000,
    rotateRecovery: true,
  });
  assert.equal(pwRes.accessMode, 'passphrase');
  assert.match(pwRes.recoveryKey, /^PS-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ-]+$/);

  const rawToken = 'a'.repeat(64);
  await vault.configureRemoteSync({ enabled: true, email: 'pharma@example.ca', syncToken: rawToken });
  assert.equal(await vault.getRemoteSyncToken(), rawToken);
  await assert.rejects(
    () => vault.setPasswordProtection({ enabled: false, currentSecret: 'RemotePassword2026!' }),
    /vault-remote-requires-password/,
  );

  await vault.configureRemoteSync({ enabled: false });
  assert.equal(await vault.getRemoteSyncToken(), '');
  await vault.setPasswordProtection({ enabled: false, currentSecret: 'RemotePassword2026!' });
  assert.equal(vault.meta.accessMode, 'direct');
  vault.lock('test-done');
});

test('idle timeout defaults to 0 across sessionStorage and locks cleanly when configured', async () => {
  const prevSession = globalThis.sessionStorage;
  const prevLocal = globalThis.localStorage;
  globalThis.sessionStorage = memorySessionStorageMock();
  globalThis.localStorage = memorySessionStorageMock();
  try {
    assert.deepEqual(readIdlePrefs('a'.repeat(32)), { idleTimeoutMs: 0 });
    writeIdlePrefs('a'.repeat(32), { idleTimeoutMs: 3_600_000 });
    assert.deepEqual(readIdlePrefs('a'.repeat(32)), { idleTimeoutMs: 3_600_000 });
    assert.equal(detectCloudSyncedFolderName('OneDrive - Pharmacie'), true);
    assert.equal(detectCloudSyncedFolderName('Pharmasoins-Partage'), false);

    setActiveVaultSession({ mode: 'folder', secret: 'SecretPass1234!', direct: false, idleTimeoutMs: 0 });
    const rawZero = JSON.parse(globalThis.sessionStorage.getItem(VAULT_ACTIVE_SESSION_KEY));
    rawZero.updatedAt = Date.now() - (5 * 60 * 60_000);
    globalThis.sessionStorage.setItem(VAULT_ACTIVE_SESSION_KEY, JSON.stringify(rawZero));
    assert.ok(peekActiveVaultSession(), '0ms idle timeout survives 5 hours within the tab');

    setActiveVaultSession({ mode: 'folder', secret: 'SecretPass1234!', direct: false, idleTimeoutMs: 1_800_000 });
    const rawTimed = JSON.parse(globalThis.sessionStorage.getItem(VAULT_ACTIVE_SESSION_KEY));
    rawTimed.updatedAt = Date.now() - (2 * 60 * 60_000);
    globalThis.sessionStorage.setItem(VAULT_ACTIVE_SESSION_KEY, JSON.stringify(rawTimed));
    assert.equal(peekActiveVaultSession(), null, 'explicit idle timeout expires stale session');

    const adapter = new MemoryVaultAdapter(createSharedMemoryStore());
    let lockReason = '';
    const { vault } = await PharmacyVault.create({
      adapter,
      pharmacy: { name: 'Pharmacie Idle' },
      passphrase: 'IdlePassword2026!',
      iterations: 310_000,
      modules: MODULES,
      onLock: (reason) => { lockReason = reason; },
    });
    vault.setIdleTimeoutMs(40);
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(vault.locked, true);
    assert.equal(lockReason, 'idle-timeout');
  } finally {
    globalThis.sessionStorage = prevSession;
    globalThis.localStorage = prevLocal;
  }
});

test('remote-vault-core enforces zero-knowledge, security guards, lockout, and FS + D1+R2 stores', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'remote-vault-fs-'));
  try {
    const stores = [
      { name: 'memory', store: createMemoryRemoteVaultStore() },
      { name: 'fs', store: createFsRemoteVaultStore(dir) },
    ];
    for (const { name, store } of stores) {
      resetPagesRateLimits();
      // Non-loopback enrollment sends the code through Resend; capture it from the mocked mail.
      const sentMail = [];
      const mailFetch = async (_url, init) => {
        sentMail.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ id: 'remote-code-mail' }), { status: 200 });
      };
      const env = {
        PUBLIC_ORIGIN: 'https://pharmasoins.ca',
        REMOTE_VAULT_PEPPER: 'test-pepper',
        RESEND_API_KEY: 're_remote_vault_test_key',
        REMOTE_VAULT_ALLOW_DEV_CODE: 'true',
      };
      const noStoreRes = await handleRemoteVaultRequest(new Request('https://pharmasoins.ca/api/remote-vault/status'), env, { store: null });
      assert.equal(noStoreRes.status, 200);
      assert.equal((await noStoreRes.json()).configured, false);

      const csrfRes = await handleRemoteVaultRequest(new Request('https://pharmasoins.ca/api/remote-vault/auth-params', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
        body: JSON.stringify({ email: 'a@b.ca' }),
      }), env, { store });
      assert.equal(csrfRes.status, 403, `${name}: cross-origin refused`);

      const localAdapter = new MemoryVaultAdapter(createSharedMemoryStore());
      const pass = 'VaultRemoteTest2026!';
      const { vault } = await PharmacyVault.create({
        adapter: localAdapter,
        pharmacy: { name: `Pharmacie ${name}` },
        passphrase: pass,
        iterations: 310_000,
        modules: MODULES,
      });
      const created1 = await vault.dispatch('pharmacy-case-create', {
        firstName: 'Camille',
        lastName: 'Distante',
        phone: '5145550177',
        sex: 'female',
        dateOfBirth: '1989-05-12',
        ramq: 'DISC89051200',
        reason: 'Renouvellement ordonnance',
      });
      assert.equal(created1.ok, true);

      const fetcher = makeCookieJarFetch((req) => handleRemoteVaultRequest(req, env, { store, fetchImpl: mailFetch }));
      const startRes = await fetcher('https://pharmasoins.ca/api/remote-vault/enroll/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'Owner@Pharmacie.CA', vaultId: vault.meta.vaultId, pharmacyName: 'Pharmacie Test' }),
      });
      const startJson = await startRes.json();
      assert.equal(startJson.ok, true);
      assert.equal(startJson.devCode, undefined, 'non-loopback enrollment never returns a dev code');
      const mailedCode = (String(sentMail.at(-1)?.text ?? '').match(/\b\d{6}\b/) ?? [])[0];
      assert.match(mailedCode, /^\d{6}$/);

      const directMeta = { ...vault.meta, accessMode: 'direct', directKey: 'bad' };
      const rejectDirect = await fetcher('https://pharmasoins.ca/api/remote-vault/enroll/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'owner@pharmacie.ca',
          code: mailedCode,
          vaultId: vault.meta.vaultId,
          authSalt: vaultCrypto.generateRemoteAuthSalt(),
          clientAuthKey: vaultCrypto.generateRemoteAuthSalt(),
          meta: directMeta,
        }),
      });
      assert.equal(rejectDirect.status, 400);

      const authSalt = vaultCrypto.generateRemoteAuthSalt();
      const clientAuthKey = await vaultCrypto.deriveRemoteAuthKey({
        email: 'owner@pharmacie.ca',
        passphrase: pass,
        authSalt,
        iterations: 310_000,
      });
      const completeRes = await fetcher('https://pharmasoins.ca/api/remote-vault/enroll/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'owner@pharmacie.ca',
          code: mailedCode,
          vaultId: vault.meta.vaultId,
          authSalt,
          clientAuthKey,
          meta: vault.meta,
        }),
      });
      const completeJson = await completeRes.json();
      assert.equal(completeJson.ok, true);
      assert.match(completeJson.syncToken, /^[a-f0-9]{64}$/);

      // Reject plaintext upload
      const plainPut = await fetcher('https://pharmasoins.ca/api/remote-vault/events/2026-12/bad.enc', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-ps-remote-sync': completeJson.syncToken },
        body: JSON.stringify({ form: { firstName: 'Leak' }, iv: 'x', ct: 'y' }),
      });
      assert.equal(plainPut.status, 400);

      // Logout clears session cookie; fresh login authenticates off-site and returns authSalt (fake salt for unknown email)
      await fetcher('https://pharmasoins.ca/api/remote-vault/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      const unknownSalt1 = await (await fetcher('https://pharmasoins.ca/api/remote-vault/auth-params', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'nobody@pharmacie.ca' }),
      })).json();
      const unknownSalt2 = await (await fetcher('https://pharmasoins.ca/api/remote-vault/auth-params', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'nobody@pharmacie.ca' }),
      })).json();
      assert.equal(unknownSalt1.authSalt, unknownSalt2.authSalt);

      const realSalt = await (await fetcher('https://pharmasoins.ca/api/remote-vault/auth-params', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@pharmacie.ca' }),
      })).json();
      assert.equal(realSalt.authSalt, authSalt);

      // 5 wrong logins trigger 429 lockout
      for (let i = 0; i < 5; i += 1) {
        const failRes = await fetcher('https://pharmasoins.ca/api/remote-vault/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'owner@pharmacie.ca', clientAuthKey: 'wrong'.repeat(6) }),
        });
        assert.equal(failRes.status, i < 4 ? 401 : 429);
      }

      // Reset lockout directly in test store and clear the per-IP failure gate to verify a valid login.
      await store.updateAccount(vault.meta.vaultId, { failedAttempts: 0, lockedUntil: 0 });
      resetPagesRateLimits();
      const loginRes = await fetcher('https://pharmasoins.ca/api/remote-vault/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'owner@pharmacie.ca', clientAuthKey }),
      });
      assert.equal((await loginRes.json()).ok, true);

      // Offline-first HybridMirrorAdapter tests
      await vault.configureRemoteSync({ enabled: true, email: 'owner@pharmacie.ca', syncToken: completeJson.syncToken });
      let networkDown = true;
      const flakyFetch = async (url, init = {}) => {
        if (networkDown) throw new Error('network-down');
        return fetcher(url, init);
      };
      const remoteAdapter = new RemoteCloudAdapter({ baseUrl: 'https://pharmasoins.ca', syncToken: completeJson.syncToken, fetchImpl: flakyFetch });
      const hybrid = new HybridMirrorAdapter({ localAdapter, remoteAdapter });
      vault.adapter = hybrid;
      const created2 = await vault.dispatch('pharmacy-case-create', {
        firstName: 'Jean',
        lastName: 'HorsLigne',
        phone: '5145550188',
        sex: 'male',
        dateOfBirth: '1985-03-04',
        ramq: 'HORJ85030400',
        reason: 'Hors ligne au labo',
      });
      assert.equal(created2.ok, true);
      assert.equal(hybrid.remoteState, 'offline', 'local write succeeds even when remote is down');
      assert.equal(vault.cases.size, 2);

      networkDown = false;
      const syncStats = await hybrid.syncMirror();
      assert.equal(syncStats.ok, true);
      assert.ok(syncStats.pushedEvents >= 2);
      assert.equal(hybrid.remoteState, 'synced');

      // Remote browser unlocks using cookie session only (zero syncToken needed!) and creates a new case
      const remoteBrowserAdapter = new RemoteCloudAdapter({ baseUrl: 'https://pharmasoins.ca', fetchImpl: fetcher });
      const remoteVault = await PharmacyVault.unlock({ adapter: remoteBrowserAdapter, secret: pass, modules: MODULES });
      assert.equal(remoteVault.cases.size, 2);
      const createdRemote = await remoteVault.dispatch('pharmacy-case-create', {
        firstName: 'Paul',
        lastName: 'Distant',
        phone: '5145550199',
        sex: 'male',
        dateOfBirth: '1990-01-15',
        ramq: 'DISP90011500',
        reason: 'Créé à distance',
      });
      assert.equal(createdRemote.ok, true);

      await vault.syncNow();
      assert.equal(vault.cases.size, 3, 'lab hybrid adapter pulls remote-created consultation');

      // Delete remote account + verify login fails afterward
      const delRes = await fetcher('https://pharmasoins.ca/api/remote-vault/account', {
        method: 'DELETE',
        headers: { 'x-ps-remote-sync': completeJson.syncToken },
      });
      assert.equal(delRes.status, 200);
      const afterDelLogin = await fetcher('https://pharmasoins.ca/api/remote-vault/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'owner@pharmacie.ca', clientAuthKey }),
      });
      assert.equal(afterDelLogin.status, 401);

      vault.lock('done');
      remoteVault.lock('done');
    }

    // Smoke-check D1+R2 store wrapper SQL binding contract with mock DB + R2
    const ops = [];
    const r2 = new Map();
    const mockDb = {
      prepare(sql) {
        return {
          bind(...args) {
            ops.push({ sql, args });
            return {
              first: async () => null,
              all: async () => ({ results: [] }),
              run: async () => ({ success: true }),
            };
          },
        };
      },
    };
    const mockR2 = {
      put: async (k, v) => r2.set(k, v),
      get: async (k) => (r2.has(k) ? { text: async () => r2.get(k) } : null),
      delete: async (k) => r2.delete(k),
    };
    const d1Store = createD1RemoteVaultStore(mockDb, mockR2);
    await d1Store.putBlob({ vaultId: 'b'.repeat(32), blobKey: 'snapshot', kind: 'snapshot', payloadText: '{"v":1}', updatedAt: 100 });
    assert.equal(r2.get(`vaults/${'b'.repeat(32)}/snapshot.json`), '{"v":1}');
    assert.ok(ops.some((o) => o.sql.includes('INSERT INTO remote_vault_blobs')));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('remote-vault never leaks dev codes off-loopback, does not enumerate emails, requires re-enroll auth, and isolates login lockouts per IP', async () => {
  resetPagesRateLimits();
  const loopback = 'http://127.0.0.1:8796';
  const publicOrigin = 'https://pharmasoins.ca';
  const pass = 'RemoteVaultGuard2026!';
  const created = await vaultCrypto.createVaultMeta({
    pharmacy: { name: 'Pharmacie Remote Guard' },
    passphrase: pass,
    iterations: 310_000,
  });
  const vaultId = created.meta.vaultId;
  const email = 'guard@pharmacie.example';
  const authSalt = vaultCrypto.generateRemoteAuthSalt();
  const clientAuthKey = await vaultCrypto.deriveRemoteAuthKey({ email, passphrase: pass, authSalt, iterations: 310_000 });

  const env = {
    PUBLIC_ORIGIN: publicOrigin,
    REMOTE_VAULT_PEPPER: 'guard-pepper',
    REMOTE_VAULT_ALLOW_DEV_CODE: 'true',
  };
  const store = createMemoryRemoteVaultStore();
  const call = (url, body) => handleRemoteVaultRequest(new Request(`${url}`, {
    method: 'POST',
    headers: { origin: new URL(url).origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }), env, { store });
  const jar = makeCookieJarFetch((req) => handleRemoteVaultRequest(req, env, { store }));

  // Non-loopback live origin must refuse an unconfigured email provider without leaking a dev code.
  const leakRes = await handleRemoteVaultRequest(new Request(`${publicOrigin}/api/remote-vault/enroll/start`, {
    method: 'POST',
    headers: { origin: publicOrigin, 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'leak@pharmacie.example', vaultId: 'a'.repeat(32) }),
  }), env, { store });
  assert.equal(leakRes.status, 503);
  const leakBody = await leakRes.json();
  assert.equal(leakBody.code, 'email-unavailable');
  assert.equal('devCode' in leakBody, false);
  assert.doesNotMatch(JSON.stringify(leakBody), /devCode|[a-f0-9]{6}/i);

  // Enroll on loopback so the isolated dev code is available and the session cookie is captured.
  const start = await jar(`${loopback}/api/remote-vault/enroll/start`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, vaultId }),
  });
  assert.equal(start.status, 200);
  const { devCode } = await start.json();
  assert.match(devCode, /^\d{6}$/);
  const complete = await jar(`${loopback}/api/remote-vault/enroll/complete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email,
      code: devCode,
      vaultId,
      authSalt,
      clientAuthKey,
      meta: created.meta,
    }),
  });
  assert.equal(complete.status, 200);
  assert.equal((await complete.json()).ok, true);

  // An already-registered email with a different vault id returns 200, never 409/email-in-use.
  const nonEnumeration = await call(`${publicOrigin}/api/remote-vault/enroll/start`, {
    email,
    vaultId: 'b'.repeat(32),
  });
  assert.equal(nonEnumeration.status, 200);
  const nonEnumerationBody = await nonEnumeration.json();
  assert.equal(nonEnumerationBody.ok, true);
  assert.equal(nonEnumerationBody.simulated, false);
  assert.match(nonEnumerationBody.challengeId, /^[a-f0-9]{32}$/);

  // Existing vault re-enrollment requires a session cookie or a sync token.
  const startNoAuth = await call(`${publicOrigin}/api/remote-vault/enroll/start`, { email, vaultId });
  assert.equal(startNoAuth.status, 401);
  assert.equal((await startNoAuth.json()).code, 'reenroll-auth-required');
  const completeNoAuth = await call(`${publicOrigin}/api/remote-vault/enroll/complete`, {
    email,
    code: '123456',
    vaultId,
    authSalt: vaultCrypto.generateRemoteAuthSalt(),
    clientAuthKey: vaultCrypto.generateRemoteAuthSalt(),
    meta: created.meta,
  });
  assert.equal(completeNoAuth.status, 401);
  assert.equal((await completeNoAuth.json()).code, 'reenroll-auth-required');

  // The session issued at enrollment authenticates a later re-enroll flow.
  const authedStart = await jar(`${loopback}/api/remote-vault/enroll/start`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, vaultId }),
  });
  assert.equal(authedStart.status, 200);
  const { devCode: reenrollCode } = await authedStart.json();
  assert.match(reenrollCode, /^\d{6}$/);
  const nextAuthSalt = vaultCrypto.generateRemoteAuthSalt();
  const nextClientAuthKey = await vaultCrypto.deriveRemoteAuthKey({ email, passphrase: pass, authSalt: nextAuthSalt, iterations: 310_000 });
  const authedComplete = await jar(`${loopback}/api/remote-vault/enroll/complete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email,
      code: reenrollCode,
      vaultId,
      authSalt: nextAuthSalt,
      clientAuthKey: nextClientAuthKey,
      meta: created.meta,
    }),
  });
  assert.equal(authedComplete.status, 200);
  assert.equal((await authedComplete.json()).ok, true);

  // Per-IP failure lockout must never lock out a different IP.
  resetPagesRateLimits();
  for (let i = 0; i < 5; i += 1) {
    const failRes = await handleRemoteVaultRequest(new Request(`${publicOrigin}/api/remote-vault/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.10' },
      body: JSON.stringify({ email, clientAuthKey: 'wrong'.repeat(8) }),
    }), env, { store });
    assert.equal(failRes.status, i < 4 ? 401 : 429, `attempt ${i + 1}`);
    if (i === 4) assert.equal((await failRes.json()).code, 'signin-locked');
  }

  const otherIpLogin = await handleRemoteVaultRequest(new Request(`${publicOrigin}/api/remote-vault/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.20' },
    body: JSON.stringify({ email, clientAuthKey: nextClientAuthKey }),
  }), env, { store });
  assert.equal(otherIpLogin.status, 200);
  assert.equal((await otherIpLogin.json()).ok, true);

  const unknownLogin = await handleRemoteVaultRequest(new Request(`${publicOrigin}/api/remote-vault/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.30' },
    body: JSON.stringify({ email: 'unknown@pharmacie.example', clientAuthKey: 'not-a-real-key-value' }),
  }), env, { store });
  assert.equal(unknownLogin.status, 401);
  assert.equal((await unknownLogin.json()).code, 'credentials-invalid');
});
