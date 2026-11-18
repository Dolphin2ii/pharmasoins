import test from 'node:test';
import assert from 'node:assert/strict';
import { generateIdentity, sealRequest } from '../clinical/shared/envelope.mjs';
import { createRelayTransport } from '../connector/relay-client.mjs';

test('a sealed response is resent after a lost acknowledgement without rerunning the operation', async () => {
  const identity = await generateIdentity();
  const credentials = { connectorId: '11111111-1111-4111-8111-111111111111', secret: 's'.repeat(43), pharmacyId: 'pharmacie-fictive' };
  const sealed = await sealRequest({
    pharmacyId: credentials.pharmacyId, keyId: identity.keyId, recipientPublicJwk: identity.publicJwk,
    operation: 'intake.load', payload: { capability: 'x'.repeat(43) }, requestId: 'req_resend_000000001', ttlMs: 60_000,
  });
  const claimed = new Set();
  const claims = {
    claimRequestId: ({ requestId }) => {
      if (claimed.has(requestId)) return false;
      claimed.add(requestId);
      return true;
    },
  };
  let handlerCalls = 0;
  let responseAttempts = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes('/connector/inbox')) {
      return new Response(JSON.stringify({
        ok: true,
        requests: [{ requestId: sealed.header.requestId, header: sealed.header, envelope: sealed.envelope }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    responseAttempts += 1;
    if (responseAttempts === 1) throw new Error('network-down');
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const transport = createRelayTransport({
    relayOrigin: 'https://relay.test', credentials, identity: { current: identity, previous: [] }, claims, fetchImpl,
    handler: async () => { handlerCalls += 1; return { ok: true }; },
  });
  await transport.runOnce({ wait: 0 });
  assert.equal(handlerCalls, 1);
  assert.equal(transport.status().delivered, 0);
  assert.equal(transport.status().lastError, 'network-down');
  await transport.runOnce({ wait: 0 });
  assert.equal(handlerCalls, 1, 'the operation is never repeated for the same request id');
  assert.equal(transport.status().delivered, 1, 'the sealed response was resent');
  assert.equal(responseAttempts, 2);
});

test('a revoked connector stops instead of retrying forever', async () => {
  const identity = await generateIdentity();
  const credentials = { connectorId: '11111111-1111-4111-8111-111111111111', secret: 's'.repeat(43), pharmacyId: 'pharmacie-fictive' };
  const fetchImpl = async () => new Response(JSON.stringify({ ok: false }), { status: 401 });
  const transport = createRelayTransport({
    relayOrigin: 'https://relay.test', credentials, identity: { current: identity, previous: [] },
    claims: { claimRequestId: () => true }, fetchImpl, handler: async () => ({ ok: true }),
  });
  await assert.rejects(() => transport.publishKey(), /relay-key-refused:401/);
  await assert.rejects(() => transport.runOnce({ wait: 0 }), /connector-revoked/);
});

test('publish:false sends a real withdrawal, and a clean poll clears a transient error', async () => {
  const { validatePublicProfile } = await import('../connector/config.mjs');
  const on = validatePublicProfile({ phone: '5145550100', publish: true }, { pharmacyName: 'Pharmacie Fictive' });
  assert.equal(on.acceptingIntake, true, 'new public requests are accepted by default');
  const off = validatePublicProfile(
    { phone: '5145550100', publish: true, acceptingIntake: false }, { pharmacyName: 'Pharmacie Fictive' },
  );
  assert.equal(off.acceptingIntake, false, 'intake can stop while the directory listing stays published');
  assert.equal(off.publish, true);

  const identity = await generateIdentity();
  const credentials = { connectorId: '11111111-1111-4111-8111-111111111111', secret: 's'.repeat(43), pharmacyId: 'pharmacie-fictive' };
  const sealed = await sealRequest({
    pharmacyId: credentials.pharmacyId, keyId: identity.keyId, recipientPublicJwk: identity.publicJwk,
    operation: 'intake.load', payload: { capability: 'x'.repeat(43) }, requestId: 'req_error_000000001', ttlMs: 60_000,
  });
  const calls = [];
  let polls = 0;
  const fetchImpl = async (url, options = {}) => {
    calls.push([String(url), options.body ? JSON.parse(options.body) : null]);
    if (String(url).includes('/connector/inbox')) {
      polls += 1;
      const requests = polls === 1 ? [{ requestId: sealed.header.requestId, header: sealed.header, envelope: sealed.envelope }] : [];
      return new Response(JSON.stringify({ ok: true, requests }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ ok: true, published: false }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const transport = createRelayTransport({
    relayOrigin: 'https://relay.test', credentials, identity: { current: identity, previous: [] },
    claims: { claimRequestId: () => true }, fetchImpl,
    handler: async () => { throw new Error('handler-broke'); },
    profile: {
      name: 'Pharmacie Fictive', phone: '5145550100', address: '', city: '', postalCode: '',
      timezone: 'America/Toronto', publish: false,
    },
  });
  // A withdrawn pharmacy used to skip the upload entirely; now the relay is told to unpublish it.
  assert.deepEqual(await transport.publishProfile(), { skipped: false, published: false });
  const withdraw = calls.find(([url]) => url.endsWith('/connector/profile'));
  assert.deepEqual(withdraw[1], { publish: false });

  await transport.runOnce({ wait: 0 });
  assert.equal(transport.status().lastError, 'handler-broke');
  await transport.runOnce({ wait: 0 });
  assert.equal(transport.status().lastError, null, 'a successful poll does not keep a stale error');
});
