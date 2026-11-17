// Actual TLS end-to-end through a byte-forwarding (L4) tunnel model. The browser/HTTPS session
// terminates on the pharmacy application only; the forwarding hop holds no certificate or key and
// sees opaque TLS records. This proves the passthrough property the approved architecture needs.
// A real frp binary and its per-pharmacy route isolation are deployment items this test does not
// install or claim; see docs/local-staff-app.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import express from 'express';

const MARKER = 'tls-synthetic-marker-123456';

function certificate(dir) {
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
    '-keyout', key, '-out', cert, '-subj', '/CN=pharmacy.test',
    '-addext', 'subjectAltName=DNS:pharmacy.test',
  ], { stdio: 'ignore' });
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

// A plain TCP forwarder: no TLS certificate, no HTTP parsing. It records the exact bytes it relays,
// which is what a passthrough tunnel operator could capture.
function tunnel(upstreamPort, { onBytes }) {
  const server = net.createServer((client) => {
    const upstream = net.connect(upstreamPort, '127.0.0.1');
    client.on('data', (chunk) => { onBytes(chunk); upstream.write(chunk); });
    upstream.on('data', (chunk) => client.write(chunk));
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
  });
  return server;
}

function request(port, { servername, ca, body, cookie = null, csrf = null }) {
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = https.request({
      host: '127.0.0.1', port, path: '/consultation/api/staff/login', method: 'POST',
      ca, servername, headers: {
        host: 'pharmacy.test', 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload),
        ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-consultation-csrf': csrf } : {}),
      },
    }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: text }));
    });
    req.on('error', reject);
    req.end(payload);
  });
}

test('HTTPS terminates only on the pharmacy application and a forwarding hop sees no plaintext', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aipharm-tls-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { key, cert } = certificate(dir);

  const app = express();
  app.post('/consultation/api/staff/login', express.json(), (req, res) => {
    // The exact synthetic marker must never be visible to the forwarding hop.
    res.status(401).json({ ok: false, code: 'invalid-credentials', seen: req.body?.password === MARKER });
  });
  const appPort = await freePort();
  const tlsServer = https.createServer({ key, cert }, app);
  tlsServer.listen(appPort, '127.0.0.1');
  await once(tlsServer, 'listening');
  t.after(() => tlsServer.close());

  const seen = [];
  const tunnelServer = tunnel(appPort, { onBytes: (chunk) => seen.push(Buffer.from(chunk)) });
  const tunnelPort = await freePort();
  tunnelServer.listen(tunnelPort, '127.0.0.1');
  await once(tunnelServer, 'listening');
  t.after(() => tunnelServer.close());

  const accepted = await request(tunnelPort, { servername: 'pharmacy.test', ca: cert, body: { username: 'tech', password: MARKER } });
  assert.equal(accepted.status, 401);
  assert.equal(JSON.parse(accepted.body).seen, true, 'the application, not the tunnel, read the form');

  // What the forwarding hop observed is TLS record bytes only: no HTTP request line, no field name, no
  // password. A tunnel operator can see connection metadata, not application plaintext.
  const observed = Buffer.concat(seen);
  assert.ok(observed.length > 0);
  assert.equal(observed.includes(Buffer.from('POST /consultation')), false);
  assert.equal(observed.includes(Buffer.from('password')), false);
  assert.equal(observed.includes(Buffer.from(MARKER)), false);
  assert.equal(observed[0], 0x16, 'the first byte is a TLS handshake record');

  // Certificate/hostname validation fails closed at the client, and the tunnel holds no key.
  await assert.rejects(request(tunnelPort, { servername: 'other.test', ca: cert, body: { username: 'tech', password: MARKER } }), /altnames|Hostname|certificate/i);
  await assert.rejects(request(tunnelPort, { servername: 'pharmacy.test', ca: undefined, body: { username: 'tech', password: MARKER } }), /self-signed|unable to verify|certificate/i);
  assert.equal(typeof tunnelServer.setSecureContext, 'undefined', 'a plain TCP forwarder has no TLS context to terminate with');
});
