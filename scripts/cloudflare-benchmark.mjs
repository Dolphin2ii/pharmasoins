#!/usr/bin/env node
// Bounded synthetic benchmark for the Cloudflare relay in Miniflare/workerd. This is a local
// emulator, not live edge or load proof. It uses synthetic pharmacies and opaque envelopes only.
//
// usage: node scripts/cloudflare-benchmark.mjs [--pharmacies 8] [--rounds 3]
import { startRelay } from '../test/helpers/cloudflare-relay.mjs';
import { generateIdentity, sealRequest, openRequest, openResponse } from '../clinical/shared/envelope.mjs';

const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? Number(process.argv[index + 1]) : fallback;
};
const PHARMACIES = Math.max(1, Math.min(arg('pharmacies', 8), 30));
const ROUNDS = Math.max(1, Math.min(arg('rounds', 3), 10));
const TOKEN = 'benchmark-operator-token-0123456789abcdef';
const BASE = 'http://localhost';

const { mf, db } = await startRelay({ OPERATOR_TOKEN: TOKEN });
const t0 = performance.now();

async function admin(path, body = null, extra = {}) {
  const response = await mf.dispatchFetch(`${BASE}/relay/v1/admin${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
  const answer = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${path}: ${answer?.code ?? response.status}`);
  return answer;
}

async function json(path, body, headers = {}) {
  const response = await mf.dispatchFetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: BASE, ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const answer = await response.json().catch(() => null);
  return { status: response.status, body: answer };
}

async function seed(index) {
  const id = `bench-${index}`;
  const phone = `51455${String(10000 + index).slice(-5)}`;
  const ip = { 'cf-connecting-ip': `198.51.100.${index + 1}` };
  const identity = await generateIdentity();
  await admin('/pharmacies', {
    id, name: `Pharmacie ${index}`, address: `${index} rue`, city: 'Montréal',
    postalCode: 'H0H 0H0', phone,
  });
  const enrollment = await admin(`/pharmacies/${id}/enroll`, {}, ip);
  const enrolled = await json('/relay/v1/enroll', {
    token: enrollment.enrollmentToken, keyId: identity.keyId, publicJwk: identity.publicJwk,
  }, ip);
  if (enrolled.status !== 201) throw new Error(`enroll ${enrolled.body?.code}`);
  const terms = (await (await mf.dispatchFetch(`${BASE}/relay/v1/terms`)).json()).terms;
  const reference = `reg_bench${String(index).padStart(12, '0')}`;
  const registration = await json('/relay/v1/registration-requests', {
    name: `Pharmacie ${index}`, address: `${index} rue`, city: 'Montréal', postalCode: 'H0H 0H0',
    phone, ownerName: `Owner ${index}`, representative: `Rep ${index}`, representativeRole: 'owner',
    consent: true,
    terms: {
      accepted: true, version: terms.version, representative: `Rep ${index}`,
      declaredAuthority: true, fallbackAcknowledged: true,
    },
  }, ip);
  if (registration.status !== 201) throw new Error(`registration ${registration.body?.code}`);
  await admin(`/registrations/${registration.body.reference}/review`, {
    owner: {
      name: `Owner ${index}`, licenseReference: `OPQ-${index}`,
      sourceUrl: `https://example.ca/o/${index}`, retrievedAt: new Date().toISOString(),
      status: 'verified-current',
    },
    establishment: {
      facilityId: `FAC-BENCH-${index}`, name: `Pharmacie ${index}`, address: `${index} rue`,
      city: 'Montréal', postalCode: 'H0H 0H0', phone, sourceUrl: `https://example.ca/e/${index}`,
      retrievedAt: new Date().toISOString(),
    },
    reviewedBy: 'benchmark',
  });
  await admin(`/registrations/${registration.body.reference}/approve`, {
    callbackAt: new Date().toISOString(), callbackBy: 'benchmark', callbackReference: `call-${index}`,
    representative: `Rep ${index}`, authority: 'owner', connectorIntent: 'initial',
    connectorId: enrolled.body.connectorId, keyId: identity.keyId, targetPharmacyId: id,
  });
  await admin(`/connectors/${enrolled.body.connectorId}/approve-key`, {
    keyId: identity.keyId, reference: registration.body.reference,
  });
  await admin(`/pharmacies/${id}/verify`, { reference: registration.body.reference });
  return {
    id, identity, reference,
    connector: enrolled.body.connectorId,
    authorization: `Bearer ${enrolled.body.connectorId}.${enrolled.body.secret}`,
  };
}

async function roundTrip(seedRow, round) {
  const started = performance.now();
  const requestId = `req_bench_${seedRow.id}_${round}_${Date.now()}`;
  const sealed = await sealRequest({
    pharmacyId: seedRow.id, keyId: seedRow.identity.keyId,
    recipientPublicJwk: seedRow.identity.publicJwk, operation: 'intake.verifyKey',
    payload: { round, synthetic: true }, requestId, ttlMs: 60_000,
  });
  const start = await json('/relay/v1/requests', {
    pharmacyId: seedRow.id, header: sealed.header, envelope: sealed.envelope,
  });
  if (start.status !== 202) throw new Error(`start ${start.status} ${start.body?.code}`);
  const inbox = await mf.dispatchFetch(`${BASE}/relay/v1/connector/inbox`, {
    headers: { authorization: seedRow.authorization, origin: BASE },
  });
  const inboxBody = await inbox.json();
  const delivery = inboxBody.requests?.find((entry) => entry.requestId === requestId);
  if (!delivery) throw new Error('not delivered');
  const opened = await openRequest({
    pharmacyId: seedRow.id, privateJwk: seedRow.identity.privateJwk,
    header: delivery.header, envelope: delivery.envelope,
  });
  const reply = await opened.reply({ ok: true, round });
  const stored = await json(`/relay/v1/connector/responses/${requestId}`, reply, {
    authorization: seedRow.authorization,
  });
  if (stored.status !== 200) throw new Error(`response ${stored.status} ${stored.body?.code}`);
  const poll = await mf.dispatchFetch(`${BASE}/relay/v1/responses/${requestId}`, {
    headers: { 'x-relay-poll': start.body.pollToken },
  });
  const pollBody = await poll.json();
  if (poll.status !== 200 || pollBody.state !== 'ready') throw new Error(`poll ${poll.status}`);
  await openResponse({ session: sealed.session, header: pollBody.header, envelope: pollBody.envelope });
  return performance.now() - started;
}

const seeds = [];
try {
  for (let index = 1; index <= PHARMACIES; index += 1) seeds.push(await seed(index));
  const seedMs = performance.now() - t0;
  const latencies = [];
  const errors = [];
  const started = performance.now();
  for (let round = 1; round <= ROUNDS; round += 1) {
    const results = await Promise.allSettled(seeds.map((row) => roundTrip(row, round)));
    for (const result of results) {
      if (result.status === 'fulfilled') latencies.push(result.value);
      else errors.push(String(result.reason?.message ?? result.reason));
    }
  }
  const elapsed = performance.now() - started;
  latencies.sort((a, b) => a - b);
  const p = (q) => latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * q))] : null;
  const rows = await db.prepare('SELECT COUNT(*) AS count FROM relay_request_index').first();
  console.log(JSON.stringify({
    environment: 'local Miniflare/workerd; NOT live edge or load proof',
    pharmacies: PHARMACIES,
    rounds: ROUNDS,
    roundTrips: PHARMACIES * ROUNDS,
    errors: errors.length,
    errorSamples: errors.slice(0, 5),
    setupMs: Math.round(seedMs),
    elapsedMs: Math.round(elapsed),
    p50Ms: p(0.5) === null ? null : Math.round(p(0.5)),
    p95Ms: p(0.95) === null ? null : Math.round(p(0.95)),
    routingRows: rows?.count ?? null,
    payloadBytes: 'synthetic JSON below the 128 KiB bound; ciphertext only on the relay',
    note: 'Local emulator numbers are not a capacity or cost guarantee. Model production cost from real request/duration/storage/D1 rows.',
  }, null, 2));
} finally {
  await mf.dispose();
}
