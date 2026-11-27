// Connector-side WebSocket transport. The server runtime is covered in cloudflare-relay.test.mjs;
// this test proves the client sends its bearer as a handshake header (not a URL), processes a sealed
// request, and clears the cached sealed response only after the relay acknowledges it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRelaySocketTransport } from '../connector/relay-client.mjs';
import { generateIdentity, sealRequest } from '../clinical/shared/envelope.mjs';
import { validateConnectorConfig } from '../connector/config.mjs';
import { protectTestDirectory } from '../connector/win-security.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

class FakeSocket {
  static instances = [];
  constructor(url, protocols, options) {
    this.url = url;
    this.options = options;
    this.readyState = 1;
    this.sent = [];
    this.listeners = new Map();
    FakeSocket.instances.push(this);
  }
  addEventListener(name, listener) {
    if (!this.listeners.has(name)) this.listeners.set(name, []);
    this.listeners.get(name).push(listener);
  }
  emit(name, event = {}) {
    for (const listener of this.listeners.get(name) ?? []) listener(event);
  }
  send(raw) {
    const frame = JSON.parse(raw);
    this.sent.push(frame);
    if (frame.type === 'response') {
      queueMicrotask(() => this.emit('message', {
        data: JSON.stringify({ type: 'response-accepted', requestId: frame.requestId }),
      }));
    }
  }
  close(code = 1000, reason = '') {
    this.readyState = 3;
    this.emit('close', { code, reason });
  }
  open() { this.emit('open', {}); }
}

function connectorFixture() {
  const root = protectTestDirectory(fs.mkdtempSync(path.join(os.tmpdir(), 'connector-socket-')));
  const dataDir = path.join(root, 'data');
  const backupDir = path.join(root, 'backup');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });
  const key = path.join(root, 'key');
  fs.writeFileSync(key, Buffer.alloc(32, 7).toString('base64'), { mode: 0o600 });
  const staff = path.join(root, 'staff.json');
  fs.writeFileSync(staff, JSON.stringify({ format: 'aipharmagent-staff-accounts', version: 1, accounts: [] }), { mode: 0o600 });
  const base = {
    protectedRoot: root,
    pharmacyId: 'pharmacie-socket', pharmacyName: 'Pharmacie Socket',
    dataDir, backupDir, publicOrigin: 'https://pharmacie.example',
    sessionKeyFile: key, backupKeyFile: key, staffAccountsFile: staff,
  };
  return { root, base, key };
}

test('the connector selects WebSocket explicitly and refuses an unknown transport', () => {
  const f = connectorFixture();
  try {
    const raw = {
      ...f.base,
      relay: {
        origin: 'https://pharmasoins.ca', identityFile: path.join(f.root, 'identity.json'),
        enrollmentFile: path.join(f.root, 'enrollment.json'), trackingTtlMs: 86_400_000,
        transport: 'websocket',
      },
    };
    const config = validateConnectorConfig(raw);
    assert.equal(config.relay.transport, 'websocket');
    assert.equal(config.transports.relay, 'outbound-hibernating-websocket');
    const http = validateConnectorConfig({ ...raw, relay: { ...raw.relay, transport: undefined } });
    assert.equal(http.relay.transport, 'http');
    assert.throws(() => validateConnectorConfig({
      ...raw, relay: { ...raw.relay, transport: 'auto-fallback' },
    }), /relay-transport-invalid/);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('the socket transport sends Authorization in the handshake and acknowledges a sealed response', async () => {
  FakeSocket.instances = [];
  const identity = await generateIdentity();
  const credentials = {
    pharmacyId: 'pharmacie-socket', connectorId: 'connector-socket', secret: 's'.repeat(48),
  };
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ ok: true, pendingApproval: false }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  };
  const claimed = new Set();
  const claims = {
    claimRequestId({ requestId }) {
      if (claimed.has(requestId)) return false;
      claimed.add(requestId);
      return true;
    },
  };
  const transport = createRelaySocketTransport({
    relayOrigin: 'https://pharmasoins.ca', credentials, identity: { current: identity }, claims,
    handler: async ({ operation, payload }) => ({ ok: true, operation, echoed: payload?.ping === true }),
    fetchImpl, WebSocketImpl: FakeSocket,
    profile: { name: 'Pharmacie Socket', address: '1 rue', city: 'Montréal', postalCode: 'H0H 0H0', phone: '5145550000', timezone: 'America/Toronto', publish: true },
  });
  await transport.start();
  assert.equal(FakeSocket.instances.length, 1);
  const socket = FakeSocket.instances[0];
  assert.equal(socket.url, 'wss://pharmasoins.ca/relay/v1/connector/socket');
  assert.equal(socket.url.includes(credentials.secret), false, 'the secret is never in the URL');
  assert.equal(socket.options.headers.authorization, `Bearer ${credentials.connectorId}.${credentials.secret}`);
  socket.open();

  const requestId = `req_socket_${Date.now()}`;
  const sealed = await sealRequest({
    pharmacyId: credentials.pharmacyId, keyId: identity.keyId, recipientPublicJwk: identity.publicJwk,
    operation: 'intake.verifyKey', payload: { ping: true }, requestId, ttlMs: 60_000,
  });
  socket.emit('message', {
    data: JSON.stringify({
      type: 'request',
      request: { requestId, header: sealed.header, envelope: sealed.envelope, expiresAt: sealed.header.expiresAt },
    }),
  });
  for (let attempt = 0; attempt < 40 && !socket.sent.some((frame) => frame.type === 'response'); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const response = socket.sent.find((frame) => frame.type === 'response');
  assert.ok(response);
  assert.equal(response.requestId, requestId);
  assert.equal(response.header.operation, 'response');
  assert.equal(JSON.stringify(response).includes('ping'), false, 'only ciphertext crosses the socket');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(transport.status().delivered, 1);
  assert.equal(transport.status().revoked, false);
  assert.equal(calls.some((call) => call.init?.headers?.authorization?.startsWith('Bearer ')), true);

  transport.stop();
  assert.equal(transport.status().running, false);
});
