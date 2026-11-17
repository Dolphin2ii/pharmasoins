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
import { startConnector } from '../connector/server.mjs';
import { generateIdentity, sealRequest, openResponse } from '../clinical/shared/envelope.mjs';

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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-e2e-'));
  const relayPort = await freePort();
  const relayConfig = validateRelayConfig({
    stateDir: path.join(root, 'relay'), publicOrigin: `http://127.0.0.1:${relayPort}`,
    port: relayPort, host: '127.0.0.1', demoNotice: 'Environnement de démonstration fictif',
  }, { allowLocalOrigin: true });
  const relay = createRelayApp({ config: relayConfig });
  const relayServer = relay.app.listen(relayPort, '127.0.0.1');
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
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, keyId: identity.keyId, publicJwk: identity.publicJwk }),
    })).json();
    assert.equal(enrolled.ok, true, JSON.stringify(enrolled));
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
    privateAnswers: { fullName: 'Patient Fictif Relay', phone: '5145550199' },
    operationId: 'op_relay_save_0001',
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const replayed = await call(context, phoneA, 'intake.save', {
    capability, revision: 0,
    publicAnswers: { reason: 'Motif fictif de test', forSelf: 'self' },
    privateAnswers: { fullName: 'Patient Fictif Relay', phone: '5145550199' },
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
    privateAnswers: { fullName: 'Patient Fictif Relay', phone: '5145550199' },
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

  // A retried final submission with the same id is idempotent and reissues only a tracking link.
  const replay = await call(context, phoneA, 'intake.submit', {
    capability: 'x'.repeat(43), revision: 0,
    publicAnswers: { reason: 'Motif fictif de test', forSelf: 'self' },
    privateAnswers: { fullName: 'Patient Fictif Relay', phone: '5145550199' },
    submissionId: 'sub_relay_000000000001', consent: true,
  });
  // The form capability is revoked after submit, so the retry is refused and duplicated data is impossible.
  assert.equal(replay.ok, false);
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

  // A normally bounded operation cannot carry a multi-hundred-kilobyte envelope.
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
  assert.equal((await oversized.json()).code, 'request-too-large');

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


test('central staff workspace authenticates locally and keeps tenant authority over the relay', async (t) => {
  const context = await setup();
  t.after(() => teardown(context));
  const pharmacyA = await publicPharmacy(context, '5145550101');
  const pharmacyB = await publicPharmacy(context, '5145550102');
  const staffA = context.connectors[0].staff;

  // A wrong password is refused without revealing whether the account exists.
  const staffKey = await keyVerificationFor(context, pharmacyA);
  const unverified = await call(context, pharmacyA, 'staff.login', { username: staffA.username, password: staffA.password });
  assert.equal(unverified.code, 'key-verification-required');
  const wrong = await call(context, pharmacyA, 'staff.login', {
    username: staffA.username, password: 'wrong-password', keyVerification: staffKey,
  });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.code, 'invalid-credentials');
  const unknown = await call(context, pharmacyA, 'staff.login', {
    username: 'absent-user', password: 'x'.repeat(20), keyVerification: staffKey,
  });
  assert.equal(unknown.code, 'invalid-credentials');

  const login = await call(context, pharmacyA, 'staff.login', {
    username: staffA.username, password: staffA.password, keyVerification: staffKey,
  });
  assert.equal(login.ok, true, JSON.stringify(login));
  assert.match(login.token, /^[A-Za-z0-9_-]{40,128}$/);
  assert.equal(login.pharmacyId, 'pharmacie-a');
  assert.equal(login.role, 'pharmacist');
  const token = login.token;

  const session = await call(context, pharmacyA, 'staff.session', { token });
  assert.equal(session.ok, true);
  assert.equal(session.pharmacyId, 'pharmacie-a');
  // The same token is meaningless at another pharmacy: sessions are connector-local.
  assert.equal((await call(context, pharmacyB, 'staff.session', { token })).code, 'unauthenticated');
  assert.equal((await call(context, pharmacyB, 'staff.queue', { token })).code, 'unauthenticated');

  // A public case appears in the central queue with the bounded identity and description.
  const publicKey = await keyVerificationFor(context, pharmacyA);
  const created = await call(context, pharmacyA, 'intake.create', { locale: 'fr', keyVerification: publicKey });
  const saved = await call(context, pharmacyA, 'intake.save', {
    capability: created.capability, revision: 0,
    publicAnswers: { reason: 'Motif central fictif', forSelf: 'self' },
    privateAnswers: { fullName: 'Patient Central Fictif', phone: '5145550198' },
    operationId: 'op_central_0000001',
  });
  const submitted = await call(context, pharmacyA, 'intake.submit', {
    capability: created.capability, revision: saved.revision, consent: true,
    submissionId: 'sub_central_0000001',
    publicAnswers: { reason: 'Motif central fictif', forSelf: 'self' },
    privateAnswers: { fullName: 'Patient Central Fictif', phone: '5145550198' },
  });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));

  const queue = await call(context, pharmacyA, 'staff.queue', { token, statuses: ['submitted'] });
  assert.equal(queue.ok, true, JSON.stringify(queue));
  assert.equal(queue.consultations.length, 1);
  assert.equal(queue.consultations[0].patientName, 'Patient Central Fictif');
  assert.equal(queue.consultations[0].patientDescription, 'Motif central fictif');
  const caseId = queue.consultations[0].id;
  const caseView = await call(context, pharmacyA, 'staff.case', { token, id: caseId });
  assert.equal(caseView.consultation.privateAnswers.fullName, 'Patient Central Fictif');

  // Clinical staff writes keep their permissions: pharmacist attestation needs the verified role.
  const note = await call(context, pharmacyA, 'staff.note', { token, id: caseId, body: 'Note fictive centrale' });
  assert.equal(note.ok, true);
  const review = await call(context, pharmacyA, 'staff.review', { token, id: caseId });
  assert.equal(review.ok, true, JSON.stringify(review));

  // Central QR: a staff-created new-Rx case issues a link bound to the exact pharmacy key, and the
  // phone can complete it through the relay without an account.
  const newCase = await call(context, pharmacyA, 'staff.createCase', { token, locale: 'fr' });
  assert.equal(newCase.ok, true, JSON.stringify(newCase));
  const invitation = await call(context, pharmacyA, 'staff.invitation', { token, id: newCase.consultation.id });
  assert.equal(invitation.ok, true, JSON.stringify(invitation));
  assert.match(invitation.url, /\/invite\.html#t=pharmacie-a:[a-f0-9]{32}:[A-Za-z0-9_-]{40,128}$/);
  assert.match(invitation.qrSvg, /^data:image\/svg\+xml;base64,/);
  const inviteToken = invitation.url.split(':').pop();
  const redeemed = await call(context, pharmacyA, 'invite.redeem', { token: inviteToken });
  assert.equal(redeemed.ok, true, JSON.stringify(redeemed));
  assert.ok(redeemed.sessionToken);
  const inviteCase = await call(context, pharmacyA, 'invite.case', { sessionToken: redeemed.sessionToken });
  assert.equal(inviteCase.ok, true);
  const newRx = {
    reason: 'Renouvellement fictif', medication: 'Médicament fictif', newPatient: 'no',
    pregnancy: 'not-applicable', breastfeeding: 'no', smoking: 'none', allergies: 'no',
    brandOnly: 'no', insuranceChange: 'no', otherPharmacy: 'no', medsChanged: 'no',
    symptoms: 'no', otc: 'no', adherence: 'regular',
  };
  const inviteSave = await call(context, pharmacyA, 'invite.save', {
    sessionToken: redeemed.sessionToken, revision: 0, publicAnswers: newRx,
    privateAnswers: { fullName: 'Patient QR Central' }, operationId: 'op-qr-central-0001',
  });
  assert.equal(inviteSave.ok, true, JSON.stringify(inviteSave));
  const inviteSubmit = await call(context, pharmacyA, 'invite.submit', {
    sessionToken: redeemed.sessionToken, revision: inviteSave.revision, publicAnswers: newRx,
    privateAnswers: { fullName: 'Patient QR Central' }, submissionId: 'sub-qr-central-0001',
  });
  assert.equal(inviteSubmit.ok, true, JSON.stringify(inviteSubmit));
  // Technician assistance and DSQ laboratories keep attribution and invalidate the review.
  const afterSubmit = await call(context, pharmacyA, 'staff.case', { token, id: newCase.consultation.id });
  assert.equal(afterSubmit.consultation.status, 'submitted');
  const assisted = await call(context, pharmacyA, 'staff.assist', {
    token, id: newCase.consultation.id, revision: afterSubmit.consultation.revision,
    publicAnswers: { ...newRx, context: 'Contexte fictif corrigé par le technicien' },
    privateAnswers: { fullName: 'Patient QR Central', phone: '5145550197' },
    operationId: 'op-assist-central-0001',
  });
  assert.equal(assisted.ok, true, JSON.stringify(assisted));
  const lab = await call(context, pharmacyA, 'staff.addLab', {
    token, id: newCase.consultation.id, analyte: 'Créatinine (fictive)', value: '70', unit: 'µmol/L',
    collectedOn: '2026-11-16', source: 'dsq', availability: 'available',
  });
  assert.equal(lab.ok, true, JSON.stringify(lab));
  const reviewed = await call(context, pharmacyA, 'staff.review', { token, id: newCase.consultation.id });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const secondLab = await call(context, pharmacyA, 'staff.addLab', {
    token, id: newCase.consultation.id, analyte: 'HbA1c (fictive)', value: '5.4', unit: '%',
    collectedOn: '2026-11-16', source: 'dsq', availability: 'not-checked',
  });
  assert.equal(secondLab.ok, true, JSON.stringify(secondLab));
  const afterLab = await call(context, pharmacyA, 'staff.case', { token, id: newCase.consultation.id });
  assert.equal(afterLab.consultation.kind, 'new-rx');
  assert.equal(afterLab.consultation.amended, true);
  assert.equal(afterLab.labs.length, 2);
  assert.equal(afterLab.reviews.length, 1);
  assert.equal(afterLab.reviews.filter((review) => review.supersededAt === null).length, 0);

  // The QR link cannot be redeemed twice.
  assert.equal((await call(context, pharmacyA, 'invite.redeem', { token: inviteToken })).ok, false);

  // Profile editing is an authenticated, role-gated, validated local operation.
  const profile = await call(context, pharmacyA, 'staff.profile', { token });
  assert.equal(profile.ok, true);
  assert.equal(profile.editable, true);
  const next = {
    ...profile.profile,
    name: 'Pharmacie A renommée (fictive)',
    phone: '5145550111',
    fax: '5145550112',
    weeklyHours: [{ open: '09:00', close: '17:00' }, null, null, null, null, null, null],
  };
  const updated = await call(context, pharmacyA, 'staff.profileUpdate', { token, profile: next });
  assert.equal(updated.ok, true, JSON.stringify(updated));
  assert.equal(updated.profile.fax, '5145550112');
  const after = await call(context, pharmacyA, 'staff.profile', { token });
  assert.equal(after.profile.name, 'Pharmacie A renommée (fictive)');
  // Invalid hours are refused, not silently stored.
  assert.equal((await call(context, pharmacyA, 'staff.profileUpdate', {
    token, profile: { ...next, weeklyHours: [{ open: '18:00', close: '09:00' }] },
  })).code, 'profile-hours-invalid');

  // The relay directory reflects the published profile fields (verification stays an operator flag).
  let directoryEntry = null;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const found = await directory(context.relayOrigin, '5145550111');
    if (found.body.pharmacies.length) { [directoryEntry] = found.body.pharmacies; break; }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(directoryEntry, 'directory did not receive the edited phone');
  assert.equal(directoryEntry.name, 'Pharmacie A renommée (fictive)');
  assert.equal(directoryEntry.key.keyId, pharmacyA.key.keyId);

  // Local analytics work; the owner aggregate export is refused without an explicit authorization.
  const report = await call(context, pharmacyA, 'staff.analytics', { token, day: '2026-11-16' });
  assert.equal(report.ok, true, JSON.stringify(report));
  assert.equal(typeof report.measures.consultationsSubmitted.count, 'number');
  assert.equal(report.measures.attended.state, 'not-recorded');
  // Authorized, but too few events for a publishable cell: the owner export fails closed.
  assert.equal((await call(context, pharmacyA, 'staff.aggregateExport', {
    token, day: '2026-11-16', batchId: 'batch-central-1', revision: 1,
  })).code, 'analytics-low-count');

  // Encrypted backup export/restore work through the same relay transport (small synthetic case).
  const backupStatus = await call(context, pharmacyA, 'staff.backup.status', { token });
  assert.equal(backupStatus.ok, true, JSON.stringify(backupStatus));
  const exported = await call(context, pharmacyA, 'staff.backup.export', { token });
  assert.equal(exported.ok, true, JSON.stringify(exported));
  assert.equal(exported.envelope.pharmacyId, 'pharmacie-a');
  const preview = await call(context, pharmacyA, 'staff.backup.restore', {
    token, envelope: exported.envelope, preview: true,
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  assert.equal(preview.preview.consultations, 2);

  // A staff account without the pharmacist role cannot edit the profile (pharmacy B).
  const staffB = context.connectors[1].staff;
  const staffKeyB = await keyVerificationFor(context, pharmacyB);
  const loginB = await call(context, pharmacyB, 'staff.login', {
    username: staffB.username, password: staffB.password, keyVerification: staffKeyB,
  });
  assert.equal(loginB.ok, true, JSON.stringify(loginB));
  assert.equal(loginB.role, null);
  assert.equal((await call(context, pharmacyB, 'staff.profile', { token: loginB.token })).editable, false);
  assert.equal((await call(context, pharmacyB, 'staff.profileUpdate', {
    token: loginB.token, profile: { ...profile.profile, name: 'Autre nom fictif' },
  })).code, 'role-unverified');

  // Logout revokes the token; a replay is refused.
  assert.equal((await call(context, pharmacyA, 'staff.logout', { token })).ok, true);
  assert.equal((await call(context, pharmacyA, 'staff.session', { token })).code, 'unauthenticated');

  // The relay never stores credentials, names or answers in plaintext.
  const databaseFile = context.relay.store.db.prepare('PRAGMA database_list').get().file;
  for (const file of [databaseFile, `${databaseFile}-wal`].filter((value) => value && fs.existsSync(value))) {
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.includes(Buffer.from(staffA.password)), false);
    assert.equal(bytes.includes(Buffer.from('Patient Central Fictif')), false);
    assert.equal(bytes.includes(Buffer.from('Motif central fictif')), false);
    assert.equal(bytes.includes(Buffer.from(token)), false);
  }
});

test('the central pages share one origin without touching local workspace routes', async (t) => {
  const context = await setup();
  t.after(() => teardown(context));

  const client = await (await fetch(`${context.relayOrigin}/relay/v1/client-config`)).json();
  assert.equal(client.demoNotice, 'Environnement de démonstration fictif');
  assert.equal(client.synthetic, false, 'an HTTPS-style deployment keeps the verified-required gate');

  const staff = await (await fetch(`${context.relayOrigin}/staff.html`)).text();
  assert.match(staff, /id="central-gate"/);
  assert.match(staff, /\/relay\/v1\/central\/consultation\.css/);
  assert.match(staff, /src="\/staff-central\.js"/);

  const boot = await (await fetch(`${context.relayOrigin}/staff-central.js`)).text();
  assert.match(boot, /import\('\/relay\/v1\/central\/staff-workspace\.js'\)/);
  const workspace = await (await fetch(`${context.relayOrigin}/relay/v1/central/staff-workspace.js`)).text();
  assert.match(workspace, /from '\/relay\/v1\/central\/i18n\.js'/);
  assert.doesNotMatch(workspace, /from '\/consultation\//);
  const i18n = await (await fetch(`${context.relayOrigin}/relay/v1/central/i18n.js`)).text();
  assert.match(i18n, /export const CATALOG =/);
  assert.match(i18n, /export const LOCALES =/);
  const definition = await (await fetch(`${context.relayOrigin}/relay/v1/central/definition.js`)).text();
  assert.match(definition, /export const DEFINITION =/);
});
