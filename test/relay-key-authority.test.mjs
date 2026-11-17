// Key publication and approval authority under a concurrent revocation. The HTTP JWK fingerprint is an
// asynchronous preflight; the store write transaction must re-read the connector and refuse a revoked
// credential, without consuming an approval, resurrecting a retired key or touching the working key.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { validateRelayConfig } from '../relay/config.mjs';
import { createRelayApp } from '../relay/server.mjs';
import { generateIdentity } from '../clinical/shared/envelope.mjs';
import { seedApprovedRegistration } from './helpers/relay-registration-fixture.mjs';

const P = {
  id: 'pharmacie-key-authority', name: 'Pharmacie Clés (fictive)', address: '1 rue Test',
  city: 'Montréal', postalCode: 'H0H 0H0', phone: '5145550166', timezone: 'America/Toronto',
};

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-key-authority-'));
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const config = validateRelayConfig({
    stateDir: path.join(root, 'relay'), publicOrigin: origin, port, host: '127.0.0.1',
    demoNotice: 'Environnement de démonstration fictif',
  }, { allowLocalOrigin: true });
  const relay = createRelayApp({ config });
  const server = relay.app.listen(port, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const store = relay.store;
  store.upsertPharmacy({ ...P, active: true, verifiedAt: '2026-11-17T00:00:00.000Z' });
  return { root, origin, relay, server, store, databaseFile: config.databaseFile };
}

async function close(ctx) {
  await new Promise((resolve) => ctx.server.close(resolve));
  ctx.relay.stop?.();
  ctx.store.close();
  fs.rmSync(ctx.root, { recursive: true, force: true });
}

const bearer = (id, secret) => `Bearer ${id}.${secret}`;
const secretHash = (secret) => createHash('sha256').update(secret).digest('hex');

test('an in-flight key publication cannot resurrect a key after its connector is revoked', async () => {
  const ctx = await setup();
  const { store, origin, root } = ctx;
  let child;
  try {
    // Working connector + approved live key.
    const secretA = 'a'.repeat(32);
    store.insertConnector({ id: 'connector-a', pharmacyId: P.id, secretHash: secretHash(secretA) });
    const keyA = await generateIdentity();
    store.publishKey({ connectorId: 'connector-a', keyId: keyA.keyId, publicJwk: keyA.publicJwk });
    const refA = seedApprovedRegistration(store, {
      pharmacyId: P.id, connectorId: 'connector-a', keyId: keyA.keyId, intent: 'initial',
    });
    store.approveKey({ connectorId: 'connector-a', keyId: keyA.keyId, reference: refA });
    assert.equal(store.currentKeyBinding(P.id).keyId, keyA.keyId);

    // Pending replacement connector + reviewed, unconsumed approval.
    const secretD = 'd'.repeat(32);
    store.insertConnector({ id: 'connector-d', pharmacyId: P.id, secretHash: secretHash(secretD) });
    const keyD = await generateIdentity();
    store.publishKey({ connectorId: 'connector-d', keyId: keyD.keyId, publicJwk: keyD.publicJwk });
    const refD = seedApprovedRegistration(store, {
      pharmacyId: P.id, connectorId: 'connector-d', keyId: keyD.keyId, intent: 'replacement',
    });

    // Child: wait for the route to reach the publication gate (after HTTP authentication and the async
    // fingerprint), then hold a real write transaction that revokes connector D.
    const goFile = path.join(root, 'go');
    const heldFile = path.join(root, 'held');
    const storeHref = new URL('../relay/store.mjs', import.meta.url).href;
    const script = `
      import fs from 'node:fs';
      import { RelayStore } from ${JSON.stringify(storeHref)};
      const store = new RelayStore(process.argv[1]);
      const [go, held] = process.argv.slice(2);
      const wait = new Int32Array(new SharedArrayBuffer(4));
      while (!fs.existsSync(go)) Atomics.wait(wait, 0, 0, 10);
      store.tx(() => {
        store.revokeConnector('connector-d');
        fs.writeFileSync(held, '1');
        Atomics.wait(wait, 0, 0, 600);
      });
      store.close();
    `;
    child = spawn(process.execPath,
      ['--input-type=module', '-e', script, ctx.databaseFile, goFile, heldFile],
      { stdio: ['ignore', 'pipe', 'pipe'] });

    const originalPublish = store.publishKey.bind(store);
    store.publishKey = (args) => {
      fs.writeFileSync(goFile, '1');
      const until = Date.now() + 3000;
      const wait = new Int32Array(new SharedArrayBuffer(4));
      while (!fs.existsSync(heldFile) && Date.now() < until) Atomics.wait(wait, 0, 0, 10);
      return originalPublish(args);
    };
    const started = Date.now();
    const response = await fetch(`${origin}/relay/v1/connector/key`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: bearer('connector-d', secretD) },
      body: JSON.stringify({ keyId: keyD.keyId, publicJwk: keyD.publicJwk }),
    });
    store.publishKey = originalPublish;
    assert.ok(Date.now() - started >= 300, 'the publication gate waited for the concurrent revocation');
    assert.equal(response.status, 401);
    assert.equal((await response.json()).code, 'connector-unauthenticated');

    // The revoked connector's key stays retired and cannot be approved or consume the reviewed decision.
    const keyRow = store.db.prepare(
      'SELECT retired_at FROM relay_connector_keys WHERE connector_id = ? AND key_id = ?',
    ).get('connector-d', keyD.keyId);
    assert.ok(keyRow.retired_at, 'the pending key is not resurrected');
    assert.equal(store.publishKey({ connectorId: 'connector-d', keyId: keyD.keyId, publicJwk: keyD.publicJwk }), null);
    assert.equal(store.approveKey({ connectorId: 'connector-d', keyId: keyD.keyId, reference: refD }), null);
    assert.equal(store.getRegistration(refD).decision.consumedAt, undefined);
    assert.equal(store.getRegistration(refD).status, 'approved');

    // The original working connector/key and the public directory are untouched and usable.
    const live = store.currentKeyBinding(P.id);
    assert.equal(live.connectorId, 'connector-a');
    assert.equal(live.keyId, keyA.keyId);
    const directory = await (await fetch(`${origin}/relay/v1/directory?phone=${encodeURIComponent(P.phone)}`)).json();
    assert.equal(directory.pharmacies.length, 1);
    assert.equal(directory.pharmacies[0].key.keyId, keyA.keyId);

    // Valid paths: initial pending publication before its own approval, a same-key heartbeat, and a
    // same-connector rotation remain allowed.
    const secretF = 'f'.repeat(32);
    store.insertConnector({ id: 'connector-f', pharmacyId: P.id, secretHash: secretHash(secretF) });
    const keyF = await generateIdentity();
    const bootstrap = await fetch(`${origin}/relay/v1/connector/key`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: bearer('connector-f', secretF) },
      body: JSON.stringify({ keyId: keyF.keyId, publicJwk: keyF.publicJwk }),
    });
    assert.equal(bootstrap.status, 200);
    assert.equal((await bootstrap.json()).pendingApproval, true);
    const heartbeat = await fetch(`${origin}/relay/v1/connector/key`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: bearer('connector-a', secretA) },
      body: JSON.stringify({ keyId: keyA.keyId, publicJwk: keyA.publicJwk }),
    });
    assert.equal(heartbeat.status, 200);
    assert.equal((await heartbeat.json()).pendingApproval, false);
    const keyA2 = await generateIdentity();
    const rotation = await fetch(`${origin}/relay/v1/connector/key`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: bearer('connector-a', secretA) },
      body: JSON.stringify({ keyId: keyA2.keyId, publicJwk: keyA2.publicJwk }),
    });
    assert.equal(rotation.status, 200);
    assert.equal((await rotation.json()).pendingApproval, true);
    assert.equal(store.currentKeyBinding(P.id).keyId, keyA.keyId, 'the working key keeps serving until approval');
  } finally {
    child?.kill('SIGKILL');
    await close(ctx);
  }
});

test('a key approval waiting behind a concurrent revocation cannot consume the reviewed decision', async () => {
  const ctx = await setup();
  const { store, root } = ctx;
  let child;
  try {
    const secretA = 'a'.repeat(32);
    store.insertConnector({ id: 'connector-a', pharmacyId: P.id, secretHash: secretHash(secretA) });
    const keyA = await generateIdentity();
    store.publishKey({ connectorId: 'connector-a', keyId: keyA.keyId, publicJwk: keyA.publicJwk });
    const refA = seedApprovedRegistration(store, {
      pharmacyId: P.id, connectorId: 'connector-a', keyId: keyA.keyId, intent: 'initial',
    });
    store.approveKey({ connectorId: 'connector-a', keyId: keyA.keyId, reference: refA });

    store.insertConnector({ id: 'connector-g', pharmacyId: P.id, secretHash: '9'.repeat(64) });
    const keyG = await generateIdentity();
    store.publishKey({ connectorId: 'connector-g', keyId: keyG.keyId, publicJwk: keyG.publicJwk });
    const refG = seedApprovedRegistration(store, {
      pharmacyId: P.id, connectorId: 'connector-g', keyId: keyG.keyId, intent: 'replacement',
    });

    const heldFile = path.join(root, 'held-approval');
    const storeHref = new URL('../relay/store.mjs', import.meta.url).href;
    const script = `
      import fs from 'node:fs';
      import { RelayStore } from ${JSON.stringify(storeHref)};
      const store = new RelayStore(process.argv[1]);
      const held = process.argv[2];
      const wait = new Int32Array(new SharedArrayBuffer(4));
      store.tx(() => {
        store.revokeConnector('connector-g');
        fs.writeFileSync(held, '1');
        Atomics.wait(wait, 0, 0, 600);
      });
      store.close();
    `;
    child = spawn(process.execPath,
      ['--input-type=module', '-e', script, ctx.databaseFile, heldFile],
      { stdio: ['ignore', 'pipe', 'pipe'] });
    const wait = new Int32Array(new SharedArrayBuffer(4));
    while (!fs.existsSync(heldFile)) Atomics.wait(wait, 0, 0, 10);

    const started = Date.now();
    const approved = store.approveKey({
      connectorId: 'connector-g', keyId: keyG.keyId, reference: refG,
    });
    assert.ok(Date.now() - started >= 300, 'approval waited for the concurrent revocation transaction');
    assert.equal(approved, null);
    assert.equal(store.getRegistration(refG).decision.consumedAt, undefined);
    assert.equal(store.currentKeyBinding(P.id).connectorId, 'connector-a');
    assert.equal(store.currentKeyBinding(P.id).keyId, keyA.keyId);
    assert.ok(store.db.prepare(
      'SELECT retired_at FROM relay_connector_keys WHERE connector_id = ? AND key_id = ?',
    ).get('connector-g', keyG.keyId).retired_at);
  } finally {
    child?.kill('SIGKILL');
    await close(ctx);
  }
});
