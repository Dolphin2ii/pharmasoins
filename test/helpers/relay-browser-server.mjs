// Browser-harness server: one central relay plus two independent pharmacy connectors, synthetic only.
// Prints one JSON line with the public origin, then stays alive until the parent stops it.
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createHash, scryptSync } from 'node:crypto';
import { validateRelayConfig } from '../../relay/config.mjs';
import { createRelayApp } from '../../relay/server.mjs';
import { validateConnectorConfig } from '../../connector/config.mjs';
import { protectTestDirectory } from '../../connector/win-security.mjs';
import { startConnector } from '../../connector/server.mjs';
import { generateIdentity } from '../../clinical/shared/envelope.mjs';
import { approveKeyWithRegistration } from './relay-registration-fixture.mjs';
import { IntakeStore } from '../../connector/intake-store.mjs';

// Test-only fault injection: no production hook exists. Arm it through the control server to make the
// next successful clinical commit fail while writing its receipt (the exact crash window the UI must
// treat as "maybe committed, never unsent").
let injectReceiptFailure = false;
const originalSetSubmissionState = IntakeStore.prototype.setSubmissionState;
IntakeStore.prototype.setSubmissionState = function (args) {
  if (injectReceiptFailure && args?.state === 'committed') {
    injectReceiptFailure = false;
    throw new Error('injected-receipt-finalize-failure');
  }
  return originalSetSubmissionState.call(this, args);
};
const consultationFiles = new Map();
const intakeFiles = new Map();

const root = protectTestDirectory(fs.mkdtempSync(path.join(os.tmpdir(), 'relay-browser-')));
const freePort = async () => {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
};
const writeKey = (name) => {
  const file = path.join(root, name);
  fs.writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600 });
  return file;
};
const relayPort = await freePort();
const relayOrigin = `http://127.0.0.1:${relayPort}`;
// Test-only opt-in: the local loopback relay advertises fixture registration so the browser harness
// can exercise the form. Production Worker stays closed and no public deployment sets this.
process.env.AIPHARM_REGISTRATION_FIXTURES = '1';
const relayConfig = validateRelayConfig({
  stateDir: path.join(root, 'relay'), publicOrigin: relayOrigin, port: relayPort, host: '127.0.0.1',
  // The harness drives one browser through many flows from one loopback address; production defaults
  // stay unchanged.
  limits: { requestsPerMinutePerIp: 600 },
}, { allowLocalOrigin: true });
const relay = createRelayApp({ config: relayConfig });
const relayServer = relay.app.listen(relayPort, '127.0.0.1');
await new Promise((resolve) => relayServer.once('listening', resolve));

const password = 'fictif-password-123';
const DEFINITIONS = [
  { id: 'pharmacie-fictive', name: 'Pharmacie fictive du test', phone: '5145550100', username: 'tech', role: 'pharmacist', directoryPhone: '5145550100' },
  { id: 'pharmacie-voisine', name: 'Pharmacie voisine fictive', phone: '5145550102', username: 'tech-b', role: null, directoryPhone: '5145550102' },
];
const pharmacies = [];
for (const entry of DEFINITIONS) {
  relay.store.upsertPharmacy({
    id: entry.id, name: entry.name, phone: entry.directoryPhone, address: '1 rue Fictive', city: 'Montréal',
    active: true, verifiedAt: new Date().toISOString(),
  });
  const connectorPort = await freePort();
  const dataDir = path.join(root, entry.id);
  fs.mkdirSync(dataDir, { recursive: true });
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const staffFile = path.join(root, `staff-${entry.id}.json`);
  const accounts = [{
    username: entry.username, pharmacyId: entry.id, pharmacyName: entry.name,
    salt: salt.toString('hex'), hash: hash.toString('hex'),
    ...(entry.role ? { role: entry.role } : {}),
  }];
  // A second local account exists so the pharmacy-admin reset flow can target another staff member.
  if (entry.id === 'pharmacie-fictive') {
    accounts.push({
      username: 'tech-aide', pharmacyId: entry.id, pharmacyName: entry.name,
      salt: salt.toString('hex'), hash: hash.toString('hex'),
    });
  }
  fs.writeFileSync(staffFile, JSON.stringify({
    format: 'aipharmagent-staff-accounts', version: 1, accounts,
  }), { mode: 0o600 });
  const identity = await generateIdentity();
  const token = randomBytes(32).toString('base64url');
  relay.store.createEnrollment({
    id: `enr-${entry.id}`, pharmacyId: entry.id,
    tokenHash: createHash('sha256').update(token).digest('hex'),
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
  });
  const enrolled = await (await fetch(`${relayOrigin}/relay/v1/enroll`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, keyId: identity.keyId, publicJwk: identity.publicJwk }),
  })).json();
  // The test operator approves the first key from a reviewed registration (the enrollment token
  // authorized the connector, not an automatic public key).
  approveKeyWithRegistration(relay.store, {
    pharmacyId: entry.id, connectorId: enrolled.connectorId, keyId: identity.keyId,
  });
  const enrollmentFile = path.join(dataDir, 'credentials.json');
  fs.writeFileSync(enrollmentFile, JSON.stringify({
    format: 'aipharmagent-relay-credentials', version: 1, relayOrigin, pharmacyId: entry.id,
    connectorId: enrolled.connectorId, secret: enrolled.secret, enrolledAt: new Date().toISOString(),
  }), { mode: 0o600 });
  const identityFile = path.join(dataDir, 'identity.json');
  fs.writeFileSync(identityFile, JSON.stringify({
    format: 'aipharmagent-connector-identity', version: 1, pharmacyId: entry.id,
    current: { ...identity, createdAt: new Date().toISOString() }, previous: [],
  }), { mode: 0o600 });
  const config = validateConnectorConfig({
    protectedRoot: root,
    pharmacyId: entry.id, pharmacyName: entry.name, dataDir,
    backupDir: path.join(root, `${entry.id}-backups`), publicOrigin: `http://127.0.0.1:${connectorPort}`,
    port: connectorPort, sessionKeyFile: writeKey(`${entry.id}-session.key`),
    backupKeyFile: writeKey(`${entry.id}-backup.key`), staffAccountsFile: staffFile,
    profile: { phone: entry.phone, address: '1 rue Fictive', city: 'Montréal', timezone: 'America/Toronto', publish: true },
    relay: { origin: relayOrigin, identityFile, enrollmentFile, trackingTtlMs: 7 * 24 * 60 * 60 * 1000 },
  }, { allowLocalOrigin: true });
  const connector = await startConnector(config);
  consultationFiles.set(entry.id, config.databaseFile);
  intakeFiles.set(entry.id, config.relay.intakeDatabaseFile);
  pharmacies.push({
    id: entry.id, name: entry.name, phone: entry.directoryPhone, username: entry.username,
    password, role: entry.role, connectorOrigin: `http://127.0.0.1:${connectorPort}`, connector,
  });
}
const primary = pharmacies[0];
// Discovery/redirect only: the pharmacy publishes its own staff origin; the relay never proxies it.
relay.store.setStaffOrigin({ pharmacyId: primary.id, origin: primary.connectorOrigin });

const controlPort = await freePort();
const control = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (req.method === 'POST' && url.pathname === '/inject-receipt-failure') {
    injectReceiptFailure = true;
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true }));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/expire-form') {
    // Test-only clock: move the newest active transient form past its expiry in the connector's own
    // intake database, without a patient refresh and without any production endpoint.
    const pharmacy = url.searchParams.get('pharmacy');
    const file = intakeFiles.get(pharmacy);
    if (!file) { res.writeHead(404).end(); return; }
    const db = new DatabaseSync(file);
    try {
      db.exec('PRAGMA busy_timeout = 5000');
      const row = db.prepare("SELECT id FROM intake_cases WHERE pharmacy_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1").get(pharmacy);
      if (!row) { res.writeHead(409, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: false, code: 'no-active-case' })); return; }
      const expiredAt = new Date(Date.now() - 60_000).toISOString();
      db.exec('BEGIN IMMEDIATE');
      db.prepare('UPDATE intake_cases SET expires_at = ? WHERE id = ?').run(expiredAt, row.id);
      db.prepare('UPDATE intake_capabilities SET expires_at = ? WHERE case_id = ?').run(expiredAt, row.id);
      db.exec('COMMIT');
      const updated = db.prepare('SELECT id, status, expires_at FROM intake_cases WHERE id = ?').get(row.id);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, caseId: row.id, updated }));
    } catch {
      try { db.exec('ROLLBACK'); } catch { /* no transaction */ }
      res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: false, code: 'expire-failed' }));
    } finally {
      db.close();
    }
    return;
  }
  if (req.method === 'GET' && url.pathname === '/consultations') {
    const file = consultationFiles.get(url.searchParams.get('pharmacy'));
    let count = -1;
    if (file && fs.existsSync(file)) {
      const db = new DatabaseSync(file);
      try { count = Number(db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count); } finally { db.close(); }
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ count }));
    return;
  }
  res.writeHead(404).end();
});
await new Promise((resolve) => control.listen(controlPort, '127.0.0.1', resolve));
const controlOrigin = `http://127.0.0.1:${controlPort}`;

process.stdout.write(`${JSON.stringify({
  origin: relayOrigin, connectorOrigin: primary.connectorOrigin,
  phone: primary.phone, password, root, controlOrigin,
  pharmacies: pharmacies.map(({ connector, ...rest }) => rest),
})}\n`);

const shutdown = async () => {
  for (const entry of pharmacies) await entry.connector.close();
  relay.stop();
  await new Promise((resolve) => control.close(resolve));
  await new Promise((resolve) => relayServer.close(resolve));
  relay.store.close();
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
