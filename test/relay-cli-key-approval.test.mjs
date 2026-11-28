// CLI-level proof for the operator approval boundary: the reviewed approval records the exact pending
// connector and JWK-derived key id, a different pending key is refused first without consuming it, an
// initial approval cannot authorize a replacement, and activation refuses a changed identity. Everything
// goes through relay/cli.mjs, not a store helper that pretends to be registered.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { RelayStore } from '../relay/store.mjs';
import { validateRegistration } from '../relay/registration.mjs';
import { generateIdentity } from '../clinical/shared/envelope.mjs';
import { TERMS_VERSION } from '../cloudflare/worker/terms.mjs';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../relay/cli.mjs', import.meta.url));
const PHARMACY = {
  id: 'pharmacie-cli', name: 'Pharmacie CLI', address: '1 rue Test', city: 'Montréal',
  postalCode: 'H0H 0H0', phone: '5145550100',
};

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-cli-'));
  const stateDir = path.join(root, 'state');
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const configFile = path.join(root, 'relay.json');
  fs.writeFileSync(configFile, JSON.stringify({ stateDir, publicOrigin: 'https://relay.example' }), { mode: 0o600 });
  return { root, configFile, databaseFile: path.join(fs.realpathSync(stateDir), 'relay.sqlite') };
}

async function cliRun(configFile, args) {
  try {
    const { stdout } = await run(process.execPath, [cli, ...args, '--config', configFile], { encoding: 'utf8' });
    return { code: 0, stdout, stderr: '' };
  } catch (error) {
    return { code: error.code ?? 1, stdout: error.stdout ?? '', stderr: error.stderr ?? '' };
  }
}

async function reviewArgs(reference) {
  return [
    'registration-review', '--reference', reference,
    '--owner-name', 'Marie Fictive', '--owner-license', 'OPQ-CLI-1', '--owner-status', 'verified-current',
    '--owner-source-url', 'https://www.opq.org/trouver-un-pharmacien/',
    '--owner-retrieved-at', '2026-11-16T12:00:00Z',
    '--facility-id', 'facility-cli', '--official-name', PHARMACY.name,
    '--official-address', PHARMACY.address, '--official-city', PHARMACY.city,
    '--official-postal', PHARMACY.postalCode, '--official-phone', PHARMACY.phone,
    '--establishment-source-url', 'https://listing.example.test/etablissement',
    '--establishment-retrieved-at', '2026-11-16T11:00:00Z', '--reviewed-by', 'operator-a',
  ];
}

async function addPharmacy(configFile) {
  const added = await cliRun(configFile, [
    'add-pharmacy', '--id', PHARMACY.id, '--name', PHARMACY.name, '--address', PHARMACY.address,
    '--city', PHARMACY.city, '--postal', PHARMACY.postalCode, '--phone', PHARMACY.phone,
  ]);
  assert.equal(added.code, 0, added.stderr);
}

async function seedClaimAndKeys(databaseFile, keys) {
  const store = new RelayStore(databaseFile);
  try {
    const claim = validateRegistration({
      name: PHARMACY.name, address: PHARMACY.address, city: PHARMACY.city, postalCode: PHARMACY.postalCode,
      phone: PHARMACY.phone, ownerName: 'Marie Fictive', representative: 'Marie Fictive',
      representativeRole: 'owner', consent: true,
    });
    store.createRegistration({ reference: 'reg_cli_00000001', claim });
    for (const { connectorId, identity } of keys) {
      store.insertConnector({ id: connectorId, pharmacyId: PHARMACY.id, secretHash: `${connectorId}`.padEnd(64, '0') });
      store.publishKey({ connectorId, keyId: identity.keyId, publicJwk: identity.publicJwk });
    }
  } finally {
    store.close();
  }
}

function readPharmacy(databaseFile) {
  const store = new RelayStore(databaseFile);
  try { return store.getPharmacy(PHARMACY.id); } finally { store.close(); }
}

test('the CLI binds the approval to one pending connector/key and refuses a different key first', async () => {
  const { root, configFile, databaseFile } = workspace();
  try {
    await addPharmacy(configFile);
    const intended = await generateIdentity();
    const other = await generateIdentity();
    await seedClaimAndKeys(databaseFile, [
      { connectorId: 'connector-a', identity: intended },
      { connectorId: 'connector-b', identity: other },
    ]);

    const reviewed = await cliRun(configFile, await reviewArgs('reg_cli_00000001'));
    assert.equal(reviewed.code, 0, reviewed.stderr);

    // The review cannot approve a key id that is not the pending key's own JWK fingerprint.
    const wrongKey = await cliRun(configFile, [
      'registration-approve', '--reference', 'reg_cli_00000001', '--pharmacy', PHARMACY.id,
      '--connector', 'connector-a', '--key', 'f'.repeat(64),
      '--callback-at', '2026-11-16T13:00:00Z', '--callback-by', 'operator-a',
      '--callback-reference', 'callback-cli-1', '--representative', 'Marie Fictive',
      '--authority', 'owner', '--connector-intent', 'initial',
    ]);
    assert.equal(wrongKey.code, 1);
    assert.match(wrongKey.stderr, /connector-key-not-found|connector-key-mismatch/);

    // The reviewed approval records connector A and its derived key id.
    const approved = await cliRun(configFile, [
      'registration-approve', '--reference', 'reg_cli_00000001', '--pharmacy', PHARMACY.id,
      '--connector', 'connector-a', '--key', intended.keyId,
      '--callback-at', '2026-11-16T13:00:00Z', '--callback-by', 'operator-a',
      '--callback-reference', 'callback-cli-1', '--representative', 'Marie Fictive',
      '--authority', 'owner', '--connector-intent', 'initial',
    ]);
    assert.equal(approved.code, 0, approved.stderr);
    const decision = JSON.parse(approved.stdout).registration.connectorIntent;
    assert.equal(decision, 'initial');

    // The unrelated pending key on connector B is refused first and does not consume the approval.
    const otherFirst = await cliRun(configFile, [
      'approve-key', '--connector', 'connector-b', '--key', other.keyId, '--request', 'reg_cli_00000001',
    ]);
    assert.equal(otherFirst.code, 1);
    assert.match(otherFirst.stderr, /connector-approval-mismatch/);
    assert.equal(readPharmacy(databaseFile).key, null, 'nothing is public after the refused key');

    // The exact reviewed pair then publishes.
    const published = await cliRun(configFile, [
      'approve-key', '--connector', 'connector-a', '--key', intended.keyId, '--request', 'reg_cli_00000001',
    ]);
    assert.equal(published.code, 0, published.stderr);
    assert.equal(readPharmacy(databaseFile).key.keyId, intended.keyId);

    // Replaying the consumed approval for another key stays refused.
    const replay = await cliRun(configFile, [
      'approve-key', '--connector', 'connector-a', '--key', other.keyId, '--request', 'reg_cli_00000001',
    ]);
    assert.equal(replay.code, 1);
    assert.match(replay.stderr, /registration-approval-consumed|connector-key-not-found/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the CLI refuses activation when the live identity changed after review', async () => {
  const { root, configFile, databaseFile } = workspace();
  try {
    await addPharmacy(configFile);
    const identity = await generateIdentity();
    await seedClaimAndKeys(databaseFile, [{ connectorId: 'connector-a', identity }]);
    const reviewed = await cliRun(configFile, await reviewArgs('reg_cli_00000001'));
    assert.equal(reviewed.code, 0, reviewed.stderr);

    // The exact reviewed pair is approved, then the live record is changed before activation (allowed
    // while the pharmacy is not yet verified). Activation must refuse the changed identity.
    const approve = await cliRun(configFile, [
      'registration-approve', '--reference', 'reg_cli_00000001', '--pharmacy', PHARMACY.id,
      '--connector', 'connector-a', '--key', identity.keyId,
      '--callback-at', '2026-11-16T13:00:00Z', '--callback-by', 'operator-a',
      '--callback-reference', 'callback-cli-1', '--representative', 'Marie Fictive',
      '--authority', 'owner', '--connector-intent', 'initial',
    ]);
    assert.equal(approve.code, 0, approve.stderr);
    const publish = await cliRun(configFile, [
      'approve-key', '--connector', 'connector-a', '--key', identity.keyId, '--request', 'reg_cli_00000001',
    ]);
    assert.equal(publish.code, 0, publish.stderr);

    const store = new RelayStore(databaseFile);
    try {
      store.upsertPharmacy({
        id: PHARMACY.id, name: 'Pharmacie Détournée', address: PHARMACY.address, city: PHARMACY.city,
        postalCode: PHARMACY.postalCode, phone: PHARMACY.phone, timezone: 'America/Toronto',
      });
    } finally {
      store.close();
    }
    const verify = await cliRun(configFile, ['verify', '--id', PHARMACY.id, '--request', 'reg_cli_00000001']);
    assert.equal(verify.code, 1);
    assert.match(verify.stderr, /registration-name-mismatch/);
    assert.equal(readPharmacy(databaseFile).verifiedAt, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a public replacement request is reviewed and published through the real CLI and directory', async () => {
  const net = await import('node:net');
  const { createRelayApp } = await import('../relay/server.mjs');
  const { loadRelayConfig } = await import('../relay/config.mjs');
  const { root, configFile, databaseFile } = workspace();
  let server;
  let app;
  try {
    await addPharmacy(configFile);
    app = createRelayApp({ config: loadRelayConfig(configFile) });
    server = app.app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (body) => fetch(`${origin}/relay/v1/registration-requests`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        terms: {
          accepted: true, version: TERMS_VERSION, representative: body?.representative,
          declaredAuthority: true, fallbackAcknowledged: true,
        },
        ...body,
      }),
    });
    const claim = {
      name: PHARMACY.name, address: PHARMACY.address, city: PHARMACY.city, postalCode: PHARMACY.postalCode,
      phone: PHARMACY.phone, ownerName: 'Marie Fictive', representative: 'Marie Fictive',
      representativeRole: 'owner', consent: true,
    };
    const first = await post(claim);
    assert.equal(first.status, 201);
    const ref1 = (await first.json()).reference;
    // Enrollment is allowed before verification because the approval needs the pending key, but only
    // when a reviewed claim exists for the establishment.
    const enrolled = await cliRun(configFile, ['enroll', '--pharmacy', PHARMACY.id, '--ttl-minutes', '15']);
    assert.equal(enrolled.code, 0, enrolled.stderr);
    assert.ok(JSON.parse(enrolled.stdout).enrollmentToken);
    assert.equal((await cliRun(configFile, ['add-pharmacy', '--id', 'pharmacie-sans-demande', '--name', 'Sans Demande',
      '--address', '2 rue Test', '--city', 'Montréal', '--phone', '5145550199'])).code, 0);
    const noClaim = await cliRun(configFile, ['enroll', '--pharmacy', 'pharmacie-sans-demande']);
    assert.equal(noClaim.code, 1);
    assert.match(noClaim.stderr, /registration-required/);

    const keyA = await generateIdentity();
    const seed = (connectorId, identity) => {
      const store = new RelayStore(databaseFile);
      try {
        store.insertConnector({ id: connectorId, pharmacyId: PHARMACY.id, secretHash: `${connectorId}`.padEnd(64, '0') });
        store.publishKey({ connectorId, keyId: identity.keyId, publicJwk: identity.publicJwk });
      } finally { store.close(); }
    };
    seed('connector-a', keyA);
    assert.equal((await cliRun(configFile, await reviewArgs(ref1))).code, 0);
    const approveArgs = (reference, connectorId, keyId, intent) => [
      'registration-approve', '--reference', reference, '--pharmacy', PHARMACY.id,
      '--connector', connectorId, '--key', keyId,
      '--callback-at', '2026-11-16T13:00:00Z', '--callback-by', 'operator-a',
      '--callback-reference', `callback-${reference}`, '--representative', 'Marie Fictive',
      '--authority', 'owner', '--connector-intent', intent,
    ];
    assert.equal((await cliRun(configFile, approveArgs(ref1, 'connector-a', keyA.keyId, 'initial'))).code, 0);
    assert.equal((await cliRun(configFile, ['approve-key', '--connector', 'connector-a', '--key', keyA.keyId, '--request', ref1])).code, 0);

    // The approved establishment no longer blocks a replacement claim from the public route.
    const second = await post({ ...claim, representative: 'Marie Fictive' });
    assert.equal(second.status, 201, 'the replacement claim is accepted');
    const ref2 = (await second.json()).reference;
    const keyB = await generateIdentity();
    seed('connector-b', keyB);
    assert.equal((await cliRun(configFile, await reviewArgs(ref2))).code, 0);
    assert.equal((await cliRun(configFile, approveArgs(ref2, 'connector-b', keyB.keyId, 'replacement'))).code, 0);
    assert.equal((await cliRun(configFile, ['approve-key', '--connector', 'connector-b', '--key', keyB.keyId, '--request', ref2])).code, 0);
    const verify = await cliRun(configFile, ['verify', '--id', PHARMACY.id, '--request', ref2]);
    assert.equal(verify.code, 0, verify.stderr);

    const directory = await (await fetch(`${origin}/relay/v1/directory?phone=${PHARMACY.phone}`)).json();
    assert.equal(directory.pharmacies.length, 1);
    assert.equal(directory.pharmacies[0].key.keyId, keyB.keyId);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    app?.stop?.();
    app?.store?.close?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the CLI cannot activate from an unconsumed approval or a historical consumed key', async () => {
  const { root, configFile, databaseFile } = workspace();
  try {
    await addPharmacy(configFile);
    const keyA = await generateIdentity();
    await seedClaimAndKeys(databaseFile, [{ connectorId: 'connector-a', identity: keyA }]);
    assert.equal((await cliRun(configFile, await reviewArgs('reg_cli_00000001'))).code, 0);
    assert.equal((await cliRun(configFile, [
      'registration-approve', '--reference', 'reg_cli_00000001', '--pharmacy', PHARMACY.id,
      '--connector', 'connector-a', '--key', keyA.keyId,
      '--callback-at', '2026-11-16T13:00:00Z', '--callback-by', 'operator-a',
      '--callback-reference', 'callback-initial', '--representative', 'Marie Fictive',
      '--authority', 'owner', '--connector-intent', 'initial',
    ])).code, 0);

    // The registration is approved but its key approval was never consumed: the pending key is still
    // not public, so it is not activation authority either.
    const unconsumed = await cliRun(configFile, ['verify', '--id', PHARMACY.id, '--request', 'reg_cli_00000001']);
    assert.equal(unconsumed.code, 1);
    assert.match(unconsumed.stderr, /registration-key-approval-required/);
    assert.equal(readPharmacy(databaseFile).verifiedAt, null);
    assert.equal(readPharmacy(databaseFile).key, null);

    // Only the exact consumed connector+key activates, and re-running it is idempotent.
    assert.equal((await cliRun(configFile, [
      'approve-key', '--connector', 'connector-a', '--key', keyA.keyId, '--request', 'reg_cli_00000001',
    ])).code, 0);
    const activated = await cliRun(configFile, ['verify', '--id', PHARMACY.id, '--request', 'reg_cli_00000001']);
    assert.equal(activated.code, 0, activated.stderr);
    assert.equal(readPharmacy(databaseFile).active, true);
    assert.equal(readPharmacy(databaseFile).key.keyId, keyA.keyId);
    assert.equal((await cliRun(configFile, ['verify', '--id', PHARMACY.id, '--request', 'reg_cli_00000001'])).code, 0);

    // A reviewed replacement is published under its own consumed approval. The historical approval for
    // key A can no longer activate the now-live key B, even though it was legitimately consumed.
    const keyB = await generateIdentity();
    const store = new RelayStore(databaseFile);
    try {
      const claim = validateRegistration({
        name: PHARMACY.name, address: PHARMACY.address, city: PHARMACY.city,
        postalCode: PHARMACY.postalCode, phone: PHARMACY.phone, ownerName: 'Marie Fictive',
        representative: 'Marie Fictive', representativeRole: 'owner', consent: true,
      });
      store.createRegistration({ reference: 'reg_cli_replacement_1', claim });
      store.insertConnector({ id: 'connector-b', pharmacyId: PHARMACY.id, secretHash: 'b'.repeat(64) });
      store.publishKey({ connectorId: 'connector-b', keyId: keyB.keyId, publicJwk: keyB.publicJwk });
    } finally {
      store.close();
    }
    assert.equal((await cliRun(configFile, await reviewArgs('reg_cli_replacement_1'))).code, 0);
    assert.equal((await cliRun(configFile, [
      'registration-approve', '--reference', 'reg_cli_replacement_1', '--pharmacy', PHARMACY.id,
      '--connector', 'connector-b', '--key', keyB.keyId,
      '--callback-at', '2026-11-16T13:00:00Z', '--callback-by', 'operator-a',
      '--callback-reference', 'callback-replacement', '--representative', 'Marie Fictive',
      '--authority', 'owner', '--connector-intent', 'replacement',
    ])).code, 0);
    assert.equal((await cliRun(configFile, [
      'approve-key', '--connector', 'connector-b', '--key', keyB.keyId, '--request', 'reg_cli_replacement_1',
    ])).code, 0);
    assert.equal(readPharmacy(databaseFile).key.keyId, keyB.keyId);

    assert.equal((await cliRun(configFile, ['deactivate', '--id', PHARMACY.id])).code, 0);
    const historical = await cliRun(configFile, ['verify', '--id', PHARMACY.id, '--request', 'reg_cli_00000001']);
    assert.equal(historical.code, 1);
    assert.match(historical.stderr, /connector-key-approval-mismatch/);
    assert.equal(readPharmacy(databaseFile).verifiedAt, null);
    assert.equal(readPharmacy(databaseFile).active, false);

    const current = await cliRun(configFile, ['verify', '--id', PHARMACY.id, '--request', 'reg_cli_replacement_1']);
    assert.equal(current.code, 0, current.stderr);
    assert.equal(readPharmacy(databaseFile).active, true);
    assert.equal(readPharmacy(databaseFile).key.keyId, keyB.keyId);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a registration approval that waits behind a concurrent re-review refuses the stale evidence', async () => {
  const { root, configFile, databaseFile } = workspace();
  let child;
  try {
    await addPharmacy(configFile);
    const identity = await generateIdentity();
    await seedClaimAndKeys(databaseFile, [{ connectorId: 'connector-a', identity }]);
    const reference = 'reg_cli_00000001';
    assert.equal((await cliRun(configFile, await reviewArgs(reference))).code, 0);

    // Independent connection: hold the write lock and change the reviewed owner status to not-current.
    // The uncommitted review is invisible to the CLI preflight, which reads the previous evidence.
    const storeHref = new URL('../relay/store.mjs', import.meta.url).href;
    const script = `
      import { RelayStore } from ${JSON.stringify(storeHref)};
      const store = new RelayStore(process.argv[1]);
      const reference = process.argv[2];
      store.tx(() => {
        const registration = store.getRegistration(reference);
        const evidence = {
          ...registration.evidence,
          owner: { ...registration.evidence.owner, status: 'not-found' },
        };
        const reviewed = store.reviewRegistration({ reference, evidence, mismatches: [] });
        console.log(reviewed ? 'reviewed' : 'review-refused');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700);
      });
      store.close();
    `;
    child = spawn(process.execPath,
      ['--input-type=module', '-e', script, databaseFile, reference],
      { stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise((resolve, reject) => {
      let output = '';
      child.stdout.on('data', (chunk) => {
        output += String(chunk);
        if (output.includes('reviewed')) resolve();
        if (output.includes('review-refused')) reject(new Error(output.trim()));
      });
      child.on('error', reject);
      child.on('exit', (code) => reject(new Error(`review child exited early: ${code}`)));
    });

    const started = Date.now();
    const approve = await cliRun(configFile, [
      'registration-approve', '--reference', reference, '--pharmacy', PHARMACY.id,
      '--connector', 'connector-a', '--key', identity.keyId,
      '--callback-at', '2026-11-16T13:00:00Z', '--callback-by', 'operator-a',
      '--callback-reference', 'callback-race', '--representative', 'Marie Fictive',
      '--authority', 'owner', '--connector-intent', 'initial',
    ]);
    assert.ok(Date.now() - started >= 500, 'the approval gate waited for the concurrent review transaction');
    assert.equal(approve.code, 1);
    assert.match(approve.stderr, /owner-not-verified/);

    // The refused approval changed nothing: the concurrent review's evidence is preserved and no
    // decision, status or timestamp was written by it.
    const store = new RelayStore(databaseFile);
    let state;
    try {
      state = store.getRegistration(reference);
      assert.equal(state.status, 'pending');
      assert.equal(state.decision, null);
      assert.equal(state.evidence.owner.status, 'not-found');
      assert.equal(state.pharmacyId, null);
    } finally { store.close(); }
    // Key publication and activation cannot proceed from a refused approval.
    assert.equal((await cliRun(configFile, [
      'approve-key', '--connector', 'connector-a', '--key', identity.keyId, '--request', reference,
    ])).code, 1);
    assert.equal((await cliRun(configFile, ['verify', '--id', PHARMACY.id, '--request', reference])).code, 1);
    assert.equal(readPharmacy(databaseFile).verifiedAt, null);
    assert.equal(readPharmacy(databaseFile).active, false);

    // Reversed ordering: without a held transaction the preflight itself reads the current not-found
    // evidence and refuses before any write.
    const direct = await cliRun(configFile, [
      'registration-approve', '--reference', reference, '--pharmacy', PHARMACY.id,
      '--connector', 'connector-a', '--key', identity.keyId,
      '--callback-at', '2026-11-16T13:00:00Z', '--callback-by', 'operator-a',
      '--callback-reference', 'callback-race-2', '--representative', 'Marie Fictive',
      '--authority', 'owner', '--connector-intent', 'initial',
    ]);
    assert.equal(direct.code, 1);
    assert.match(direct.stderr, /owner-not-verified/);

    // The manual workflow still works after a fresh review with current evidence.
    assert.equal((await cliRun(configFile, await reviewArgs(reference))).code, 0);
    assert.equal((await cliRun(configFile, [
      'registration-approve', '--reference', reference, '--pharmacy', PHARMACY.id,
      '--connector', 'connector-a', '--key', identity.keyId,
      '--callback-at', '2026-11-16T13:00:00Z', '--callback-by', 'operator-a',
      '--callback-reference', 'callback-valid', '--representative', 'Marie Fictive',
      '--authority', 'owner', '--connector-intent', 'initial',
    ])).code, 0);
    assert.equal((await cliRun(configFile, [
      'approve-key', '--connector', 'connector-a', '--key', identity.keyId, '--request', reference,
    ])).code, 0);
    assert.equal((await cliRun(configFile, ['verify', '--id', PHARMACY.id, '--request', reference])).code, 0);
    assert.equal(readPharmacy(databaseFile).active, true);

    // Target identity is revalidated by the gate too: a pending reviewed registration approved after the
    // pharmacy address changed is refused (preflight and gate) without writing a decision. Deactivate
    // first because a verified identity is immutable without a fresh review.
    assert.equal((await cliRun(configFile, ['deactivate', '--id', PHARMACY.id])).code, 0);
    const identity2 = await generateIdentity();
    const store2 = new RelayStore(databaseFile);
    try {
      const claim = validateRegistration({
        name: PHARMACY.name, address: PHARMACY.address, city: PHARMACY.city,
        postalCode: PHARMACY.postalCode, phone: PHARMACY.phone, ownerName: 'Marie Fictive',
        representative: 'Marie Fictive', representativeRole: 'owner', consent: true,
      });
      store2.createRegistration({ reference: 'reg_cli_target_1', claim });
      store2.insertConnector({ id: 'connector-b', pharmacyId: PHARMACY.id, secretHash: 'c'.repeat(64) });
      store2.publishKey({ connectorId: 'connector-b', keyId: identity2.keyId, publicJwk: identity2.publicJwk });
      store2.upsertPharmacy({
        id: PHARMACY.id, name: PHARMACY.name, address: '9 rue Autre', city: PHARMACY.city,
        postalCode: PHARMACY.postalCode, phone: PHARMACY.phone,
      });
    } finally { store2.close(); }
    const targetReview = await reviewArgs('reg_cli_target_1');
    assert.equal((await cliRun(configFile, targetReview)).code, 0);
    const targetGate = (() => {
      const s = new RelayStore(databaseFile);
      try {
        return s.approveRegistration({
          reference: 'reg_cli_target_1', pharmacyId: PHARMACY.id,
          decision: {
            callbackAt: '2026-11-16T13:00:00Z', callbackBy: 'operator-a', callbackReference: 'cb-target',
            representative: 'Marie Fictive', authority: 'owner', connectorIntent: 'replacement',
            connectorId: 'connector-b', keyId: identity2.keyId, targetPharmacyId: PHARMACY.id,
          },
          expectedKey: {
            connectorId: 'connector-b', keyId: identity2.keyId,
            fingerprint: identity2.keyId, publicJwk: identity2.publicJwk,
          },
        });
      } finally { s.close(); }
    })();
    assert.equal(targetGate.ok, false);
    assert.equal(targetGate.code, 'pharmacy-address-mismatch');
    const finalStore = new RelayStore(databaseFile);
    try {
      assert.equal(finalStore.getRegistration('reg_cli_target_1').status, 'pending');
      assert.equal(finalStore.getRegistration('reg_cli_target_1').decision, null);
    } finally { finalStore.close(); }
    void state;
  } finally {
    child?.kill('SIGKILL');
    fs.rmSync(root, { recursive: true, force: true });
  }
});
