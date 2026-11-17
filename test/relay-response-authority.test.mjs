// Response acceptance authority under a concurrent revocation. The connector credential is read (and
// `touchConnector` updates it) before the response body is stored; a synchronous HTTP handler is not by
// itself race-free because the store write can wait behind another connection's write transaction. The
// authoritative gate re-reads the connector, request binding and expiry inside one `BEGIN IMMEDIATE`
// and writes nothing when it refuses. These regressions use the real local HTTP relay plus an
// independent child process holding a real write lock; nothing here is a production hook.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { validateRelayConfig } from '../relay/config.mjs';
import { createRelayApp } from '../relay/server.mjs';
import { generateIdentity, sealRequest, openRequest, openResponse } from '../clinical/shared/envelope.mjs';
import { seedApprovedRegistration } from './helpers/relay-registration-fixture.mjs';

const P = {
  id: 'pharmacie-reponses', name: 'Pharmacie Réponses (fictive)', address: '2 rue Test',
  city: 'Montréal', postalCode: 'H0H 0H0', phone: '5145550177', timezone: 'America/Toronto',
};
const OTHER = {
  id: 'pharmacie-voisine', name: 'Pharmacie Voisine (fictive)', address: '3 rue Test',
  city: 'Montréal', postalCode: 'H0H 0H0', phone: '5145550178', timezone: 'America/Toronto',
};

const authorization = (id, secret) => ({ authorization: `Bearer ${id}.${secret}` });
const secretHash = (secret) => createHash('sha256').update(secret).digest('hex');
const link = (value) => 'connector-' + value;

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-response-authority-'));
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
  store.upsertPharmacy({ ...OTHER, active: true, verifiedAt: '2026-11-17T00:00:00.000Z' });
  return { root, origin, relay, server, store, databaseFile: config.databaseFile };
}

async function close(ctx) {
  await new Promise((resolve) => ctx.server.close(resolve));
  ctx.relay.stop?.();
  ctx.store.close();
  fs.rmSync(ctx.root, { recursive: true, force: true });
}

// One connector with one published key. `approve` makes it the pharmacy's live approved key through the
// same reviewed registration the operator CLI uses; without it the connector is live but unapproved.
async function addConnector(store, id, secret, { approve = false } = {}) {
  store.insertConnector({ id, pharmacyId: P.id, secretHash: secretHash(secret) });
  const identity = await generateIdentity();
  store.publishKey({ connectorId: id, keyId: identity.keyId, publicJwk: identity.publicJwk });
  if (approve) {
    const reference = seedApprovedRegistration(store, {
      pharmacyId: P.id, connectorId: id, keyId: identity.keyId, intent: 'initial',
    });
    store.approveKey({ connectorId: id, keyId: identity.keyId, reference });
  }
  return identity;
}

async function startRequest(origin, identity, payload = { step: 'answer' }, { ttlMs = 90_000 } = {}) {
  const sealed = await sealRequest({
    pharmacyId: P.id, keyId: identity.keyId, recipientPublicJwk: identity.publicJwk,
    operation: 'intake.create', payload, requestId: `req_${createHash('sha256').update(identity.keyId + Math.random()).digest('hex').slice(0, 24)}`,
    ttlMs,
  });
  const started = await (await fetch(`${origin}/relay/v1/requests`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pharmacyId: P.id, header: sealed.header, envelope: sealed.envelope }),
  })).json();
  assert.equal(started.ok, true, JSON.stringify(started));
  return { sealed, requestId: started.requestId, pollToken: started.pollToken };
}

// The connector's real reply path: decrypt the delivered request with the pharmacy private key and seal
// the bound answer. Nothing is invented; the ciphertext is what a live connector produces.
async function answer(identity, sealed, payload = { answer: 'ok' }) {
  const opened = await openRequest({
    pharmacyId: P.id, privateJwk: identity.privateJwk, header: sealed.header, envelope: sealed.envelope,
  });
  return opened.reply(payload);
}

function respond(origin, connectorId, secret, requestId, reply) {
  return fetch(`${origin}/relay/v1/connector/responses/${encodeURIComponent(requestId)}`, {
    method: 'POST',
    headers: { ...authorization(connectorId, secret), 'content-type': 'application/json' },
    body: JSON.stringify({ header: reply.header, envelope: reply.envelope }),
  });
}

// An independent process with its own SQLite connection: it waits for the signal, then runs `body`
// inside a real BEGIN IMMEDIATE, records that the lock is held and keeps it while the relay gate waits.
function holdWriteLock(ctx, { go, held, body, holdMs = 700 }) {
  const storeHref = new URL('../relay/store.mjs', import.meta.url).href;
  const script = `
    import fs from 'node:fs';
    import { RelayStore } from ${JSON.stringify(storeHref)};
    const store = new RelayStore(process.argv[1]);
    const [go, held] = process.argv.slice(2);
    const wait = new Int32Array(new SharedArrayBuffer(4));
    while (!fs.existsSync(go)) Atomics.wait(wait, 0, 0, 10);
    store.tx(() => {
      ${body}
      fs.writeFileSync(held, '1');
      Atomics.wait(wait, 0, 0, ${holdMs});
    });
    store.close();
  `;
  return spawn(process.execPath, ['--input-type=module', '-e', script, ctx.databaseFile, go, held],
    { stdio: ['ignore', 'pipe', 'pipe'] });
}

// Pause the relay's own credential snapshot at the store boundary: authentication has already read the
// live row, the child is told to take the write lock and revoke, and only then does the relay continue
// into its (now stale) connector touch and the response write.
function holdAuthentication(store, go, held) {
  const original = store.touchConnector.bind(store);
  store.touchConnector = (id, at) => {
    fs.writeFileSync(go, '1');
    const wait = new Int32Array(new SharedArrayBuffer(4));
    const until = Date.now() + 5000;
    while (!fs.existsSync(held) && Date.now() < until) Atomics.wait(wait, 0, 0, 10);
    return original(id, at);
  };
  return () => { store.touchConnector = original; };
}

const row = (store, requestId) => store.db.prepare('SELECT * FROM relay_requests WHERE request_id = ?')
  .get(requestId);

test('a response waiting behind a concurrent revocation is refused instead of writing into the request', async () => {
  const ctx = await setup();
  const { store, origin, root } = ctx;
  let child;
  let restore;
  try {
    const secretA = 'a'.repeat(40);
    const keyA = await addConnector(store, link('a'), secretA, { approve: true });
    const { sealed, requestId } = await startRequest(origin, keyA);
    const reply = await answer(keyA, sealed);

    const go = path.join(root, 'go-revoke');
    const held = path.join(root, 'held-revoke');
    child = holdWriteLock(ctx, {
      go, held, body: "store.revokeConnector('connector-a');",
    });
    restore = holdAuthentication(store, go, held);

    const started = Date.now();
    const response = await respond(origin, 'connector-a', secretA, requestId, reply);
    restore();
    // The gate really waited for the other connection's transaction instead of deciding on its snapshot.
    assert.ok(Date.now() - started >= 300, 'the response write waited for the concurrent revocation');

    assert.equal(response.status, 401);
    assert.equal((await response.json()).code, 'connector-unauthenticated');
    // Before the authoritative gate this path answered 200 and flipped the request to ready.
    const after = row(store, requestId);
    assert.equal(after.state, 'pending');
    assert.equal(after.response_header_json, null);
    assert.equal(after.response_envelope_json, null);
    assert.equal(after.responded_at, null);
    assert.ok(store.getConnector('connector-a').revoked_at, 'the revocation stands');

    // The stale credential still cannot answer, even without the held lock.
    assert.equal((await respond(origin, 'connector-a', secretA, requestId, reply)).status, 401);
    assert.equal(row(store, requestId).state, 'pending');
  } finally {
    restore?.();
    child?.kill('SIGKILL');
    await close(ctx);
  }
});

test('a replacement revoking the old connector refuses its waiting response and the new connector still answers', async () => {
  const ctx = await setup();
  const { store, origin, root } = ctx;
  let child;
  let restore;
  try {
    const secretA = 'b'.repeat(40);
    const keyA = await addConnector(store, link('a'), secretA, { approve: true });
    const { sealed, requestId } = await startRequest(origin, keyA);
    const reply = await answer(keyA, sealed);

    const secretD = 'd'.repeat(40);
    const keyD = await addConnector(store, link('d'), secretD);
    const reference = seedApprovedRegistration(store, {
      pharmacyId: P.id, connectorId: 'connector-d', keyId: keyD.keyId, intent: 'replacement',
    });

    const go = path.join(root, 'go-replace');
    const held = path.join(root, 'held-replace');
    child = holdWriteLock(ctx, {
      go, held,
      body: `store.approveKey({ connectorId: 'connector-d', keyId: ${JSON.stringify(keyD.keyId)}, reference: ${JSON.stringify(reference)} });`,
    });
    restore = holdAuthentication(store, go, held);

    const started = Date.now();
    const refused = await respond(origin, 'connector-a', secretA, requestId, reply);
    restore();
    assert.ok(Date.now() - started >= 300, 'the response write waited for the replacement transaction');

    assert.equal(refused.status, 401);
    assert.equal((await refused.json()).code, 'connector-unauthenticated');
    const after = row(store, requestId);
    assert.equal(after.state, 'pending');
    assert.equal(after.response_envelope_json, null);
    assert.equal(after.responded_at, null);
    assert.ok(store.getConnector('connector-a').revoked_at);
    assert.equal(store.currentKeyBinding(P.id).keyId, keyD.keyId);

    // The new connector serves the pharmacy normally: a request sealed to its key is answered and read
    // back through the one-time poll with the exact stored ciphertext.
    const next = await startRequest(origin, keyD, { step: 'after-replacement' });
    const nextReply = await answer(keyD, next.sealed, { answer: 'nouveau' });
    const accepted = await respond(origin, 'connector-d', secretD, next.requestId, nextReply);
    assert.equal(accepted.status, 200);
    assert.equal((await accepted.json()).ok, true);
    const poll = await (await fetch(`${origin}/relay/v1/responses/${encodeURIComponent(next.requestId)}`,
      { headers: { 'x-relay-poll': next.pollToken } })).json();
    assert.equal(poll.state, 'ready');
    const opened = await openResponse({ session: next.sealed.session, header: poll.header, envelope: poll.envelope });
    assert.deepEqual(opened.payload, { answer: 'nouveau' });
  } finally {
    restore?.();
    child?.kill('SIGKILL');
    await close(ctx);
  }
});

test('a live connector answer is stored once; wrong connector, pharmacy or request bindings are refused unchanged', async () => {
  const ctx = await setup();
  const { store, origin } = ctx;
  try {
    const secretA = 'e'.repeat(40);
    const keyA = await addConnector(store, link('a'), secretA, { approve: true });
    const secretB = 'f'.repeat(40);
    await addConnector(store, link('b'), secretB);

    const live = await startRequest(origin, keyA, { step: 'valid' });
    const liveReply = await answer(keyA, live.sealed, { answer: 'valide' });
    const accepted = await respond(origin, 'connector-a', secretA, live.requestId, liveReply);
    assert.equal(accepted.status, 200);
    const stored = row(store, live.requestId);
    assert.equal(stored.state, 'ready');
    assert.equal(JSON.parse(stored.response_envelope_json).ct, liveReply.envelope.ct);

    // One answer per request: a second write is refused and the stored ciphertext is untouched.
    const replay = await respond(origin, 'connector-a', secretA, live.requestId, liveReply);
    assert.equal(replay.status, 409);
    assert.equal((await replay.json()).code, 'request-unavailable');
    assert.equal(row(store, live.requestId).response_envelope_json, stored.response_envelope_json);

    // A different live connector of the same pharmacy owns no key this request was sealed to.
    const foreign = await startRequest(origin, keyA, { step: 'foreign' });
    const foreignReply = await answer(keyA, foreign.sealed);
    const crossConnector = await respond(origin, 'connector-b', secretB, foreign.requestId, foreignReply);
    assert.equal(crossConnector.status, 409);
    assert.equal((await crossConnector.json()).code, 'request-unavailable');
    assert.equal(row(store, foreign.requestId).state, 'pending');
    assert.equal(row(store, foreign.requestId).response_envelope_json, null);

    // A response claiming another pharmacy is refused at the transport guard.
    const wrongPharmacy = await respond(origin, 'connector-a', secretA, foreign.requestId, {
      header: { ...foreignReply.header, pharmacyId: OTHER.id }, envelope: foreignReply.envelope,
    });
    assert.equal(wrongPharmacy.status, 400);
    assert.equal((await wrongPharmacy.json()).code, 'response-invalid');
    assert.equal(row(store, foreign.requestId).state, 'pending');

    // A response carrying another request id is refused at the transport guard.
    const wrongRequest = await respond(origin, 'connector-a', secretA, foreign.requestId, {
      header: { ...foreignReply.header, requestId: live.requestId }, envelope: foreignReply.envelope,
    });
    assert.equal(wrongRequest.status, 400);
    assert.equal(row(store, foreign.requestId).state, 'pending');

    // An unknown request id from a live credential is refused by the store without creating anything.
    const missingId = 'req_000000000000000000000000';
    const unknown = await respond(origin, 'connector-a', secretA, missingId, {
      header: { ...foreignReply.header, requestId: missingId }, envelope: foreignReply.envelope,
    });
    assert.equal(unknown.status, 409);
    assert.equal(row(store, missingId), undefined);

    // The refusals wrote nothing: the same request is still answerable by its own connector.
    const retried = await respond(origin, 'connector-a', secretA, foreign.requestId, foreignReply);
    assert.equal(retried.status, 200);
    assert.equal(row(store, foreign.requestId).state, 'ready');
  } finally {
    await close(ctx);
  }
});


test('a response that waited behind a write lock past the request expiry is refused at commit time', async () => {
  const ctx = await setup();
  const { store, origin, root } = ctx;
  let child;
  try {
    const secret = 'e'.repeat(40);
    const key = await addConnector(store, link('a'), secret, { approve: true });
    // The relay stores the request with a five-second lifetime (the shortest sealed lifetime); the
    // fixture shortens the stored expiry so the test can outlive it without the 5s busy timeout.
    const { sealed, requestId } = await startRequest(origin, key, { step: 'expiry' }, { ttlMs: 5_000 });
    const reply = await answer(key, sealed);
    store.db.prepare('UPDATE relay_requests SET expires_at = ? WHERE request_id = ?')
      .run(new Date(Date.now() + 2_000).toISOString(), requestId);

    // A valid answer before expiry is accepted, so the control is not "everything is refused".
    const control = await startRequest(origin, key, { step: 'control' }, { ttlMs: 5_000 });
    const controlReply = await answer(key, control.sealed);
    assert.equal((await respond(origin, 'connector-a', secret, control.requestId, controlReply)).status, 200);
    assert.equal(row(store, control.requestId).state, 'ready');

    // Hold the real write lock past the request lifetime; the response arrives while the lock is held.
    const go = path.join(root, 'go-expiry');
    const held = path.join(root, 'held-expiry');
    child = holdWriteLock(ctx, {
      go, held, holdMs: 2_600, body: "store.addEvent({ id: 'hold-expiry', kind: 'test-hold' });",
    });
    fs.writeFileSync(go, '1');
    const until = Date.now() + 5000;
    const wait = new Int32Array(new SharedArrayBuffer(4));
    while (!fs.existsSync(held) && Date.now() < until) Atomics.wait(wait, 0, 0, 10);
    assert.ok(fs.existsSync(held), 'the independent writer acquired the lock');

    const started = Date.now();
    const refused = await respond(origin, 'connector-a', secret, requestId, reply);
    assert.ok(Date.now() - started >= 2_000, 'the response waited for the held write transaction');
    const refusedBody = await refused.json();
    assert.equal(refused.status, 409, JSON.stringify(refusedBody));
    assert.equal(refusedBody.code, 'request-unavailable');

    const after = row(store, requestId);
    assert.equal(after.state, 'pending');
    assert.equal(after.response_header_json, null);
    assert.equal(after.response_envelope_json, null);
    assert.equal(after.responded_at, null);
  } finally {
    child?.kill('SIGKILL');
    await close(ctx);
  }
});
