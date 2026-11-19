// C2: the RAMQ lookup value is a keyed HMAC tag (never plaintext when a key is configured) and the
// transient intake store encrypts its answer payloads with the same AES-256-GCM envelope. Same-pharmacy
// dossier linking, explicit split and the intake submit/reconcile path must behave identically.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ConsultationStore, SCHEMA_VERSION } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { IntakeStore } from '../connector/intake-store.mjs';
import { createIntakeService } from '../connector/intake-service.mjs';

const PHARMACY = 'pharmacie-c2';
const RAMQ = 'ABCD12345678';
const KEY_ID = '0123456789abcdef0123456789abcdef';
const PHARMACY_PROFILE = {
  id: PHARMACY, name: 'Pharmacie C2', address: '1 rue Test', city: 'Montréal',
  phone: '5145550100', timezone: 'America/Toronto', weeklyHours: Array(7).fill(null), closedDays: [],
};
const PUBLIC = { reason: 'Motif fictif C2', forSelf: 'self' };
const PRIVATE = { fullName: 'Patient Fictif', phone: '5145550199', ramq: RAMQ, priorFile: 'no' };

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'c2-encryption-'));
}

// Raw bytes of the database file(s) after a clean close: no codec involved, exactly what an attacker
// with filesystem access would read.
function rawBytes(file) {
  const parts = ['', '-wal', '-shm'].map((suffix) => `${file}${suffix}`).filter((name) => fs.existsSync(name));
  return Buffer.concat(parts.map((name) => fs.readFileSync(name))).toString('latin1');
}

function rawRow(file, sql, params = []) {
  const db = new DatabaseSync(file);
  try { return db.prepare(sql).get(...params); } finally { db.close(); }
}

test('a keyed store keeps only the HMAC tag and links same-pharmacy dossiers', () => {
  const dir = tempDir();
  const file = path.join(dir, 'consultation.sqlite');
  const key = randomBytes(32);
  try {
    const store = new ConsultationStore(file, { dbEncryptionKey: key });
    store.ensurePharmacy(PHARMACY, 'Pharmacie C2');
    const service = createConsultationService({ store });
    const create = (ramq) => {
      const result = service.staffCreateCase({
        pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'counter',
        privateAnswers: { fullName: 'Patient Fictif', ramq },
      });
      assert.equal(result.ok, true, JSON.stringify(result));
      return result.consultation;
    };
    const first = create(RAMQ);
    const second = create(RAMQ);
    const anonymous = create('');

    const firstRow = store.getConsultation(first.id);
    const secondRow = store.getConsultation(second.id);
    assert.equal(firstRow.ramqNormalized, null, 'the plaintext lookup value is never stored');
    assert.equal(firstRow.ramqTagged, true);
    assert.equal(secondRow.patientId, firstRow.patientId, 'same-pharmacy RAMQ linking still works');
    const anonymousRow = store.getConsultation(anonymous.id);
    assert.equal(anonymousRow.ramqTagged, false);
    assert.notEqual(anonymousRow.patientId, firstRow.patientId);

    // The dossier association survives an explicit split and a reopen.
    assert.equal(service.staffSplitPatient({ pharmacyId: PHARMACY, consultationId: second.id }).ok, true);
    assert.notEqual(store.getConsultation(second.id).patientId, firstRow.patientId);
    store.close();

    assert.equal(rawBytes(file).includes(RAMQ), false, 'no plaintext RAMQ anywhere in the database bytes');
    const raw = rawRow(file, 'SELECT ramq_normalized, ramq_lookup_tag FROM consultations WHERE id = ?', [first.id]);
    assert.equal(raw.ramq_normalized, null);
    assert.match(raw.ramq_lookup_tag, /^[0-9a-f]{64}$/);

    const reopened = new ConsultationStore(file, { dbEncryptionKey: key });
    assert.equal(reopened.getConsultation(first.id).ramqTagged, true);
    assert.equal(Number(reopened.db.prepare('PRAGMA user_version').get().user_version), SCHEMA_VERSION);
    reopened.close();
    // Fail closed: the same file cannot be read without the configured key.
    assert.throws(() => new ConsultationStore(file), /db-encryption-key-required/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('encrypt-at-rest migrates a plaintext RAMQ value to the tag and is idempotent', () => {
  const dir = tempDir();
  const file = path.join(dir, 'consultation.sqlite');
  const key = randomBytes(32);
  try {
    // A database created before the key was configured keeps the plaintext development value.
    const plain = new ConsultationStore(file);
    plain.ensurePharmacy(PHARMACY, 'Pharmacie C2');
    const service = createConsultationService({ store: plain });
    const created = service.staffCreateCase({
      pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'counter',
      privateAnswers: { fullName: 'Patient Fictif', ramq: RAMQ },
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    assert.equal(plain.getConsultation(created.consultation.id).ramqNormalized, RAMQ);
    plain.close();

    const keyed = new ConsultationStore(file, { dbEncryptionKey: key });
    const keyedService = createConsultationService({ store: keyed });
    const result = keyed.reencryptAtRest();
    assert.equal(result.ramqTagged, 1);
    assert.equal(keyed.getConsultation(created.consultation.id).ramqNormalized, null);
    assert.equal(keyed.getConsultation(created.consultation.id).ramqTagged, true);
    const again = keyed.reencryptAtRest();
    assert.equal(again.ramqTagged, 0, 'an already-migrated row is left untouched');
    // Linking after the migration still finds the earlier case of the same tenant.
    const later = keyedService.staffCreateCase({
      pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'counter',
      privateAnswers: { fullName: 'Patient Fictif', ramq: RAMQ },
    });
    assert.equal(later.ok, true, JSON.stringify(later));
    assert.equal(
      keyed.getConsultation(later.consultation.id).ramqNormalized ?? 'tag',
      'tag',
      'the later case is stored with the tag only',
    );
    keyed.close();
    assert.equal(rawBytes(file).includes(RAMQ), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the transient intake store encrypts answers and receipts and keeps the submit path working', () => {
  const dir = tempDir();
  const file = path.join(dir, 'intake.sqlite');
  const key = randomBytes(32);
  try {
    const store = new ConsultationStore(':memory:', { dbEncryptionKey: key });
    store.ensurePharmacy(PHARMACY, PHARMACY_PROFILE.name);
    const intakeStore = new IntakeStore(file, { dbEncryptionKey: key });
    const service = createIntakeService({
      intakeStore, store, pharmacy: PHARMACY_PROFILE,
      settings: { trackingTtlMs: 7 * 24 * 60 * 60 * 1000, keyId: KEY_ID, allowSyntheticUnverifiedIntake: false },
    });
    const verified = service.verifyKey({ code: KEY_ID });
    assert.equal(verified.ok, true, JSON.stringify(verified));
    const created = service.createIntake({ locale: 'fr', keyVerification: verified.keyVerification });
    assert.equal(created.ok, true, JSON.stringify(created));
    const saved = service.save({
      capability: created.capability, revision: 0, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      operationId: 'op_c2_0000000000000001',
    });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const submitted = service.submit({
      capability: created.capability, revision: 1, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId: 'sub_c2_0000000000000001', consent: true,
    });
    assert.equal(submitted.ok, true, JSON.stringify(submitted));
    const consultationId = store.db.prepare('SELECT id FROM consultations WHERE submission_id = ?')
      .get('sub_c2_0000000000000001')?.id;
    assert.ok(consultationId, 'the clinical commit still happens');

    const caseId = intakeStore.db.prepare('SELECT id FROM intake_cases').get().id;
    const loaded = intakeStore.getCase(caseId);
    assert.deepEqual(JSON.parse(loaded.private_answers), PRIVATE, 'transparent read with the key');
    // The authoritative clinical case keeps the RAMQ as the keyed tag only.
    const clinical = store.getConsultation(consultationId);
    assert.equal(clinical.ramqNormalized, null);
    assert.equal(clinical.ramqTagged, true);
    intakeStore.close();
    store.close();

    assert.equal(rawBytes(file).includes(RAMQ), false, 'no plaintext RAMQ in the intake database bytes');
    assert.equal(rawBytes(file).includes('Patient Fictif'), false);
    const raw = rawRow(file, 'SELECT public_answers, private_answers FROM intake_cases WHERE id = ?', [caseId]);
    assert.match(raw.public_answers, /^enc:v1:/);
    assert.match(raw.private_answers, /^enc:v1:/);
    const receipt = rawRow(file, 'SELECT payload_json FROM intake_submissions WHERE case_id = ?', [caseId]);
    assert.match(receipt.payload_json, /^enc:v1:/);

    // Fail closed without the key, and readable again with it.
    assert.throws(() => new IntakeStore(file), /db-encryption-key-required/);
    const reopened = new IntakeStore(file, { dbEncryptionKey: key });
    assert.deepEqual(JSON.parse(reopened.getCase(caseId).private_answers), PRIVATE);
    reopened.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('intake encrypt-at-rest migrates legacy plaintext rows once', () => {
  const dir = tempDir();
  const file = path.join(dir, 'intake.sqlite');
  const key = randomBytes(32);
  try {
    const plain = new IntakeStore(file);
    plain.insertCase({
      id: 'i1', pharmacyId: PHARMACY, locale: 'fr', formVersion: 'consultation-v1',
      createdAt: '2026-11-01T00:00:00.000Z', expiresAt: '2027-11-01T00:00:00.000Z',
    });
    assert.equal(plain.updateCaseAnswers({
      caseId: 'i1', baseRevision: 0, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      at: '2026-11-01T00:00:00.000Z',
    }), true);
    plain.close();
    assert.ok(rawBytes(file).includes(RAMQ), 'legacy plaintext is the pre-migration state');

    const keyed = new IntakeStore(file, { dbEncryptionKey: key });
    const result = keyed.reencryptAtRest();
    assert.equal(result.cases, 1);
    assert.equal(keyed.reencryptAtRest().cases, 0, 'idempotent');
    assert.deepEqual(JSON.parse(keyed.getCase('i1').private_answers), PRIVATE);
    keyed.close();
    assert.equal(rawBytes(file).includes(RAMQ), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
