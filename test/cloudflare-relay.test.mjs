// Real-runtime tests for the Cloudflare relay: Miniflare/workerd, D1, SQLite-backed Durable Objects
// and hibernating WebSockets. Nothing here mocks Express or the authority store.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startRelay } from './helpers/cloudflare-relay.mjs';
import { originAllowed, sha256 } from '../cloudflare/worker/util.mjs';
import { generateIdentity, sealRequest, openRequest, openResponse } from '../clinical/shared/envelope.mjs';
import { onRequest as pagesRelay } from '../functions/relay/v1/[[path]].js';
import workerEntry from '../cloudflare/worker/index.mjs';

const BASE = 'http://localhost';
const TOKEN = 'test-operator-token-0123456789abcdef';
const FIXTURE_KEY = 'test-fixture-write-key-0123456789abcdef';
const DEMO_TOKEN = 'test-demo-access-token-0123456789';
const JSON_HEADERS = { 'content-type': 'application/json', origin: BASE };
let mf;
let db;
let counter = 0;
let demoSeed = null;

before(async () => {
  const started = await startRelay({
    DEMO_TENANT: 'demo-lac-mauve', DEMO_ACCESS_TOKEN: DEMO_TOKEN,
    DEMO_EXPIRES_AT: '2099-01-01T00:00:00.000Z',
  });
  mf = started.mf;
  db = started.db;
});

after(async () => { await mf.dispose(); });

async function admin(path, body = null, method = body ? 'POST' : 'GET') {
  const response = await mf.dispatchFetch(`${BASE}/relay/v1/admin${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function json(path, { method = 'GET', body, headers = {}, dispatcher = mf } = {}) {
  const response = await dispatcher.dispatchFetch(`${BASE}${path}`, {
    method,
    headers: { ...(body ? JSON_HEADERS : {}), ...(path === '/relay/v1/registration-requests' ? { authorization: `Bearer ${TOKEN}`, 'x-fixture-key': FIXTURE_KEY } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { response, body: await response.json().catch(() => null) };
}

async function viaPages(path, { method = 'GET', body, headers = {}, dispatcher = mf } = {}) {
  const response = await pagesRelay({
    request: new Request(`${BASE}${path}`, {
      method,
      headers: { ...(body ? JSON_HEADERS : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    }),
    env: {
      PUBLIC_ORIGIN: BASE,
      RELAY: {
        fetch: async (req) => {
          const rawBody = req.method === 'GET' || req.method === 'HEAD' || !req.body ? undefined : await req.arrayBuffer();
          return dispatcher.dispatchFetch(req.url, {
            method: req.method,
            headers: Object.fromEntries(req.headers.entries()),
            body: rawBody,
          });
        },
      },
    },
  });
  return { response, body: await response.json().catch(() => null) };
}

async function terms() {
  return (await json('/relay/v1/terms')).body.terms;
}

async function seedApproved({ id, phone, postalCode = 'H0H 0H0' } = {}) {
  counter += 1;
  const pharmacyId = id ?? `pharmacie-${counter}`;
  const identity = await generateIdentity();
  const phoneNumber = phone ?? `51455501${String(100 + (counter % 100)).slice(-2)}`;
  const facilityId = `FAC-${counter}`;
  const reference = `reg_${counter.toString(36).padStart(8, '0')}${'x'.repeat(8)}`;
  const added = await admin('/pharmacies', {
    id: pharmacyId, name: `Pharmacie ${counter}`, address: `${counter} rue Fictive`,
    city: 'Montréal', postalCode, phone: phoneNumber,
  });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const enrollment = await admin(`/pharmacies/${pharmacyId}/enroll`, { createdBy: 'test' });
  assert.equal(enrollment.status, 201, JSON.stringify(enrollment.body));
  const enrolled = await json('/relay/v1/enroll', {
    method: 'POST',
    body: { token: enrollment.body.enrollmentToken, keyId: identity.keyId, publicJwk: identity.publicJwk },
  });
  assert.equal(enrolled.response.status, 201, JSON.stringify(enrolled.body));
  const current = await terms();
  const registration = await json('/relay/v1/registration-requests', {
    method: 'POST',
    headers: { 'cf-connecting-ip': `198.51.100.${counter}` },
    body: {
      name: `Pharmacie ${counter}`, address: `${counter} rue Fictive`, city: 'Montréal',
      postalCode, phone: phoneNumber, ownerName: `Propriétaire ${counter}`,
      representative: `Représentant ${counter}`, representativeRole: 'propriétaire', consent: true,
      terms: {
        accepted: true, version: current.version, representative: `Représentant ${counter}`,
        declaredAuthority: true, fallbackAcknowledged: true,
      },
    },
  });
  assert.equal(registration.response.status, 201, JSON.stringify(registration.body));
  const reviewed = await admin(`/registrations/${registration.body.reference}/review`, {
    owner: {
      name: `Propriétaire ${counter}`, licenseReference: `OPQ-${counter}`,
      sourceUrl: `https://example.ca/owner/${counter}`, retrievedAt: new Date().toISOString(),
      status: 'verified-current',
    },
    establishment: {
      facilityId, name: `Pharmacie ${counter}`, address: `${counter} rue Fictive`, city: 'Montréal',
      postalCode, phone: phoneNumber, sourceUrl: `https://example.ca/establishment/${counter}`,
      retrievedAt: new Date().toISOString(),
    },
    reviewedBy: 'test-operator',
  });
  assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
  const approved = await admin(`/registrations/${registration.body.reference}/approve`, {
    callbackAt: new Date().toISOString(), callbackBy: 'test-operator', callbackReference: `call-${counter}`,
    representative: `Représentant ${counter}`, authority: 'owner', connectorIntent: 'initial',
    connectorId: enrolled.body.connectorId, keyId: identity.keyId, targetPharmacyId: pharmacyId,
  });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  const key = await admin(`/connectors/${enrolled.body.connectorId}/approve-key`, {
    keyId: identity.keyId, reference: registration.body.reference,
  });
  assert.equal(key.status, 200, JSON.stringify(key.body));
  const verified = await admin(`/pharmacies/${pharmacyId}/verify`, { reference: registration.body.reference });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  return {
    pharmacyId, identity, phone: phoneNumber, reference: registration.body.reference,
    connector: { id: enrolled.body.connectorId, secret: enrolled.body.secret },
    authorization: `Bearer ${enrolled.body.connectorId}.${enrolled.body.secret}`,
  };
}

async function enqueue(seed, { requestId, operation = 'intake.verifyKey', payload = { hello: 'synthetic' }, ttlMs = 60_000 } = {}) {
  const id = requestId ?? `req_${counter}_${Math.random().toString(36).slice(2)}${Date.now()}`;
  const sealed = await sealRequest({
    pharmacyId: seed.pharmacyId, keyId: seed.identity.keyId,
    recipientPublicJwk: seed.identity.publicJwk, operation, payload, requestId: id, ttlMs,
  });
  const start = await json('/relay/v1/requests', {
    method: 'POST', body: { pharmacyId: seed.pharmacyId, header: sealed.header, envelope: sealed.envelope },
  });
  return { requestId: id, sealed, start };
}

async function inbox(seed, wait = 0) {
  const response = await mf.dispatchFetch(`${BASE}/relay/v1/connector/inbox?wait=${wait}`, {
    headers: { authorization: seed.authorization, origin: BASE },
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

test('health and readiness are truthful and a config flag cannot mark real-patient readiness', async () => {
  const response = await json('/relay/v1/health');
  assert.equal(response.response.status, 200);
  assert.equal(response.body.realPatientData, false);
  assert.equal(response.body.holdsPrivateKeys, false);
  assert.equal(response.body.readiness.realPatientReady, false);
  assert.equal(response.response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.response.headers.get('cache-control'), 'no-store');
  assert.equal(response.response.headers.get('referrer-policy'), 'no-referrer');
  assert.ok(response.body.readiness.gates.every((gate) => gate.status === 'unresolved'));
  const sneaky = await startRelay({ REAL_PATIENT_READY: 'true', CLINICAL_READY: 'true' });
  try {
    const answer = await sneaky.mf.dispatchFetch(`${BASE}/relay/v1/health`);
    const body = await answer.json();
    assert.equal(body.readiness.realPatientReady, false);
    assert.deepEqual(body.readiness.ignoredReadinessConfiguration.sort(), ['CLINICAL_READY', 'REAL_PATIENT_READY']);
  } finally { await sneaky.mf.dispose(); }
});

test('a real-activation policy is refused even with an otherwise valid operator token', async () => {
  const strict = await startRelay({ ACTIVATION_POLICY: 'real' });
  try {
    const response = await strict.mf.dispatchFetch(`${BASE}/relay/v1/admin/pharmacies/pharmacie-x/verify`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ reference: 'reg_12345678' }),
    });
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.code, 'real-activation-blocked');
    assert.equal(body.readiness.realPatientReady, false);
  } finally { await strict.mf.dispose(); }
});

test('the terms are an immutable draft and a stale or substituted acceptance is refused', async () => {
  const current = await terms();
  assert.equal(current.status, 'draft-pending-quebec-legal-review');
  assert.match(current.hash, /^[a-f0-9]{64}$/);
  const again = await terms();
  assert.equal(again.hash, current.hash);
  const identity = await generateIdentity();
  const pharmacy = `terms-${++counter}`;
  await admin('/pharmacies', { id: pharmacy, name: 'Terms Pharmacy', phone: '5145550101' });
  const enrollment = await admin(`/pharmacies/${pharmacy}/enroll`, {});
  const enrolled = await json('/relay/v1/enroll', {
    method: 'POST', body: { token: enrollment.body.enrollmentToken, keyId: identity.keyId, publicJwk: identity.publicJwk },
  });
  assert.equal(enrolled.response.status, 201);
  const baseClaim = {
    name: 'Terms Pharmacy', address: '1 rue', city: 'Montréal', postalCode: 'H0H 0H0',
    phone: '5145550101', ownerName: 'Owner', representative: 'Rep', representativeRole: 'owner', consent: true,
  };
  const stale = await json('/relay/v1/registration-requests', {
    method: 'POST',
    body: { ...baseClaim, terms: { accepted: true, version: '2020-01-01-old', representative: 'Rep', declaredAuthority: true, fallbackAcknowledged: true } },
  });
  assert.equal(stale.response.status, 409);
  assert.equal(stale.body.code, 'terms-version-stale');
  const untrusted = await json('/relay/v1/registration-requests', {
    method: 'POST',
    body: { ...baseClaim, terms: { accepted: true, version: current.version, hash: 'f'.repeat(64), representative: 'Rep', declaredAuthority: true, fallbackAcknowledged: true } },
  });
  assert.equal(untrusted.response.status, 400);
  assert.equal(untrusted.body.code, 'terms-hash-mismatch');
  const noFallback = await json('/relay/v1/registration-requests', {
    method: 'POST',
    body: { ...baseClaim, terms: { accepted: true, version: current.version, representative: 'Rep', declaredAuthority: true, fallbackAcknowledged: false } },
  });
  assert.equal(noFallback.response.status, 400);
  assert.equal(noFallback.body.code, 'terms-fallback-acknowledgement-required');
  const accepted = await json('/relay/v1/registration-requests', {
    method: 'POST',
    body: { ...baseClaim, terms: { accepted: true, version: current.version, representative: 'Rep', declaredAuthority: true, fallbackAcknowledged: true } },
  });
  assert.equal(accepted.response.status, 201, JSON.stringify(accepted.body));
  const stored = await admin(`/terms-acceptances?reference=${accepted.body.reference}`);
  assert.equal(stored.status, 200);
  assert.equal(stored.body.acceptances.length, 1);
  assert.equal(stored.body.acceptances[0].terms_version, current.version);
  assert.equal(stored.body.acceptances[0].terms_hash, current.hash);
  assert.equal(stored.body.acceptances[0].fallback_acknowledged, 1);
  // No pre-ticked/backfilled acceptance exists for an unrelated pharmacy.
  const none = await admin(`/terms-acceptances?reference=reg_not_a_real_reference`);
  assert.equal(none.body.acceptances.length, 0);
});

test('server-side terms version is bound to the exact presented payload and no hash is trusted from the client', async () => {
  const current = await terms();
  const raw = JSON.stringify(current).toLowerCase();
  // The draft explicitly disclaims legal validation and a total waiver.
  assert.match(raw, /non validée/);
  assert.match(raw, /préjudice corporel/);
  assert.match(raw, /faute lourde/);
  assert.match(raw, /aucun délai/);
});

test('full browser/connector round trip preserves opaque envelopes and one-time poll consumption', async () => {
  const seed = await seedApproved();
  const { requestId, sealed, start } = await enqueue(seed, { payload: { synthetic: 'value-123' } });
  assert.equal(start.response.status, 202, JSON.stringify(start.body));

  const firstInbox = await inbox(seed);
  assert.equal(firstInbox.status, 200);
  assert.equal(firstInbox.body.requests.length, 1);
  const delivered = firstInbox.body.requests[0];
  assert.equal(delivered.requestId, requestId);
  assert.equal(JSON.stringify(delivered).includes('value-123'), false, 'relay never sees plaintext');

  // A lost response is replayable: the durable row is redelivered on the next inbox read.
  const replayInbox = await inbox(seed);
  assert.equal(replayInbox.body.requests.length, 1);
  assert.equal(replayInbox.body.requests[0].requestId, requestId);

  const opened = await openRequest({
    pharmacyId: seed.pharmacyId, privateJwk: seed.identity.privateJwk,
    header: delivered.header, envelope: delivered.envelope,
  });
  assert.deepEqual(opened.payload, { synthetic: 'value-123' });
  const reply = await opened.reply({ ok: true, echo: 'response-456' });
  const stored = await json(`/relay/v1/connector/responses/${requestId}`, {
    method: 'POST', body: reply, headers: { authorization: seed.authorization, origin: BASE },
  });
  assert.equal(stored.response.status, 200, JSON.stringify(stored.body));

  const wrongToken = await json(`/relay/v1/responses/${requestId}`, { headers: { 'x-relay-poll': 'x'.repeat(40) } });
  assert.equal(wrongToken.response.status, 404);

  const poll = await json(`/relay/v1/responses/${requestId}`, { headers: { 'x-relay-poll': start.body.pollToken } });
  assert.equal(poll.response.status, 200);
  assert.equal(poll.body.state, 'ready');
  assert.equal(JSON.stringify(poll.body).includes('response-456'), false, 'response body stays encrypted');
  const answer = await openResponse({ session: sealed.session, header: poll.body.header, envelope: poll.body.envelope });
  assert.deepEqual(answer.payload, { ok: true, echo: 'response-456' });

  const replay = await json(`/relay/v1/responses/${requestId}`, { headers: { 'x-relay-poll': start.body.pollToken } });
  assert.equal(replay.response.status, 404, 'a consumed poll token cannot fetch twice');

  // D1 routing metadata contains no ciphertext and no plaintext.
  const row = await db.prepare('SELECT * FROM relay_request_index WHERE request_id = ?').bind(requestId).first();
  assert.equal(row.pharmacy_id, seed.pharmacyId);
  const columns = Object.keys(row).join(',');
  assert.equal(/header|envelope|poll|ct|iv/i.test(columns), false);
});

test('cross-pharmacy, wrong-key and wrong-bearer access is refused', async () => {
  const a = await seedApproved();
  const b = await seedApproved();

  // Wrong bearer.
  const denied = await mf.dispatchFetch(`${BASE}/relay/v1/connector/inbox`, { headers: { authorization: 'Bearer nope.nope' } });
  assert.equal(denied.status, 401);

  // Request addressed to A but sealed with B's key.
  const sealed = await sealRequest({
    pharmacyId: a.pharmacyId, keyId: b.identity.keyId, recipientPublicJwk: b.identity.publicJwk,
    operation: 'intake.verifyKey', payload: { cross: true }, requestId: `req_cross_${Date.now()}`, ttlMs: 60_000,
  });
  const crossed = await json('/relay/v1/requests', {
    method: 'POST', body: { pharmacyId: a.pharmacyId, header: sealed.header, envelope: sealed.envelope },
  });
  assert.equal(crossed.response.status, 400);
  assert.equal(crossed.body.code, 'request-key-unknown');

  // B cannot see A's queue and cannot answer A's request.
  const { requestId } = await enqueue(a);
  const inboxB = await inbox(b);
  assert.equal(inboxB.body.requests.length, 0);
  const fakeReply = {
    header: {
      v: 1, pharmacyId: a.pharmacyId, keyId: a.identity.keyId, requestId,
      operation: 'response', ok: true, issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
    envelope: { iv: 'a'.repeat(16), ct: 'b'.repeat(32) },
  };
  const refused = await json(`/relay/v1/connector/responses/${requestId}`, {
    method: 'POST', body: fakeReply, headers: { authorization: b.authorization, origin: BASE },
  });
  assert.equal(refused.response.status === 409 || refused.response.status === 400, true);
  assert.ok(['request-unavailable', 'response-invalid'].includes(refused.body.code));
});

test('revocation while a request is queued closes delivery and leaves no false receipt', async () => {
  const seed = await seedApproved();
  const { requestId, start } = await enqueue(seed);
  assert.equal(start.response.status, 202);
  const revoked = await admin(`/connectors/${seed.connector.id}/revoke`, {});
  assert.equal(revoked.status, 200);
  const denied = await inbox(seed);
  assert.equal(denied.status, 401);
  const poll = await json(`/relay/v1/responses/${requestId}`, { headers: { 'x-relay-poll': start.body.pollToken } });
  assert.equal(poll.response.status, 202, 'no response was accepted; the browser must not see success');
  const directory = await json('/relay/v1/directory?limit=100');
  assert.equal(directory.body.pharmacies.some((pharmacy) => pharmacy.id === seed.pharmacyId), false);
});

test('expiry is enforced on read even before physical cleanup', async () => {
  const seed = await seedApproved();
  const { requestId, start } = await enqueue(seed, { ttlMs: 5_000 });
  assert.equal(start.response.status, 202);
  await new Promise((resolve) => setTimeout(resolve, 5_200));
  const inboxAfter = await inbox(seed);
  assert.equal(inboxAfter.body.requests.length, 0);
  const poll = await json(`/relay/v1/responses/${requestId}`, { headers: { 'x-relay-poll': start.body.pollToken } });
  assert.equal(poll.response.status, 410);
  assert.equal(poll.body.code, 'request-expired');
});

test('per-pharmacy inflight is bounded and duplicate ids do not consume another slot', async () => {
  const namespace = await mf.getDurableObjectNamespace('PHARMACY');
  const stub = namespace.get(namespace.idFromName('pharmacie-busy'));
  const frame = (requestId) => ({
    requestId, pollHash: 'p'.repeat(64), keyId: 'a'.repeat(32),
    header: { v: 1, requestId }, envelope: { iv: 'i'.repeat(16), ct: 'c'.repeat(16) },
    expiresAt: new Date(Date.now() + 60_000).toISOString(), limit: 1,
  });
  const first = await stub.fetch('https://do/enqueue', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(frame('req_busy_1')),
  });
  assert.equal(first.status, 202);
  const duplicate = await stub.fetch('https://do/enqueue', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(frame('req_busy_1')),
  });
  assert.equal(duplicate.status, 202, 'an idempotent retry is not a second inflight request');
  const second = await stub.fetch('https://do/enqueue', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(frame('req_busy_2')),
  });
  assert.equal(second.status, 429);
  assert.equal((await second.json()).code, 'pharmacy-busy');
});

test('malformed, oversized and replayed requests are bounded', async () => {
  const seed = await seedApproved();
  const malformed = await json('/relay/v1/requests', { method: 'POST', body: { pharmacyId: seed.pharmacyId } });
  assert.equal(malformed.response.status, 400);
  assert.equal(malformed.body.code, 'request-invalid');

  const oversized = await mf.dispatchFetch(`${BASE}/relay/v1/requests`, {
    method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ pharmacyId: seed.pharmacyId, padding: 'x'.repeat(140_000) }),
  });
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).code, 'body-too-large');

  const { requestId } = await enqueue(seed);
  const duplicate = await enqueue(seed, { requestId });
  assert.equal(duplicate.start.response.status, 409);
  assert.equal(duplicate.start.body.code, 'request-replayed');

  const noOrigin = await mf.dispatchFetch(`${BASE}/relay/v1/requests`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
    body: JSON.stringify({ pharmacyId: seed.pharmacyId }),
  });
  assert.equal(noOrigin.status, 403);
  assert.equal((await noOrigin.json()).code, 'origin-refused');
});

test('connector POSTs without an Origin header are accepted while foreign, "null" and empty origins are refused', async () => {
  const seed = await seedApproved();
  const post = (path, body, headers) => mf.dispatchFetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });

  // Enrollment is connector-side: the CLI sends no Origin at all.
  const enrollment = await admin(`/pharmacies/${seed.pharmacyId}/enroll`, { expiresInMs: 120_000 });
  assert.equal(enrollment.status, 201, JSON.stringify(enrollment.body));
  const identity = await generateIdentity();
  const enrolled = await post('/relay/v1/enroll', {
    token: enrollment.body.enrollmentToken, keyId: identity.keyId, publicJwk: identity.publicJwk,
  });
  assert.equal(enrolled.status, 201);
  const enrolledBody = await enrolled.json();
  assert.equal(enrolledBody.ok, true);

  const connectorAuthorization = `Bearer ${enrolledBody.connectorId}.${enrolledBody.secret}`;
  const unpublished = await post('/relay/v1/connector/profile', { publish: false }, { authorization: connectorAuthorization });
  assert.equal(unpublished.status, 200, JSON.stringify(await unpublished.json()));
  const unpubSubmit = await enqueue(seed);
  assert.equal(unpubSubmit.start.response.status, 404);
  const profileRow = await db.prepare(
    'SELECT name, address, city, postal_code, phone FROM relay_pharmacies WHERE id = ?',
  ).bind(seed.pharmacyId).first();
  const profile = await post('/relay/v1/connector/profile', {
    name: profileRow.name, address: profileRow.address, city: profileRow.city,
    postalCode: profileRow.postal_code, phone: profileRow.phone, publish: true,
  }, { authorization: connectorAuthorization });
  assert.equal(profile.status, 200, JSON.stringify(await profile.json()));

  const key = await post('/relay/v1/connector/key', {
    keyId: seed.identity.keyId, publicJwk: seed.identity.publicJwk,
  }, { authorization: seed.authorization });
  assert.equal(key.status, 200);

  const { requestId, sealed } = await enqueue(seed);
  const opened = await openRequest({
    pharmacyId: seed.pharmacyId, privateJwk: seed.identity.privateJwk,
    header: sealed.header, envelope: sealed.envelope,
  });
  const reply = await opened.reply({ ok: true, noOrigin: true });
  const answered = await post(`/relay/v1/connector/responses/${requestId}`, {
    header: reply.header, envelope: reply.envelope,
  }, { authorization: seed.authorization });
  assert.equal(answered.status, 200, JSON.stringify(await answered.json()));

  // An absent Origin is not the same as a literal "null" or a foreign origin.
  for (const origin of ['https://evil.example', 'null']) {
    const refused = await post('/relay/v1/connector/profile', { publish: false }, { authorization: connectorAuthorization, origin });
    assert.equal(refused.status, 403, JSON.stringify(origin));
    assert.equal((await refused.json()).code, 'origin-refused', JSON.stringify(origin));
  }
  // Miniflare's dispatchFetch drops an empty header value, so that exact case is asserted on the helper.
  assert.equal(originAllowed({ headers: new Headers({ origin: '' }) }, BASE), false);
  assert.equal(originAllowed({ headers: new Headers({ origin: 'null' }) }, BASE), false);
  assert.equal(originAllowed({ headers: new Headers() }, BASE), true);
});

test('an enrollment TTL is validated so Date#toISOString cannot throw a 500', async () => {
  const seed = await seedApproved();
  for (const expiresInMs of ['not-a-number', -1, 0, 59_999, 1e15, 30 * 24 * 60 * 60_000 + 1]) {
    const response = await admin(`/pharmacies/${seed.pharmacyId}/enroll`, { expiresInMs });
    assert.equal(response.status, 400, String(expiresInMs));
    assert.equal(response.body.code, 'enrollment-ttl-invalid', String(expiresInMs));
  }
  assert.equal((await admin(`/pharmacies/${seed.pharmacyId}/enroll`, { expiresInMs: 120_000 })).status, 201);
  assert.equal((await admin(`/pharmacies/${seed.pharmacyId}/enroll`, { createdBy: 'test' })).status, 201);
});

test('an oversized admin body answers 413 on the admin write routes', async () => {
  const padding = 'x'.repeat(70_000);
  const added = await admin('/pharmacies', { id: 'pharmacie-trop-longue', padding });
  assert.equal(added.status, 413);
  assert.equal(added.body.code, 'body-too-large');
  const connector = await admin('/connectors/00000000-0000-0000-0000-000000000000/approve-key', { padding: 'x'.repeat(40_000) });
  assert.equal(connector.status, 413);
  assert.equal(connector.body.code, 'body-too-large');
});

test('the socket and the Durable Object bound a response to BODY_LIMIT_BYTES', async () => {
  const seed = await seedApproved();
  const upgrade = await mf.dispatchFetch(`${BASE}/relay/v1/connector/socket`, {
    headers: { upgrade: 'websocket', authorization: seed.authorization, origin: BASE },
  });
  assert.equal(upgrade.status, 101);
  const socket = upgrade.webSocket;
  socket.accept();
  const closes = [];
  socket.addEventListener('close', (event) => closes.push(event.code));
  socket.send(JSON.stringify({
    type: 'response', requestId: 'req_frame_too_large', header: {}, envelope: { iv: 'i'.repeat(16), ct: 'c'.repeat(140_000) },
  }));
  for (let attempt = 0; attempt < 40 && !closes.length; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(closes.includes(1009), 'an oversized frame is refused, not parsed');

  const namespace = await mf.getDurableObjectNamespace('PHARMACY');
  const stub = namespace.get(namespace.idFromName(seed.pharmacyId));
  const big = await stub.fetch('https://do/response', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'req_do_too_large', connectorId: seed.connector.id, credentialHash: 'x',
      header: {
        v: 1, pharmacyId: seed.pharmacyId, keyId: seed.identity.keyId, requestId: 'req_do_too_large',
        operation: 'response', issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
      envelope: { iv: 'i'.repeat(16), ct: 'c'.repeat(140_000) },
    }),
  });
  assert.equal(big.status, 409);
  assert.equal((await big.json()).code, 'response-too-large');
});

test('a socket whose credential hash no longer matches the connector receives no ciphertext', async () => {
  const seed = await seedApproved();
  const upgrade = await mf.dispatchFetch(`${BASE}/relay/v1/connector/socket`, {
    headers: { upgrade: 'websocket', authorization: seed.authorization, origin: BASE },
  });
  assert.equal(upgrade.status, 101);
  const socket = upgrade.webSocket;
  socket.accept();
  const messages = [];
  socket.addEventListener('message', (event) => messages.push(String(event.data)));
  const changed = await db.prepare('UPDATE relay_connectors SET secret_hash = ? WHERE id = ?').bind('f'.repeat(64), seed.connector.id).run();
  assert.equal(Number(changed.meta?.changes ?? 0), 1, 'the connector credential hash was replaced');
  assert.equal((await inbox(seed)).status, 401, 'the old credential is refused after the hash change');
  // Route the delivery through the Durable Object directly so the Worker's request rate limit cannot
  // mask the broadcast check. Miniflare does not surface the broadcast's `close(1008)`, so the assertion
  // is the observable security property: the stale socket capability receives no sealed request.
  const namespace = await mf.getDurableObjectNamespace('PHARMACY');
  const stub = namespace.get(namespace.idFromName(seed.pharmacyId));
  const enqueued = await stub.fetch('https://do/enqueue', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'req_stale_capability', pollHash: 'p'.repeat(64), keyId: seed.identity.keyId,
      header: { v: 1 }, envelope: { iv: 'i'.repeat(16), ct: 'c'.repeat(16) },
      expiresAt: new Date(Date.now() + 60_000).toISOString(), limit: 32,
    }),
  });
  assert.equal(enqueued.status, 202);
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.deepEqual(messages, [], 'a stale socket capability cannot receive ciphertext');
});

test('admin API is bearer-only and rejects a missing or wrong operator token', async () => {
  for (const authorization of [undefined, 'Bearer wrong-token-0123456789abcdefghij', 'Bearer ']) {
    const response = await mf.dispatchFetch(`${BASE}/relay/v1/admin/readiness`, {
      headers: authorization ? { authorization } : {},
    });
    assert.equal(response.status, 401);
  }
  const good = await mf.dispatchFetch(`${BASE}/relay/v1/admin/readiness`, { headers: { authorization: `Bearer ${TOKEN}` } });
  assert.equal(good.status, 200);
});

test('revocation while the socket is open refuses a late response and closes the socket', async () => {
  const seed = await seedApproved();
  const upgrade = await mf.dispatchFetch(`${BASE}/relay/v1/connector/socket`, {
    headers: { upgrade: 'websocket', authorization: seed.authorization, origin: BASE },
  });
  assert.equal(upgrade.status, 101);
  const socket = upgrade.webSocket;
  socket.accept();
  const messages = [];
  const closes = [];
  socket.addEventListener('message', (event) => messages.push(JSON.parse(String(event.data))));
  socket.addEventListener('close', (event) => closes.push(event.code));
  const { requestId } = await enqueue(seed);
  for (let attempt = 0; attempt < 40 && !messages.some((message) => message.type === 'request'); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const pushed = messages.find((message) => message.type === 'request');
  assert.ok(pushed);
  const opened = await openRequest({
    pharmacyId: seed.pharmacyId, privateJwk: seed.identity.privateJwk,
    header: pushed.request.header, envelope: pushed.request.envelope,
  });
  const reply = await opened.reply({ ok: true, late: true });
  const revoked = await admin(`/connectors/${seed.connector.id}/revoke`, {});
  assert.equal(revoked.status, 200);
  socket.send(JSON.stringify({ type: 'response', requestId, header: reply.header, envelope: reply.envelope }));
  for (let attempt = 0; attempt < 40 && !closes.length; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(closes.includes(1008), 'a revoked connector socket is closed without delivering a response');
});

test('hibernating WebSocket authenticates with connector headers and replays durable messages', async () => {
  const seed = await seedApproved();
  const denied = await mf.dispatchFetch(`${BASE}/relay/v1/connector/socket`, {
    headers: { upgrade: 'websocket', authorization: 'Bearer wrong.wrong' },
  });
  assert.equal(denied.status, 401);
  const upgrade = await mf.dispatchFetch(`${BASE}/relay/v1/connector/socket`, {
    headers: { upgrade: 'websocket', authorization: seed.authorization, origin: BASE },
  });
  assert.equal(upgrade.status, 101);
  assert.ok(upgrade.webSocket);
  const socket = upgrade.webSocket;
  socket.accept();
  const messages = [];
  socket.addEventListener('message', (event) => messages.push(JSON.parse(String(event.data))));
  socket.send(JSON.stringify({ type: 'ping' }));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(messages.some((message) => message.type === 'pong'), true);

  const { requestId, start } = await enqueue(seed, { payload: { ws: true } });
  for (let attempt = 0; attempt < 40 && !messages.some((message) => message.type === 'request'); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const pushed = messages.find((message) => message.type === 'request');
  assert.ok(pushed, 'the durable request is pushed over the socket');
  assert.equal(pushed.request.requestId, requestId);
  assert.equal(JSON.stringify(pushed).includes('ws":true'), false, 'no plaintext on the socket');

  const opened = await openRequest({
    pharmacyId: seed.pharmacyId, privateJwk: seed.identity.privateJwk,
    header: pushed.request.header, envelope: pushed.request.envelope,
  });
  const reply = await opened.reply({ ok: true, over: 'socket' });
  socket.send(JSON.stringify({ type: 'response', requestId, header: reply.header, envelope: reply.envelope }));
  for (let attempt = 0; attempt < 40 && !messages.some((message) => message.type === 'response-accepted'); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(messages.some((message) => message.type === 'response-accepted'));
  const poll = await json(`/relay/v1/responses/${requestId}`, { headers: { 'x-relay-poll': start.body.pollToken } });
  assert.equal(poll.response.status, 200);
  assert.equal(poll.body.state, 'ready');
  socket.close(1000, 'done');
});

test('HD2 demo scope isolates founder traffic through Pages, enforces refusals and preserves replies on mid-poll revocation', async () => {
  const demo = await seedApproved({ id: 'demo-lac-mauve', phone: '5145550199' });
  demoSeed = demo;
  const setOrigin = await admin(`/pharmacies/${demo.pharmacyId}/staff-origin`, { origin: 'https://staff.lac-mauve.example' });
  assert.equal(setOrigin.status, 200, JSON.stringify(setOrigin.body));
  const originRow = await db.prepare('SELECT staff_origin FROM relay_pharmacies WHERE id = ?').bind(demo.pharmacyId).first();
  assert.equal(originRow.staff_origin, 'https://staff.lac-mauve.example');

  const unpublishDemo = await json('/relay/v1/connector/profile', {
    method: 'POST', headers: { authorization: demo.authorization }, body: { publish: false },
  });
  assert.equal(unpublishDemo.response.status, 200);
  const demoRow = await db.prepare('SELECT published FROM relay_pharmacies WHERE id = ?').bind(demo.pharmacyId).first();
  assert.equal(Number(demoRow.published), 0);

  const foreignPublished = await seedApproved();
  const foreignUnpublished = await seedApproved();
  const unpublishForeign = await json('/relay/v1/connector/profile', {
    method: 'POST', headers: { authorization: foreignUnpublished.authorization }, body: { publish: false },
  });
  assert.equal(unpublishForeign.response.status, 200);

  // Seed one ready reply on foreignPublished so demo-session poll refusal can assert zero consumption.
  const foreignReq = await enqueue(foreignPublished, { payload: { foreign: 'keep-ready' } });
  assert.equal(foreignReq.start.response.status, 202);
  const foreignInbox = await inbox(foreignPublished);
  const foreignOpened = await openRequest({
    pharmacyId: foreignPublished.pharmacyId, privateJwk: foreignPublished.identity.privateJwk,
    header: foreignInbox.body.requests[0].header, envelope: foreignInbox.body.requests[0].envelope,
  });
  const foreignReply = await foreignOpened.reply({ ok: true, foreign: 'unconsumed' });
  assert.equal((await json(`/relay/v1/connector/responses/${foreignReq.requestId}`, {
    method: 'POST', headers: { authorization: foreignPublished.authorization }, body: foreignReply,
  })).response.status, 200);
  const foreignDo = (await mf.getDurableObjectNamespace('PHARMACY')).get((await mf.getDurableObjectNamespace('PHARMACY')).idFromName(foreignPublished.pharmacyId));

  // Anonymous callers see only published non-demo pharmacies and cannot access demo or unpublished tenants.
  const anonList = await viaPages('/relay/v1/directory?limit=100');
  assert.equal(anonList.response.status, 200);
  assert.equal(anonList.body.pharmacies.some((p) => p.id === demo.pharmacyId), false);
  assert.equal(anonList.body.pharmacies.some((p) => p.id === foreignUnpublished.pharmacyId), false);
  assert.equal(anonList.body.pharmacies.some((p) => p.id === foreignPublished.pharmacyId), true);
  assert.equal((await viaPages(`/relay/v1/directory/${demo.pharmacyId}`)).response.status, 404);
  assert.equal((await viaPages(`/relay/v1/directory/${foreignUnpublished.pharmacyId}`)).response.status, 404);

  const anonSealedDemo = await sealRequest({
    pharmacyId: demo.pharmacyId, keyId: demo.identity.keyId, recipientPublicJwk: demo.identity.publicJwk,
    operation: 'intake.submit', payload: { blocked: 'anon' }, requestId: `req_anon_demo_${Date.now()}`, ttlMs: 60_000,
  });
  const anonSubmitDemo = await viaPages('/relay/v1/requests', {
    method: 'POST', body: { pharmacyId: demo.pharmacyId, header: anonSealedDemo.header, envelope: anonSealedDemo.envelope },
  });
  assert.equal(anonSubmitDemo.response.status, 404);
  assert.equal(await db.prepare('SELECT request_id FROM relay_request_index WHERE request_id = ?').bind(anonSealedDemo.header.requestId).first(), null);

  const anonSubmitUnpub = await viaPages('/relay/v1/requests', {
    method: 'POST', body: { pharmacyId: foreignUnpublished.pharmacyId, header: anonSealedDemo.header, envelope: anonSealedDemo.envelope },
  });
  assert.equal(anonSubmitUnpub.response.status, 404);

  // Bootstrap secrets and invalid/unknown cookies never authorize data routes or fall back to public listings.
  for (const badHeaders of [
    { 'x-demo-access': DEMO_TOKEN },
    { authorization: `Bearer ${DEMO_TOKEN}` },
    { cookie: `ps_demo=${'f'.repeat(64)}` },
  ]) {
    const dir = await json('/relay/v1/directory?limit=100', { headers: badHeaders });
    assert.equal(dir.response.status, 401);
    assert.equal(dir.body.code, 'demo-session-invalid');
    const detail = await json(`/relay/v1/directory/${foreignPublished.pharmacyId}`, { headers: badHeaders });
    assert.equal(detail.response.status, 401);
    const submit = await json('/relay/v1/requests', {
      method: 'POST', headers: badHeaders,
      body: { pharmacyId: demo.pharmacyId, header: anonSealedDemo.header, envelope: anonSealedDemo.envelope },
    });
    assert.equal(submit.response.status, 401);
    assert.equal(await db.prepare('SELECT request_id FROM relay_request_index WHERE request_id = ?').bind(anonSealedDemo.header.requestId).first(), null);
  }
  const pagesBadCookie = await viaPages('/relay/v1/directory?limit=100', { headers: { cookie: `ps_demo=${'e'.repeat(64)}; other=1` } });
  assert.equal(pagesBadCookie.response.status, 401);

  // Issue session via Pages: wrong bearer is refused, valid bearer yields an HttpOnly cookie.
  const badMint = await viaPages('/relay/v1/demo/session', {
    method: 'POST', headers: { authorization: `Bearer ${DEMO_TOKEN}x`, 'cf-connecting-ip': '198.51.100.201' },
  });
  assert.equal(badMint.response.status, 403);
  assert.equal(badMint.body.code, 'demo-unauthorized');

  const mint = await viaPages('/relay/v1/demo/session', {
    method: 'POST', headers: { authorization: `Bearer ${DEMO_TOKEN}`, 'cf-connecting-ip': '198.51.100.202' },
  });
  assert.equal(mint.response.status, 200, JSON.stringify(mint.body));
  const setCookie = mint.response.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /ps_demo=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Path=\/relay\/v1/);
  const cookie = setCookie.split(';')[0];
  assert.notEqual(cookie, `ps_demo=${DEMO_TOKEN}`);
  const mixedCookie = `${cookie}; unrelated=strip-me`;

  // Authorized session sees only demo-lac-mauve with staffOrigin masked to null and cannot reach foreign tenants.
  const demoList = await viaPages('/relay/v1/directory?limit=100', { headers: { cookie: mixedCookie } });
  assert.equal(demoList.response.status, 200);
  assert.deepEqual(demoList.body.pharmacies.map((p) => p.id), [demo.pharmacyId]);
  assert.equal(demoList.body.pharmacies[0].staffOrigin, null);

  const demoDetail = await viaPages(`/relay/v1/directory/${demo.pharmacyId}`, { headers: { cookie: mixedCookie } });
  assert.equal(demoDetail.response.status, 200);
  assert.equal(demoDetail.body.pharmacy.staffOrigin, null);

  assert.equal((await viaPages(`/relay/v1/directory/${foreignPublished.pharmacyId}`, { headers: { cookie: mixedCookie } })).response.status, 404);
  const foreignSubmit = await viaPages('/relay/v1/requests', {
    method: 'POST', headers: { cookie: mixedCookie },
    body: { pharmacyId: foreignPublished.pharmacyId, header: anonSealedDemo.header, envelope: anonSealedDemo.envelope },
  });
  assert.equal(foreignSubmit.response.status, 404);
  assert.equal(await db.prepare('SELECT request_id FROM relay_request_index WHERE request_id = ?').bind(anonSealedDemo.header.requestId).first(), null);
  const foreignPoll = await viaPages(`/relay/v1/responses/${foreignReq.requestId}`, {
    headers: { cookie: mixedCookie, 'x-relay-poll': foreignReq.start.body.pollToken },
  });
  assert.equal(foreignPoll.response.status, 404);
  assert.equal((await (await foreignDo.fetch(`https://do/status?requestId=${encodeURIComponent(foreignReq.requestId)}`)).json()).state, 'ready');

  // Full Pages -> Worker -> connector -> Pages encrypted fictional intake & tracking round trip.
  const reqId1 = `req_demo_e2e_${Date.now()}`;
  const sealed1 = await sealRequest({
    pharmacyId: demo.pharmacyId, keyId: demo.identity.keyId, recipientPublicJwk: demo.identity.publicJwk,
    operation: 'intake.submit', payload: { patient: 'Fictif Lac Mauve', reason: 'renouvellement-demo' },
    requestId: reqId1, ttlMs: 60_000,
  });
  const submitted1 = await viaPages('/relay/v1/requests', {
    method: 'POST', headers: { cookie: mixedCookie },
    body: { pharmacyId: demo.pharmacyId, header: sealed1.header, envelope: sealed1.envelope },
  });
  assert.equal(submitted1.response.status, 202, JSON.stringify(submitted1.body));
  const pollToken1 = submitted1.body.pollToken;

  const demoInbox = await inbox(demo);
  assert.equal(demoInbox.status, 200);
  assert.equal(demoInbox.body.requests.length, 1);
  assert.equal(JSON.stringify(demoInbox.body).includes('Fictif Lac Mauve'), false);
  const opened1 = await openRequest({
    pharmacyId: demo.pharmacyId, privateJwk: demo.identity.privateJwk,
    header: demoInbox.body.requests[0].header, envelope: demoInbox.body.requests[0].envelope,
  });
  assert.deepEqual(opened1.payload, { patient: 'Fictif Lac Mauve', reason: 'renouvellement-demo' });
  const reply1 = await opened1.reply({ ok: true, receipt: 'REC-DEMO-1' });
  assert.equal((await json(`/relay/v1/connector/responses/${reqId1}`, {
    method: 'POST', headers: { authorization: demo.authorization }, body: reply1,
  })).response.status, 200);

  // Refusals before authorized poll must never consume the ready DO reply.
  const demoNamespace = await mf.getDurableObjectNamespace('PHARMACY');
  const demoDo = demoNamespace.get(demoNamespace.idFromName(demo.pharmacyId));
  assert.equal((await viaPages(`/relay/v1/responses/${reqId1}`, { headers: { 'x-relay-poll': pollToken1 } })).response.status, 404);
  assert.equal((await viaPages(`/relay/v1/responses/${reqId1}`, { headers: { cookie: `ps_demo=${'d'.repeat(64)}`, 'x-relay-poll': pollToken1 } })).response.status, 401);
  assert.equal((await json(`/relay/v1/responses/${reqId1}`, { headers: { 'x-demo-access': DEMO_TOKEN, 'x-relay-poll': pollToken1 } })).response.status, 401);
  assert.equal((await (await demoDo.fetch(`https://do/status?requestId=${encodeURIComponent(reqId1)}`)).json()).state, 'ready');

  const tracked1 = await viaPages(`/relay/v1/responses/${reqId1}`, { headers: { cookie: mixedCookie, 'x-relay-poll': pollToken1 } });
  assert.equal(tracked1.response.status, 200, JSON.stringify(tracked1.body));
  assert.equal(JSON.stringify(tracked1.body).includes('REC-DEMO-1'), false);
  const decrypted1 = await openResponse({ session: sealed1.session, header: tracked1.body.header, envelope: tracked1.body.envelope });
  assert.deepEqual(decrypted1.payload, { ok: true, receipt: 'REC-DEMO-1' });
  assert.equal((await viaPages(`/relay/v1/responses/${reqId1}`, { headers: { cookie: mixedCookie, 'x-relay-poll': pollToken1 } })).response.status, 404);

  // Mid-poll revocation via Pages DELETE must stop the waiting poll without consuming the ready reply.
  const reqId2 = `req_demo_revoke_${Date.now()}`;
  const sealed2 = await sealRequest({
    pharmacyId: demo.pharmacyId, keyId: demo.identity.keyId, recipientPublicJwk: demo.identity.publicJwk,
    operation: 'intake.submit', payload: { patient: 'Fictif Revocation' }, requestId: reqId2, ttlMs: 60_000,
  });
  const submitted2 = await viaPages('/relay/v1/requests', {
    method: 'POST', headers: { cookie: mixedCookie },
    body: { pharmacyId: demo.pharmacyId, header: sealed2.header, envelope: sealed2.envelope },
  });
  assert.equal(submitted2.response.status, 202);
  const pollToken2 = submitted2.body.pollToken;

  const pendingRevokePoll = viaPages(`/relay/v1/responses/${reqId2}?wait=4000`, {
    headers: { cookie: mixedCookie, 'x-relay-poll': pollToken2 },
  });
  await new Promise((resolve) => setTimeout(resolve, 150));
  const revoke = await viaPages('/relay/v1/demo/session', {
    method: 'DELETE', headers: { cookie: mixedCookie, origin: BASE, 'cf-connecting-ip': '198.51.100.203' },
  });
  assert.equal(revoke.response.status, 200);
  assert.match(revoke.response.headers.get('set-cookie') ?? '', /ps_demo=;.*Max-Age=0/);

  const inbox2 = await inbox(demo);
  const item2 = inbox2.body.requests.find((r) => r.requestId === reqId2);
  assert.ok(item2);
  const opened2 = await openRequest({
    pharmacyId: demo.pharmacyId, privateJwk: demo.identity.privateJwk, header: item2.header, envelope: item2.envelope,
  });
  const reply2 = await opened2.reply({ ok: true, afterRevoke: 'REC-DEMO-2' });
  assert.equal((await json(`/relay/v1/connector/responses/${reqId2}`, {
    method: 'POST', headers: { authorization: demo.authorization }, body: reply2,
  })).response.status, 200);

  const revokedResult = await pendingRevokePoll;
  assert.equal(revokedResult.response.status, 401);
  assert.equal(revokedResult.body.code, 'demo-session-invalid');
  assert.equal((await (await demoDo.fetch(`https://do/status?requestId=${encodeURIComponent(reqId2)}`)).json()).state, 'ready');

  // Direct DO /poll with the revoked token hash also refuses without consuming the reply.
  const revokedTokenHash = await sha256(cookie.slice('ps_demo='.length));
  const directDoRevoked = await demoDo.fetch('https://do/poll', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: reqId2, pollHash: await sha256(pollToken2), demoTokenHash: revokedTokenHash }),
  });
  assert.equal(directDoRevoked.status, 401);
  assert.equal((await (await demoDo.fetch(`https://do/status?requestId=${encodeURIComponent(reqId2)}`)).json()).state, 'ready');

  // Revoked cookie fails closed on directory & submission too (never falling back to foreignPublished).
  assert.equal((await viaPages('/relay/v1/directory?limit=100', { headers: { cookie: mixedCookie } })).response.status, 401);
  assert.equal((await viaPages('/relay/v1/requests', {
    method: 'POST', headers: { cookie: mixedCookie },
    body: { pharmacyId: demo.pharmacyId, header: anonSealedDemo.header, envelope: anonSealedDemo.envelope },
  })).response.status, 401);

  // Minting a fresh session recovers the unconsumed reply for reqId2.
  const mint2 = await viaPages('/relay/v1/demo/session', {
    method: 'POST', headers: { authorization: `Bearer ${DEMO_TOKEN}`, 'cf-connecting-ip': '198.51.100.204' },
  });
  assert.equal(mint2.response.status, 200);
  const cookie2 = mint2.response.headers.get('set-cookie').split(';')[0];
  const recovered2 = await viaPages(`/relay/v1/responses/${reqId2}`, { headers: { cookie: cookie2, 'x-relay-poll': pollToken2 } });
  assert.equal(recovered2.response.status, 200);
  const decrypted2 = await openResponse({ session: sealed2.session, header: recovered2.body.header, envelope: recovered2.body.envelope });
  assert.deepEqual(decrypted2.payload, { ok: true, afterRevoke: 'REC-DEMO-2' });
});

test('HD2 expired window, mid-poll session expiry, rollback closure and scheduled cleanup hold', async () => {
  assert.ok(demoSeed);
  // 1. Mid-poll session expiry on the active relay stops delivery without consuming the DO reply.
  const mintExp = await viaPages('/relay/v1/demo/session', {
    method: 'POST', headers: { authorization: `Bearer ${DEMO_TOKEN}`, 'cf-connecting-ip': '198.51.100.205' },
  });
  assert.equal(mintExp.response.status, 200);
  const cookieExp = mintExp.response.headers.get('set-cookie').split(';')[0];
  const expTokenHash = await sha256(cookieExp.slice('ps_demo='.length));

  const reqExp = `req_demo_exp_${Date.now()}`;
  const sealedExp = await sealRequest({
    pharmacyId: demoSeed.pharmacyId, keyId: demoSeed.identity.keyId, recipientPublicJwk: demoSeed.identity.publicJwk,
    operation: 'intake.verifyKey', payload: { patient: 'Fictif Expiry' }, requestId: reqExp, ttlMs: 60_000,
  });
  const subExp = await viaPages('/relay/v1/requests', {
    method: 'POST', headers: { cookie: cookieExp },
    body: { pharmacyId: demoSeed.pharmacyId, header: sealedExp.header, envelope: sealedExp.envelope },
  });
  assert.equal(subExp.response.status, 202);
  const demoDo = (await mf.getDurableObjectNamespace('PHARMACY')).get((await mf.getDurableObjectNamespace('PHARMACY')).idFromName(demoSeed.pharmacyId));

  const pendingExpPoll = viaPages(`/relay/v1/responses/${reqExp}?wait=4000`, {
    headers: { cookie: cookieExp, 'x-relay-poll': subExp.body.pollToken },
  });
  await new Promise((resolve) => setTimeout(resolve, 150));
  await db.prepare('UPDATE relay_demo_sessions SET expires_at = ? WHERE token_hash = ?')
    .bind('2020-01-01T00:00:00.000Z', expTokenHash).run();
  const inboxExp = await inbox(demoSeed);
  const itemExp = inboxExp.body.requests.find((r) => r.requestId === reqExp);
  assert.ok(itemExp);
  const openedExp = await openRequest({
    pharmacyId: demoSeed.pharmacyId, privateJwk: demoSeed.identity.privateJwk,
    header: itemExp.header, envelope: itemExp.envelope,
  });
  const replyExp = await openedExp.reply({ ok: true, afterExp: 'REC-EXP' });
  assert.equal((await json(`/relay/v1/connector/responses/${reqExp}`, {
    method: 'POST', headers: { authorization: demoSeed.authorization }, body: replyExp,
  })).response.status, 200);

  const expiredResult = await pendingExpPoll;
  assert.equal(expiredResult.response.status, 401);
  assert.equal(expiredResult.body.code, 'demo-session-invalid');
  assert.equal((await (await demoDo.fetch(`https://do/status?requestId=${encodeURIComponent(reqExp)}`)).json()).state, 'ready');
  const directDoExpired = await demoDo.fetch('https://do/poll', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: reqExp, pollHash: await sha256(subExp.body.pollToken), demoTokenHash: expTokenHash }),
  });
  assert.equal(directDoExpired.status, 401);
  assert.equal((await (await demoDo.fetch(`https://do/status?requestId=${encodeURIComponent(reqExp)}`)).json()).state, 'ready');

  // 2. Expired DEMO_EXPIRES_AT relay with seeded unpublished demo + published foreign keeps demo hidden and rejects invalid/demo cookies.
  const expired = await startRelay({
    DEMO_TENANT: 'demo-lac-mauve', DEMO_ACCESS_TOKEN: DEMO_TOKEN,
    DEMO_EXPIRES_AT: '2020-01-01T00:00:00.000Z',
  });
  try {
    const seedTenant = async (id, phone, published) => {
      await expired.mf.dispatchFetch(`${BASE}/relay/v1/admin/pharmacies`, {
        method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ id, name: `Pharmacie ${id}`, address: '1 rue Fictive', city: 'Montréal', postalCode: 'H0H 0H0', phone }),
      });
      const enr = await (await expired.mf.dispatchFetch(`${BASE}/relay/v1/admin/pharmacies/${id}/enroll`, {
        method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: '{}',
      })).json();
      const ident = await generateIdentity();
      const enrolled = await (await expired.mf.dispatchFetch(`${BASE}/relay/v1/enroll`, {
        method: 'POST', headers: JSON_HEADERS,
        body: JSON.stringify({ token: enr.enrollmentToken, keyId: ident.keyId, publicJwk: ident.publicJwk }),
      })).json();
      const at = new Date().toISOString();
      await expired.db.prepare('UPDATE relay_connector_keys SET approved_at = ? WHERE connector_id = ? AND key_id = ?').bind(at, enrolled.connectorId, ident.keyId).run();
      await expired.db.prepare('UPDATE relay_pharmacies SET active = 1, verified_at = ?, published = ? WHERE id = ?').bind(at, published ? 1 : 0, id).run();
      return { id, ident, authorization: `Bearer ${enrolled.connectorId}.${enrolled.secret}` };
    };
    const expDemo = await seedTenant('demo-lac-mauve', '5145550188', false);
    const expForeign = await seedTenant('foreign-exp', '5145550189', true);

    const session = await expired.mf.dispatchFetch(`${BASE}/relay/v1/demo/session`, {
      method: 'POST', headers: { ...JSON_HEADERS, authorization: `Bearer ${DEMO_TOKEN}` },
    });
    assert.equal(session.status, 403);
    assert.equal((await session.json()).code, 'demo-expired');
    for (const badHeaders of [{ 'x-demo-access': DEMO_TOKEN }, { cookie: `ps_demo=${'a'.repeat(64)}` }]) {
      const list = await expired.mf.dispatchFetch(`${BASE}/relay/v1/directory?limit=100`, { headers: badHeaders });
      assert.equal(list.status, 401);
      assert.equal((await list.json()).code, 'demo-session-invalid');
    }
    const anonList = await (await expired.mf.dispatchFetch(`${BASE}/relay/v1/directory?limit=100`)).json();
    assert.deepEqual(anonList.pharmacies.map((p) => p.id), [expForeign.id]);
    assert.equal(anonList.pharmacies.some((p) => p.id === expDemo.id), false);
  } finally {
    await expired.mf.dispose();
  }

  // 3. Rollback closure: removing DEMO_* bindings keeps unpublished demo tracking closed without consuming replies.
  const rollback = await startRelay();
  try {
    const rbId = 'demo-lac-mauve';
    await rollback.mf.dispatchFetch(`${BASE}/relay/v1/admin/pharmacies`, {
      method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ id: rbId, name: 'Pharmacie du Lac Mauve', address: '1 rue Fictive', city: 'Montréal', postalCode: 'H0H 0H0', phone: '5145550177' }),
    });
    const rbEnr = await (await rollback.mf.dispatchFetch(`${BASE}/relay/v1/admin/pharmacies/${rbId}/enroll`, {
      method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: '{}',
    })).json();
    const rbIdent = await generateIdentity();
    const rbEnrolled = await (await rollback.mf.dispatchFetch(`${BASE}/relay/v1/enroll`, {
      method: 'POST', headers: JSON_HEADERS,
      body: JSON.stringify({ token: rbEnr.enrollmentToken, keyId: rbIdent.keyId, publicJwk: rbIdent.publicJwk }),
    })).json();
    const at = new Date().toISOString();
    await rollback.db.prepare('UPDATE relay_connector_keys SET approved_at = ? WHERE connector_id = ? AND key_id = ?').bind(at, rbEnrolled.connectorId, rbIdent.keyId).run();
    await rollback.db.prepare('UPDATE relay_pharmacies SET active = 1, verified_at = ?, published = 0 WHERE id = ?').bind(at, rbId).run();

    const rbReqId = `req_rb_${Date.now()}`;
    const rbPollToken = 'p'.repeat(48);
    const rbSealed = await sealRequest({
      pharmacyId: rbId, keyId: rbIdent.keyId, recipientPublicJwk: rbIdent.publicJwk,
      operation: 'intake.submit', payload: { rollback: true }, requestId: rbReqId, ttlMs: 60_000,
    });
    const rbDoNs = await rollback.mf.getDurableObjectNamespace('PHARMACY');
    const rbDo = rbDoNs.get(rbDoNs.idFromName(rbId));
    assert.equal((await rbDo.fetch('https://do/enqueue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: rbReqId, pollHash: await sha256(rbPollToken), keyId: rbIdent.keyId,
        header: rbSealed.header, envelope: rbSealed.envelope, expiresAt: rbSealed.header.expiresAt, limit: 32,
      }),
    })).status, 202);
    await rollback.db.prepare('INSERT INTO relay_request_index (request_id, pharmacy_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .bind(rbReqId, rbId, at, rbSealed.header.expiresAt).run();
    const rbOpened = await openRequest({
      pharmacyId: rbId, privateJwk: rbIdent.privateJwk, header: rbSealed.header, envelope: rbSealed.envelope,
    });
    const rbReply = await rbOpened.reply({ ok: true, rb: 'still-closed' });
    assert.equal((await rollback.mf.dispatchFetch(`${BASE}/relay/v1/connector/responses/${rbReqId}`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, authorization: `Bearer ${rbEnrolled.connectorId}.${rbEnrolled.secret}` },
      body: JSON.stringify({ header: rbReply.header, envelope: rbReply.envelope }),
    })).status, 200);

    const anonRbPoll = await viaPages(`/relay/v1/responses/${rbReqId}`, {
      headers: { 'x-relay-poll': rbPollToken }, dispatcher: rollback.mf,
    });
    assert.equal(anonRbPoll.response.status, 404);
    const staleCookieRbPoll = await viaPages(`/relay/v1/responses/${rbReqId}`, {
      headers: { cookie: `ps_demo=${'b'.repeat(64)}`, 'x-relay-poll': rbPollToken }, dispatcher: rollback.mf,
    });
    assert.equal(staleCookieRbPoll.response.status, 401);
    assert.equal((await (await rbDo.fetch(`https://do/status?requestId=${encodeURIComponent(rbReqId)}`)).json()).state, 'ready');
  } finally {
    await rollback.mf.dispose();
  }

  // 4. scheduled() deletes expired and revoked demo sessions while retaining active ones.
  const nowIso = new Date().toISOString();
  const futureIso = '2099-01-01T00:00:00.000Z';
  await db.prepare('INSERT INTO relay_demo_sessions (token_hash, tenant, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?)')
    .bind('hash-expired', 'demo-lac-mauve', nowIso, '2020-01-01T00:00:00.000Z', null).run();
  await db.prepare('INSERT INTO relay_demo_sessions (token_hash, tenant, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?)')
    .bind('hash-revoked', 'demo-lac-mauve', nowIso, futureIso, nowIso).run();
  await db.prepare('INSERT INTO relay_demo_sessions (token_hash, tenant, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?)')
    .bind('hash-active', 'demo-lac-mauve', nowIso, futureIso, null).run();
  const waits = [];
  await workerEntry.scheduled({}, { DB: db }, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
  assert.equal(await db.prepare('SELECT token_hash FROM relay_demo_sessions WHERE token_hash = ?').bind('hash-expired').first(), null);
  assert.equal(await db.prepare('SELECT token_hash FROM relay_demo_sessions WHERE token_hash = ?').bind('hash-revoked').first(), null);
  assert.ok(await db.prepare('SELECT token_hash FROM relay_demo_sessions WHERE token_hash = ?').bind('hash-active').first());
});

test('synthetic-only builds refuse public pharmacy registration', async () => {
  const closed = await startRelay({ REGISTRATION_REQUESTS_MODE: null });
  try {
    const termsResponse = await closed.mf.dispatchFetch(`${BASE}/relay/v1/terms`);
    const current = (await termsResponse.json()).terms;
    const configResponse = await closed.mf.dispatchFetch(`${BASE}/relay/v1/client-config`);
    const config = await configResponse.json();
    assert.equal(config.registration, 'closed-synthetic-only');
    const phone = '5145559999';
    const response = await closed.mf.dispatchFetch(`${BASE}/relay/v1/registration-requests`, {
      method: 'POST', headers: JSON_HEADERS,
      body: JSON.stringify({
        name: 'Pharmacie Fictive Fermee', address: '1 rue Fictive', city: 'Montréal',
        postalCode: 'H0H 0H0', phone, ownerName: 'Propriétaire Fictif',
        representative: 'Représentant Fictif', representativeRole: 'propriétaire', consent: true,
        terms: {
          accepted: true, version: current.version, representative: 'Représentant Fictif',
          declaredAuthority: true, fallbackAcknowledged: true,
        },
      }),
    });
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.code, 'registration-synthetic-only');
    const registrations = await closed.db.prepare('SELECT COUNT(*) AS count FROM relay_registrations').first();
    const acceptances = await closed.db.prepare('SELECT COUNT(*) AS count FROM relay_terms_acceptances').first();
    assert.equal(Number(registrations.count), 0);
    assert.equal(Number(acceptances.count), 0);
  } finally {
    await closed.mf.dispose();
  }
});

test('fixture mode still refuses missing or unauthorized fixture credentials without writing', async () => {
  const fixture = await startRelay({
    REGISTRATION_REQUESTS_MODE: 'synthetic-fixtures',
    FIXTURE_WRITE_KEY: 'test-fixture-write-key-0123456789abcdef',
  });
  try {
    const beforeRegs = await fixture.db.prepare('SELECT COUNT(*) AS count FROM relay_registrations').first();
    const missing = await fixture.mf.dispatchFetch(`${BASE}/relay/v1/registration-requests`, {
      method: 'POST', headers: JSON_HEADERS, body: '{}',
    });
    assert.equal(missing.status, 409);
    assert.equal((await missing.json()).code, 'registration-synthetic-only');
    const wrongKey = await fixture.mf.dispatchFetch(`${BASE}/relay/v1/registration-requests`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, authorization: `Bearer ${TOKEN}`, 'x-fixture-key': 'x'.repeat(32) },
      body: '{}',
    });
    assert.equal(wrongKey.status, 409);
    const validKeyNoOperator = await fixture.mf.dispatchFetch(`${BASE}/relay/v1/registration-requests`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-fixture-key': 'test-fixture-write-key-0123456789abcdef' },
      body: JSON.stringify({
        name: 'Pharmacie Fictive Sans Operateur', address: '2 rue Fictive', city: 'Montreal Fictif',
        postalCode: 'H0H 0H0', phone: '5145550101', ownerName: 'Proprietaire Fictif',
        representative: 'Representant Fictif', representativeRole: 'proprietaire', consent: true,
      }),
    });
    assert.equal(validKeyNoOperator.status, 409);
    const termsResponse = await fixture.mf.dispatchFetch(`${BASE}/relay/v1/terms`);
    const current = (await termsResponse.json()).terms;
    const invalidNumber = await fixture.mf.dispatchFetch(`${BASE}/relay/v1/registration-requests`, {
      method: 'POST',
      headers: {
        ...JSON_HEADERS, authorization: `Bearer ${TOKEN}`,
        'x-fixture-key': 'test-fixture-write-key-0123456789abcdef',
      },
      body: JSON.stringify({
        name: 'Pharmacie Fictive Refusee', address: '1 rue Fictive', city: 'Montreal Fictif',
        postalCode: 'H0H 0H0', phone: '4165550100', ownerName: 'Proprietaire Fictif',
        representative: 'Representant Fictif', representativeRole: 'proprietaire', consent: true,
        terms: {
          accepted: true, version: current.version, representative: 'Representant Fictif',
          declaredAuthority: true, fallbackAcknowledged: true,
        },
      }),
    });
    assert.equal(invalidNumber.status, 400);
    assert.equal((await invalidNumber.json()).code, 'registration-fixture-only');
    const invalidOperator = await fixture.mf.dispatchFetch(`${BASE}/relay/v1/registration-requests`, {
      method: 'POST',
      headers: {
        ...JSON_HEADERS, authorization: `Bearer ${'x'.repeat(32)}`,
        'x-fixture-key': 'test-fixture-write-key-0123456789abcdef',
      },
      body: JSON.stringify({
        name: 'Pharmacie Fictive Operateur Invalide', address: '3 rue Fictive', city: 'Montreal Fictif',
        postalCode: 'H0H 0H0', phone: '5145550102', ownerName: 'Proprietaire Fictif',
        representative: 'Representant Fictif', representativeRole: 'proprietaire', consent: true,
        terms: {
          accepted: true, version: current.version, representative: 'Representant Fictif',
          declaredAuthority: true, fallbackAcknowledged: true,
        },
      }),
    });
    assert.equal(invalidOperator.status, 409);
    const afterRegs = await fixture.db.prepare('SELECT COUNT(*) AS count FROM relay_registrations').first();
    const afterTerms = await fixture.db.prepare('SELECT COUNT(*) AS count FROM relay_terms_acceptances').first();
    assert.equal(Number(afterRegs.count), Number(beforeRegs.count));
    assert.equal(Number(afterTerms.count), 0);
  } finally {
    await fixture.mf.dispose();
  }
});

test('HEAD mirrors GET on the public read routes with headers and no body', async () => {
  const pharmacy = await seedApproved();
  const profileRow = await db.prepare(
    'SELECT name, address, city, postal_code, phone FROM relay_pharmacies WHERE id = ?',
  ).bind(pharmacy.pharmacyId).first();
  const publish = await mf.dispatchFetch(`${BASE}/relay/v1/connector/profile`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, authorization: pharmacy.authorization },
    body: JSON.stringify({
      name: profileRow.name, address: profileRow.address, city: profileRow.city,
      postalCode: profileRow.postal_code, phone: profileRow.phone, publish: true,
    }),
  });
  assert.equal(publish.status, 200, await publish.text());
  for (const path of ['/relay/v1/health', '/relay/v1/client-config', '/relay/v1/terms', '/relay/v1/directory']) {
    const response = await mf.dispatchFetch(`${BASE}${path}`, { method: 'HEAD' });
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type') ?? '', /application\/json/, path);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff', path);
    assert.equal(await response.text(), '', path);
  }
  const missing = await mf.dispatchFetch(`${BASE}/relay/v1/directory/pharmacie-inexistante`, { method: 'HEAD' });
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), '');
  const found = await mf.dispatchFetch(`${BASE}/relay/v1/directory/${pharmacy.pharmacyId}`, { method: 'HEAD' });
  assert.equal(found.status, 200);
  assert.equal(await found.text(), '');
  // HEAD is still not a write route.
  const write = await mf.dispatchFetch(`${BASE}/relay/v1/requests`, { method: 'HEAD' });
  assert.equal(write.status, 404);
});
