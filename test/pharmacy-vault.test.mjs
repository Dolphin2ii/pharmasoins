import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { qrMatrixAuto } from '../clinical/qr.mjs';
import * as vaultCrypto from '../clinical/shared/vault-crypto.mjs';
import * as clinicalMetrics from '../clinical/shared/clinical-metrics.mjs';
import * as vaccDomain from '../clinical/shared/vaccination-domain.mjs';
import { standaloneDefinition } from '../clinical/consultation/handoff-definition.mjs';
import { createSharedMemoryStore, MemoryVaultAdapter } from '../site/vault-adapters.js';
import { PharmacyVault } from '../site/pharmacy-vault.js';
import { buildPages, CSP } from '../scripts/build-pages.mjs';
import { startVaultServer } from '../scripts/pharmacy-vault-server.mjs';

const require = createRequire(import.meta.url);
let jsQR = null;
for (const candidate of [process.env.JSQR_MODULE, 'jsqr'].filter(Boolean)) {
  try {
    jsQR = require(candidate);
    break;
  } catch { /* optional outside browser CI job */ }
}

const SAMPLE_FORM = {
  version: 1,
  locale: 'fr',
  intent: 'symptoms',
  identity: {
    firstName: 'Camille',
    lastName: 'Fictive',
    phone: '5145550199',
    ramq: 'FICC91041012',
    sex: 'female',
    dateOfBirth: '1991-04-10',
  },
  answers: {
    reason: 'Douleur gorge depuis 2 jours',
    forSelf: 'yes',
    intensity: 6,
  },
};

function decodeMatrixWithJsQr(rows) {
  const quiet = 4;
  const scale = 4;
  const n = rows.length;
  const dim = (n + quiet * 2) * scale;
  const rgba = new Uint8ClampedArray(dim * dim * 4).fill(255);
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      if (rows[y][x] !== '1') continue;
      for (let dy = 0; dy < scale; dy += 1) {
        for (let dx = 0; dx < scale; dx += 1) {
          const px = ((y + quiet) * scale + dy) * dim + ((x + quiet) * scale + dx);
          rgba[px * 4] = 0;
          rgba[px * 4 + 1] = 0;
          rgba[px * 4 + 2] = 0;
        }
      }
    }
  }
  return jsQR(rgba, dim, dim, { inversionAttempts: 'dontInvert' })?.data ?? null;
}

test('qrMatrixAuto selects compact valid versions for small, medium and large payloads', () => {
  for (const size of [120, 600, 1400]) {
    const payload = `PSV1:${'A'.repeat(size - 5)}`;
    const qr = qrMatrixAuto(payload);
    assert.ok(qr && Array.isArray(qr.rows) && qr.rows.length >= 57, `expected matrix >= 57 for ${size}`);
    assert.equal(qr.rows.length, qr.size);
    assert.equal(qr.rows.length, qr.rows[0].length, 'square QR matrix');
    for (const row of qr.rows) assert.match(row, /^[01]+$/);
    if (jsQR) {
      assert.equal(decodeMatrixWithJsQr(qr.rows), payload, `jsQR round-trip for ${size} bytes`);
    }
  }
  for (const [version, byteLen] of [
    [10, 270], [11, 272], [12, 322], [13, 368], [14, 426], [15, 459], [16, 521], [17, 587],
    [18, 645], [19, 719], [20, 793], [21, 859], [22, 930], [23, 1004], [24, 1092], [25, 1172],
    [26, 1274], [27, 1368], [28, 1466], [29, 1529], [30, 1629], [31, 1733], [32, 1841], [33, 1953],
    [34, 2069], [35, 2189], [36, 2304], [37, 2432], [38, 2564], [39, 2700], [40, 2810],
  ]) {
    const payload = 'A'.repeat(byteLen);
    const qr = qrMatrixAuto(payload);
    assert.equal(qr.version, version, `expected V${version} for ${byteLen} bytes`);
    assert.equal(qr.ecl, 'L');
    assert.equal(qr.rows.length, qr.size);
    if (jsQR) {
      assert.equal(decodeMatrixWithJsQr(qr.rows), payload, `jsQR round-trip for V${version}`);
    }
  }
  assert.throws(() => qrMatrixAuto('X'.repeat(3000)));
});

test('vault-crypto handles key derivation, sealing, backups, ECDH inbox and offline QRs', async () => {
  assert.equal(vaultCrypto.DEFAULT_KDF_ITERATIONS, 600_000);
  const FAST_KDF = 10_000;

  const created = await vaultCrypto.createVaultMeta({
    pharmacy: { name: 'Pharmacie Fictive Nord', address: '100 Rue Test', phone: '5145550101' },
    passphrase: 'secret-passphrase-2026',
    iterations: FAST_KDF,
  });
  assert.equal(created.meta.format, 'pharmasoins-vault-meta');
  assert.match(created.recoveryKey, /^PS-[A-Z0-9-]+$/);

  const unlockedPass = await vaultCrypto.unlockVaultMeta(created.meta, 'secret-passphrase-2026');
  assert.equal(unlockedPass.unlockedWith, 'passphrase');

  // Normalized recovery key (spaces + lowercase) also unlocks.
  const messyRecovery = ` ${created.recoveryKey.toLowerCase().replace(/-/g, ' ')} `;
  const unlockedRecovery = await vaultCrypto.unlockVaultMeta(created.meta, messyRecovery);
  assert.equal(unlockedRecovery.unlockedWith, 'recovery');

  await assert.rejects(() => vaultCrypto.unlockVaultMeta(created.meta, 'wrong-passphrase-2026'), /vault-unlock-failed/);

  // Passphrase rotation invalidates the old passphrase while keeping access intact.
  const rotatedMeta = await vaultCrypto.changeVaultPassphrase(created.meta, created.recoveryKey, 'new-passphrase-2026', FAST_KDF);
  await assert.rejects(() => vaultCrypto.unlockVaultMeta(rotatedMeta, 'secret-passphrase-2026'), /vault-unlock-failed/);
  const reunlocked = await vaultCrypto.unlockVaultMeta(rotatedMeta, 'new-passphrase-2026');
  assert.equal(reunlocked.unlockedWith, 'passphrase');

  // Event & snapshot AES-GCM sealing + tamper resistance.
  const ev = { id: 'ev001', ts: 1700000000000, deviceId: 'dev1', type: 'case.state', entityId: 'c1', payload: { id: 'c1', status: 'done' } };
  const sealedEv = await vaultCrypto.sealEvent(unlockedPass.vmk, created.meta.vaultId, ev);
  assert.deepEqual(await vaultCrypto.openEvent(unlockedPass.vmk, created.meta.vaultId, sealedEv), ev);
  await assert.rejects(() => vaultCrypto.openEvent(unlockedPass.vmk, created.meta.vaultId, { ...sealedEv, ts: sealedEv.ts + 1 }));

  const snap = { v: 1, revision: 3, cases: [{ id: 'c1' }] };
  const sealedSnap = await vaultCrypto.sealSnapshot(unlockedPass.vmk, created.meta.vaultId, snap);
  assert.deepEqual(await vaultCrypto.openSnapshot(unlockedPass.vmk, created.meta.vaultId, sealedSnap), snap);
  await assert.rejects(() => vaultCrypto.openSnapshot(unlockedPass.vmk, created.meta.vaultId, { ...sealedSnap, revision: 4 }));

  // Encrypted backup export, SHA-256 verification and corruption detection.
  const backupObj = await vaultCrypto.exportEncryptedBackup({ revision: 3, cases: [{ id: 'c1' }], followUps: [] }, created.meta, 'backup-pass-2026', FAST_KDF);
  const openedBackup = await vaultCrypto.inspectAndOpenBackup(backupObj, 'backup-pass-2026');
  assert.equal(openedBackup.header.counts.cases, 1);
  assert.equal(openedBackup.state.cases[0].id, 'c1');
  await assert.rejects(() => vaultCrypto.inspectAndOpenBackup(backupObj, 'wrong-backup-pass'), /backup-decrypt-failed/);
  await assert.rejects(() => vaultCrypto.inspectAndOpenBackup({ ...backupObj, sha256: '0'.repeat(64) }, 'backup-pass-2026'));

  // ECDH P-256 kiosk inbox submission sealing.
  const compactPub = vaultCrypto.encodePublicKeyCompact(created.meta.inboxIdentity.publicJwk);
  const decodedPub = vaultCrypto.decodePublicKeyCompact(compactPub);
  const inboxEnv = await vaultCrypto.sealInboxSubmission(decodedPub, created.meta.vaultId, { form: SAMPLE_FORM, approach: 'tablet' });
  const inboxPlain = await vaultCrypto.openInboxSubmission(created.inboxPrivateJwk, created.meta.vaultId, inboxEnv);
  assert.equal(inboxPlain.form.identity.firstName, 'Camille');
  await assert.rejects(() => vaultCrypto.openInboxSubmission(created.inboxPrivateJwk, 'wrong'.padEnd(32, '0'), inboxEnv));

  // Walk-in offline PIN QR (`PSQ1:...`) and serverless pharmacy-locked QR (`PSV1:...`).
  const pinQr = await vaultCrypto.encodePinQr(SAMPLE_FORM, { pin: '482910', iterations: FAST_KDF });
  assert.equal(vaultCrypto.parseQrPayloadKind(pinQr.payload), 'pin-qr');
  const pinDecoded = await vaultCrypto.decodePinQr(pinQr.payload, '482910');
  assert.equal(pinDecoded.form.answers.reason, SAMPLE_FORM.answers.reason);
  await assert.rejects(() => vaultCrypto.decodePinQr(pinQr.payload, '000000'), /pin-qr-decrypt-failed/);

  const vaultQr = await vaultCrypto.encodeVaultQr(SAMPLE_FORM, decodedPub, created.meta.vaultId);
  assert.equal(vaultCrypto.parseQrPayloadKind(vaultQr), 'vault-qr');
  assert.ok(vaultQr.length < 800, `expected compact binary PSV1 payload < 800 chars, got ${vaultQr.length}`);
  const vaultDecoded = await vaultCrypto.decodeVaultQr(vaultQr, created.inboxPrivateJwk, created.meta.vaultId);
  assert.equal(vaultDecoded.form.identity.lastName, 'Fictive');
  const otherVault = await vaultCrypto.createVaultMeta({ pharmacy: { name: 'Autre' }, passphrase: 'other-passphrase-2026', iterations: FAST_KDF });
  await assert.rejects(() => vaultCrypto.decodeVaultQr(vaultQr, otherVault.inboxPrivateJwk, created.meta.vaultId), /vault-qr-wrong-pharmacy/);

  // Legacy JSON v1 PSV1 payloads remain readable for backwards compatibility.
  const ephPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const ephPrivJwk = await crypto.subtle.exportKey('jwk', ephPair.privateKey);
  const ephPubJwk = vaultCrypto.publicJwk(await crypto.subtle.exportKey('jwk', ephPair.publicKey));
  const legacySid = '0123456789abcdef0123456789abcdef';
  const legacyKid = await vaultCrypto.keyIdFor(decodedPub);
  const privKey = await crypto.subtle.importKey('jwk', ephPrivJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const pubKey = await crypto.subtle.importKey('jwk', decodedPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: pubKey }, privKey, 256);
  const enc = new TextEncoder();
  const salt = await crypto.subtle.digest('SHA-256', enc.encode(`${legacySid}|${created.meta.vaultId}|${ephPubJwk.x}|${decodedPub.x}`));
  const hkdfBase = await crypto.subtle.importKey('raw', shared, { name: 'HKDF' }, false, ['deriveKey']);
  const aesKey = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('pharmasoins-vault-inbox-v1') },
    hkdfBase,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const legacyIv = crypto.getRandomValues(new Uint8Array(12));
  const legacyPlain = await vaultCrypto.compressBytes(enc.encode(vaultCrypto.canonicalJson({ v: 1, createdAt: '2026-12-07T00:00:00.000Z', form: SAMPLE_FORM })));
  const legacyCt = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: legacyIv, additionalData: enc.encode(`PSV1|${created.meta.vaultId}|${legacySid}|${legacyKid}`) },
    aesKey,
    legacyPlain,
  ));
  const legacyEnv = {
    v: 1, sid: legacySid, kid: legacyKid, e: [ephPubJwk.x, ephPubJwk.y],
    iv: vaultCrypto.toBase64Url(legacyIv), ct: vaultCrypto.toBase64Url(legacyCt),
  };
  const legacyVaultQr = `PSV1:${vaultCrypto.toBase64Url(enc.encode(JSON.stringify(legacyEnv)))}`;
  const legacyDecoded = await vaultCrypto.decodeVaultQr(legacyVaultQr, created.inboxPrivateJwk, created.meta.vaultId);
  assert.equal(legacyDecoded.submissionId, legacySid);
  assert.equal(legacyDecoded.form.identity.firstName, 'Camille');
});

test('PharmacyVault merges concurrent sections, deduplicates kiosk inbox drops and restores snapshots cleanly', async () => {
  const store = createSharedMemoryStore();
  const modules = {
    crypto: vaultCrypto,
    metrics: clinicalMetrics,
    definitions: { fr: standaloneDefinition('fr') },
  };
  const FAST_KDF = 10_000;

  const adapter1 = new MemoryVaultAdapter(store, 'Poste 1');
  const adapter2 = new MemoryVaultAdapter(store, 'Poste 2');
  const { vault: v1 } = await PharmacyVault.create({
    adapter: adapter1,
    pharmacy: { name: 'Pharmacie Multi-Postes', address: '123 Rue Principale', phone: '5145550100' },
    passphrase: 'pharmacy-vault-2026',
    iterations: FAST_KDF,
    modules,
    deviceId: 'ws1',
    compactThreshold: 50,
    idleTimeoutMs: 0,
  });
  const v2 = await PharmacyVault.unlock({
    adapter: adapter2,
    secret: 'pharmacy-vault-2026',
    modules,
    deviceId: 'ws2',
    compactThreshold: 50,
    idleTimeoutMs: 0,
  });

  // 1. Workstation 1 creates a case; Workstation 2 receives it.
  const created = await v1.dispatch('pharmacy-case-create', {
    firstName: 'Marc', lastName: 'Concurrent', phone: '5145550111',
    sex: 'male', dateOfBirth: '1980-02-02', ramq: 'CONM80020212', reason: 'Suivi tension',
  });
  assert.equal(created.ok, true);
  await v2.syncNow();
  assert.equal(v2.cases.has(created.id), true);

  // 2. Concurrent edits to different dossier sections preserve both changes after sync.
  await v1.dispatch('pharmacy-case-clinical', {
    id: created.id,
    techComplements: { smoking: 'yes', allergies: 'Aucune allergie connue', intolerances: 'Aucune intolérance connue' },
    vitals: [{ id: 'vit-1', kind: 'blood-pressure', measuredOn: '2026-12-01', sbp: 132, dbp: 84 }],
    confirmTech: true,
    techInitials: 'TC',
  });
  await v2.dispatch('pharmacy-case-clinical', {
    id: created.id,
    evaluation: { assessment: 'Ajustement envisagé', template: 'soap', pharmInitials: 'PH' },
    pl67: { activityCategory: 'chronic-followup', confirmed: true, dimensions: {} },
  });
  await Promise.all([v1.syncNow(), v2.syncNow()]);
  await Promise.all([v1.syncNow(), v2.syncNow()]);

  for (const v of [v1, v2]) {
    const c = await v.dispatch('pharmacy-case', { id: created.id });
    assert.equal(c.clinical.techInitials, 'TC');
    assert.equal(c.clinical.techComplements.smoking, 'yes');
    assert.equal(c.clinical.vitals.length, 1);
    assert.equal(c.clinical.evaluation.pharmInitials, 'PH');
    assert.equal(c.clinical.evaluation.template, 'soap');
    assert.equal(c.clinical.pl67.confirmed, true);
    assert.equal(c.workflowSteps.tech_confirmed, true);
    assert.equal(c.workflowSteps.pharmacist_eval, true);
    const listed = await v.dispatch('pharmacy-cases', {});
    const row = listed.cases.find((item) => item.id === created.id);
    assert.ok(row?.searchText?.includes('Marc Concurrent'));
    assert.ok(row?.searchText?.includes('Suivi tension'));
    assert.ok(row?.searchText?.includes('Ajustement envisagé'));
  }

  // 3. Simultaneous inbox ingestion on both workstations deduplicates to 1 tablet case.
  const pub = vaultCrypto.decodePublicKeyCompact(vaultCrypto.encodePublicKeyCompact(v1.meta.inboxIdentity.publicJwk));
  const envelope = await vaultCrypto.sealInboxSubmission(pub, v1.meta.vaultId, {
    form: SAMPLE_FORM, approach: 'tablet', urgency: 'semi-urgent',
  });
  await adapter1.writeInboxFile(`1700000000001_${envelope.submissionId}.inbox.enc`, envelope);
  await Promise.all([v1.syncNow(), v2.syncNow()]);
  await Promise.all([v1.syncNow(), v2.syncNow()]);
  assert.equal(v1.cases.size, 2);
  assert.equal(v2.cases.size, 2);
  assert.equal((await adapter1.listInboxFiles()).length, 0);
  const tabletCase = [...v2.cases.values()].find((c) => c.approach === 'tablet');
  assert.equal(tabletCase?.form?.identity?.firstName, 'Camille');

  // 4. Offline PIN QR (`PSQ1:`) and vault QR (`PSV1:`) claim actions.
  const pinQr = await vaultCrypto.encodePinQr(
    { ...SAMPLE_FORM, identity: { ...SAMPLE_FORM.identity, firstName: 'SansReseau' } },
    { pin: '135790', iterations: FAST_KDF },
  );
  assert.equal((await v1.dispatch('pharmacy-claim', { ref: pinQr.payload })).code, 'pin-required');
  assert.equal((await v1.dispatch('pharmacy-claim', { ref: pinQr.payload, pin: '999999' })).code, 'pin-qr-decrypt-failed');
  const pinClaimed = await v1.dispatch('pharmacy-claim', { ref: pinQr.payload, pin: '135790', confirm: true });
  assert.equal(pinClaimed.ok, true);
  await v2.syncNow();
  assert.equal(v2.cases.size, 3);

  // 5. Compaction + cold Workstation 3 load + encrypted backup export & restore propagation.
  const backupJson = await v1.exportBackup('restore-secret-2026', FAST_KDF);
  const extra = await v1.dispatch('pharmacy-case-create', { firstName: 'Extra', lastName: 'Case', phone: '5145550198' });
  assert.equal(extra.ok, true);
  await v2.syncNow();
  assert.equal(v2.cases.size, 4);

  await v1.restoreBackup(backupJson, 'restore-secret-2026');
  await v2.syncNow();
  assert.equal(v1.cases.size, 3);
  assert.equal(v2.cases.size, 3);
  assert.equal(v2.cases.has(extra.id), false);

  await v1.compactNow();
  const v3 = await PharmacyVault.unlock({
    adapter: new MemoryVaultAdapter(store, 'Poste 3'),
    secret: 'pharmacy-vault-2026',
    modules,
    deviceId: 'ws3',
    idleTimeoutMs: 0,
  });
  assert.equal(v3.cases.size, 3);

  v1.lock('test');
  v2.lock('test');
  v3.lock('test');
});

test('pharmacy-vault-server serves CSP-compliant pages, syncs vault files, streams SSE and enforces kiosk isolation', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vault-srv-test-'));
  const distDir = path.join(root, 'dist');
  const vaultDir = path.join(root, 'vault');
  buildPages({ outDir: distDir });
  const srv = await startVaultServer({ dir: vaultDir, distDir, port: 0, host: '127.0.0.1' });

  const abortSse = new AbortController();
  let sseText = '';
  const sseDone = (async () => {
    const res = await fetch(`${srv.origin}/api/vault/stream`, { signal: abortSse.signal });
    assert.equal(res.status, 200);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        sseText += decoder.decode(value, { stream: true });
        if (sseText.includes('event: inbox')) break;
      }
    } catch { /* aborted at end */ }
  })();

  try {
    const pageRes = await fetch(`${srv.origin}/tableau`);
    assert.equal(pageRes.status, 200);
    assert.equal(pageRes.headers.get('content-security-policy'), CSP);
    assert.equal(pageRes.headers.get('x-frame-options'), 'DENY');

    const health = await (await fetch(`${srv.origin}/api/vault/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.mode, 'lan-vault');
    assert.equal(health.hasMeta, false);

    const created = await vaultCrypto.createVaultMeta({
      pharmacy: { name: 'Pharmacie Serveur' },
      passphrase: 'server-passphrase-2026',
      iterations: 10_000,
    });
    const kioskSecret = 'kiosk-bearer-token-2026';
    const meta = {
      ...created.meta,
      kiosk: {
        enabled: true,
        mode: 'lan',
        pairingTokenHash: crypto.createHash('sha256').update(kioskSecret).digest('hex'),
        updatedAt: Date.now(),
      },
    };
    const putMeta = await fetch(`${srv.origin}/api/vault/meta`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(meta),
    });
    assert.equal(putMeta.status, 200);

    // Encrypted event & snapshot round-trip.
    const sealedEv = await vaultCrypto.sealEvent(created.vmk, meta.vaultId, {
      id: 'ev_srv_1', ts: 1700000000000, deviceId: 'dev1', type: 'settings.set', entityId: null, payload: { callbacks: true },
    });
    assert.equal((await fetch(`${srv.origin}/api/vault/events/2026-12/1700000000000_dev1_ev_srv_1.enc`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sealedEv),
    })).status, 201);
    const listEv = await (await fetch(`${srv.origin}/api/vault/events`)).json();
    assert.deepEqual(listEv.files, ['2026-12/1700000000000_dev1_ev_srv_1.enc']);

    const sealedSnap = await vaultCrypto.sealSnapshot(created.vmk, meta.vaultId, { v: 1, revision: 1, cases: [] });
    assert.equal((await fetch(`${srv.origin}/api/vault/snapshot`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sealedSnap),
    })).status, 200);
    const manifest = await (await fetch(`${srv.origin}/api/vault/manifest`)).json();
    assert.equal(manifest.hasSnapshot, true);

    // Kiosk dropbox security checks: rejects missing/wrong token, rejects plaintext, blocks GET with kiosk token.
    const pub = created.meta.inboxIdentity.publicJwk;
    const sealedInbox = await vaultCrypto.sealInboxSubmission(pub, meta.vaultId, { form: SAMPLE_FORM, approach: 'tablet' });
    assert.equal((await fetch(`${srv.origin}/api/vault/inbox`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sealedInbox),
    })).status, 401);
    assert.equal((await fetch(`${srv.origin}/api/vault/inbox`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${kioskSecret}` },
      body: JSON.stringify({ form: SAMPLE_FORM }),
    })).status, 400);
    assert.equal((await fetch(`${srv.origin}/api/vault/events`, {
      headers: { authorization: `Bearer ${kioskSecret}` },
    })).status, 403);
    assert.equal((await fetch(`${srv.origin}/api/vault/inbox`, {
      headers: { authorization: `Bearer ${kioskSecret}` },
    })).status, 403);
    assert.equal((await fetch(`${srv.origin}/api/vault/inbox`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${kioskSecret}` },
      body: JSON.stringify(sealedInbox),
    })).status, 201);

    await sseDone;
    assert.match(sseText, /event: ready/);
    assert.match(sseText, /event: meta/);
    assert.match(sseText, /event: inbox/);
  } finally {
    abortSse.abort();
    await sseDone.catch(() => {});
    await srv.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('extractQrPayload, waiting-room PSV1 URLs, URL-wrapped claims and extended pharmacy metadata work together', async () => {
  const store = createSharedMemoryStore();
  const modules = {
    crypto: vaultCrypto,
    metrics: clinicalMetrics,
    definitions: { fr: standaloneDefinition('fr') },
  };
  const FAST_KDF = 10_000;
  const adapter = new MemoryVaultAdapter(store, 'Poste Principal');
  const { vault } = await PharmacyVault.create({
    adapter,
    pharmacy: {
      name: 'Pharmacie Quartier',
      address: '200 Avenue des Pins, Montréal QC H2W 1R9',
      phone: '514-555-0190',
      fax: '514-555-0191',
      email: 'equipe@quartier.example',
      applicantName: 'Dre Claire Tremblay',
      termsVersion: '2026-12-04-v1',
    },
    passphrase: 'pharmacy-url-qr-pass-2026',
    iterations: FAST_KDF,
    modules,
    deviceId: 'ws-url',
    idleTimeoutMs: 0,
  });

  assert.equal(vault.meta.pharmacy.fax, '514-555-0191');
  assert.equal(vault.meta.pharmacy.email, 'equipe@quartier.example');
  assert.equal(vault.meta.pharmacy.applicantName, 'Dre Claire Tremblay');
  assert.equal(vault.meta.pharmacy.termsVersion, '2026-12-04-v1');

  const posterUrl = vault.buildWaitingRoomUrl({ origin: 'http://127.0.0.1:8796' });
  const parsedPoster = new URL(posterUrl);
  assert.equal(parsedPoster.pathname, '/formulaire');
  const posterHash = new URLSearchParams(parsedPoster.hash.slice(1));
  assert.equal(posterHash.get('mode'), 'qr');
  assert.equal(posterHash.get('patient'), '1');
  assert.equal(posterHash.get('v'), vault.meta.vaultId);
  assert.equal(posterHash.get('pn'), 'Pharmacie Quartier');

  const pub = vaultCrypto.decodePublicKeyCompact(posterHash.get('pk'));
  const rawVaultQr = await vaultCrypto.encodeVaultQr(
    { ...SAMPLE_FORM, identity: { ...SAMPLE_FORM.identity, firstName: 'PosterPatient' } },
    pub,
    vault.meta.vaultId,
  );
  const fullVaultQrUrl = `http://127.0.0.1:8796/remise#v=${rawVaultQr}`;

  const pinQr = await vaultCrypto.encodePinQr(
    { ...SAMPLE_FORM, identity: { ...SAMPLE_FORM.identity, firstName: 'DomicilePatient' } },
    { pin: '246810', iterations: FAST_KDF },
  );
  const fullPinQrUrl = `http://127.0.0.1:8796/remise#q=${pinQr.payload}`;
  const relayHex = 'a'.repeat(64);
  const fullRelayUrl = `https://pharmasoins.ca/remise#r=${relayHex}`;

  assert.equal(vaultCrypto.extractQrPayload(rawVaultQr), rawVaultQr);
  assert.equal(vaultCrypto.extractQrPayload(fullVaultQrUrl), rawVaultQr);
  assert.equal(vaultCrypto.extractQrPayload(`#v=${rawVaultQr}`), rawVaultQr);
  assert.equal(vaultCrypto.extractQrPayload(pinQr.payload), pinQr.payload);
  assert.equal(vaultCrypto.extractQrPayload(fullPinQrUrl), pinQr.payload);
  assert.equal(vaultCrypto.extractQrPayload(`#q=${pinQr.payload}`), pinQr.payload);
  assert.equal(vaultCrypto.extractQrPayload(fullRelayUrl), relayHex);
  // Quebec French Canadian (fr-CA) keyboard-wedge mangling (`://` -> `:ÉÉ`, `/remise#` -> `Éremise/`), `%3A`, and Caps Lock inversion.
  const swapCase = (s) => s.replace(/[A-Za-z]/g, (c) => (c <= 'Z' ? c.toLowerCase() : c.toUpperCase()));
  assert.equal(vaultCrypto.extractQrPayload(`https:ÉÉpharmasoins.caÉremise/q=${pinQr.payload}`), pinQr.payload);
  assert.equal(vaultCrypto.extractQrPayload(`https:éépharmasoins.caéremise/v=${rawVaultQr}`), rawVaultQr);
  assert.equal(vaultCrypto.extractQrPayload(`https:ÉÉpharmasoins.caÉremise/r=${relayHex}`), relayHex);
  assert.equal(vaultCrypto.extractQrPayload(`https://pharmasoins.ca/remise#q=${pinQr.payload.replace(':', '%3A')}`), pinQr.payload);
  assert.equal(vaultCrypto.extractQrPayload(`https:ÉÉpharmasoins.caÉremise/v=${rawVaultQr.replace(':', '%3A')}`), rawVaultQr);
  assert.equal(vaultCrypto.extractQrPayload(swapCase(fullPinQrUrl)), pinQr.payload);
  assert.equal(vaultCrypto.extractQrPayload(swapCase(rawVaultQr)), rawVaultQr);
  assert.equal(vaultCrypto.extractQrPayload('PSQ1:bad:colon'), '');
  assert.equal(vaultCrypto.extractQrPayload('#q=PSQ1:bad:colon'), '');
  assert.equal(vaultCrypto.extractQrPayload('not-a-qr'), '');

  assert.equal(vaultCrypto.parseQrPayloadKind(fullPinQrUrl), 'pin-qr');
  assert.equal(vaultCrypto.parseQrPayloadKind(fullVaultQrUrl), 'vault-qr');
  assert.equal(vaultCrypto.parseQrPayloadKind(fullRelayUrl), 'relay-ref');
  assert.equal(vaultCrypto.parseQrPayloadKind('not-a-qr'), 'unknown');

  const claimPin = await vault.dispatch('pharmacy-claim', { ref: fullPinQrUrl, pin: '246810', confirm: true });
  assert.equal(claimPin.ok, true);
  assert.equal(vault.cases.get(claimPin.id)?.form?.identity?.firstName, 'DomicilePatient');

  const dedupPin = await vault.dispatch('pharmacy-claim', { ref: pinQr.payload, pin: '246810', confirm: true });
  assert.equal(dedupPin.id, claimPin.id);
  assert.equal(vault.cases.size, 1);

  const claimPoster = await vault.dispatch('pharmacy-claim', { ref: fullVaultQrUrl, confirm: true });
  assert.equal(claimPoster.ok, true);
  assert.equal(vault.cases.get(claimPoster.id)?.form?.identity?.firstName, 'PosterPatient');
  assert.equal(vault.cases.size, 2);

  vault.lock('test');
});

test('PharmacyVault syncs editable pharmacy profile, RAMQ-only follow-ups, and encrypted vaccination state across workstations', async () => {
  const store = createSharedMemoryStore();
  const modules = {
    crypto: vaultCrypto,
    metrics: clinicalMetrics,
    definitions: { fr: standaloneDefinition('fr') },
    vaccDomain,
  };
  const FAST_KDF = 10_000;
  const adapterA = new MemoryVaultAdapter(store, 'Poste A');
  const adapterB = new MemoryVaultAdapter(store, 'Poste B');

  const { vault: vaultA } = await PharmacyVault.create({
    adapter: adapterA,
    pharmacy: {
      name: 'Pharmacie Vacc Vault',
      street: '10 Rue Principale',
      city: 'Montréal',
      province: 'QC',
      postalCode: 'H2X 1A1',
      phone: '514-555-0140',
      email: 'vacc@quartier.example',
      applicantName: 'Dre Alice Vault',
    },
    passphrase: 'vault-vacc-pass-2026',
    iterations: FAST_KDF,
    modules,
    deviceId: 'ws-vacc-a',
    idleTimeoutMs: 0,
  });

  const vaultB = await PharmacyVault.unlock({
    adapter: adapterB,
    secret: 'vault-vacc-pass-2026',
    modules,
    deviceId: 'ws-vacc-b',
    idleTimeoutMs: 0,
  });

  // 1. Editable profile syncs to workstation B.
  const profGet = await vaultA.dispatch('pharmacy-profile');
  assert.equal(profGet.ok, true);
  assert.equal(profGet.pharmacy.name, 'Pharmacie Vacc Vault');
  const profSave = await vaultA.dispatch('pharmacy-profile', {
    ...profGet.pharmacy,
    name: 'Pharmacie Éditée Vault',
    fax: '5145550141',
    postalCode: 'h3b 2y5',
  });
  assert.equal(profSave.ok, true);
  assert.equal(profSave.pharmacy.postalCode, 'H3B 2Y5');

  await vaultB.syncNow();
  assert.equal((await vaultB.dispatch('pharmacy-profile')).pharmacy.name, 'Pharmacie Éditée Vault');

  // 2. RAMQ-only follow-up succeeds without name/phone.
  const ramqFu = await vaultA.dispatch('pharmacy-followup-create', {
    ramq: 'VAUL90010101',
    rxNumber: 'RX-901',
    urgency: 'semi-urgent',
    firstDueOn: '2026-12-15',
    plannedCount: 1,
  });
  assert.equal(ramqFu.ok, true);
  assert.equal(ramqFu.followUps[0].patientRamq, 'VAUL90010101');

  // 3. Vaccination workflow sync + conflict + encrypted backup/restore across workstations.
  assert.equal((await vaultA.dispatch('pharmacy-vaccination-backup-status')).configured, true);
  const bootA = await vaultA.dispatch('pharmacy-vaccination-bootstrap');
  assert.equal(bootA.ok, true);

  const setSave = await vaultA.dispatch('pharmacy-vaccination-settings', {
    settings: {
      pharmacistName: 'Dr Vault Vacc',
      licenseNumber: '554433',
      vaccineLots: [{ id: 'lot-v1', vaccine: 'zona', product: '', lot: 'SHING-26', current: true, active: true }],
    },
    baseUpdatedAt: bootA.settingsUpdatedAt,
  });
  assert.equal(setSave.ok, true);

  const apptSave = await vaultA.dispatch('pharmacy-vaccination-appointment-save', {
    id: 'appt-v1',
    baseRevision: 0,
    appointment: {
      id: 'appt-v1',
      date: '2026-12-16',
      time: '09:30',
      name: 'Patient Vault Vacc',
      phone: '514-555-0166',
      ramq: 'VPVL62020202',
      birthDate: '1962-02-02',
      vaccines: { zona: true },
      vaccineDetails: { shingrixDose: '1' },
      status: 'planifie',
    },
  });
  assert.equal(apptSave.ok, true);

  const stale = await vaultA.dispatch('pharmacy-vaccination-appointment-save', {
    id: 'appt-v1',
    baseRevision: 0,
    appointment: { ...apptSave.appointment, status: 'present' },
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'conflict');

  const secondDose = await vaultA.dispatch('pharmacy-vaccination-shingrix-second', {
    id: 'appt-v1',
    baseRevision: 1,
  });
  assert.equal(secondDose.ok, true);

  await vaultB.syncNow();
  const bootB = await vaultB.dispatch('pharmacy-vaccination-bootstrap');
  assert.equal(bootB.settings.pharmacistName, 'Dr Vault Vacc');
  assert.equal(bootB.appointments.length, 2);

  // Encrypted backup export & replace-restore on Workstation A propagates to B.
  const exported = await vaultA.dispatch('pharmacy-vaccination-backup-export', {});
  assert.equal(exported.ok, true);
  assert.equal(exported.envelope.format, 'pharmasoins-vaccination-encrypted');

  assert.equal((await vaultA.dispatch('pharmacy-vaccination-appointment-delete', {
    id: secondDose.appointment.id,
    baseRevision: secondDose.appointment.revision,
  })).ok, true);

  const restored = await vaultA.dispatch('pharmacy-vaccination-backup-restore', {
    envelope: exported.envelope,
    confirm: true,
    replace: true,
  });
  assert.equal(restored.ok, true);

  await vaultB.syncNow();
  assert.equal((await vaultB.dispatch('pharmacy-vaccination-bootstrap')).appointments.length, 2);

  // 4. RAMQ+phone case creation (cou intent + dynamicQa), calcOnly treatedHta non-completion, and follow-up by id/caseCode.
  const ramqOnlyCase = await vaultA.dispatch('pharmacy-case-create', {
    intent: 'cou',
    urgency: 'urgent',
    ramq: 'VAUL91020304',
    phone: '5145550177',
    reason: 'Douleur cervicale aiguë',
    answers: {
      dynamicQa: [
        { id: 'cou_trauma', question: 'Traumatisme récent?', answer: 'no' },
        { id: 'cou_intensity', question: 'Intensité?', answer: '7' },
      ],
    },
  });
  assert.equal(ramqOnlyCase.ok, true);
  const ramqCasesList = await vaultA.dispatch('pharmacy-cases');
  const ramqOnlySummary = ramqCasesList.cases.find((item) => item.id === ramqOnlyCase.id);
  assert.equal(ramqOnlySummary?.patientName, 'VAUL 9102 0304');
  const ramqOnlyView = await vaultA.dispatch('pharmacy-case', { id: ramqOnlyCase.id });
  assert.equal(ramqOnlyView.ok, true);
  assert.equal(ramqOnlyView.urgency, 'urgent');
  assert.equal(ramqOnlyView.form.intent, 'cou');
  assert.equal(ramqOnlyView.form.answers.dynamicQa.length, 2);

  const calcOnlyEval = await vaultA.dispatch('pharmacy-case-clinical', {
    id: ramqOnlyCase.id,
    evaluation: { treatedHta: true },
    calcOnly: true,
  });
  assert.equal(calcOnlyEval.ok, true);
  const afterCalcEval = await vaultA.dispatch('pharmacy-case', { id: ramqOnlyCase.id });
  assert.equal(afterCalcEval.clinical?.evaluation?.treatedHta, true);
  assert.equal(Boolean(afterCalcEval.workflowSteps?.pharmacist_eval), false);

  const fuById = await vaultA.dispatch('pharmacy-followup-create-by-case', {
    id: ramqOnlyCase.id,
    firstDueOn: '2026-12-18',
    plannedCount: 2,
    intervalDays: 7,
    note: 'Contrôle douleur cervicale',
  });
  assert.equal(fuById.ok, true);
  assert.equal(fuById.followUps.length, 2);
  const afterFu1 = await vaultA.dispatch('pharmacy-case', { id: ramqOnlyCase.id });
  assert.equal(afterFu1.followUps.length, 2);
  assert.equal(Boolean(afterFu1.workflowSteps?.follow_up), true);

  const fuByCode = await vaultA.dispatch('pharmacy-followup-create-by-case', {
    caseCode: ramqOnlyCase.caseCode,
    firstDueOn: '2026-12-20',
    plannedCount: 1,
    note: 'Suivi supplémentaire par code',
  });
  assert.equal(fuByCode.ok, true);
  assert.equal((await vaultA.dispatch('pharmacy-case', { id: ramqOnlyCase.id })).followUps.length, 3);

  vaultA.lock('test');
  vaultB.lock('test');
});
