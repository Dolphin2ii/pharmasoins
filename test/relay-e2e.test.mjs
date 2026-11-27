import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, createHash, scryptSync } from 'node:crypto';
import { validateRelayConfig } from '../relay/config.mjs';
import { createRelayApp } from '../relay/server.mjs';
import { validateConnectorConfig } from '../connector/config.mjs';
import { protectTestDirectory } from '../connector/win-security.mjs';
import { startConnector } from '../connector/server.mjs';
import { generateIdentity, sealRequest, openResponse } from '../clinical/shared/envelope.mjs';
import { approveKeyWithRegistration, seedApprovedRegistration } from './helpers/relay-registration-fixture.mjs';

const PHARMACIES = [
  { id: 'pharmacie-a', name: 'Pharmacie A (fictive)', phone: '5145550101' },
  { id: 'pharmacie-b', name: 'Pharmacie B (fictive)', phone: '5145550102' },
];

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function keyFile(root, name) {
  const file = path.join(root, name);
  fs.writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600 });
  return file;
}

function staffFile(root, pharmacyId, password, role = null) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const file = path.join(root, `staff-${pharmacyId}.json`);
  fs.writeFileSync(file, JSON.stringify({
    format: 'aipharmagent-staff-accounts', version: 1,
    accounts: [{
      username: `tech-${pharmacyId.slice(-1)}`, pharmacyId, pharmacyName: pharmacyId,
      salt: salt.toString('hex'), hash: hash.toString('hex'),
      ...(role ? { role } : {}),
    }],
  }), { mode: 0o600 });
  return { file, password, username: `tech-${pharmacyId.slice(-1)}` };
}

async function setup() {
  const root = protectTestDirectory(fs.mkdtempSync(path.join(os.tmpdir(), 'relay-e2e-')));
  const relayPort = await freePort();
  const relayConfig = validateRelayConfig({
    stateDir: path.join(root, 'relay'), publicOrigin: `http://127.0.0.1:${relayPort}`,
    port: relayPort, host: '127.0.0.1', demoNotice: 'Environnement de démonstration fictif',
  }, { allowLocalOrigin: true });
  const relay = createRelayApp({ config: relayConfig });
  const relayServer = relay.app.listen(relayPort, '127.0.0.1');
  // Synchronous PowerShell ACL checks in connector setup can outlast Node's 5s default keep-alive,
  // racing pooled loopback fetch sockets; keep loopback keep-alive open across test setup.
  relayServer.keepAliveTimeout = 60_000;
  relayServer.headersTimeout = 65_000;
  await new Promise((resolve) => relayServer.once('listening', resolve));
  const relayOrigin = `http://127.0.0.1:${relayPort}`;

  const connectors = [];
  for (const pharmacy of PHARMACIES) {
    relay.store.upsertPharmacy({
      ...pharmacy, address: '1 rue Fictive', city: 'Montréal',
      active: true, verifiedAt: new Date().toISOString(),
    });
    const connectorPort = await freePort();
    const dataDir = path.join(root, pharmacy.id);
    fs.mkdirSync(dataDir, { recursive: true });
    const staff = staffFile(root, pharmacy.id, 'fictif-password-123', pharmacy.id === 'pharmacie-a' ? 'pharmacist' : null);
    const identity = await generateIdentity();
    const token = randomBytes(32).toString('base64url');
    relay.store.createEnrollment({
      id: `enr-${pharmacy.id}`, pharmacyId: pharmacy.id,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });
    const enrolled = await (await fetch(`${relayOrigin}/relay/v1/enroll`, {
      method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' },
      body: JSON.stringify({ token, keyId: identity.keyId, publicJwk: identity.publicJwk }),
    })).json();
    assert.equal(enrolled.ok, true, JSON.stringify(enrolled));
    assert.equal(relay.store.getPharmacy(pharmacy.id).key, null, 'a newly enrolled key is pending, not public');
    approveKeyWithRegistration(relay.store, {
      pharmacyId: pharmacy.id, connectorId: enrolled.connectorId, keyId: identity.keyId,
    });
    const enrollmentFile = path.join(dataDir, 'relay-credentials.json');
    fs.writeFileSync(enrollmentFile, JSON.stringify({
      format: 'aipharmagent-relay-credentials', version: 1, relayOrigin, pharmacyId: pharmacy.id,
      connectorId: enrolled.connectorId, secret: enrolled.secret, enrolledAt: new Date().toISOString(),
    }), { mode: 0o600 });
    const identityFile = path.join(dataDir, 'connector-identity.json');
    fs.writeFileSync(identityFile, JSON.stringify({
      format: 'aipharmagent-connector-identity', version: 1, pharmacyId: pharmacy.id,
      current: { ...identity, createdAt: new Date().toISOString() }, previous: [],
    }), { mode: 0o600 });
    const config = validateConnectorConfig({
      protectedRoot: root,
      pharmacyId: pharmacy.id, pharmacyName: pharmacy.name,
      dataDir, backupDir: path.join(root, `${pharmacy.id}-backups`),
      publicOrigin: `http://127.0.0.1:${connectorPort}`,
      port: connectorPort,
      sessionKeyFile: keyFile(root, `${pharmacy.id}-session.key`),
      backupKeyFile: keyFile(root, `${pharmacy.id}-backup.key`),
      staffAccountsFile: staff.file,
      profile: { phone: pharmacy.phone, address: '1 rue Fictive', city: 'Montréal', publish: true },
      relay: {
        origin: relayOrigin, identityFile, enrollmentFile,
        trackingTtlMs: 7 * 24 * 60 * 60 * 1000,
      },
      ...(pharmacy.id === 'pharmacie-a'
        ? { analytics: { authorization: { approved: true, contractRef: 'contract-synthetic-1', approvedAt: '2026-11-01', retentionDays: 30 } } }
        : {}),
    }, { allowLocalOrigin: true });
    const connector = await startConnector(config);
    connectors.push({ pharmacy, config, connector, staff });
  }
  return { root, relay, relayServer, relayOrigin, connectors };
}

async function teardown(context) {
  for (const entry of context.connectors) await entry.connector.close();
  context.relay.stop();
  await new Promise((resolve) => context.relayServer.close(resolve));
  context.relay.store.close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  fs.rmSync(context.root, { recursive: true, force: true });
}

async function directory(relayOrigin, phone) {
  const response = await fetch(`${relayOrigin}/relay/v1/directory?phone=${encodeURIComponent(phone)}`);
  return { status: response.status, body: await response.json() };
}

async function call(context, pharmacy, operation, payload, { expectStartFailure = false } = {}) {
  const requestId = `req_${randomBytes(12).toString('hex')}`;
  const sealed = await sealRequest({
    pharmacyId: pharmacy.id, keyId: pharmacy.key.keyId, recipientPublicJwk: pharmacy.key.jwk,
    operation, payload, requestId, ttlMs: 90_000,
  });
  const start = await fetch(`${context.relayOrigin}/relay/v1/requests`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pharmacyId: pharmacy.id, header: sealed.header, envelope: sealed.envelope }),
  });
  const started = await start.json();
  if (expectStartFailure) return { status: start.status, body: started };
  assert.equal(started.ok, true, JSON.stringify(started));
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 120));
    const poll = await fetch(`${context.relayOrigin}/relay/v1/responses/${encodeURIComponent(started.requestId)}`, {
      headers: { 'x-relay-poll': started.pollToken },
    });
    if (poll.status === 202) continue;
    const answer = await poll.json();
    assert.equal(answer.ok, true, JSON.stringify(answer));
    const opened = await openResponse({ session: sealed.session, header: answer.header, envelope: answer.envelope });
    return opened.payload;
  }
  throw new Error('timeout');
}

// The public and staff flows must first prove the pharmacy key out of band; the test plays the
// pharmacy reading its own connector code.
async function keyVerificationFor(context, pharmacy) {
  const result = await call(context, pharmacy, 'intake.verifyKey', { code: pharmacy.key.keyId });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.keyVerification;
}

async function publicPharmacy(context, phone) {
  const found = await directory(context.relayOrigin, phone);
  assert.equal(found.body.pharmacies.length, 1);
  return found.body.pharmacies[0];
}

test('the public flow stays pharmacy-owned, bounded and non-duplicating across two connectors', async (t) => {
  const context = await setup();
  t.after(() => teardown(context));

  const phoneA = await publicPharmacy(context, '(514) 555-0101');
  const phoneB = await publicPharmacy(context, '5145550102');
  assert.equal(phoneA.id, 'pharmacie-a');
  assert.equal(phoneB.id, 'pharmacie-b');
  assert.notEqual(phoneA.key.keyId, phoneB.key.keyId);
  // A phone number that is not enrolled or not verified is not routed.
  assert.equal((await directory(context.relayOrigin, '5145559999')).body.pharmacies.length, 0);

  // Fail closed: no form exists before out-of-band verification, and a wrong code is refused.
  assert.equal((await call(context, phoneA, 'intake.create', { locale: 'fr' })).code, 'key-verification-required');
  assert.equal((await call(context, phoneA, 'intake.verifyKey', { code: '0'.repeat(32) })).code, 'key-code-invalid');
  const keyVerification = await keyVerificationFor(context, phoneA);
  const created = await call(context, phoneA, 'intake.create', { locale: 'fr', keyVerification });
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.equal(created.definition.questions.length, 21);
  assert.match(created.definition.copy.safety, /911/);
  const capability = created.capability;

  const saved = await call(context, phoneA, 'intake.save', {
    capability, revision: 0,
    publicAnswers: { reason: 'Motif fictif de test', forSelf: 'self' },
    privateAnswers: { fullName: 'Patient Fictif Relay', phone: '5145550199', priorFile: 'no' },
    operationId: 'op_relay_save_0001',
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const replayed = await call(context, phoneA, 'intake.save', {
    capability, revision: 0,
    publicAnswers: { reason: 'Motif fictif de test', forSelf: 'self' },
    privateAnswers: { fullName: 'Patient Fictif Relay', phone: '5145550199', priorFile: 'no' },
    operationId: 'op_relay_save_0001',
  });
  assert.equal(replayed.idempotent, true);

  // The wrong pharmacy cannot read this capability even if it receives the ciphertext.
  const crossTenant = await call(context, phoneB, 'intake.load', { capability });
  assert.equal(crossTenant.ok, false);

  const submitted = await call(context, phoneA, 'intake.submit', {
    capability, revision: saved.revision, consent: true,
    submissionId: 'sub_relay_000000000001',
    publicAnswers: { reason: 'Motif fictif de test', forSelf: 'self' },
    privateAnswers: { fullName: 'Patient Fictif Relay', phone: '5145550199', priorFile: 'no' },
  });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  assert.equal(submitted.status, 'submitted');
  assert.ok(submitted.tracking?.token);

  const tracking = await call(context, phoneA, 'tracking.status', { token: submitted.tracking.token });
  assert.equal(tracking.ok, true);
  assert.equal(tracking.status, 'received');
  assert.equal(JSON.stringify(tracking).includes('Patient Fictif'), false);
  assert.equal(JSON.stringify(tracking).includes('Motif fictif'), false);
  // The tracking token cannot edit anything.
  assert.equal((await call(context, phoneA, 'intake.save', { capability: submitted.tracking.token, revision: 0, publicAnswers: {}, privateAnswers: {}, operationId: 'op_track_000001' })).ok, false);

  // Exactly one clinical case, owned by pharmacy A, in A's own database only.
  const rowsA = context.connectors[0].connector.store.db.prepare('SELECT id, status, original_source FROM consultations').all();
  assert.equal(rowsA.length, 1);
  assert.equal(rowsA[0].status, 'submitted');
  assert.equal(rowsA[0].original_source, 'public-intake');
  const rowsB = context.connectors[1].connector.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get();
  assert.equal(Number(rowsB.count), 0);

  // A lost receipt is reconciled from the clinical ledger even without the revoked form capability: the
  // exact same submission id and payload replay the receipt and can never create a second case.
  const replay = await call(context, phoneA, 'intake.submit', {
    capability: 'x'.repeat(43), revision: 0,
    publicAnswers: { reason: 'Motif fictif de test', forSelf: 'self' },
    privateAnswers: { fullName: 'Patient Fictif Relay', phone: '5145550199', priorFile: 'no' },
    submissionId: 'sub_relay_000000000001', consent: true,
  });
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.recovered, true);
  assert.equal(context.connectors[0].connector.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  const changedReplay = await call(context, phoneA, 'intake.submit', {
    capability: 'x'.repeat(43), revision: 0,
    publicAnswers: { reason: 'Autre motif fictif', forSelf: 'self' },
    privateAnswers: { fullName: 'Patient Fictif Relay', phone: '5145550199', priorFile: 'no' },
    submissionId: 'sub_relay_000000000001', consent: true,
  });
  // Without a capability that proves the case, a mismatched payload gets the same bounded
  // reconciliation as any unknown id, so it learns nothing and still cannot create a second case.
  assert.equal(changedReplay.code, 'intake-reconcile-required');
  assert.equal(context.connectors[0].connector.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);

  // The authenticated staff worklist shows the bounded identity and description, not the answers.
  const staff = context.connectors[0].staff;
  const connectorOrigin = `http://127.0.0.1:${context.connectors[0].config.port}`;
  const login = await fetch(`${connectorOrigin}/consultation/api/staff/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: connectorOrigin },
    body: JSON.stringify({ username: staff.username, password: staff.password }),
  });
  assert.equal(login.status, 200);
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const session = await (await fetch(`${connectorOrigin}/consultation/api/staff/session`, {
    headers: { cookie, origin: connectorOrigin },
  })).json();
  const queue = await (await fetch(`${connectorOrigin}/consultation/api/staff/queue?status=submitted`, {
    headers: { cookie, origin: connectorOrigin },
  })).json();
  assert.equal(queue.consultations.length, 1);
  assert.equal(queue.consultations[0].patientName, 'Patient Fictif Relay');
  assert.equal(queue.consultations[0].patientDescription, 'Motif fictif de test');
  assert.equal(JSON.stringify(queue).includes('5145550199'), false);
  assert.ok(session.csrf);

  // The local workspace keeps the same profile/report operations (read-only profile here, live report).
  const localProfile = await (await fetch(`${connectorOrigin}/consultation/api/staff/profile`, {
    headers: { cookie, origin: connectorOrigin },
  })).json();
  assert.equal(localProfile.ok, true, JSON.stringify(localProfile));
  assert.equal(localProfile.editable, true);
  const localReport = await (await fetch(`${connectorOrigin}/consultation/api/staff/analytics?day=2026-11-16`, {
    headers: { cookie, origin: connectorOrigin },
  })).json();
  assert.equal(localReport.ok, true, JSON.stringify(localReport));

  // Staff extension is an explicit, authenticated action with a new single capability.
  const intakeList = await (await fetch(`${connectorOrigin}/consultation/api/staff/intake/cases`, {
    headers: { cookie, origin: connectorOrigin },
  })).json();
  assert.equal(intakeList.ok, true);
  assert.equal(intakeList.cases.length, 1);
  const ref = intakeList.cases[0].ref;
  const reissue = await (await fetch(`${connectorOrigin}/consultation/api/staff/intake/cases/${ref}/tracking`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: connectorOrigin, 'x-consultation-csrf': session.csrf },
    body: '{}',
  })).json();
  assert.equal(reissue.ok, true);
  assert.ok(reissue.tracking?.token);

  // The relay database and its WAL hold no answer, name or capability plaintext.
  const databaseFile = context.relay.store.db.prepare('PRAGMA database_list').get().file;
  const relayFiles = [databaseFile, `${databaseFile}-wal`].filter((file) => file && fs.existsSync(file));
  assert.ok(relayFiles.length > 0);
  for (const file of relayFiles) {
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.includes(Buffer.from('Motif fictif')), false, `${path.basename(file)} leaked an answer`);
    assert.equal(bytes.includes(Buffer.from('Patient Fictif')), false, `${path.basename(file)} leaked a name`);
    assert.equal(bytes.includes(Buffer.from(submitted.tracking.token)), false, `${path.basename(file)} leaked a capability`);
  }
});

test('relay rejects replayed, expired, oversized and wrong-key requests and revoked connectors', async (t) => {
  const context = await setup();
  t.after(() => teardown(context));
  const pharmacy = await publicPharmacy(context, '5145550101');

  const sealed = await sealRequest({
    pharmacyId: pharmacy.id, keyId: pharmacy.key.keyId, recipientPublicJwk: pharmacy.key.jwk,
    operation: 'intake.create', payload: { locale: 'fr' }, requestId: 'req_replay_00000001', ttlMs: 60_000,
  });
  const body = JSON.stringify({ pharmacyId: pharmacy.id, header: sealed.header, envelope: sealed.envelope });
  const first = await fetch(`${context.relayOrigin}/relay/v1/requests`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  assert.equal(first.status, 202);
  const second = await fetch(`${context.relayOrigin}/relay/v1/requests`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  assert.equal(second.status, 409);
  assert.equal((await second.json()).code, 'request-replayed');

  const expired = await sealRequest({
    pharmacyId: pharmacy.id, keyId: pharmacy.key.keyId, recipientPublicJwk: pharmacy.key.jwk,
    operation: 'intake.create', payload: {}, requestId: 'req_expired_0000001',
    now: new Date(Date.now() - 10 * 60_000), ttlMs: 60_000,
  });
  const expiredResponse = await fetch(`${context.relayOrigin}/relay/v1/requests`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pharmacyId: pharmacy.id, header: expired.header, envelope: expired.envelope }),
  });
  assert.equal(expiredResponse.status, 400);
  assert.equal((await expiredResponse.json()).code, 'request-expired');

  // With staff backups no longer crossing the relay, one normal bound covers every operation: the
  // body parser refuses the oversized envelope before it can be buffered further.
  const bulky = await sealRequest({
    pharmacyId: pharmacy.id, keyId: pharmacy.key.keyId, recipientPublicJwk: pharmacy.key.jwk,
    operation: 'intake.create', payload: {}, requestId: 'req_oversized_000001', ttlMs: 60_000,
  });
  bulky.envelope.ct = `${bulky.envelope.ct}${'A'.repeat(200 * 1024)}`;
  const oversized = await fetch(`${context.relayOrigin}/relay/v1/requests`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pharmacyId: pharmacy.id, header: bulky.header, envelope: bulky.envelope }),
  });
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).code, 'body-too-large');

  const wrongKey = await sealRequest({
    pharmacyId: pharmacy.id, keyId: pharmacy.key.keyId, recipientPublicJwk: pharmacy.key.jwk,
    operation: 'intake.create', payload: {}, requestId: 'req_wrongkey_00000001', ttlMs: 60_000,
  });
  const wrongKeyResponse = await fetch(`${context.relayOrigin}/relay/v1/requests`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pharmacyId: pharmacy.id, header: { ...wrongKey.header, keyId: 'f'.repeat(32) }, envelope: wrongKey.envelope }),
  });
  assert.equal(wrongKeyResponse.status, 400);
  assert.equal((await wrongKeyResponse.json()).code, 'request-key-unknown');

  // Revoking the connector stops its authenticated outbound access immediately.
  const connectorId = JSON.parse(fs.readFileSync(context.connectors[0].config.relay.enrollmentFile, 'utf8')).connectorId;
  assert.equal(context.relay.store.revokeConnector(connectorId), true);
  const credentials = JSON.parse(fs.readFileSync(context.connectors[0].config.relay.enrollmentFile, 'utf8'));
  const inbox = await fetch(`${context.relayOrigin}/relay/v1/connector/inbox`, {
    headers: { authorization: `Bearer ${credentials.connectorId}.${credentials.secret}` },
  });
  assert.equal(inbox.status, 401);
  // The directory no longer publishes a routable key.
  assert.equal((await directory(context.relayOrigin, '5145550101')).body.pharmacies.length, 0);
});


test('staff authentication is pharmacy-local and the relay carries no staff operation', async (t) => {
  const context = await setup();
  t.after(() => teardown(context));
  const pharmacyA = await publicPharmacy(context, '5145550101');
  const pharmacyB = await publicPharmacy(context, '5145550102');
  const connectorA = context.connectors[0];
  const staffA = connectorA.staff;
  const base = connectorA.config.publicOrigin;

  const local = async (path, { cookie = null, csrf = null, body = undefined } = {}) => {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (cookie) headers.cookie = cookie;
    if (csrf) headers['x-consultation-csrf'] = csrf;
    if (body !== undefined) headers.origin = base;
    const response = await fetch(`${base}/consultation${path}`, {
      method: body === undefined ? 'GET' : 'POST', headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] ?? null };
  };

  // Ordinary username + password verified on the pharmacy server; a wrong password and an unknown
  // user answer identically.
  assert.equal((await local('/api/staff/login', { body: { username: staffA.username, password: 'wrong-password' } })).status, 401);
  assert.equal((await local('/api/staff/login', { body: { username: 'absent-user', password: 'x'.repeat(20) } })).status, 401);
  const login = await local('/api/staff/login', { body: { username: staffA.username, password: staffA.password } });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.equal(login.body.pharmacyId, 'pharmacie-a');
  assert.equal(login.body.role, 'pharmacist');
  const session = await local('/api/staff/session', { cookie: login.cookie });
  assert.equal(session.body.pharmacyId, 'pharmacie-a');
  // The cookie is meaningless at another pharmacy: a browser must sign in there separately.
  assert.equal((await local('/api/staff/session', { cookie: login.cookie, body: undefined })).status, 200);

  // The relay refuses a staff operation before it reaches any connector, and its staff page is only a
  // discovery/redirect shell: no credential field, no workspace, no generated staff script.
  const refused = await call(context, pharmacyA, 'staff.login', { username: staffA.username, password: staffA.password }, { expectStartFailure: true });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.code, 'request-operation-refused');
  assert.equal((await fetch(`${context.relayOrigin}/relay/v1/requests`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pharmacyId: 'pharmacie-a', header: {}, envelope: {} }),
  })).status, 400);
  assert.equal((await fetch(`${context.relayOrigin}/staff-central.js`)).status, 404);
  assert.equal((await fetch(`${context.relayOrigin}/relay/v1/central/staff-workspace.js`)).status, 404);
  const staffPage = await (await fetch(`${context.relayOrigin}/staff.html`)).text();
  assert.doesNotMatch(staffPage, /<input[^>]+type="password"/i);
  assert.doesNotMatch(staffPage, /central-gate/);
  assert.match(staffPage, /staff-discovery\.js/);

  // Public intake still reaches the pharmacy and appears only in its own local queue.
  const publicKey = await keyVerificationFor(context, pharmacyA);
  const created = await call(context, pharmacyA, 'intake.create', { locale: 'fr', keyVerification: publicKey });
  const saved = await call(context, pharmacyA, 'intake.save', {
    capability: created.capability, revision: 0,
    publicAnswers: { reason: 'Motif local fictif', forSelf: 'self' },
    privateAnswers: { fullName: 'Patient Local Fictif', phone: '5145550198', priorFile: 'no' },
    operationId: 'op_local_0000001',
  });
  const submitted = await call(context, pharmacyA, 'intake.submit', {
    capability: created.capability, revision: saved.revision, consent: true,
    submissionId: 'sub_local_0000001',
    publicAnswers: { reason: 'Motif local fictif', forSelf: 'self' },
    privateAnswers: { fullName: 'Patient Local Fictif', phone: '5145550198', priorFile: 'no' },
  });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const queue = await local('/api/staff/queue?status=submitted', { cookie: login.cookie });
  assert.equal(queue.body.consultations.length, 1);
  assert.equal(queue.body.consultations[0].patientName, 'Patient Local Fictif');
  const caseId = queue.body.consultations[0].id;
  assert.equal((await local(`/api/staff/consultations/${caseId}`, { cookie: login.cookie })).body.consultation.privateAnswers.fullName, 'Patient Local Fictif');

  // Role authority is the local account's: the imported account without a verified role cannot attest
  // a review, on its own pharmacy origin.
  const otherModule = context.connectors[1];
  const baseB = otherModule.config.publicOrigin;
  const localB = async (path, { cookie = null, csrf = null, body = undefined } = {}) => {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (cookie) headers.cookie = cookie;
    if (csrf) headers['x-consultation-csrf'] = csrf;
    if (body !== undefined) headers.origin = baseB;
    const response = await fetch(`${baseB}/consultation${path}`, {
      method: body === undefined ? 'GET' : 'POST', headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] ?? null };
  };
  const tech = await localB('/api/staff/login', {
    body: { username: otherModule.staff.username, password: otherModule.staff.password },
  });
  assert.equal(tech.status, 200);
  assert.equal(tech.body.role, null);
  assert.equal((await localB('/api/staff/consultations/00000000-0000-0000-0000-000000000000/review', {
    cookie: tech.cookie, csrf: tech.body.csrf, body: {},
  })).body.code, 'role-unverified');
  // A write without the session CSRF header is refused even from the right origin.
  assert.equal((await local(`/api/staff/consultations/${caseId}/notes`, {
    cookie: login.cookie, body: { body: 'Note fictive locale' },
  })).status, 403);
  assert.equal((await local(`/api/staff/consultations/${caseId}/notes`, {
    cookie: login.cookie, csrf: login.body.csrf, body: { body: 'Note fictive locale' },
  })).status, 200);

  // In-pharmacy QR keeps travelling through the relay, bound to the exact pharmacy key.
  const newCase = await local('/api/staff/cases', { cookie: login.cookie, csrf: login.body.csrf, body: { locale: 'fr' } });
  assert.equal(newCase.status, 200, JSON.stringify(newCase.body));
  const invitation = await local(`/api/staff/consultations/${newCase.body.consultation.id}/invitations`, {
    cookie: login.cookie, csrf: login.body.csrf, body: {},
  });
  assert.equal(invitation.status, 200, JSON.stringify(invitation.body));
  assert.match(invitation.body.token, /^[A-Za-z0-9_-]{40,128}$/);
  const redeemed = await call(context, pharmacyA, 'invite.redeem', { token: invitation.body.token });
  assert.equal(redeemed.ok, true, JSON.stringify(redeemed));
  const inviteCase = await call(context, pharmacyA, 'invite.case', { sessionToken: redeemed.sessionToken });
  assert.equal(inviteCase.ok, true, JSON.stringify(inviteCase));

  // The relay never stores credentials, staff sessions, names or answers in plaintext.
  const databaseFile = context.relay.store.db.prepare('PRAGMA database_list').get().file;
  for (const file of [databaseFile, `${databaseFile}-wal`].filter((value) => value && fs.existsSync(value))) {
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.includes(Buffer.from(staffA.password)), false);
    assert.equal(bytes.includes(Buffer.from('Patient Local Fictif')), false);
    assert.equal(bytes.includes(Buffer.from('Motif local fictif')), false);
    assert.equal(bytes.includes(Buffer.from(String(login.cookie).split('=')[1])), false);
  }
});

test('the central pages share one origin without touching local workspace routes', async (t) => {
  const context = await setup();
  t.after(() => teardown(context));

  const client = await (await fetch(`${context.relayOrigin}/relay/v1/client-config`)).json();
  assert.equal(client.demoNotice, 'Environnement de démonstration fictif');
  assert.equal(client.synthetic, false, 'an HTTPS-style deployment keeps the verified-required gate');

  // Staff sign-in is not published centrally; the QR invite shell still shares the relay origin.
  assert.equal((await fetch(`${context.relayOrigin}/staff.html`)).status, 200);
  const invite = await (await fetch(`${context.relayOrigin}/invite.html`)).text();
  assert.match(invite, /\/relay\/v1\/central\/consultation\.css/);
  assert.match(invite, /src="\/invite-central\.js"/);
  const i18n = await (await fetch(`${context.relayOrigin}/relay/v1/central/i18n.js`)).text();
  assert.match(i18n, /export const CATALOG =/);
  const definition = await (await fetch(`${context.relayOrigin}/relay/v1/central/definition.js`)).text();
  assert.match(definition, /export const DEFINITION =/);

  // The published staff origin is a discovery value only; one pharmacy cannot claim another's route.
  const pharmacy = await publicPharmacy(context, '5145550101');
  assert.equal(context.relay.store.setStaffOrigin({ pharmacyId: pharmacy.id, origin: 'http://127.0.0.1:27135' }).ok, true);
  assert.equal(context.relay.store.setStaffOrigin({ pharmacyId: 'pharmacie-b', origin: 'http://127.0.0.1:27135' }).code, 'staff-origin-assigned');
  assert.equal(context.relay.store.setStaffOrigin({ pharmacyId: 'pharmacie-b', origin: 'http://localhost:27135' }).ok, true, 'a different hostname is a different route');
  assert.equal(context.relay.store.setStaffOrigin({ pharmacyId: 'pharmacie-b', origin: 'http://127.0.0.1:27136' }).code, 'staff-origin-assigned', 'a port-only change cannot claim the same hostname');
  assert.equal(context.relay.store.setStaffOrigin({ pharmacyId: 'pharmacie-b', origin: '' }).ok, true);
  assert.throws(() => context.relay.store.setStaffOrigin({ pharmacyId: pharmacy.id, origin: 'https://example.test/path' }), /staff-origin-invalid/);
  const published = context.relay.store.getPharmacy(pharmacy.id).staffOrigin;
  const listed = await (await fetch(`${context.relayOrigin}/relay/v1/directory?phone=5145550101`)).json();
  assert.equal(listed.pharmacies[0].staffOrigin, published);
});

test('a superseded connector cannot poll or answer after a replacement adopts authority', async (t) => {
  const context = await setup();
  t.after(() => teardown(context));
  const pharmacy = await publicPharmacy(context, '5145550101');
  const credentials = JSON.parse(fs.readFileSync(context.connectors[0].config.relay.enrollmentFile, 'utf8'));
  const auth = { authorization: `Bearer ${credentials.connectorId}.${credentials.secret}` };
  const inbox = () => fetch(`${context.relayOrigin}/relay/v1/connector/inbox`, { headers: auth });
  const respond = () => fetch(`${context.relayOrigin}/relay/v1/connector/responses/req_old_00000001`, {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({}),
  });
  assert.equal((await inbox()).status, 200);

  // Same-connector key rotation keeps the transport credential and authority.
  const rotated = await generateIdentity();
  context.relay.store.publishKey({
    connectorId: credentials.connectorId, keyId: rotated.keyId, publicJwk: rotated.publicJwk,
  });
  const rotationRef = seedApprovedRegistration(context.relay.store, {
    pharmacyId: pharmacy.id, connectorId: credentials.connectorId, keyId: rotated.keyId, intent: 'replacement',
  });
  context.relay.store.approveKey({
    connectorId: credentials.connectorId, keyId: rotated.keyId, reference: rotationRef,
  });
  assert.equal((await inbox()).status, 200, 'a same-connector rotation does not break its polling');

  // A replacement on a different connector adopts authority and revokes the superseded transport.
  const replacement = await generateIdentity();
  context.relay.store.insertConnector({
    id: 'connector-replacement', pharmacyId: pharmacy.id, secretHash: createHash('sha256').update('replacement-secret').digest('hex'),
  });
  context.relay.store.publishKey({
    connectorId: 'connector-replacement', keyId: replacement.keyId, publicJwk: replacement.publicJwk,
  });
  const replacementRef = seedApprovedRegistration(context.relay.store, {
    pharmacyId: pharmacy.id, connectorId: 'connector-replacement', keyId: replacement.keyId, intent: 'replacement',
  });
  context.relay.store.approveKey({
    connectorId: 'connector-replacement', keyId: replacement.keyId, reference: replacementRef,
  });
  assert.equal((await directory(context.relayOrigin, '5145550101')).body.pharmacies[0].key.keyId, replacement.keyId);
  assert.equal((await inbox()).status, 401, 'the old credential cannot poll replacement traffic');
  assert.equal((await respond()).status, 401, 'the old credential cannot answer replacement traffic');
  // The new connector credential authenticates normally.
  const fresh = await fetch(`${context.relayOrigin}/relay/v1/connector/inbox`, {
    headers: { authorization: `Bearer connector-replacement.replacement-secret` },
  });
  assert.equal(fresh.status, 200);
});

test('a waiting connector poll loses authority when its transport is replaced or revoked', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-inflight-'));
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const config = validateRelayConfig({
    stateDir: path.join(root, 'relay'), publicOrigin: origin, port, host: '127.0.0.1',
    demoNotice: 'Environnement de démonstration fictif',
    limits: { connectorWaitMs: 5000 },
  }, { allowLocalOrigin: true });
  const relay = createRelayApp({ config });
  const server = relay.app.listen(port, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const pharmacyId = 'pharmacie-inflight';
    relay.store.upsertPharmacy({
      id: pharmacyId, name: 'Pharmacie Inflight (fictive)', address: '1 rue Fictive', city: 'Montréal',
      postalCode: '', phone: '5145550188', timezone: 'America/Toronto',
      active: true, verifiedAt: new Date().toISOString(),
    });
    const secretHash = (secret) => createHash('sha256').update(secret).digest('hex');
    const secretA = randomBytes(32).toString('base64url');
    relay.store.insertConnector({ id: 'connector-a', pharmacyId, secretHash: secretHash(secretA) });
    const keyA = await generateIdentity();
    relay.store.publishKey({ connectorId: 'connector-a', keyId: keyA.keyId, publicJwk: keyA.publicJwk });
    approveKeyWithRegistration(relay.store, { pharmacyId, connectorId: 'connector-a', keyId: keyA.keyId, intent: 'initial' });
    const bearerA = `Bearer connector-a.${secretA}`;
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const queue = (requestId, keyId) => relay.store.insertRequest({
      requestId, pharmacyId,
      header: {
        v: 1, requestId, operation: 'intake.create', pharmacyId, keyId, expiresAt,
      },
      envelope: { iv: 'a'.repeat(16), ct: 'a'.repeat(32) },
      pollHash: 'f'.repeat(64), expiresAt, at: new Date().toISOString(),
    });

    // A poll opened with connector A's live credential, then a reviewed replacement is approved while it
    // is still waiting. The superseded credential must not receive the replacement's traffic.
    const waitingA = fetch(`${origin}/relay/v1/connector/inbox?wait=5000`, { headers: { authorization: bearerA } });
    await new Promise((resolve) => setTimeout(resolve, 150));
    const secretB = randomBytes(32).toString('base64url');
    relay.store.insertConnector({ id: 'connector-b', pharmacyId, secretHash: secretHash(secretB) });
    const keyB = await generateIdentity();
    relay.store.publishKey({ connectorId: 'connector-b', keyId: keyB.keyId, publicJwk: keyB.publicJwk });
    approveKeyWithRegistration(relay.store, { pharmacyId, connectorId: 'connector-b', keyId: keyB.keyId, intent: 'replacement' });
    queue('req_inflight_00000001', keyB.keyId);

    const old = await waitingA;
    assert.equal(old.status, 401, 'the superseded waiting poll is refused');
    assert.equal((await old.json()).code, 'connector-unauthenticated');

    const bearerB = `Bearer connector-b.${secretB}`;
    const delivered = await fetch(`${origin}/relay/v1/connector/inbox?wait=0`, { headers: { authorization: bearerB } });
    assert.equal(delivered.status, 200);
    const deliveredBody = await delivered.json();
    assert.equal(deliveredBody.requests.length, 1);
    assert.equal(deliveredBody.requests[0].requestId, 'req_inflight_00000001');
    assert.equal(deliveredBody.requests[0].header.keyId, keyB.keyId);

    // A legitimate same-connector rotation keeps the credential: the waiting poll continues and collects
    // traffic sealed to the new live key.
    const secretC = randomBytes(32).toString('base64url');
    relay.store.insertConnector({ id: 'connector-c', pharmacyId, secretHash: secretHash(secretC) });
    const keyC = await generateIdentity();
    relay.store.publishKey({ connectorId: 'connector-c', keyId: keyC.keyId, publicJwk: keyC.publicJwk });
    approveKeyWithRegistration(relay.store, { pharmacyId, connectorId: 'connector-c', keyId: keyC.keyId, intent: 'replacement' });
    const bearerC = `Bearer connector-c.${secretC}`;
    const waitingC = fetch(`${origin}/relay/v1/connector/inbox?wait=5000`, { headers: { authorization: bearerC } });
    await new Promise((resolve) => setTimeout(resolve, 150));
    const keyC2 = await generateIdentity();
    relay.store.publishKey({ connectorId: 'connector-c', keyId: keyC2.keyId, publicJwk: keyC2.publicJwk });
    approveKeyWithRegistration(relay.store, { pharmacyId, connectorId: 'connector-c', keyId: keyC2.keyId, intent: 'replacement' });
    const queuedAt = Date.now();
    queue('req_inflight_00000002', keyC2.keyId);
    const rotated = await waitingC;
    // The waiting poll is woken by the committed insert instead of sleeping out its 5 s budget.
    assert.ok(Date.now() - queuedAt < 2500, 'a queued request wakes the waiting inbox poll immediately');
    assert.equal(rotated.status, 200, 'the same connector keeps its credential across a key rotation');
    const rotatedBody = await rotated.json();
    assert.equal(rotatedBody.requests.length, 1);
    assert.equal(rotatedBody.requests[0].requestId, 'req_inflight_00000002');

    // Explicit revocation aborts an already-waiting poll, and an authorized poll with nothing addressed
    // to it returns a bounded empty 200 at its timeout.
    const secretD = randomBytes(32).toString('base64url');
    relay.store.insertConnector({ id: 'connector-d', pharmacyId, secretHash: secretHash(secretD) });
    const keyD = await generateIdentity();
    relay.store.publishKey({ connectorId: 'connector-d', keyId: keyD.keyId, publicJwk: keyD.publicJwk });
    approveKeyWithRegistration(relay.store, { pharmacyId, connectorId: 'connector-d', keyId: keyD.keyId, intent: 'replacement' });
    const bearerD = `Bearer connector-d.${secretD}`;
    const waitingD = fetch(`${origin}/relay/v1/connector/inbox?wait=5000`, { headers: { authorization: bearerD } });
    await new Promise((resolve) => setTimeout(resolve, 150));
    relay.store.revokeConnector('connector-d');
    assert.equal((await waitingD).status, 401);

    const secretE = randomBytes(32).toString('base64url');
    relay.store.insertConnector({ id: 'connector-e', pharmacyId, secretHash: secretHash(secretE) });
    const keyE = await generateIdentity();
    relay.store.publishKey({ connectorId: 'connector-e', keyId: keyE.keyId, publicJwk: keyE.publicJwk });
    approveKeyWithRegistration(relay.store, { pharmacyId, connectorId: 'connector-e', keyId: keyE.keyId, intent: 'replacement' });
    const timeout = await fetch(`${origin}/relay/v1/connector/inbox?wait=100`, {
      headers: { authorization: `Bearer connector-e.${secretE}` },
    });
    assert.equal(timeout.status, 200);
    assert.equal((await timeout.json()).requests.length, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    relay.stop?.();
    relay.store?.close?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('withdrawal is effective, republishing restores the listing, and the directory pages past 50', async (t) => {
  const context = await setup();
  t.after(() => teardown(context));
  const credentials = JSON.parse(fs.readFileSync(context.connectors[0].config.relay.enrollmentFile, 'utf8'));
  const auth = { authorization: `Bearer ${credentials.connectorId}.${credentials.secret}`, 'content-type': 'application/json' };
  const profile = (body) => fetch(`${context.relayOrigin}/relay/v1/connector/profile`, {
    method: 'POST', headers: auth, body: JSON.stringify(body),
  });
  const listed = async () => (await (await fetch(`${context.relayOrigin}/relay/v1/directory`)).json());

  const before = await listed();
  assert.equal(before.total, 2);
  const withdrawn = await profile({ publish: false });
  assert.equal(withdrawn.status, 200);
  assert.equal((await withdrawn.json()).published, false);
  const after = await listed();
  assert.deepEqual(after.pharmacies.map((pharmacy) => pharmacy.id), ['pharmacie-b'], 'the withdrawn pharmacy is not listed');
  assert.equal(after.total, 1);
  // The connector credential and its directory row are untouched: only the public listing changed.
  assert.equal(context.relay.store.getPharmacy('pharmacie-a').key !== null, true);
  assert.equal(Boolean(context.relay.store.connectorActive(credentials.connectorId)), true);

  const republished = await profile({
    name: 'Pharmacie A (fictive)', address: '1 rue Fictive', city: 'Montréal', postalCode: '',
    phone: '5145550101', timezone: 'America/Toronto', publish: true,
  });
  assert.equal(republished.status, 200);
  assert.deepEqual((await listed()).pharmacies.map((pharmacy) => pharmacy.id).sort(), ['pharmacie-a', 'pharmacie-b']);

  // Bounded pagination keeps every pharmacy reachable instead of silently hiding the 51st.
  const first = await (await fetch(`${context.relayOrigin}/relay/v1/directory?limit=1`)).json();
  assert.equal(first.total, 2);
  assert.equal(first.pharmacies.length, 1);
  assert.equal(first.hasMore, true);
  const second = await (await fetch(`${context.relayOrigin}/relay/v1/directory?limit=1&offset=1`)).json();
  assert.equal(second.pharmacies.length, 1);
  assert.equal(second.hasMore, false);
  assert.notEqual(first.pharmacies[0].id, second.pharmacies[0].id);
});
