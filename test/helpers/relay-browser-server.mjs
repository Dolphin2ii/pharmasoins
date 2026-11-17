// Browser-harness server: one central relay plus two independent pharmacy connectors, synthetic only.
// Prints one JSON line with the public origin, then stays alive until the parent stops it.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, createHash, scryptSync } from 'node:crypto';
import { validateRelayConfig } from '../../relay/config.mjs';
import { createRelayApp } from '../../relay/server.mjs';
import { validateConnectorConfig } from '../../connector/config.mjs';
import { startConnector } from '../../connector/server.mjs';
import { generateIdentity } from '../../clinical/shared/envelope.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-browser-'));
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
const relayConfig = validateRelayConfig({
  stateDir: path.join(root, 'relay'), publicOrigin: relayOrigin, port: relayPort, host: '127.0.0.1',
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
  fs.writeFileSync(staffFile, JSON.stringify({
    format: 'aipharmagent-staff-accounts', version: 1,
    accounts: [{
      username: entry.username, pharmacyId: entry.id, pharmacyName: entry.name,
      salt: salt.toString('hex'), hash: hash.toString('hex'),
      ...(entry.role ? { role: entry.role } : {}),
    }],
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
    pharmacyId: entry.id, pharmacyName: entry.name, dataDir,
    backupDir: path.join(root, `${entry.id}-backups`), publicOrigin: `http://127.0.0.1:${connectorPort}`,
    port: connectorPort, sessionKeyFile: writeKey(`${entry.id}-session.key`),
    backupKeyFile: writeKey(`${entry.id}-backup.key`), staffAccountsFile: staffFile,
    profile: { phone: entry.phone, address: '1 rue Fictive', city: 'Montréal', timezone: 'America/Toronto', publish: true },
    relay: { origin: relayOrigin, identityFile, enrollmentFile, trackingTtlMs: 7 * 24 * 60 * 60 * 1000 },
  }, { allowLocalOrigin: true });
  const connector = await startConnector(config);
  pharmacies.push({
    id: entry.id, name: entry.name, phone: entry.directoryPhone, username: entry.username,
    password, role: entry.role, connectorOrigin: `http://127.0.0.1:${connectorPort}`, connector,
  });
}
const primary = pharmacies[0];

process.stdout.write(`${JSON.stringify({
  origin: relayOrigin, connectorOrigin: primary.connectorOrigin,
  phone: primary.phone, password, root,
  pharmacies: pharmacies.map(({ connector, ...rest }) => rest),
})}\n`);

const shutdown = async () => {
  for (const entry of pharmacies) await entry.connector.close();
  relay.stop();
  await new Promise((resolve) => relayServer.close(resolve));
  relay.store.close();
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
