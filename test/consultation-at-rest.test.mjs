// Application-level encryption at rest for answer, note, document and clinical-assessment columns.
// Ciphertext is self-describing so legacy plaintext stays readable and migration is explicit.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';

const PHARMACY = 'pharmacie-chiffrement';
const SECRET_PUBLIC = 'Motif confidentiel de consultation';
const SECRET_PRIVATE = 'Nom confidentiel du patient';
const SECRET_NOTE = 'Note clinique confidentielle';
const SECRET_META = 'Interprétation confidentielle';

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createCase(service) {
  const result = service.staffCreateCase({
    pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'counter',
    publicAnswers: { reason: SECRET_PUBLIC },
    privateAnswers: { fullName: SECRET_PRIVATE, phone: '5145550100' },
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.consultation.id;
}

function rawColumns(file) {
  const db = new DatabaseSync(file);
  try {
    const consultation = db.prepare('SELECT public_answers, private_answers, clinical_meta_json FROM consultations').get();
    const note = db.prepare('SELECT body FROM consultation_notes').get();
    const document = db.prepare('SELECT data_base64 FROM consultation_documents').get();
    return { consultation, note, document };
  } finally {
    db.close();
  }
}

test('answers, notes, documents and the clinical assessment are ciphertext at rest and readable with the key', () => {
  const dir = tempDir('at-rest-');
  const file = path.join(dir, 'db.sqlite');
  const key = randomBytes(32);
  try {
    const store = new ConsultationStore(file, { dbEncryptionKey: key });
    store.ensurePharmacy(PHARMACY, 'Pharmacie chiffrement');
    const service = createConsultationService({ store });
    const id = createCase(service);
    assert.equal(service.staffAddNote({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', body: SECRET_NOTE,
    }).ok, true);
    assert.equal(service.staffAddDocument({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', filename: 'note.txt',
      mimeType: 'text/plain', dataBase64: Buffer.from(SECRET_PRIVATE).toString('base64'),
    }).ok, true);
    assert.equal(service.staffUpdateClinicalMeta({
      pharmacyId: PHARMACY, consultationId: id, clinicalMeta: { interpretation: SECRET_META },
    }).ok, true);

    // The visible read path still returns plaintext.
    const caseView = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
    assert.equal(caseView.consultation.publicAnswers.reason, SECRET_PUBLIC);
    assert.equal(caseView.consultation.privateAnswers.fullName, SECRET_PRIVATE);
    assert.equal(caseView.consultation.clinicalMeta.interpretation, SECRET_META);
    assert.equal(caseView.notes[0].body, SECRET_NOTE);
    assert.equal(Buffer.from(service.staffGetDocument({
      pharmacyId: PHARMACY, consultationId: id, documentId: caseView.documents[0].id,
    }).document.dataBase64, 'base64').toString('utf8'), SECRET_PRIVATE);

    // The raw file holds no plaintext of any listed column.
    const raw = rawColumns(file);
    for (const value of [
      raw.consultation.public_answers, raw.consultation.private_answers, raw.consultation.clinical_meta_json,
      raw.note.body, raw.document.data_base64,
    ]) {
      assert.match(value, /^enc:v1:/);
    }
    const fileText = fs.readFileSync(file).toString('latin1');
    for (const secret of [SECRET_PUBLIC, SECRET_PRIVATE, SECRET_NOTE, SECRET_META]) {
      assert.equal(fileText.includes(secret), false, `plaintext leaked: ${secret}`);
    }
    store.close();

    // Reopening with the key works; without the key the store refuses to open.
    const reopened = new ConsultationStore(file, { dbEncryptionKey: key });
    assert.equal(reopened.getConsultation(id).publicAnswers.reason, SECRET_PUBLIC);
    reopened.close();
    assert.throws(() => new ConsultationStore(file), /db-encryption-key-required/);
    // A wrong key is not silently accepted: authenticated decryption fails on read.
    const wrong = new ConsultationStore(file, { dbEncryptionKey: randomBytes(32) });
    assert.throws(() => wrong.getConsultation(id));
    wrong.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('legacy plaintext rows stay readable and an explicit migration encrypts them', () => {
  const dir = tempDir('at-rest-legacy-');
  const file = path.join(dir, 'db.sqlite');
  const key = randomBytes(32);
  try {
    let store = new ConsultationStore(file);
    store.ensurePharmacy(PHARMACY, 'Pharmacie chiffrement');
    const service = createConsultationService({ store });
    const id = createCase(service);
    assert.equal(service.staffAddNote({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', body: SECRET_NOTE,
    }).ok, true);
    assert.equal(rawColumns(file).consultation.public_answers.includes(SECRET_PUBLIC), true);
    store.close();

    store = new ConsultationStore(file, { dbEncryptionKey: key });
    assert.equal(store.getConsultation(id).publicAnswers.reason, SECRET_PUBLIC, 'legacy plaintext is readable');
    const migrated = store.reencryptAtRest();
    assert.equal(migrated.consultations, 1);
    assert.equal(migrated.notes, 1);
    assert.match(rawColumns(file).consultation.public_answers, /^enc:v1:/);
    assert.match(rawColumns(file).note.body, /^enc:v1:/);
    // Idempotent: a second migration changes nothing.
    assert.equal(store.reencryptAtRest().consultations, 0);
    assert.equal(store.getConsultation(id).privateAnswers.fullName, SECRET_PRIVATE);
    store.close();
    assert.throws(() => new ConsultationStore(file), /db-encryption-key-required/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an encrypted backup holds no plaintext and restores back into an encrypted store', () => {
  const dir = tempDir('at-rest-backup-');
  const file = path.join(dir, 'db.sqlite');
  const backupDir = path.join(dir, 'backups');
  const key = randomBytes(32);
  const backupKey = randomBytes(32);
  try {
    const store = new ConsultationStore(file, { dbEncryptionKey: key });
    store.ensurePharmacy(PHARMACY, 'Pharmacie chiffrement');
    const service = createConsultationService({ store, backupKey, backupDir });
    const id = createCase(service);
    const backup = service.createBackup({ pharmacyId: PHARMACY });
    assert.equal(backup.ok, true, JSON.stringify(backup));
    const serialized = JSON.stringify(backup.envelope);
    assert.equal(serialized.includes(SECRET_PUBLIC), false);
    assert.equal(serialized.includes(SECRET_PRIVATE), false);

    // A fresh encrypted store gets the same tenant back with plaintext available to the reader.
    const restoredFile = path.join(dir, 'restored.sqlite');
    const restoredStore = new ConsultationStore(restoredFile, { dbEncryptionKey: key });
    restoredStore.ensurePharmacy(PHARMACY, 'Pharmacie chiffrement');
    const restoredService = createConsultationService({ store: restoredStore, backupKey, backupDir });
    const restored = restoredService.restoreBackup({
      pharmacyId: PHARMACY, envelope: backup.envelope, confirm: true,
    });
    assert.equal(restored.ok, true, JSON.stringify(restored));
    assert.equal(restoredStore.getConsultation(id).publicAnswers.reason, SECRET_PUBLIC);
    assert.match(rawColumns(restoredFile).consultation.public_answers, /^enc:v1:/);
    restoredStore.close();
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
