import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateIdentity, sealRequest, openRequest, openResponse, keyIdFor, canonicalJson,
  ENVELOPE_VERSION, MAX_PAYLOAD_BYTES, LARGE_PAYLOAD_BYTES,
} from '../clinical/shared/envelope.mjs';

// Synthetic only: these keys and payloads exist for the test process and nowhere else.
async function pair() {
  const pharmacy = await generateIdentity();
  const requestId = 'req_' + 'a'.repeat(24);
  return { pharmacy, requestId };
}

test('envelope round-trips a request and exactly one bound response', async () => {
  const { pharmacy, requestId } = await pair();
  const sealed = await sealRequest({
    pharmacyId: 'pharmacie-test', keyId: pharmacy.keyId, recipientPublicJwk: pharmacy.publicJwk,
    operation: 'intake.create', requestId, payload: { locale: 'fr' },
  });
  assert.equal(sealed.header.v, ENVELOPE_VERSION);
  assert.equal(sealed.header.operation, 'intake.create');
  assert.equal(typeof sealed.envelope.ct, 'string');
  // The plaintext payload must not appear in the opaque envelope or header.
  assert.ok(!JSON.stringify(sealed.envelope).includes('locale'));
  const opened = await openRequest({
    pharmacyId: 'pharmacie-test', privateJwk: pharmacy.privateJwk, header: sealed.header, envelope: sealed.envelope,
  });
  assert.deepEqual(opened.payload, { locale: 'fr' });
  const reply = await opened.reply({ ok: true, value: 42 });
  const answer = await openResponse({ session: sealed.session, header: reply.header, envelope: reply.envelope });
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.payload, { ok: true, value: 42 });
  await assert.rejects(
    () => openResponse({ session: sealed.session, header: reply.header, envelope: reply.envelope }),
    /envelope-response-replayed/,
  );
});

test('tampered ciphertext, header and substituted keys are refused', async () => {
  const { pharmacy, requestId } = await pair();
  const sealed = await sealRequest({
    pharmacyId: 'pharmacie-test', keyId: pharmacy.keyId, recipientPublicJwk: pharmacy.publicJwk,
    operation: 'intake.save', requestId, payload: { a: 1 },
  });
  const tampered = { ...sealed.envelope, ct: sealed.envelope.ct.slice(0, -4) + 'AAAA' };
  await assert.rejects(() => openRequest({
    pharmacyId: 'pharmacie-test', privateJwk: pharmacy.privateJwk, header: sealed.header, envelope: tampered,
  }), /envelope-open-failed/);
  await assert.rejects(() => openRequest({
    pharmacyId: 'pharmacie-test', privateJwk: pharmacy.privateJwk,
    header: { ...sealed.header, operation: 'intake.submit' }, envelope: sealed.envelope,
  }), /envelope-open-failed/);
  const other = await generateIdentity();
  await assert.rejects(() => openRequest({
    pharmacyId: 'pharmacie-test', privateJwk: other.privateJwk, header: sealed.header, envelope: sealed.envelope,
  }), /envelope-key-mismatch|envelope-open-failed/);
  await assert.rejects(() => openRequest({
    pharmacyId: 'autre-pharmacie', privateJwk: pharmacy.privateJwk, header: sealed.header, envelope: sealed.envelope,
  }), /envelope-tenant-mismatch/);
});

test('a response cannot be transplanted to another request session', async () => {
  const { pharmacy, requestId } = await pair();
  const first = await sealRequest({
    pharmacyId: 'p', keyId: pharmacy.keyId, recipientPublicJwk: pharmacy.publicJwk,
    operation: 'intake.create', requestId, payload: {},
  });
  const otherId = 'req_' + 'b'.repeat(24);
  const second = await sealRequest({
    pharmacyId: 'p', keyId: pharmacy.keyId, recipientPublicJwk: pharmacy.publicJwk,
    operation: 'intake.create', requestId: otherId, payload: {},
  });
  const opened = await openRequest({
    pharmacyId: 'p', privateJwk: pharmacy.privateJwk, header: first.header, envelope: first.envelope,
  });
  const reply = await opened.reply({ ok: true });
  await assert.rejects(() => openResponse({ session: second.session, header: reply.header, envelope: reply.envelope }),
    /envelope-response-mismatch/);
});

test('expired requests and oversized payloads are refused', async () => {
  const { pharmacy, requestId } = await pair();
  const past = new Date(Date.now() - 30 * 60 * 1000);
  await assert.rejects(() => sealRequest({
    pharmacyId: 'p', keyId: pharmacy.keyId, recipientPublicJwk: pharmacy.publicJwk,
    operation: 'intake.create', requestId, payload: {}, now: past, ttlMs: 60_000,
  }).then((sealed) => openRequest({
    pharmacyId: 'p', privateJwk: pharmacy.privateJwk, header: sealed.header, envelope: sealed.envelope,
  })), /envelope-expired/);
  await assert.rejects(() => sealRequest({
    pharmacyId: 'p', keyId: pharmacy.keyId, recipientPublicJwk: pharmacy.publicJwk,
    operation: 'intake.create', requestId, payload: { blob: 'x'.repeat(MAX_PAYLOAD_BYTES) },
  }), /envelope-payload-too-large/);
});

test('the key id is the fingerprint of the public half and canonical json is stable', async () => {
  const identity = await generateIdentity();
  assert.equal(await keyIdFor(identity.publicJwk), identity.keyId);
  assert.equal(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] }), '{"a":[{"c":3,"d":2}],"b":1}');
  assert.equal(await keyIdFor({ ...identity.publicJwk, d: 'ignored' }), identity.keyId);
});


test('only the large staff operation class may carry a backup-sized payload', async () => {
  const identity = await generateIdentity();
  const requestId = 'req_' + 'c'.repeat(24);
  const payload = { envelope: { data: 'A'.repeat(200 * 1024) } };
  const sealed = await sealRequest({
    pharmacyId: 'p', keyId: identity.keyId, recipientPublicJwk: identity.publicJwk,
    operation: 'staff.backup.restore', requestId, payload, maxPayloadBytes: LARGE_PAYLOAD_BYTES,
  });
  const opened = await openRequest({
    pharmacyId: 'p', privateJwk: identity.privateJwk, header: sealed.header, envelope: sealed.envelope,
    maxPayloadBytes: LARGE_PAYLOAD_BYTES,
  });
  assert.equal(opened.payload.envelope.data.length, 200 * 1024);
  await assert.rejects(() => openRequest({
    pharmacyId: 'p', privateJwk: identity.privateJwk, header: sealed.header, envelope: sealed.envelope,
  }), /envelope-payload-too-large/);
  await assert.rejects(() => sealRequest({
    pharmacyId: 'p', keyId: identity.keyId, recipientPublicJwk: identity.publicJwk,
    operation: 'staff.login', requestId: 'req_' + 'd'.repeat(24), payload,
  }), /envelope-payload-too-large/);
});

test('a request cannot borrow another key label', async () => {
  const a = await generateIdentity();
  const b = await generateIdentity();
  await assert.rejects(() => sealRequest({
    pharmacyId: 'p', keyId: a.keyId, recipientPublicJwk: b.publicJwk,
    operation: 'intake.create', requestId: 'req_' + 'e'.repeat(24), payload: {},
  }), /envelope-key-mismatch/);
  const sealed = await sealRequest({
    pharmacyId: 'p', keyId: b.keyId, recipientPublicJwk: b.publicJwk,
    operation: 'intake.create', requestId: 'req_' + 'f'.repeat(24), payload: {},
  });
  assert.equal(sealed.header.keyId, await keyIdFor(b.publicJwk));
});
