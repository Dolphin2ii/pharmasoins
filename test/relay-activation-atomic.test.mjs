// Atomic activation boundary. The asynchronous JWK-fingerprint preflight is not write authority: every
// authority input is re-read inside the synchronous store transaction that performs the active/verified
// write. These tests use genuinely independent RelayStore/SQLite connections over the same file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RelayStore } from '../relay/store.mjs';
import { generateIdentity } from '../clinical/shared/envelope.mjs';
import { seedApprovedRegistration } from './helpers/relay-registration-fixture.mjs';

const P = {
  id: 'pharmacie-atomic', name: 'Pharmacie Atomique (fictive)', address: '1 rue Test',
  city: 'Montréal', postalCode: 'H0H 0H0', phone: '5145550177', timezone: 'America/Toronto',
};

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-atomic-'));
  const file = path.join(root, 'relay.sqlite');
  return { root, file };
}

async function seed({ withReplacement = false } = {}) {
  const { root, file } = workspace();
  const store = new RelayStore(file);
  store.upsertPharmacy({ ...P });
  store.insertConnector({ id: 'connector-a', pharmacyId: P.id, secretHash: 'a'.repeat(64) });
  const keyA = await generateIdentity();
  store.publishKey({ connectorId: 'connector-a', keyId: keyA.keyId, publicJwk: keyA.publicJwk });
  const refA = seedApprovedRegistration(store, {
    pharmacyId: P.id, connectorId: 'connector-a', keyId: keyA.keyId, intent: 'initial',
  });
  store.approveKey({ connectorId: 'connector-a', keyId: keyA.keyId, reference: refA });
  let keyB = null;
  let refB = null;
  if (withReplacement) {
    store.insertConnector({ id: 'connector-b', pharmacyId: P.id, secretHash: 'b'.repeat(64) });
    keyB = await generateIdentity();
    store.publishKey({ connectorId: 'connector-b', keyId: keyB.keyId, publicJwk: keyB.publicJwk });
    refB = seedApprovedRegistration(store, {
      pharmacyId: P.id, connectorId: 'connector-b', keyId: keyB.keyId, intent: 'replacement',
    });
  }
  store.close();
  return { root, file, keyA, refA, keyB, refB };
}

function cleanup(root) {
  fs.rmSync(root, { recursive: true, force: true });
}

test('a replacement approved while the fingerprint preflight is pending cannot activate the stale reference', async () => {
  const seedData = await seed({ withReplacement: true });
  const a = new RelayStore(seedData.file);
  const b = new RelayStore(seedData.file);
  try {
    // The preflight reads the consumed A binding and then awaits WebCrypto. The replacement is approved
    // on an independent connection before that await resumes.
    const pending = a.activationBinding({ pharmacyId: P.id, reference: seedData.refA });
    const approved = b.approveKey({
      connectorId: 'connector-b', keyId: seedData.keyB.keyId, reference: seedData.refB,
    });
    assert.equal(approved.keyId, seedData.keyB.keyId);
    const stale = await pending;
    assert.equal(stale.ok, true, 'the preflight itself is stale but must not be write authority');

    const activated = a.activateVerified({
      pharmacyId: P.id, reference: seedData.refA, expected: stale.binding,
      at: '2026-11-17T15:00:00.000Z',
    });
    assert.equal(activated.ok, false, 'the final transaction refuses the historical reference');
    assert.ok(
      activated.blockers.includes('connector-key-approval-mismatch')
      || activated.blockers.includes('connector-approval-mismatch'),
      JSON.stringify(activated.blockers),
    );
    const after = a.getPharmacy(P.id);
    assert.equal(after.active, false);
    assert.equal(after.verifiedAt, null);
    assert.equal(after.key.keyId, seedData.keyB.keyId, 'the replacement is live but not implicitly activated');

    // A fresh preflight for the current exact binding activates normally.
    const fresh = await b.activationBinding({ pharmacyId: P.id, reference: seedData.refB });
    assert.equal(fresh.ok, true, JSON.stringify(fresh.blockers));
    const ok = b.activateVerified({
      pharmacyId: P.id, reference: seedData.refB, expected: fresh.binding,
      at: '2026-11-17T15:01:00.000Z',
    });
    assert.equal(ok.ok, true, JSON.stringify(ok.blockers));
    assert.equal(ok.pharmacy.active, true);
    assert.equal(ok.pharmacy.verifiedAt, '2026-11-17T15:01:00.000Z');
  } finally {
    a.close();
    b.close();
    cleanup(seedData.root);
  }
});

test('a connector revocation during the preflight refuses activation without writing verification metadata', async () => {
  const seedData = await seed();
  const a = new RelayStore(seedData.file);
  const b = new RelayStore(seedData.file);
  try {
    const pending = a.activationBinding({ pharmacyId: P.id, reference: seedData.refA });
    assert.equal(b.revokeConnector('connector-a'), true);
    const stale = await pending;
    assert.equal(stale.ok, true);
    const activated = a.activateVerified({
      pharmacyId: P.id, reference: seedData.refA, expected: stale.binding,
      at: '2026-11-17T15:00:00.000Z',
    });
    assert.equal(activated.ok, false);
    assert.ok(activated.blockers.includes('connector-key-required'), JSON.stringify(activated.blockers));
    const after = a.getPharmacy(P.id);
    assert.equal(after.active, false);
    assert.equal(after.verifiedAt, null);
    assert.equal(after.key, null);
  } finally {
    a.close();
    b.close();
    cleanup(seedData.root);
  }
});

test('a reviewed identity change during the preflight refuses activation at the final gate', async () => {
  const seedData = await seed();
  const a = new RelayStore(seedData.file);
  const b = new RelayStore(seedData.file);
  try {
    const pending = a.activationBinding({ pharmacyId: P.id, reference: seedData.refA });
    b.upsertPharmacy({ ...P, name: 'Pharmacie Détournée', address: '9 rue Autre' });
    const stale = await pending;
    assert.equal(stale.ok, true);
    const activated = a.activateVerified({
      pharmacyId: P.id, reference: seedData.refA, expected: stale.binding,
      at: '2026-11-17T15:00:00.000Z',
    });
    assert.equal(activated.ok, false);
    assert.ok(activated.blockers.some((code) => code.startsWith('registration-')), JSON.stringify(activated.blockers));
    const after = a.getPharmacy(P.id);
    assert.equal(after.active, false);
    assert.equal(after.verifiedAt, null);
  } finally {
    a.close();
    b.close();
    cleanup(seedData.root);
  }
});

test('the exact consumed binding activates once and stays idempotent', async () => {
  const seedData = await seed();
  const a = new RelayStore(seedData.file);
  try {
    const preflight = await a.activationBinding({ pharmacyId: P.id, reference: seedData.refA });
    assert.equal(preflight.ok, true, JSON.stringify(preflight.blockers));
    const first = a.activateVerified({
      pharmacyId: P.id, reference: seedData.refA, expected: preflight.binding,
      at: '2026-11-17T15:00:00.000Z',
    });
    assert.ok(!(first instanceof Promise), 'the write gate is synchronous (no commit before an await)');
    assert.equal(first.ok, true, JSON.stringify(first.blockers));
    assert.equal(first.pharmacy.active, true);
    assert.equal(first.pharmacy.key.keyId, seedData.keyA.keyId);

    // Repeated exact activation succeeds (idempotent) and keeps the same live binding.
    const again = await a.activationBinding({ pharmacyId: P.id, reference: seedData.refA });
    const repeated = a.activateVerified({
      pharmacyId: P.id, reference: seedData.refA, expected: again.binding,
      at: '2026-11-17T15:05:00.000Z',
    });
    assert.equal(repeated.ok, true, JSON.stringify(repeated.blockers));
    assert.equal(repeated.pharmacy.active, true);
    assert.equal(a.getPharmacy(P.id).key.keyId, seedData.keyA.keyId);
  } finally {
    a.close();
    cleanup(seedData.root);
  }
});

test('a concurrent replacement committed under the write lock is re-read by the final gate, never slipped past', async () => {
  const { spawn } = await import('node:child_process');
  const seedData = await seed({ withReplacement: true });
  const a = new RelayStore(seedData.file);
  let child;
  try {
    // A stale preflight for the consumed A binding.
    const preflight = await a.activationBinding({ pharmacyId: P.id, reference: seedData.refA });
    assert.equal(preflight.ok, true, JSON.stringify(preflight.blockers));

    // Independent connection: hold the write lock and commit the replacement approval's exact database
    // effects while the activation gate is waiting to begin.
    const script = `
      import { DatabaseSync } from 'node:sqlite';
      const db = new DatabaseSync(process.argv[1]);
      db.exec('PRAGMA busy_timeout = 5000');
      db.exec('BEGIN IMMEDIATE');
      const now = new Date().toISOString();
      const [pharmacyId, refB, keyB] = process.argv.slice(2);
      db.prepare('UPDATE relay_connector_keys SET approved_at = ? WHERE connector_id = ? AND key_id = ?')
        .run(now, 'connector-b', keyB);
      db.prepare(\`UPDATE relay_connector_keys SET retired_at = ?
        WHERE retired_at IS NULL AND approved_at IS NOT NULL
          AND NOT (connector_id = ? AND key_id = ?)
          AND connector_id IN (SELECT id FROM relay_connectors WHERE pharmacy_id = ?)\`)
        .run(now, 'connector-b', keyB, pharmacyId);
      db.prepare('UPDATE relay_connectors SET revoked_at = ? WHERE pharmacy_id = ? AND id != ? AND revoked_at IS NULL')
        .run(now, pharmacyId, 'connector-b');
      const reg = db.prepare('SELECT decision_json FROM relay_registrations WHERE reference = ?').get(refB);
      const decision = { ...JSON.parse(reg.decision_json), consumedAt: now, consumedConnectorId: 'connector-b', consumedKeyId: keyB };
      db.prepare('UPDATE relay_registrations SET decision_json = ?, updated_at = ? WHERE reference = ?')
        .run(JSON.stringify(decision), now, refB);
      console.log('locked');
      setTimeout(() => { db.exec('COMMIT'); db.close(); }, 400);
    `;
    child = spawn(process.execPath, [
      '--input-type=module', '-e', script, seedData.file, P.id, seedData.refB, seedData.keyB.keyId,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise((resolve, reject) => {
      let output = '';
      child.stdout.on('data', (chunk) => {
        output += String(chunk);
        if (output.includes('locked')) resolve();
      });
      child.on('error', reject);
      child.on('exit', (code) => reject(new Error(`replacement child exited early: ${code}`)));
    });

    const started = Date.now();
    const activated = a.activateVerified({
      pharmacyId: P.id, reference: seedData.refA, expected: preflight.binding,
      at: '2026-11-17T15:10:00.000Z',
    });
    assert.ok(Date.now() - started >= 300, 'the final gate waited for the concurrent write transaction');
    assert.equal(activated.ok, false);
    assert.ok(
      activated.blockers.includes('connector-key-approval-mismatch')
      || activated.blockers.includes('connector-approval-mismatch'),
      JSON.stringify(activated.blockers),
    );
    const after = a.getPharmacy(P.id);
    assert.equal(after.active, false);
    assert.equal(after.verifiedAt, null);
    assert.equal(after.key.keyId, seedData.keyB.keyId, 'the committed replacement is visible and not activated');
  } finally {
    child?.kill('SIGKILL');
    a.close();
    cleanup(seedData.root);
  }
});

// A child process that performs a real activation and then holds the write transaction open briefly.
async function startHoldingActivation(file, pharmacyId, reference) {
  const { spawn } = await import('node:child_process');
  const storeHref = new URL('../relay/store.mjs', import.meta.url).href;
  const script = `
    import { RelayStore } from ${JSON.stringify(storeHref)};
    const store = new RelayStore(process.argv[1]);
    const [pharmacyId, reference] = process.argv.slice(2);
    const pre = await store.activationBinding({ pharmacyId, reference });
    if (!pre.ok) { console.log('preflight-failed:' + pre.blockers.join(',')); process.exit(3); }
    store.tx(() => {
      const out = store.activateVerified({
        pharmacyId, reference, expected: pre.binding, at: '2026-11-17T16:00:00.000Z',
      });
      console.log(out.ok ? 'activated' : 'activate-failed:' + out.blockers.join(','));
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
    });
    store.close();
  `;
  const child = spawn(process.execPath,
    ['--input-type=module', '-e', script, file, pharmacyId, reference],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += String(chunk);
      if (output.includes('activated')) resolve();
      if (output.includes('failed')) reject(new Error(output.trim()));
    });
    child.on('error', reject);
    child.on('exit', (code) => reject(new Error(`activation child exited early: ${code}`)));
  });
  return child;
}

test('a profile update that starts while activation is committing waits, then refuses the unreviewed identity', async () => {
  const seedData = await seed();
  const parent = new RelayStore(seedData.file);
  let child;
  try {
    child = await startHoldingActivation(seedData.file, P.id, seedData.refA);
    const started = Date.now();
    const result = parent.updatePublicProfile({
      pharmacyId: P.id, name: 'Unreviewed replacement name', address: '9 rue Autre',
      city: 'Québec', postalCode: 'G1G 1G1', phone: '5145550999', timezone: 'Europe/Paris',
      at: '2026-11-17T16:01:00.000Z',
    });
    assert.ok(Date.now() - started >= 250, 'the profile transaction waited before its authoritative read');
    assert.deepEqual(result, { ok: false, code: 'profile-identity-review-required' });
    const row = parent.getPharmacy(P.id);
    assert.equal(row.active, true);
    assert.equal(row.verifiedAt, '2026-11-17T16:00:00.000Z');
    assert.equal(row.name, P.name);
    assert.equal(row.address, P.address);
    assert.equal(row.city, P.city);
    assert.equal(row.postalCode, P.postalCode);
    assert.equal(row.phone, P.phone);
    assert.equal(row.timezone, P.timezone, 'the refused update wrote nothing');
  } finally {
    child?.kill('SIGKILL');
    parent.close();
    cleanup(seedData.root);
  }
});

test('a profile identity change committed first makes activation refuse the reviewed mismatch', async () => {
  const seedData = await seed();
  const store = new RelayStore(seedData.file);
  try {
    const changed = store.updatePublicProfile({
      pharmacyId: P.id, name: 'Pharmacie Détournée', address: '9 rue Autre', city: 'Québec',
      postalCode: 'G1G 1G1', phone: '5145550999', timezone: P.timezone,
    });
    assert.deepEqual(changed, { ok: true });
    const preflight = await store.activationBinding({ pharmacyId: P.id, reference: seedData.refA });
    assert.equal(preflight.ok, false);
    assert.ok(preflight.blockers.some((code) => code.startsWith('registration-')), JSON.stringify(preflight.blockers));
    const activated = store.activateVerified({
      pharmacyId: P.id, reference: seedData.refA,
      expected: {
        connectorId: 'connector-a', keyId: seedData.keyA.keyId,
        fingerprint: seedData.keyA.keyId, publicJwk: seedData.keyA.publicJwk,
      },
      at: '2026-11-17T16:05:00.000Z',
    });
    assert.equal(activated.ok, false);
    assert.ok(activated.blockers.some((code) => code.startsWith('registration-')), JSON.stringify(activated.blockers));
    const row = store.getPharmacy(P.id);
    assert.equal(row.active, false);
    assert.equal(row.verifiedAt, null);
    assert.equal(row.name, 'Pharmacie Détournée', 'the committed profile change is preserved');
  } finally {
    store.close();
    cleanup(seedData.root);
  }
});

test('same normalized identity and an unrelated setting update are allowed; a protected change is atomic', async () => {
  const seedData = await seed();
  const store = new RelayStore(seedData.file);
  try {
    const preflight = await store.activationBinding({ pharmacyId: P.id, reference: seedData.refA });
    assert.equal(preflight.ok, true, JSON.stringify(preflight.blockers));
    assert.equal(store.activateVerified({
      pharmacyId: P.id, reference: seedData.refA, expected: preflight.binding,
      at: '2026-11-17T16:00:00.000Z',
    }).ok, true);

    const allowed = store.updatePublicProfile({
      pharmacyId: P.id, name: P.name.toUpperCase(), address: P.address, city: P.city,
      postalCode: P.postalCode, phone: '(514) 555-0177', timezone: 'America/New_York',
    });
    assert.deepEqual(allowed, { ok: true });
    let row = store.getPharmacy(P.id);
    assert.equal(row.timezone, 'America/New_York');
    assert.equal(row.active, true);

    const refused = store.updatePublicProfile({
      pharmacyId: P.id, name: P.name, address: P.address, city: P.city,
      postalCode: 'H0H 0H1', phone: P.phone, timezone: 'Europe/Paris',
    });
    assert.deepEqual(refused, { ok: false, code: 'profile-identity-review-required' });
    row = store.getPharmacy(P.id);
    assert.equal(row.timezone, 'America/New_York', 'the refused update wrote no setting');
    assert.equal(row.postalCode, P.postalCode);
    assert.equal(row.verifiedAt, '2026-11-17T16:00:00.000Z');
  } finally {
    store.close();
    cleanup(seedData.root);
  }
});

test('the record-maintenance writer re-reads the activation state and cannot overwrite the reviewed identity', async () => {
  const seedData = await seed();
  const parent = new RelayStore(seedData.file);
  let child;
  try {
    child = await startHoldingActivation(seedData.file, P.id, seedData.refA);
    const started = Date.now();
    assert.throws(() => parent.upsertPharmacy({
      id: P.id, name: 'Unreviewed replacement name', address: P.address, city: P.city,
      postalCode: P.postalCode, phone: P.phone, timezone: P.timezone,
    }), /pharmacy-identity-review-required/);
    assert.ok(Date.now() - started >= 250, 'the maintenance write waited for the activation transaction');
    const row = parent.getPharmacy(P.id);
    assert.equal(row.active, true);
    assert.equal(row.verifiedAt, '2026-11-17T16:00:00.000Z');
    assert.equal(row.name, P.name);
  } finally {
    child?.kill('SIGKILL');
    parent.close();
    cleanup(seedData.root);
  }
});
