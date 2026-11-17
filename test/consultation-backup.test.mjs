import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ConsultationStore, SLOT_MS } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { encryptBackup } from '../clinical/consultation/backup.mjs';

const ALPHA = 'pharmacie-test-synthetique';
const BETA = 'pharmacie-synthetique-beta';
const PRIVATE = { fullName: 'Nom Privé Restauration', dateOfBirth: '1985-04-12', phone: '555-0199' };
const PUBLIC = { reason: 'Motif de sauvegarde synthétique.', forSelf: 'self' };
const SUBMISSION = 'aaaaaaaa-bbbb-4ccc-8ddd-000000000001';
const PASSWORD = 'synthetic-backup-pass';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'aipharmagent-backup-test-'));
}

function setup({ key = randomBytes(32), dir = tempDir(), now = () => new Date('2030-01-01T12:00:00.000Z') } = {}) {
  const store = new ConsultationStore(':memory:');
  const service = createConsultationService({ store, now, backupKey: key, backupDir: dir });
  return { store, service, key, dir };
}

function submittedCase(service, email = 'backup@example.test', pharmacyId = ALPHA) {
  const registered = service.register({ email, password: PASSWORD, locale: 'fr' });
  assert.equal(registered.ok, true, JSON.stringify(registered));
  const session = service.sessionFromToken(registered.token);
  const created = service.createConsultation({ accountId: session.account.id, locale: 'fr' });
  const saved = service.saveConsultation({
    accountId: session.account.id, consultationId: created.consultation.id, revision: 0,
    operationId: 'save-backup-1', publicAnswers: PUBLIC, privateAnswers: PRIVATE,
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const result = service.submitConsultation({
    accountId: session.account.id, consultationId: created.consultation.id, revision: saved.revision,
    pharmacyId, publicAnswers: PUBLIC, privateAnswers: PRIVATE, submissionId: SUBMISSION,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return { consultationId: created.consultation.id, accountId: session.account.id };
}

test('an encrypted backup contains no plaintext and restores only that pharmacy scope', () => {
  const alpha = setup();
  const { consultationId } = submittedCase(alpha.service);
  const exported = alpha.service.createBackup({ pharmacyId: ALPHA });
  assert.equal(exported.ok, true, JSON.stringify(exported));
  const serialized = JSON.stringify(exported.envelope);
  assert.equal(serialized.includes(PRIVATE.fullName), false);
  assert.equal(serialized.includes('Motif de sauvegarde synthétique'), false);
  assert.equal(serialized.includes(PASSWORD), false);
  assert.equal(serialized.includes(alpha.key.toString('base64')), false);

  // A second pharmacy and a patient account exist in the target; neither may be replaced.
  const target = setup({ key: alpha.key, dir: tempDir() });
  target.store.ensurePharmacy(BETA, 'Pharmacie Bêta');
  const other = submittedCase(target.service, 'other@example.test', BETA);
  const accountsBefore = target.store.db.prepare('SELECT COUNT(*) AS n FROM patient_accounts').get().n;
  const betaBefore = target.service.staffQueue({ pharmacyId: BETA, statuses: ['submitted'] }).consultations.length;
  assert.equal(betaBefore, 1);

  const preview = target.service.restoreBackup({ pharmacyId: ALPHA, envelope: exported.envelope, preview: true });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  assert.equal(preview.preview.consultations, 1);
  assert.equal(target.service.staffCase({ pharmacyId: ALPHA, consultationId }).ok, false);
  assert.equal(target.service.backupStatus().snapshotCount, 0);

  const restored = target.service.restoreBackup({ pharmacyId: ALPHA, envelope: exported.envelope, confirm: true });
  assert.equal(restored.ok, true, JSON.stringify(restored));
  assert.equal(restored.restored.consultations, 1);
  const caseView = target.service.staffCase({ pharmacyId: ALPHA, consultationId });
  assert.equal(caseView.ok, true, JSON.stringify(caseView));
  assert.equal(caseView.consultation.privateAnswers.fullName, PRIVATE.fullName);
  assert.equal(target.service.staffQueue({ pharmacyId: BETA, statuses: ['submitted'] }).consultations.length, 1);
  assert.equal(target.store.db.prepare('SELECT COUNT(*) AS n FROM patient_accounts').get().n, accountsBefore);
  assert.equal(target.service.staffCase({ pharmacyId: BETA, consultationId: other.consultationId }).ok, true);
  // The target's patient accounts keep their own password hashes; the restore never creates one.
  assert.equal(target.store.db.prepare("SELECT COUNT(*) AS n FROM patient_accounts WHERE password_hash = '!'").get().n, 0);

  const status = target.service.backupStatus();
  assert.equal(status.available, true);
  assert.equal(status.snapshotCount, 1);
  const [snapshot] = fs.readdirSync(target.dir).filter((name) => name.startsWith('pre-restore-'));
  assert.ok(snapshot);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(target.dir, snapshot)).mode & 0o777, 0o600);
  alpha.store.close();
  target.store.close();
  fs.rmSync(alpha.dir, { recursive: true, force: true });
  fs.rmSync(target.dir, { recursive: true, force: true });
});

test('restore refuses tampering, the wrong tenant, the wrong key and a missing confirmation', () => {
  const alpha = setup();
  submittedCase(alpha.service);
  const exported = alpha.service.createBackup({ pharmacyId: ALPHA });

  assert.equal(alpha.service.restoreBackup({ pharmacyId: ALPHA, envelope: exported.envelope }).code, 'restore-unconfirmed');

  const tampered = JSON.parse(JSON.stringify(exported.envelope));
  const bytes = Buffer.from(tampered.data, 'base64');
  bytes[0] ^= 0xff;
  tampered.data = bytes.toString('base64');
  assert.equal(alpha.service.restoreBackup({ pharmacyId: ALPHA, envelope: tampered, confirm: true }).code, 'backup-invalid');

  const foreign = alpha.service.restoreBackup({ pharmacyId: BETA, envelope: exported.envelope, confirm: true });
  assert.equal(foreign.code, 'backup-invalid');

  const wrongKey = setup({ key: randomBytes(32), dir: tempDir() });
  assert.equal(wrongKey.service.restoreBackup({ pharmacyId: ALPHA, envelope: exported.envelope, confirm: true }).code, 'backup-invalid');

  const malformed = alpha.service.restoreBackup({ pharmacyId: ALPHA, envelope: { format: 'x' }, confirm: true });
  assert.equal(malformed.code, 'backup-invalid');

  const forged = encryptBackup(alpha.key, ALPHA, {
    kind: 'pharmacy-data', version: 1, pharmacyId: ALPHA, createdAt: '2030-01-01T00:00:00.000Z',
    data: { consultations: [{ id: 'x', pharmacy_id: ALPHA }], messages: [], notes: [], notifications: [], blocks: [] },
  });
  assert.equal(alpha.service.restoreBackup({ pharmacyId: ALPHA, envelope: forged, confirm: true }).code, 'backup-invalid');

  alpha.store.close();
  wrongKey.store.close();
  fs.rmSync(alpha.dir, { recursive: true, force: true });
  fs.rmSync(wrongKey.dir, { recursive: true, force: true });
});

test('backup is honestly unavailable without a key and a restore round-trips calendar state', () => {
  const store = new ConsultationStore(':memory:');
  const service = createConsultationService({ store });
  const unavailable = service.createBackup({ pharmacyId: ALPHA });
  assert.equal(unavailable.code, 'backup-unavailable');
  assert.equal(service.backupStatus().available, false);
  store.close();

  const alpha = setup({ now: () => new Date('2030-01-01T12:00:00.000Z') });
  const created = submittedCase(alpha.service);
  const startsAt = Date.UTC(2030, 0, 2, 15, 0); // 10:00 in Toronto, aligned.
  const block = alpha.service.staffCreateBlocks({ pharmacyId: ALPHA, staffUser: 'tester', startsAt, count: 2 });
  assert.equal(block.ok, true, JSON.stringify(block));
  assert.equal(block.blocks[0].startsAt % SLOT_MS, 0);
  alpha.service.staffAddNote({ pharmacyId: ALPHA, consultationId: created.consultationId, staffUser: 'tester', body: 'Note sauvegardée.' });
  const exported = alpha.service.createBackup({ pharmacyId: ALPHA });

  const target = setup({ key: alpha.key, dir: tempDir() });
  const restored = target.service.restoreBackup({ pharmacyId: ALPHA, envelope: exported.envelope, confirm: true });
  assert.equal(restored.ok, true, JSON.stringify(restored));
  assert.equal(restored.restored.blocks, 2);
  assert.equal(restored.restored.notes, 1);
  const grid = target.service.staffBlocks({ pharmacyId: ALPHA, from: startsAt - SLOT_MS, to: startsAt + 4 * SLOT_MS });
  assert.equal(grid.blocks.length, 2);
  assert.equal(grid.blocks[0].state, 'open');
  const view = target.service.staffCase({ pharmacyId: ALPHA, consultationId: created.consultationId });
  assert.equal(view.notes[0].body, 'Note sauvegardée.');
  alpha.store.close();
  target.store.close();
  fs.rmSync(alpha.dir, { recursive: true, force: true });
  fs.rmSync(target.dir, { recursive: true, force: true });
});

test('backup HTTP routes require a staff session, CSRF, origin and explicit confirmation', async (t) => {
  const express = (await import('express')).default;
  const { once } = await import('node:events');
  const { randomBytes, scryptSync } = await import('node:crypto');
  const alpha = setup();
  submittedCase(alpha.service);
  const salt = randomBytes(16).toString('hex');
  const hash = `${salt}:${scryptSync('staff-pass-123', salt, 64).toString('hex')}`;
  const app = express();
  const { createConsultationApp } = await import('../clinical/consultation/http.mjs');
  app.use('/consultation', createConsultationApp({
    store: alpha.store, service: alpha.service,
    staffAccounts: { owner: { pharmacyId: ALPHA, hash } },
    sessionKey: randomBytes(32), origin: 'https://aipharmagent.com', secureCookies: false,
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => {
    server.close();
    alpha.store.close();
    fs.rmSync(alpha.dir, { recursive: true, force: true });
  });
  const origin = 'https://aipharmagent.com';
  const login = await fetch(`${base}/consultation/api/staff/login`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ username: 'owner', password: 'staff-pass-123' }),
  });
  assert.equal(login.status, 200);
  const { csrf } = await login.json();
  const cookie = login.headers.get('set-cookie').split(';')[0];

  assert.equal((await fetch(`${base}/consultation/api/staff/backup/status`)).status, 401);
  const status = await fetch(`${base}/consultation/api/staff/backup/status`, { headers: { cookie } });
  assert.equal(status.status, 200);
  assert.equal((await status.json()).available, true);

  assert.equal((await fetch(`${base}/consultation/api/staff/backup/export`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin }, body: '{}',
  })).status, 401);
  assert.equal((await fetch(`${base}/consultation/api/staff/backup/export`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie }, body: '{}',
  })).status, 403);
  const exported = await fetch(`${base}/consultation/api/staff/backup/export`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie, 'x-consultation-csrf': csrf }, body: '{}',
  });
  assert.equal(exported.status, 200);
  const backup = await exported.json();
  assert.equal(typeof backup.envelope.data, 'string');

  const preview = await fetch(`${base}/consultation/api/staff/backup/restore`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie, 'x-consultation-csrf': csrf },
    body: JSON.stringify({ envelope: backup.envelope, preview: true }),
  });
  assert.equal(preview.status, 200);
  assert.equal((await preview.json()).preview.consultations, 1);

  const noConfirm = await fetch(`${base}/consultation/api/staff/backup/restore`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie, 'x-consultation-csrf': csrf },
    body: JSON.stringify({ envelope: backup.envelope }),
  });
  assert.equal(noConfirm.status, 409);
  assert.equal((await noConfirm.json()).code, 'restore-unconfirmed');

  const wrongOrigin = await fetch(`${base}/consultation/api/staff/backup/restore`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example', cookie, 'x-consultation-csrf': csrf },
    body: JSON.stringify({ envelope: backup.envelope, confirm: true }),
  });
  assert.equal(wrongOrigin.status, 403);

  const restored = await fetch(`${base}/consultation/api/staff/backup/restore`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie, 'x-consultation-csrf': csrf },
    body: JSON.stringify({ envelope: backup.envelope, confirm: true }),
  });
  assert.equal(restored.status, 200);
  assert.equal((await restored.json()).ok, true);
});

test('an imported empty tenant is patient-hidden and its empty scope backs up and restores', () => {
  const store = new ConsultationStore(':memory:');
  store.ensurePharmacy('default', 'Pharmacie de test');
  const dir = tempDir();
  const key = randomBytes(32);
  const service = createConsultationService({ store, backupKey: key, backupDir: dir });
  try {
    assert.equal(service.listPharmacies().pharmacies.some((pharmacy) => pharmacy.id === 'default'), false);
    assert.deepEqual(service.staffQueue({ pharmacyId: 'default', statuses: ['submitted'] }).consultations, []);
    assert.deepEqual(service.staffBlocks({ pharmacyId: 'default' }).blocks, []);
    assert.equal(service.backupStatus().available, true);

    const exported = service.createBackup({ pharmacyId: 'default' });
    assert.equal(exported.ok, true, JSON.stringify(exported));
    const preview = service.restoreBackup({ pharmacyId: 'default', envelope: exported.envelope, preview: true });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    assert.deepEqual(preview.preview, { consultations: 0, messages: 0, notes: 0, notifications: 0, blocks: 0, labs: 0, reviews: 0, followUps: 0, amendments: 0 });
    const restored = service.restoreBackup({ pharmacyId: 'default', envelope: exported.envelope, confirm: true });
    assert.equal(restored.ok, true, JSON.stringify(restored));
    assert.deepEqual(restored.restored, { consultations: 0, messages: 0, notes: 0, notifications: 0, blocks: 0, labs: 0, reviews: 0, followUps: 0, amendments: 0 });
    assert.equal(service.backupStatus().snapshotCount, 1);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 0);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('restore refuses untrusted review/amendment provenance and keeps authentic evidence', () => {
  const key = randomBytes(32);
  const dir = tempDir();
  const source = new ConsultationStore(':memory:');
  const sourceService = createConsultationService({
    store: source, backupKey: key, backupDir: dir,
    staffRoleResolver: (username, pharmacyId) => (username === 'owner' && pharmacyId === ALPHA ? 'pharmacist' : null),
  });
  const NEW_RX = {
    reason: 'Renouvellement fictif', medication: 'Médicament fictif', newPatient: 'no',
    pregnancy: 'not-applicable', breastfeeding: 'no', smoking: 'none', allergies: 'no',
    brandOnly: 'no', insuranceChange: 'no', otherPharmacy: 'no', medsChanged: 'no',
    symptoms: 'no', otc: 'no', adherence: 'regular',
  };
  try {
    const created = sourceService.staffCreateCase({ pharmacyId: ALPHA, staffUser: 'tech', locale: 'fr' });
    const id = created.consultation.id;
    const invitation = sourceService.staffCreateInvitation({ pharmacyId: ALPHA, consultationId: id, staffUser: 'tech' });
    const redeemed = sourceService.redeemInvitation({ token: invitation.token });
    const saved = sourceService.invitationSave({
      sessionToken: redeemed.sessionToken, revision: 0, publicAnswers: NEW_RX, privateAnswers: {},
      operationId: 'prov-save-0001',
    });
    assert.equal(saved.ok, true);
    assert.equal(sourceService.invitationSubmit({
      sessionToken: redeemed.sessionToken, revision: saved.revision, publicAnswers: NEW_RX,
      privateAnswers: {}, submissionId: 'prov-submit-0001',
    }).ok, true);
    assert.equal(sourceService.staffAddLab({
      pharmacyId: ALPHA, consultationId: id, actor: 'tech', analyte: 'Créatinine', value: '80',
      unit: 'µmol/L', source: 'dsq', availability: 'available', collectedOn: '2026-11-10',
    }).ok, true);
    assert.equal(sourceService.staffAssist({
      pharmacyId: ALPHA, consultationId: id, staffUser: 'tech', revision: source.getConsultation(id).revision,
      publicAnswers: { ...NEW_RX, medication: 'Médicament corrigé' }, privateAnswers: {},
      operationId: 'prov-assist-0001',
    }).ok, true);
    assert.equal(sourceService.staffAttestReview({
      pharmacyId: ALPHA, consultationId: id, staffUser: 'owner', role: 'pharmacist',
    }).ok, true);
    const exported = source.exportPharmacyScope(ALPHA);
    assert.equal(exported.reviews.length, 1);
    assert.equal(exported.amendments.length, 1);
    const envelopeFor = (data) => encryptBackup(key, ALPHA, {
      kind: 'pharmacy-data', version: 2, pharmacyId: ALPHA, createdAt: new Date().toISOString(), data,
    });
    const clone = (value) => JSON.parse(JSON.stringify(value));
    const target = () => {
      const store = new ConsultationStore(':memory:');
      store.ensurePharmacy(ALPHA, 'Test');
      return {
        store,
        service: createConsultationService({
          store, backupKey: key, backupDir: tempDir(),
          staffRoleResolver: (username, pharmacyId) => (username === 'owner' && pharmacyId === ALPHA ? 'pharmacist' : null),
        }),
      };
    };

    // Authentic roundtrip keeps the current review.
    const authentic = target();
    assert.equal(authentic.service.restoreBackup({
      pharmacyId: ALPHA, envelope: envelopeFor(clone(exported)), confirm: true,
    }).ok, true);
    const restoredCase = authentic.service.staffCase({ pharmacyId: ALPHA, consultationId: id });
    assert.equal(restoredCase.currentReview !== null, true);
    // Provenance survives the encrypted round trip: the patient submission is still the patient's,
    // separate from the assisted effective answers, and the review stays current.
    assert.equal(restoredCase.originalAnswers.source, 'patient-submission');
    assert.equal(restoredCase.originalAnswers.publicAnswers.reason, NEW_RX.reason);
    assert.equal(restoredCase.submittedAnswers.publicAnswers.reason, NEW_RX.reason);
    assert.equal(restoredCase.consultation.publicAnswers.medication, 'Médicament corrigé');
    assert.equal(restoredCase.originalAnswers.publicAnswers.medication, NEW_RX.medication);
    authentic.store.close();

    const reject = (data, label) => {
      const probe = target();
      const before = probe.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n;
      const result = probe.service.restoreBackup({ pharmacyId: ALPHA, envelope: envelopeFor(data), confirm: true });
      assert.equal(result.ok, false, label);
      assert.equal(result.code, 'backup-invalid', label);
      assert.equal(probe.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, before, `${label}: no mutation`);
      probe.store.close();
    };

    const forgedRole = clone(exported); forgedRole.reviews[0].role = 'admin';
    reject(forgedRole, 'forged role');
    const unknownActor = clone(exported); unknownActor.reviews[0].reviewer = 'intruder';
    reject(unknownActor, 'untrusted actor');
    const wrongDigest = clone(exported); wrongDigest.reviews[0].digest = 'f'.repeat(64);
    reject(wrongDigest, 'wrong current digest');
    const changedAnswers = clone(exported); changedAnswers.consultations[0].public_answers = JSON.stringify(NEW_RX);
    reject(changedAnswers, 'effective answers altered under an old digest');
    const changedPrivate = clone(exported); changedPrivate.consultations[0].private_answers = JSON.stringify({ fullName: 'Autre' });
    reject(changedPrivate, 'private answers altered under an old digest');
    const alteredActor = clone(exported); alteredActor.amendments[0].actor = 'someone-else';
    reject(alteredActor, 'amendment actor altered');
    const alteredBinding = clone(exported); alteredBinding.amendments[0].binding_hash = 'e'.repeat(64);
    reject(alteredBinding, 'amendment binding altered');
    const missingLabs = clone(exported); missingLabs.labs = [];
    reject(missingLabs, 'missing canonical laboratory data');
    const futureVersion = encryptBackup(key, ALPHA, {
      kind: 'pharmacy-data', version: 3, pharmacyId: ALPHA, createdAt: new Date().toISOString(), data: clone(exported),
    });
    const future = target();
    assert.equal(future.service.restoreBackup({ pharmacyId: ALPHA, envelope: futureVersion, confirm: true }).code, 'backup-invalid');
    future.store.close();

    // A superseded review is historical only: it may restore, but it never becomes current.
    const historical = clone(exported);
    historical.reviews[0].superseded_at = new Date().toISOString();
    historical.reviews[0].superseded_reason = 'staff-amended';
    const historyTarget = target();
    assert.equal(historyTarget.service.restoreBackup({
      pharmacyId: ALPHA, envelope: envelopeFor(historical), confirm: true,
    }).ok, true);
    const historyCase = historyTarget.service.staffCase({ pharmacyId: ALPHA, consultationId: id });
    assert.equal(historyCase.currentReview, null);
    assert.equal(historyCase.reviews.length, 1);
    historyTarget.store.close();

    // Version 1 (no provenance collections) still restores with empty new collections.
    const v1Data = { consultations: exported.consultations, messages: exported.messages, notes: exported.notes,
      notifications: exported.notifications, blocks: exported.blocks };
    const v1 = target();
    const v1Envelope = encryptBackup(key, ALPHA, {
      kind: 'pharmacy-data', version: 1, pharmacyId: ALPHA, createdAt: new Date().toISOString(), data: v1Data,
    });
    assert.equal(v1.service.restoreBackup({ pharmacyId: ALPHA, envelope: v1Envelope, confirm: true }).ok, true);
    assert.equal(v1.service.staffCase({ pharmacyId: ALPHA, consultationId: id }).currentReview, null);
    v1.store.close();
  } finally {
    source.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const NEW_RX_BACKUP = {
  reason: 'Renouvellement fictif de sauvegarde', medication: 'Médicament fictif 10 mg', newPatient: 'no',
  pregnancy: 'not-applicable', breastfeeding: 'no', smoking: 'none', allergies: 'no',
  brandOnly: 'no', insuranceChange: 'no', otherPharmacy: 'no', medsChanged: 'no',
  symptoms: 'no', otc: 'no', adherence: 'regular',
};

function assistedSubmittedNewRx(service, {
  staffPhone = '5145550102', patientPhone = '5145550199', comments = [],
} = {}) {
  const created = service.staffCreateCase({ pharmacyId: ALPHA, staffUser: 'tech', locale: 'fr' });
  const id = created.consultation.id;
  const invitation = service.staffCreateInvitation({ pharmacyId: ALPHA, consultationId: id, staffUser: 'tech' });
  const redeemed = service.redeemInvitation({ token: invitation.token });
  let revision = 0;
  const operations = [];
  comments.forEach((comment, index) => {
    const args = {
      pharmacyId: ALPHA, consultationId: id, staffUser: 'tech', revision,
      publicAnswers: { reason: 'Saisie assistée', medication: `Médicament fictif assisté ${index + 1}` },
      privateAnswers: { phone: staffPhone },
      operationId: `backup-comment-assist-${index + 1}`,
      ...(comment === null ? {} : { finalComment: comment }),
    };
    const result = service.staffAssist(args);
    assert.equal(result.ok, true, JSON.stringify(result));
    operations.push(args);
    revision = result.revision;
  });
  const saved = service.invitationSave({
    sessionToken: redeemed.sessionToken, revision, publicAnswers: NEW_RX_BACKUP,
    privateAnswers: { phone: patientPhone }, operationId: 'backup-rx-save-0001',
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const submitted = service.invitationSubmit({
    sessionToken: redeemed.sessionToken, revision: saved.revision, publicAnswers: NEW_RX_BACKUP,
    privateAnswers: { phone: patientPhone, fullName: 'Patient Fictif Provenance' },
    submissionId: 'backup-rx-submit-0001',
  });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  return { id, operations };
}

function restoreTarget(key, resolver) {
  const store = new ConsultationStore(':memory:');
  store.ensurePharmacy(ALPHA, 'Test');
  const service = createConsultationService({
    store, backupKey: key, backupDir: tempDir(), staffRoleResolver: resolver,
  });
  return { store, service };
}

test('an amendment comment is bound after redaction and survives an authentic restore', () => {
  const key = randomBytes(32);
  const resolver = (username, pharmacyId) => (username === 'owner' && pharmacyId === ALPHA ? 'pharmacist' : null);
  const source = new ConsultationStore(':memory:');
  const service = createConsultationService({ store: source, backupKey: key, backupDir: tempDir(), staffRoleResolver: resolver, now: () => new Date('2030-01-01T12:00:00.000Z') });
  try {
    const { id, operations } = assistedSubmittedNewRx(service, {
      comments: ['Rappel 5145550102 seulement', 'Rappel sans identifiant'],
    });
    // The ledger stores the redacted canonical comment, and the case comment is the same value.
    assert.equal(source.getAmendment(id, operations[0].operationId).comment, 'Rappel [retiré] seulement');
    assert.equal(source.getAmendment(id, operations[1].operationId).comment, 'Rappel sans identifiant');
    assert.equal(source.getConsultation(id).finalComment, 'Rappel sans identifiant');

    // An exact replay returns the stored operation result even after a later operation moved revision.
    const replay = service.staffAssist(operations[0]);
    assert.equal(replay.ok, true, JSON.stringify(replay));
    assert.equal(replay.idempotent, true);
    assert.equal(replay.revision, 1);
    assert.equal(Object.hasOwn(replay, 'currentReview'), false);
    // Canonical equality is what the operation binds: a raw-only difference that normalizes and
    // redacts to the same stored comment is the same operation, exactly like the patient-save path.
    const equivalent = service.staffAssist({ ...operations[0], finalComment: 'Rappel  5145550102 seulement' });
    assert.equal(equivalent.ok, true, JSON.stringify(equivalent));
    assert.equal(equivalent.idempotent, true);
    assert.equal(equivalent.revision, 1);
    // A genuinely different canonical comment is a different operation under the reused id.
    assert.equal(service.staffAssist({ ...operations[0], finalComment: 'Rappel 5145550102 seulement svp' }).code,
      'operation-conflict');

    assert.equal(service.staffAttestReview({
      pharmacyId: ALPHA, consultationId: id, staffUser: 'owner', role: 'pharmacist',
    }).ok, true);
    const exported = source.exportPharmacyScope(ALPHA);
    const envelopeFor = (data) => encryptBackup(key, ALPHA, {
      kind: 'pharmacy-data', version: 2, pharmacyId: ALPHA, createdAt: new Date().toISOString(), data,
    });
    const clone = (value) => JSON.parse(JSON.stringify(value));
    const authentic = restoreTarget(key, resolver);
    const restored = authentic.service.restoreBackup({
      pharmacyId: ALPHA, envelope: envelopeFor(clone(exported)), confirm: true,
    });
    assert.equal(restored.ok, true, JSON.stringify(restored));
    const view = authentic.service.staffCase({ pharmacyId: ALPHA, consultationId: id });
    assert.equal(view.ok, true);
    assert.equal(view.currentReview !== null, true);
    assert.equal(view.amendments.length, 2);
    assert.equal(view.amendments[0].comment, 'Rappel [retiré] seulement');
    assert.equal(view.amendments[1].comment, 'Rappel sans identifiant');
    assert.equal(view.consultation.finalComment, 'Rappel sans identifiant');
    // The private provenance survives with the exact patient values, not the staff-entered phone.
    assert.equal(view.submittedAnswers.privateAnswers.phone, '5145550199');
    assert.deepEqual(view.originalAnswers.privateAnswers, {});
    assert.equal(view.consultation.privateAnswers.phone, '5145550199');
    authentic.store.close();

    // Tampering with the stored comment or binding is refused before any write.
    const reject = (data, label) => {
      const probe = restoreTarget(key, resolver);
      const before = probe.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n;
      const sessionsBefore = probe.store.db.prepare('SELECT COUNT(*) AS n FROM invitation_sessions').get().n;
      const result = probe.service.restoreBackup({ pharmacyId: ALPHA, envelope: envelopeFor(data), confirm: true });
      assert.equal(result.ok, false, label);
      assert.equal(result.code, 'backup-invalid', label);
      assert.equal(probe.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, before, label);
      assert.equal(probe.store.db.prepare('SELECT COUNT(*) AS n FROM invitation_sessions').get().n, sessionsBefore, label);
      probe.store.close();
    };
    const rawComment = clone(exported); rawComment.amendments[0].comment = 'Rappel 5145550102 seulement';
    reject(rawComment, 'stored raw comment');
    const wrongBinding = clone(exported); wrongBinding.amendments[0].binding_hash = 'd'.repeat(64);
    reject(wrongBinding, 'stored binding');
  } finally {
    source.close();
  }
});

test('a legacy case without verifiable provenance cannot be attested into an unrestorable backup', () => {
  const key = randomBytes(32);
  const resolver = (username, pharmacyId) => (username === 'owner' && pharmacyId === ALPHA ? 'pharmacist' : null);
  const store = new ConsultationStore(':memory:');
  const service = createConsultationService({ store, backupKey: key, backupDir: tempDir(), staffRoleResolver: resolver });
  try {
    const { consultationId } = submittedCase(service);
    // A row written before the provenance columns existed has no declared source and no snapshots.
    store.db.prepare(`UPDATE consultations SET original_public_answers = NULL,
      original_private_answers = NULL, original_source = NULL, baseline_public_answers = NULL,
      baseline_private_answers = NULL, baseline_captured_at = NULL, submitted_public_answers = NULL,
      submitted_private_answers = NULL WHERE id = ?`).run(consultationId);
    const refused = service.staffAttestReview({
      pharmacyId: ALPHA, consultationId, staffUser: 'owner', role: 'pharmacist',
    });
    assert.equal(refused.ok, false);
    assert.equal(refused.code, 'review-evidence-missing');
    assert.equal(store.listReviews(consultationId).length, 0, 'no current review is created');

    // The authentic backup of that legacy row still restores: nothing claims an unverifiable review.
    const envelope = encryptBackup(key, ALPHA, {
      kind: 'pharmacy-data', version: 2, pharmacyId: ALPHA, createdAt: new Date().toISOString(),
      data: store.exportPharmacyScope(ALPHA),
    });
    const target = restoreTarget(key, resolver);
    const restored = target.service.restoreBackup({ pharmacyId: ALPHA, envelope, confirm: true });
    assert.equal(restored.ok, true, JSON.stringify(restored));
    const view = target.service.staffCase({ pharmacyId: ALPHA, consultationId });
    assert.equal(view.currentReview, null);
    assert.equal(view.originalAnswers, null);
    target.store.close();
  } finally {
    store.close();
  }
});

test('restore rejects forged or incomplete provenance on a current review', () => {
  const key = randomBytes(32);
  const resolver = (username, pharmacyId) => (username === 'owner' && pharmacyId === ALPHA ? 'pharmacist' : null);
  const source = new ConsultationStore(':memory:');
  const service = createConsultationService({ store: source, backupKey: key, backupDir: tempDir(), staffRoleResolver: resolver });
  try {
    const { id } = assistedSubmittedNewRx(service, { comments: [null] });
    assert.equal(service.staffAttestReview({
      pharmacyId: ALPHA, consultationId: id, staffUser: 'owner', role: 'pharmacist',
    }).ok, true);
    const exported = source.exportPharmacyScope(ALPHA);
    const [row] = exported.consultations;
    assert.equal(row.original_source, 'pre-assist-baseline');
    assert.equal(row.submitted_private_answers, JSON.stringify({ phone: '5145550199', fullName: 'Patient Fictif Provenance' }));
    assert.equal(row.original_private_answers, '{}');
    const envelopeFor = (data) => encryptBackup(key, ALPHA, {
      kind: 'pharmacy-data', version: 2, pharmacyId: ALPHA, createdAt: new Date().toISOString(), data,
    });
    const clone = (value) => JSON.parse(JSON.stringify(value));

    const authentic = restoreTarget(key, resolver);
    assert.equal(authentic.service.restoreBackup({
      pharmacyId: ALPHA, envelope: envelopeFor(clone(exported)), confirm: true,
    }).ok, true);
    const view = authentic.service.staffCase({ pharmacyId: ALPHA, consultationId: id });
    assert.equal(view.currentReview !== null, true);
    assert.equal(view.originalAnswers.source, 'pre-assist-baseline');
    assert.equal(view.submittedAnswers.privateAnswers.phone, '5145550199');
    authentic.store.close();

    const reject = (data, label) => {
      const probe = restoreTarget(key, resolver);
      const before = probe.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n;
      const sessionsBefore = probe.store.db.prepare('SELECT COUNT(*) AS n FROM invitation_sessions').get().n;
      const result = probe.service.restoreBackup({ pharmacyId: ALPHA, envelope: envelopeFor(data), confirm: true });
      assert.equal(result.ok, false, label);
      assert.equal(result.code, 'backup-invalid', label);
      assert.equal(probe.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, before, label);
      assert.equal(probe.store.db.prepare('SELECT COUNT(*) AS n FROM invitation_sessions').get().n, sessionsBefore, label);
      probe.store.close();
    };

    const flipped = clone(exported); flipped.consultations[0].original_source = 'patient-submission';
    reject(flipped, 'source flip');
    const forgedText = clone(exported);
    forgedText.consultations[0].original_public_answers = JSON.stringify({ reason: 'Forged patient text' });
    reject(forgedText, 'forged original text');
    const forgedPrivate = clone(exported); forgedPrivate.consultations[0].original_private_answers = '{"phone":"5145550000"}';
    reject(forgedPrivate, 'forged original private value');
    // Coordinated change of the original and the matching submitted snapshot under the old review.
    const coordinated = clone(exported);
    coordinated.consultations[0].original_public_answers = JSON.stringify(NEW_RX_BACKUP);
    coordinated.consultations[0].original_private_answers = JSON.stringify({ phone: '5145550199', fullName: 'Patient Fictif Provenance' });
    coordinated.consultations[0].original_source = 'patient-submission';
    reject(coordinated, 'coordinated original + matching snapshot');
    // A relabel that satisfies every structural source/snapshot rule still changes the reviewed
    // digest, because the digest binds the provenance it replaced.
    const consistentRelabel = clone(exported);
    consistentRelabel.consultations[0].original_source = 'patient-submission';
    consistentRelabel.consultations[0].original_public_answers = exported.consultations[0].submitted_public_answers;
    consistentRelabel.consultations[0].original_private_answers = exported.consultations[0].submitted_private_answers;
    consistentRelabel.consultations[0].baseline_public_answers = null;
    consistentRelabel.consultations[0].baseline_private_answers = null;
    consistentRelabel.consultations[0].baseline_captured_at = null;
    reject(consistentRelabel, 'structurally consistent relabel under the old review digest');
    // A forged baseline with the original moved to match also changes the reviewed digest.
    const movedBaseline = clone(exported);
    movedBaseline.consultations[0].baseline_public_answers = JSON.stringify({ reason: 'Faux' });
    movedBaseline.consultations[0].original_public_answers = JSON.stringify({ reason: 'Faux' });
    reject(movedBaseline, 'baseline and original moved together');
    const unknownSource = clone(exported); unknownSource.consultations[0].original_source = 'forged-source';
    reject(unknownSource, 'unknown source enum');
    const neutralisedSource = clone(exported); neutralisedSource.consultations[0].original_source = null;
    reject(neutralisedSource, 'recorded original without a declared source');
    const missingSource = clone(exported); missingSource.consultations[0].original_source = null;
    reject(missingSource, 'reviewed case without a declared source');
    const invalidSource = clone(exported); invalidSource.consultations[0].original_source = 'patient-submission';
    invalidSource.consultations[0].submitted_private_answers = JSON.stringify({ phone: '5145550111' });
    reject(invalidSource, 'source says patient submission but snapshots differ');

    // Valid variants still restore: unreviewed, historical and v1.
    const unreviewed = clone(exported); unreviewed.reviews = [];
    const plain = restoreTarget(key, resolver);
    assert.equal(plain.service.restoreBackup({
      pharmacyId: ALPHA, envelope: envelopeFor(unreviewed), confirm: true,
    }).ok, true);
    const plainView = plain.service.staffCase({ pharmacyId: ALPHA, consultationId: id });
    assert.equal(plainView.currentReview, null);
    assert.equal(plainView.originalAnswers.source, 'pre-assist-baseline');
    assert.equal(plainView.submittedAnswers.privateAnswers.phone, '5145550199');
    plain.store.close();

    const historical = clone(exported);
    historical.reviews[0].superseded_at = new Date().toISOString();
    historical.reviews[0].superseded_reason = 'staff-amended';
    const history = restoreTarget(key, resolver);
    assert.equal(history.service.restoreBackup({
      pharmacyId: ALPHA, envelope: envelopeFor(historical), confirm: true,
    }).ok, true);
    assert.equal(history.service.staffCase({ pharmacyId: ALPHA, consultationId: id }).currentReview, null);
    history.store.close();

    const v1Data = {
      consultations: exported.consultations, messages: exported.messages, notes: exported.notes,
      notifications: exported.notifications, blocks: exported.blocks,
    };
    const v1 = restoreTarget(key, resolver);
    assert.equal(v1.service.restoreBackup({
      pharmacyId: ALPHA,
      envelope: encryptBackup(key, ALPHA, {
        kind: 'pharmacy-data', version: 1, pharmacyId: ALPHA, createdAt: new Date().toISOString(), data: v1Data,
      }),
      confirm: true,
    }).ok, true);
    const v1View = v1.service.staffCase({ pharmacyId: ALPHA, consultationId: id });
    assert.equal(v1View.currentReview, null);
    assert.equal(v1View.originalAnswers.source, 'pre-assist-baseline');
    assert.equal(v1View.submittedAnswers.privateAnswers.phone, '5145550199');
    v1.store.close();
  } finally {
    source.close();
  }
});
