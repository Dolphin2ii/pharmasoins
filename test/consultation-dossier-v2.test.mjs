// Wave 1 of the consultation workspace overhaul: the counter/phone channel, technician vitals,
// bounded local documents, per-patient dossiers, the open-slot capability for the public form, and
// the version-4 encrypted backup. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import express from 'express';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { mountConsultation } from '../clinical/consultation/http.mjs';
import { createStaffAuth } from '../clinical/consultation/staff-auth.mjs';
import { decryptBackup, encryptBackup } from '../clinical/consultation/backup.mjs';
import { IntakeStore } from '../connector/intake-store.mjs';
import { createIntakeService } from '../connector/intake-service.mjs';

const PHARMACY = 'pharmacie-test-synthetique';
const BETA = 'pharmacie-synthetique-beta';
const PRESENT = new Date('2026-11-17T12:00:00.000Z');
const RAMQ = 'ABCD12345678';
const PRIVATE = { fullName: 'Patient Fictif Un', dateOfBirth: '1960-05-05', sex: 'male', weightKg: 80, ramq: RAMQ, priorFile: 'no' };
const PUBLIC = { reason: 'Motif fictif de consultation' };
const STAFF_PASSWORD = 'synthetic-staff-pass';

function fixture(overrides = {}) {
  let at = PRESENT;
  const store = new ConsultationStore(':memory:');
  const service = createConsultationService({
    store, now: () => at, ...overrides,
  });
  return {
    store,
    service,
    now: () => at,
    advance(ms) { at = new Date(at.getTime() + ms); },
    close() { store.close(); },
  };
}

function createConsultation(f, extra = {}) {
  const created = f.service.staffCreateCase({
    pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'counter',
    publicAnswers: PUBLIC, privateAnswers: PRIVATE,
    consent: { collection: true, recordRetention: true, deidentifiedAiHelp: false },
    ...extra,
  });
  assert.equal(created.ok, true, JSON.stringify(created));
  return created;
}

function submitConsultation(f, id) {
  const invitation = f.service.staffCreateInvitation({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech' });
  assert.equal(invitation.ok, true, JSON.stringify(invitation));
  const redeemed = f.service.redeemInvitation({ token: invitation.token });
  assert.equal(redeemed.ok, true, JSON.stringify(redeemed));
  const submitted = f.service.invitationSubmit({
    sessionToken: redeemed.sessionToken, revision: 0, publicAnswers: PUBLIC,
    privateAnswers: PRIVATE, submissionId: `sub_${randomBytes(8).toString('hex')}`,
  });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  return redeemed;
}

const base64 = (buffer) => Buffer.from(buffer).toString('base64');
const PDF_BYTES = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(40, 0x20)]);
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const WEBP_BYTES = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x20, 0, 0, 0]), Buffer.from('WEBP'), Buffer.from([1, 2])]);

test('a counter consultation is created with its answers, channel and consent in one call', () => {
  const f = fixture();
  try {
    const created = createConsultation(f, {
      privateAnswers: { ...PRIVATE, phone: '514 555 0199' },
      blockId: undefined,
    });
    const view = created.consultation;
    assert.equal(view.kind, 'consultation');
    assert.equal(view.channel, 'counter');
    assert.equal(view.status, 'draft');
    assert.equal(view.consent.collection, true);
    assert.equal(view.consent.recordRetention, true);
    assert.equal(view.consent.deidentifiedAiHelp, false);
    assert.equal(view.consent.channel, 'counter');
    assert.equal(view.consent.consentedAt, PRESENT.toISOString());
    assert.equal(view.publicAnswers.reason, PUBLIC.reason);
    assert.equal(view.privateAnswers.fullName, PRIVATE.fullName);
    // The default kind stays new-rx for the existing QR workflow.
    const newRx = f.service.staffCreateCase({ pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr' });
    assert.equal(newRx.consultation.kind, 'new-rx');
    assert.equal(newRx.consultation.channel, 'counter');
    // Invalid channel/kind/consent are refused before anything is stored.
    assert.equal(f.service.staffCreateCase({
      pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr', kind: 'billing',
    }).code, 'invalid-kind');
    assert.equal(f.service.staffCreateCase({
      pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr', channel: 'telepathy',
    }).code, 'invalid-channel');
    assert.equal(f.service.staffCreateCase({
      pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr', consent: { collection: 'yes' },
    }).code, 'invalid-consent');
    assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 2);
  } finally {
    f.close();
  }
});

test('a consultation QR invitation redeems, saves and submits like the new-Rx one', () => {
  const f = fixture();
  try {
    const created = createConsultation(f);
    const id = created.consultation.id;
    const invitation = f.service.staffCreateInvitation({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech' });
    assert.equal(invitation.ok, true, JSON.stringify(invitation));
    const redeemed = f.service.redeemInvitation({ token: invitation.token });
    assert.equal(redeemed.ok, true, JSON.stringify(redeemed));
    assert.equal(redeemed.consultation.kind, 'consultation');
    const saved = f.service.invitationSave({
      sessionToken: redeemed.sessionToken, revision: 0, publicAnswers: { ...PUBLIC, onset: 'Deux jours' },
      privateAnswers: PRIVATE, operationId: 'consultation-save-0001',
    });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const submitted = f.service.invitationSubmit({
      sessionToken: redeemed.sessionToken, revision: saved.revision,
      publicAnswers: { ...PUBLIC, onset: 'Deux jours' }, privateAnswers: PRIVATE,
      submissionId: 'consultation-submit-0001',
    });
    assert.equal(submitted.ok, true, JSON.stringify(submitted));
    const caseView = f.service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
    assert.equal(caseView.consultation.status, 'submitted');
    assert.equal(caseView.consultation.kind, 'consultation');
    assert.equal(caseView.consultation.channel, 'counter');
    assert.equal(caseView.consultation.consent.recordRetention, true);
    assert.deepEqual(caseView.consultation.clinicalMeta, {
      conditions: [], meds: '', interpretation: '', techInitials: '', pharmInitials: '',
      techComplete: false, pharmComplete: false, frsModelAcknowledged: false, nextAction: '',
    });
    // Laboratories belong to a consultation too.
    const lab = f.service.staffAddLab({
      pharmacyId: PHARMACY, consultationId: id, actor: 'tech', analyte: 'Créatinine', value: '95',
      unit: 'µmol/L', source: 'dsq', availability: 'available', collectedOn: '2026-11-10',
    });
    assert.equal(lab.ok, true, JSON.stringify(lab));
  } finally {
    f.close();
  }
});

test('vital signs are validated, listed newest-first, removable and invalidate an attestation', () => {
  const f = fixture();
  try {
    const { consultation } = createConsultation(f);
    const id = consultation.id;
    submitConsultation(f, id);
    const bp = f.service.staffAddVital({
      pharmacyId: PHARMACY, consultationId: id, actor: 'tech', kind: 'blood-pressure',
      measuredOn: '2026-11-11', sbp: 138, dbp: 86, pulse: 74, note: 'Domicile',
    });
    assert.equal(bp.ok, true, JSON.stringify(bp));
    const glycemia = f.service.staffAddVital({
      pharmacyId: PHARMACY, consultationId: id, actor: 'tech', kind: 'glycemia',
      measuredOn: '2026-11-12', glycemia: 6.1,
    });
    assert.equal(glycemia.ok, true, JSON.stringify(glycemia));
    assert.deepEqual(glycemia.vitals.map((vital) => vital.kind), ['glycemia', 'blood-pressure']);
    assert.equal(glycemia.vitals[1].sbp, 138);
    assert.equal(glycemia.vitals[1].dbp, 86);
    assert.equal(glycemia.vitals[1].actor, 'tech');
    // Refusals: an impossible pressure, a wrong kind, an impossible date and a missing value.
    assert.equal(f.service.staffAddVital({
      pharmacyId: PHARMACY, consultationId: id, kind: 'blood-pressure', measuredOn: '2026-11-11', sbp: 40,
    }).code, 'invalid-vital');
    assert.equal(f.service.staffAddVital({
      pharmacyId: PHARMACY, consultationId: id, kind: 'audio', measuredOn: '2026-11-11', sbp: 120,
    }).code, 'invalid-vital');
    assert.equal(f.service.staffAddVital({
      pharmacyId: PHARMACY, consultationId: id, kind: 'blood-pressure', measuredOn: '2026-02-31', sbp: 120,
    }).code, 'invalid-vital');
    assert.equal(f.service.staffAddVital({
      pharmacyId: PHARMACY, consultationId: id, kind: 'glycemia', measuredOn: '2026-11-11',
    }).code, 'invalid-vital');
    // A vital is a clinical input: the attestation no longer covers the case.
    assert.equal(f.service.staffAttestReview({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist',
    }).ok, true);
    assert.equal(f.service.staffAddVital({
      pharmacyId: PHARMACY, consultationId: id, actor: 'tech', kind: 'glycemia',
      measuredOn: '2026-11-13', glycemia: 5.9,
    }).currentReview, null);
    const reviews = f.service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).reviews;
    assert.equal(reviews[0].supersededReason, 'vitals-changed');
    assert.equal(f.service.staffRemoveVital({
      pharmacyId: PHARMACY, consultationId: id, vitalId: glycemia.vitals[0].id,
    }).ok, true);
    assert.equal(f.service.staffRemoveVital({
      pharmacyId: PHARMACY, consultationId: id, vitalId: 'missing',
    }).code, 'vital-not-found');
    // The tenant guard sees nothing from another pharmacy.
    assert.equal(f.service.staffAddVital({
      pharmacyId: BETA, consultationId: id, kind: 'glycemia', measuredOn: '2026-11-13', glycemia: 5.9,
    }).code, 'consultation-not-found');
  } finally {
    f.close();
  }
});

test('documents are magic-byte checked, size-bounded, tenant-scoped and metadata-only in the case view', () => {
  const f = fixture();
  try {
    const { consultation } = createConsultation(f);
    const id = consultation.id;
    for (const [mimeType, bytes, name] of [
      ['application/pdf', PDF_BYTES, 'résultat fictif.pdf'],
      ['image/png', PNG_BYTES, 'photo.png'],
      ['image/jpeg', JPEG_BYTES, 'photo.jpg'],
      ['image/webp', WEBP_BYTES, 'photo.webp'],
      ['text/plain', Buffer.from('Note fictive de contexte.'), 'note.txt'],
    ]) {
      const added = f.service.staffAddDocument({
        pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', filename: name,
        mimeType, dataBase64: base64(bytes), contextNote: 'Contexte fictif',
      });
      assert.equal(added.ok, true, `${mimeType}: ${JSON.stringify(added)}`);
    }
    const caseView = f.service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
    assert.equal(caseView.documents.length, 5);
    assert.equal(caseView.documents.some((document) => 'dataBase64' in document), false, 'metadata only');
    assert.equal(caseView.documents.find((row) => row.filename.includes('pdf')).sizeBytes, PDF_BYTES.length);
    const pdfId = caseView.documents.find((row) => row.filename.includes('pdf')).id;
    const stored = f.service.staffGetDocument({
      pharmacyId: PHARMACY, consultationId: id, documentId: pdfId,
    });
    assert.equal(stored.ok, true);
    assert.equal(stored.document.dataBase64, base64(PDF_BYTES));
    assert.equal(f.service.staffGetDocument({
      pharmacyId: BETA, consultationId: id, documentId: pdfId,
    }).code, 'consultation-not-found');
    assert.equal(f.service.staffGetDocument({
      pharmacyId: PHARMACY, consultationId: id, documentId: 'missing',
    }).code, 'document-not-found');

    // Refusals: audio/video are not accepted at all; a renamed file is not trusted.
    assert.equal(f.service.staffAddDocument({
      pharmacyId: PHARMACY, consultationId: id, filename: 'voix.webm', mimeType: 'audio/webm',
      dataBase64: base64(Buffer.from('fake')),
    }).code, 'document-type-refused');
    assert.equal(f.service.staffAddDocument({
      pharmacyId: PHARMACY, consultationId: id, filename: 'video.mp4', mimeType: 'video/mp4',
      dataBase64: base64(Buffer.from('fake')),
    }).code, 'document-type-refused');
    assert.equal(f.service.staffAddDocument({
      pharmacyId: PHARMACY, consultationId: id, filename: 'menteur.png', mimeType: 'image/png',
      dataBase64: base64(PDF_BYTES),
    }).code, 'document-content-refused');
    assert.equal(f.service.staffAddDocument({
      pharmacyId: PHARMACY, consultationId: id, filename: 'pas-base64.png', mimeType: 'image/png',
      dataBase64: 'not base64!!',
    }).code, 'document-invalid');
    const oversized = Buffer.alloc(2 * 1024 * 1024 + 1, 0x41);
    assert.equal(f.service.staffAddDocument({
      pharmacyId: PHARMACY, consultationId: id, filename: 'gros.txt', mimeType: 'text/plain',
      dataBase64: base64(oversized),
    }).code, 'document-too-large');
    assert.equal(f.service.staffAddDocument({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', filename: '../../etc/passwd',
      mimeType: 'text/plain', dataBase64: base64(Buffer.from('x')),
    }).ok, true, 'path separators are stripped, not travelled');
    const names = f.service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).documents.map((row) => row.filename);
    assert.equal(names.some((name) => name.includes('..') || name.includes('/')), false);

    // Ten documents per consultation, counted inside the write transaction.
    while (f.service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).documents.length < 10) {
      assert.equal(f.service.staffAddDocument({
        pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', filename: 'note.txt',
        mimeType: 'text/plain', dataBase64: base64(Buffer.from('x')),
      }).ok, true);
    }
    assert.equal(f.service.staffAddDocument({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', filename: 'onze.txt',
      mimeType: 'text/plain', dataBase64: base64(Buffer.from('x')),
    }).code, 'document-limit');
  } finally {
    f.close();
  }
});

test('consent and the clinical payload are bounded, and a clinical change supersedes the review', () => {
  const f = fixture();
  try {
    const { consultation } = createConsultation(f);
    const id = consultation.id;
    submitConsultation(f, id);
    const updated = f.service.staffUpdateClinicalMeta({
      pharmacyId: PHARMACY, consultationId: id,
      clinicalMeta: {
        conditions: ['HTA', 'DB2'], meds: 'Médicament fictif 10 mg', interpretation: 'Révision fictive',
        techInitials: 'ab', pharmInitials: 'CD', techComplete: true, bpTreatmentStatus: 'yes',
      },
      channel: 'phone',
    });
    assert.equal(updated.ok, true, JSON.stringify(updated));
    assert.equal(updated.consultation.channel, 'phone');
    assert.deepEqual(updated.consultation.clinicalMeta.conditions, ['HTA', 'DB2']);
    assert.equal(updated.consultation.clinicalMeta.techInitials, 'AB');
    assert.equal(updated.consultation.clinicalMeta.pharmComplete, false);
    // Unknown keys, over-long text and bad enum values are refused, never silently dropped.
    assert.equal(f.service.staffUpdateClinicalMeta({
      pharmacyId: PHARMACY, consultationId: id, clinicalMeta: { note: 'x' },
    }).code, 'invalid-clinical-meta');
    assert.equal(f.service.staffUpdateClinicalMeta({
      pharmacyId: PHARMACY, consultationId: id, clinicalMeta: { meds: 'x'.repeat(2001) },
    }).code, 'invalid-clinical-meta');
    assert.equal(f.service.staffUpdateClinicalMeta({
      pharmacyId: PHARMACY, consultationId: id, clinicalMeta: { bpTreatmentStatus: 'maybe' },
    }).code, 'invalid-clinical-meta');
    assert.equal(f.service.staffUpdateClinicalMeta({
      pharmacyId: PHARMACY, consultationId: id, consent: { collection: 'oui' },
    }).code, 'invalid-consent');
    assert.equal(f.service.staffUpdateClinicalMeta({
      pharmacyId: PHARMACY, consultationId: id, channel: 'fax',
    }).code, 'invalid-channel');
    assert.equal(f.service.staffUpdateClinicalMeta({ pharmacyId: PHARMACY, consultationId: id }).code, 'invalid-input');

    // A consent correction keeps the attestation; a clinical change supersedes it.
    assert.equal(f.service.staffAttestReview({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist',
    }).ok, true);
    const consentOnly = f.service.staffUpdateClinicalMeta({
      pharmacyId: PHARMACY, consultationId: id,
      consent: { collection: true, recordRetention: true, deidentifiedAiHelp: true },
    });
    assert.equal(consentOnly.ok, true);
    assert.equal(consentOnly.currentReview !== null, true, 'consent is not a clinical input');
    const clinical = f.service.staffUpdateClinicalMeta({
      pharmacyId: PHARMACY, consultationId: id, clinicalMeta: { meds: 'Médicament corrigé' },
    });
    assert.equal(clinical.currentReview, null);
    assert.deepEqual(clinical.consultation.clinicalMeta.conditions, ['HTA', 'DB2'], 'a partial update merges');
    assert.equal(clinical.consultation.clinicalMeta.meds, 'Médicament corrigé');
    const noop = f.service.staffUpdateClinicalMeta({
      pharmacyId: PHARMACY, consultationId: id, clinicalMeta: { meds: 'Médicament corrigé' },
    });
    assert.equal(noop.ok, true);
    assert.equal(noop.currentReview, null, 'an unchanged payload never restores an attestation');
    assert.equal(f.service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).reviews[0].supersededReason,
      'clinical-meta-changed');

    // The preview is server-computed: the complete copy has the identity, the de-identified one does not.
    const preview = f.service.staffPreview({ pharmacyId: PHARMACY, consultationId: id });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    assert.equal(preview.preview.includes(PRIVATE.fullName), true);
    assert.equal(preview.deidentifiedPreview.includes(PRIVATE.fullName), false);
    assert.equal(preview.deidentifiedPreview.includes(RAMQ), false);
    assert.equal(preview.deidentifiedPreview.includes('1960-05-05'), false);
    assert.equal(preview.preview.includes('Médicament corrigé'), true);
    assert.equal(preview.calculations.age, 66);
  } finally {
    f.close();
  }
});

test('patient dossiers are explicit tenant-local associations, never an identity guess', () => {
  const f = fixture();
  try {
    const first = createConsultation(f, { privateAnswers: PRIVATE }).consultation;
    const second = createConsultation(f, {
      privateAnswers: { ...PRIVATE, fullName: 'PATIENT  Fictif Un ', ramq: 'EFGH12345678' },
    }).consultation;
    const third = createConsultation(f, {
      privateAnswers: { fullName: 'Patient Fictif Deux', dateOfBirth: '1980-02-02' },
    }).consultation;
    const anonymous = createConsultation(f, { privateAnswers: {} }).consultation;
    // A different tenant with the same RAMQ is a different patient dossier.
    const foreign = f.service.staffCreateCase({
      pharmacyId: BETA, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'web',
      privateAnswers: { ...PRIVATE, fullName: 'Patient Fictif Bêta' },
    });
    assert.equal(foreign.ok, true, JSON.stringify(foreign));

    // Matching identity fields never merge anything on their own: four cases, four dossiers.
    const before = f.service.staffPatientList({ pharmacyId: PHARMACY });
    assert.equal(before.ok, true);
    assert.equal(before.patients.length, 4);
    assert.equal(before.patients.every((row) => /^p_[0-9a-f-]{36}$/.test(row.patientId)), true);
    assert.equal(JSON.stringify(before).includes('ramq:'), false, 'no RAMQ in a dossier identifier');
    assert.equal(before.patients.find((row) => row.cases.some((item) => item.id === first.id)).caseCount, 1);

    // The pharmacist explicitly associates the second case with the first dossier.
    const firstPatientId = f.store.getConsultation(first.id).patientId;
    const linked = f.service.staffAssociatePatient({
      pharmacyId: PHARMACY, consultationId: second.id, patientId: firstPatientId,
    });
    assert.equal(linked.ok, true, JSON.stringify(linked));
    assert.equal(linked.patient.caseCount, 2);
    assert.equal(f.service.staffAssociatePatient({
      pharmacyId: PHARMACY, consultationId: third.id, patientId: firstPatientId,
    }).ok, true);
    // Idempotent, and an association from another tenant is refused rather than merged.
    assert.equal(f.service.staffAssociatePatient({
      pharmacyId: PHARMACY, consultationId: second.id, patientId: firstPatientId,
    }).idempotent, true);
    assert.equal(f.service.staffAssociatePatient({
      pharmacyId: BETA, consultationId: foreign.consultation.id, patientId: firstPatientId,
    }).code, 'patient-not-found');
    assert.equal(f.service.staffAssociatePatient({
      pharmacyId: PHARMACY, consultationId: anonymous.id, patientId: 'ramq:ABCD12345678',
    }).code, 'invalid-patient');
    assert.equal(f.service.staffAssociatePatient({
      pharmacyId: PHARMACY, consultationId: anonymous.id, patientId: 'p_00000000-0000-0000-0000-000000000000',
    }).code, 'patient-not-found');

    // A search matches the visible identity fields, not a hidden answer.
    const searched = f.service.staffPatientList({ pharmacyId: PHARMACY, q: 'deux' });
    assert.equal(searched.patients.length, 1);
    assert.equal(searched.patients[0].patientId, firstPatientId);

    // Vitals and documents travel with the dossier, per case.
    f.service.staffAddVital({
      pharmacyId: PHARMACY, consultationId: first.id, actor: 'tech', kind: 'glycemia',
      measuredOn: '2026-11-12', glycemia: 6.1,
    });
    f.service.staffAddDocument({
      pharmacyId: PHARMACY, consultationId: second.id, staffUser: 'tech', filename: 'note.txt',
      mimeType: 'text/plain', dataBase64: base64(Buffer.from('contexte fictif')),
    });
    const dossier = f.service.staffPatientDossier({ pharmacyId: PHARMACY, patientId: firstPatientId });
    assert.equal(dossier.ok, true, JSON.stringify(dossier));
    assert.equal(dossier.patient.caseCount, 3);
    assert.equal(dossier.patient.cases.find((row) => row.id === first.id).vitals.length, 1);
    assert.equal(dossier.patient.cases.find((row) => row.id === second.id).documents.length, 1);
    assert.equal(JSON.stringify(dossier.patient.cases).includes('dataBase64'), false);

    // The same dossier id in another tenant is not found: association never crosses tenants.
    assert.equal(f.service.staffPatientDossier({
      pharmacyId: BETA, patientId: firstPatientId,
    }).code, 'patient-not-found');
    // The one automatic association: the same valid RAMQ inside the same pharmacy. A mistyped or shared
    // number can be split back to its own dossier, and no other case is changed.
    const sameRamq = createConsultation(f, { privateAnswers: { ...PRIVATE } }).consultation;
    assert.equal(f.store.getConsultation(sameRamq.id).patientId, firstPatientId);
    const split = f.service.staffSplitPatient({ pharmacyId: PHARMACY, consultationId: sameRamq.id });
    assert.equal(split.ok, true, JSON.stringify(split));
    assert.equal(split.split, true);
    assert.notEqual(f.store.getConsultation(sameRamq.id).patientId, firstPatientId);

    assert.equal(f.service.staffPatientDossier({
      pharmacyId: PHARMACY, patientId: 'ramq:ABCD12345678',
    }).code, 'patient-not-found');
    const beta = f.service.staffPatientDossier({
      pharmacyId: BETA, patientId: f.store.getConsultation(foreign.consultation.id).patientId,
    });
    assert.equal(beta.ok, true);
    assert.equal(beta.patient.cases[0].id, foreign.consultation.id);
    assert.equal(first.id !== third.id, true);
  } finally {
    f.close();
  }
});

test('the staff month calendar counts booked appointments per Toronto day', () => {
  const f = fixture();
  try {
    const { consultation } = createConsultation(f);
    submitConsultation(f, consultation.id);
    const startsAt = Date.parse('2026-11-20T15:00:00.000Z');
    const blocks = f.service.staffCreateBlocks({
      pharmacyId: PHARMACY, staffUser: 'pharm', startsAt, count: 1,
    });
    assert.equal(blocks.ok, true, JSON.stringify(blocks));
    assert.equal(f.service.staffBookConsultation({
      pharmacyId: PHARMACY, consultationId: consultation.id, blockId: blocks.blocks[0].id,
    }).ok, true);
    const month = f.service.staffMonthCalendar({ pharmacyId: PHARMACY, month: '2026-11' });
    assert.equal(month.ok, true, JSON.stringify(month));
    assert.deepEqual(month.days, [{ day: '2026-11-20', count: 1 }]);
    assert.equal(f.service.staffMonthCalendar({ pharmacyId: PHARMACY, month: '2026-13' }).code, 'invalid-month');
    assert.equal(f.service.staffMonthCalendar({ pharmacyId: BETA, month: '2026-11' }).days.length, 0);
    // Cancelling withdraws the encounter and frees the window; the reason is explicit and bounded.
    const cancelled = f.service.staffSetStatus({
      pharmacyId: PHARMACY, consultationId: consultation.id, status: 'cancelled',
    });
    assert.equal(cancelled.ok, true, JSON.stringify(cancelled));
    assert.equal(f.store.getConsultation(consultation.id).status, 'cancelled');
    assert.equal(f.service.staffSetStatus({
      pharmacyId: PHARMACY, consultationId: consultation.id, status: 'cancelled',
    }).code, 'not-submittable');
    assert.equal(f.service.staffSetStatus({
      pharmacyId: PHARMACY, consultationId: consultation.id, status: 'arrived',
    }).code, 'not-supported');
    assert.equal(f.service.staffMonthCalendar({ pharmacyId: PHARMACY, month: '2026-11' }).days.length, 0);
  } finally {
    f.close();
  }
});

// ---- public open slots through the encrypted relay operations ----

const INTAKE_PHARMACY = {
  id: 'pharmacie-fictive', name: 'Pharmacie fictive', phone: '5145550100',
  timezone: 'America/Toronto', weeklyHours: Array(7).fill(null), closedDays: [],
};
const KEY_ID = '0123456789abcdef0123456789abcdef';
const INTAKE_PUBLIC = { reason: 'Motif fictif de test', forSelf: 'self' };
const INTAKE_PRIVATE = { fullName: 'Patient Fictif', phone: '5145550199', priorFile: 'no' };

function intakeFixture() {
  let at = PRESENT;
  const store = new ConsultationStore(':memory:');
  store.ensurePharmacy(INTAKE_PHARMACY.id, INTAKE_PHARMACY.name);
  const intakeStore = new IntakeStore(':memory:');
  const service = createIntakeService({
    intakeStore, store, pharmacy: INTAKE_PHARMACY, now: () => at,
    settings: { keyId: KEY_ID, allowSyntheticUnverifiedIntake: true, trackingTtlMs: 7 * 24 * 60 * 60 * 1000 },
  });
  return {
    store, intakeStore, service,
    advance(ms) { at = new Date(at.getTime() + ms); },
    close() { store.close(); intakeStore.close(); },
  };
}

function publicForm(f) {
  const created = f.service.createIntake({ locale: 'fr' });
  assert.equal(created.ok, true, JSON.stringify(created));
  return created;
}

const slotId = (index) => `11111111-2222-4333-8444-5555555555${String(index).padStart(2, '0')}`;

function openSlot(f, startsAt, index = 1) {
  f.store.insertBlock({
    id: slotId(index), pharmacyId: INTAKE_PHARMACY.id, startsAt, createdBy: 'pharm',
    createdAt: PRESENT.toISOString(), updatedAt: PRESENT.toISOString(),
  });
  return slotId(index);
}

function submitIntake(f, capability, extra = {}) {
  return f.service.submit({
    capability, revision: 0, publicAnswers: INTAKE_PUBLIC, privateAnswers: INTAKE_PRIVATE,
    submissionId: `sub_${randomBytes(10).toString('hex')}`, consent: true,
    consentDetails: { collection: true, recordRetention: true, deidentifiedAiHelp: false },
    ...extra,
  });
}

test('open slots require a live form capability and carry no patient or staff data', () => {
  const f = intakeFixture();
  try {
    assert.equal(f.service.slots({}).code, 'intake-invalid');
    assert.equal(f.service.slots({ capability: 'x'.repeat(43) }).code, 'intake-invalid');
    const form = publicForm(f);
    openSlot(f, Date.parse('2026-11-20T15:00:00.000Z'), 1);
    openSlot(f, Date.parse('2026-11-21T15:00:00.000Z'), 2);
    // A past window is never offered.
    f.store.insertBlock({
      id: slotId(3), pharmacyId: INTAKE_PHARMACY.id, startsAt: Date.parse('2026-11-01T15:00:00.000Z'),
      createdBy: 'pharm', createdAt: PRESENT.toISOString(), updatedAt: PRESENT.toISOString(),
    });
    // A window beyond the two-week discovery horizon is not offered either.
    openSlot(f, Date.parse('2026-12-30T15:00:00.000Z'), 4);
    const slots = f.service.slots({ capability: form.capability });
    assert.equal(slots.ok, true, JSON.stringify(slots));
    assert.equal(slots.timezone, 'America/Toronto');
    assert.deepEqual(slots.slots.map((slot) => slot.id), [slotId(1), slotId(2)]);
    assert.equal(slots.slots[0].endsAt - slots.slots[0].startsAt, 30 * 60 * 1000);
    for (const slot of slots.slots) assert.deepEqual(Object.keys(slot).sort(), ['endsAt', 'id', 'startsAt']);
    assert.equal(JSON.stringify(slots).includes('Patient'), false);
    assert.equal(JSON.stringify(slots).includes('fictive'), false);
  } finally {
    f.close();
  }
});

test('a submitted public form books its chosen window atomically and reports the receipt', () => {
  const f = intakeFixture();
  try {
    const form = publicForm(f);
    const chosen = openSlot(f, Date.parse('2026-11-20T15:00:00.000Z'), 1);
    const receipt = submitIntake(f, form.capability, { preferredBlockId: chosen });
    assert.equal(receipt.ok, true, JSON.stringify(receipt));
    assert.equal(receipt.booking.booked, true);
    assert.equal(receipt.booking.conflict, false);
    assert.equal(receipt.booking.startsAt, Date.parse('2026-11-20T15:00:00.000Z'));
    const [row] = f.store.db.prepare('SELECT id, status, channel, consent_json FROM consultations').all();
    assert.equal(row.status, 'booked');
    assert.equal(row.channel, 'web');
    const consent = JSON.parse(row.consent_json);
    assert.equal(consent.collection, true);
    assert.equal(consent.channel, 'web');
    assert.equal(f.store.getBlock(chosen).state, 'booked');

    // The exact replay is idempotent and reports the same booking; a different window is a conflict
    // because the window is part of the operation identity.
    const replay = f.service.submit({
      capability: form.capability, revision: 0, publicAnswers: INTAKE_PUBLIC, privateAnswers: INTAKE_PRIVATE,
      submissionId: receipt.submissionId ?? undefined, consent: true,
    });
    assert.equal(replay.ok, false, 'a revoked capability cannot be replayed from the browser alone');
    const ledgerReplay = f.service.submit({
      capability: form.capability, revision: 0, publicAnswers: INTAKE_PUBLIC, privateAnswers: INTAKE_PRIVATE,
      submissionId: f.store.db.prepare('SELECT submission_id FROM consultations').get().submission_id,
      consent: true, preferredBlockId: chosen,
    });
    assert.equal(ledgerReplay.ok, true, JSON.stringify(ledgerReplay));
    assert.equal(ledgerReplay.idempotent, true);
    assert.equal(ledgerReplay.booking.booked, true);
    const changedWindow = f.service.submit({
      capability: form.capability, revision: 0, publicAnswers: INTAKE_PUBLIC, privateAnswers: INTAKE_PRIVATE,
      submissionId: f.store.db.prepare('SELECT submission_id FROM consultations').get().submission_id,
      consent: true, preferredBlockId: slotId(2),
    });
    assert.equal(changedWindow.ok, false);
    assert.equal(changedWindow.code, 'submission-conflict');
  } finally {
    f.close();
  }
});

test('two forms racing for one window book exactly once and the loser keeps a clean request', () => {
  const f = intakeFixture();
  try {
    const chosen = openSlot(f, Date.parse('2026-11-20T15:00:00.000Z'), 1);
    const firstForm = publicForm(f);
    const first = submitIntake(f, firstForm.capability, { preferredBlockId: chosen });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.booking.booked, true);
    // The conditional claim is the guard: a second claim changes no row at all.
    assert.equal(f.store.bookOpenBlock({
      pharmacyId: INTAKE_PHARMACY.id, blockId: chosen,
      consultationId: 'other-consultation', at: PRESENT.toISOString(), nowMs: PRESENT.getTime(),
    }), false);
    const secondForm = publicForm(f);
    const second = submitIntake(f, secondForm.capability, { preferredBlockId: chosen });
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(second.booking.booked, false);
    assert.equal(second.booking.conflict, true);
    const rows = f.store.db.prepare('SELECT id, status FROM consultations ORDER BY created_at, rowid').all();
    assert.deepEqual(rows.map((row) => row.status).sort(), ['booked', 'submitted']);
    assert.equal(f.store.getBlock(chosen).state, 'booked');
    assert.equal(f.store.getBlock(chosen).consultationId,
      rows.find((row) => row.status === 'booked').id);
    // An unknown or malformed window id is refused before anything is written.
    assert.equal(submitIntake(f, publicForm(f).capability, { preferredBlockId: 'x' }).code, 'invalid-block');
  } finally {
    f.close();
  }
});

test('the version-4 backup round-trips vitals, documents, channel, consent and the clinical payload', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'consultation-v4-'));
  const key = randomBytes(32);
  const source = new ConsultationStore(':memory:');
  const service = createConsultationService({ store: source, backupKey: key, backupDir: dir, now: () => PRESENT });
  try {
    const created = createConsultation({ store: source, service });
    const id = created.consultation.id;
    service.staffUpdateClinicalMeta({
      pharmacyId: PHARMACY, consultationId: id,
      clinicalMeta: { conditions: ['HTA'], meds: 'Médicament fictif', bpTreatmentStatus: 'yes' },
      channel: 'phone',
    });
    service.staffAddVital({
      pharmacyId: PHARMACY, consultationId: id, actor: 'tech', kind: 'blood-pressure',
      measuredOn: '2026-11-11', sbp: 138, dbp: 86, pulse: 74, note: 'Domicile',
    });
    service.staffAddDocument({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', filename: 'résultat fictif.pdf',
      mimeType: 'application/pdf', dataBase64: base64(PDF_BYTES), contextNote: 'Contexte fictif',
    });
    const exported = service.createBackup({ pharmacyId: PHARMACY });
    assert.equal(exported.ok, true, JSON.stringify(exported));
    const payload = decryptBackup(key, PHARMACY, exported.envelope);
    assert.equal(payload.version, 4);
    assert.equal(payload.data.vitals.length, 1);
    assert.equal(payload.data.documents.length, 1);

    const targetStore = new ConsultationStore(':memory:');
    const targetService = createConsultationService({
      store: targetStore, backupKey: key, backupDir: dir, now: () => PRESENT,
    });
    try {
      const preview = targetService.restoreBackup({ pharmacyId: PHARMACY, envelope: exported.envelope, preview: true });
      assert.equal(preview.ok, true, JSON.stringify(preview));
      assert.equal(preview.preview.vitals, 1);
      assert.equal(preview.preview.documents, 1);
      const restored = targetService.restoreBackup({ pharmacyId: PHARMACY, envelope: exported.envelope, confirm: true });
      assert.equal(restored.ok, true, JSON.stringify(restored));
      const view = targetService.staffCase({ pharmacyId: PHARMACY, consultationId: id });
      assert.equal(view.consultation.channel, 'phone');
      assert.equal(view.consultation.consent.collection, true);
      assert.equal(view.consultation.clinicalMeta.conditions[0], 'HTA');
      assert.equal(view.vitals.length, 1);
      assert.equal(view.vitals[0].sbp, 138);
      assert.equal(view.documents.length, 1);
      assert.equal(view.documents[0].sizeBytes, PDF_BYTES.length);
      const download = targetService.staffGetDocument({
        pharmacyId: PHARMACY, consultationId: id, documentId: view.documents[0].id,
      });
      assert.equal(download.document.dataBase64, base64(PDF_BYTES));

      // A document whose bytes no longer match its declared type or size refuses the whole restore.
      const tampered = decryptBackup(key, PHARMACY, exported.envelope);
      tampered.data.documents[0].data_base64 = base64(Buffer.from('pas un pdf'));
      const wrongContent = targetService.restoreBackup({
        pharmacyId: PHARMACY, envelope: encryptBackup(key, PHARMACY, tampered), confirm: true,
      });
      assert.equal(wrongContent.code, 'backup-invalid');
      const wrongSize = decryptBackup(key, PHARMACY, exported.envelope);
      wrongSize.data.documents[0].size_bytes += 1;
      assert.equal(targetService.restoreBackup({
        pharmacyId: PHARMACY, envelope: encryptBackup(key, PHARMACY, wrongSize), confirm: true,
      }).code, 'backup-invalid');
      const wrongVital = decryptBackup(key, PHARMACY, exported.envelope);
      wrongVital.data.vitals[0].sbp = 400;
      assert.equal(targetService.restoreBackup({
        pharmacyId: PHARMACY, envelope: encryptBackup(key, PHARMACY, wrongVital), confirm: true,
      }).code, 'backup-invalid');
      const wrongConsent = decryptBackup(key, PHARMACY, exported.envelope);
      wrongConsent.data.consultations[0].consent_json = JSON.stringify({ collection: 'yes' });
      assert.equal(targetService.restoreBackup({
        pharmacyId: PHARMACY, envelope: encryptBackup(key, PHARMACY, wrongConsent), confirm: true,
      }).code, 'backup-invalid');

      // Attachments travel with the scope. Acceptance is bounded to what the 4 MiB envelope can carry,
      // so the pharmacy can never accept a document it has no supported way to restore: the first
      // 1.9 MiB file fits, the next is refused before storage, and a backup of the accepted state
      // still succeeds.
      const bigCase = createConsultation({ store: source, service });
      const fat = Buffer.alloc(1_900_000, 0x41);
      assert.equal(service.staffAddDocument({
        pharmacyId: PHARMACY, consultationId: bigCase.consultation.id, staffUser: 'tech',
        filename: 'gros-0.txt', mimeType: 'text/plain', dataBase64: base64(fat),
      }).ok, true);
      assert.equal(service.staffAddDocument({
        pharmacyId: PHARMACY, consultationId: bigCase.consultation.id, staffUser: 'tech',
        filename: 'gros-1.txt', mimeType: 'text/plain', dataBase64: base64(fat),
      }).code, 'document-storage-full');
      assert.equal(service.createBackup({ pharmacyId: PHARMACY }).ok, true);
    } finally {
      targetStore.close();
    }
  } finally {
    source.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- HTTP surface: document download headers, preview, patients, month ----

async function startHttp(t, options = {}) {
  const store = new ConsultationStore(':memory:');
  const service = createConsultationService({ store, now: () => PRESENT, ...options.serviceOptions });
  const staffAccounts = {
    tech: { pharmacyId: PHARMACY, verify: (password) => password === STAFF_PASSWORD },
    beta: { pharmacyId: BETA, verify: (password) => password === STAFF_PASSWORD },
  };
  const app = express();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  mountConsultation(app, {
    store, service, staffAccounts,
    staffAuth: createStaffAuth({ store, accounts: staffAccounts }),
    sessionKey: randomBytes(32), origin, secureCookies: false,
  });
  t.after(() => { server.close(); store.close(); });
  return { store, service, origin };
}

const cookies = (response) => response.headers.getSetCookie?.()
  ?? (response.headers.get('set-cookie') ? [response.headers.get('set-cookie')] : []);

async function http(origin, target, { method = 'GET', body, cookie, csrf } = {}) {
  const response = await fetch(`${origin}${target}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      origin,
      ...(cookie ? { cookie } : {}),
      ...(csrf ? { 'x-consultation-csrf': csrf } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = response.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await response.json() : await response.arrayBuffer();
  return { response, data };
}

async function staffLogin(origin, username = 'tech') {
  const login = await http(origin, '/consultation/api/staff/login', {
    method: 'POST', body: { username, password: STAFF_PASSWORD },
  });
  assert.equal(login.response.status, 200, JSON.stringify(login.data));
  return { cookie: cookies(login.response)[0].split(';')[0], csrf: login.data.csrf };
}

test('the document download is an authenticated attachment with no-store and nosniff', async (t) => {
  const { service, origin } = await startHttp(t);
  const created = service.staffCreateCase({
    pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'counter',
    publicAnswers: PUBLIC, privateAnswers: PRIVATE,
  });
  const id = created.consultation.id;
  const session = await staffLogin(origin);

  const upload = await http(origin, `/consultation/api/staff/consultations/${id}/documents`, {
    method: 'POST', cookie: session.cookie, csrf: session.csrf,
    body: {
      filename: 'résultat fictif.pdf', mimeType: 'application/pdf',
      dataBase64: base64(PDF_BYTES), contextNote: 'Contexte fictif',
    },
  });
  assert.equal(upload.response.status, 200, JSON.stringify(upload.data));
  const documentId = upload.data.documents[0].id;

  const downloaded = await http(origin, `/consultation/api/staff/consultations/${id}/documents/${documentId}`, {
    cookie: session.cookie,
  });
  assert.equal(downloaded.response.status, 200);
  assert.equal(downloaded.response.headers.get('cache-control'), 'no-store');
  assert.equal(downloaded.response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(downloaded.response.headers.get('content-type'), 'application/pdf');
  assert.match(downloaded.response.headers.get('content-disposition'), /^attachment;/);
  assert.equal(Buffer.from(downloaded.data).equals(PDF_BYTES), true);

  const anonymous = await http(origin, `/consultation/api/staff/consultations/${id}/documents/${documentId}`);
  assert.equal(anonymous.response.status, 401);
  const foreign = await staffLogin(origin, 'beta');
  const foreignGet = await http(origin, `/consultation/api/staff/consultations/${id}/documents/${documentId}`, {
    cookie: foreign.cookie,
  });
  assert.equal(foreignGet.response.status, 404);

  // The bulk route refuses an unsupported media type and an oversized body with typed codes.
  const audio = await http(origin, `/consultation/api/staff/consultations/${id}/documents`, {
    method: 'POST', cookie: session.cookie, csrf: session.csrf,
    body: { filename: 'voix.webm', mimeType: 'audio/webm', dataBase64: base64(Buffer.from('x')) },
  });
  assert.equal(audio.response.status, 415);
  assert.equal(audio.data.code, 'document-type-refused');

  const preview = await http(origin, `/consultation/api/staff/consultations/${id}/preview`, { cookie: session.cookie });
  assert.equal(preview.response.status, 200);
  assert.equal(preview.data.preview.includes(PRIVATE.fullName), true);
  assert.equal(preview.data.deidentifiedPreview.includes(PRIVATE.fullName), false);
  assert.equal(preview.data.calculations.age, 66);

  const patients = await http(origin, '/consultation/api/staff/patients', { cookie: session.cookie });
  assert.equal(patients.response.status, 200);
  assert.equal(patients.data.patients.length, 1);
  const key = patients.data.patients[0].patientId;
  const dossier = await http(origin, `/consultation/api/staff/patients/${encodeURIComponent(key)}`, {
    cookie: session.cookie,
  });
  assert.equal(dossier.response.status, 200, JSON.stringify(dossier.data));
  assert.equal(dossier.data.patient.caseCount, 1);
  const foreignDossier = await http(origin, `/consultation/api/staff/patients/${encodeURIComponent(key)}`, {
    cookie: foreign.cookie,
  });
  assert.equal(foreignDossier.response.status, 404);

  const month = await http(origin, '/consultation/api/calendar/staff/month?month=2026-11', { cookie: session.cookie });
  assert.equal(month.response.status, 200);
  assert.deepEqual(month.data.days, []);
  const badMonth = await http(origin, '/consultation/api/calendar/staff/month?month=nope', { cookie: session.cookie });
  assert.equal(badMonth.response.status, 400);

  // The queue carries the channel and the unread marker without the private layer.
  const queue = await http(origin, '/consultation/api/staff/queue', { cookie: session.cookie });
  assert.equal(queue.response.status, 200);
  assert.equal(queue.data.consultations[0].channel, 'counter');
  assert.equal(JSON.stringify(queue.data.consultations).includes(PRIVATE.dateOfBirth), false);
  assert.equal(JSON.stringify(queue.data.consultations).includes(RAMQ), false);
  // definition.js now carries the eight laboratory panels.
  const definition = await http(origin, '/consultation/definition.js');
  const text = Buffer.from(definition.data).toString('utf8');
  assert.match(text, /export const DEFINITION = /);
  assert.match(text, /"labPanels":\[/);
  assert.match(text, /"chol_total"/);
});

test('the counter case route accepts kind, channel, answers, consent and a block id in one call', async (t) => {
  const { service, store, origin } = await startHttp(t);
  const session = await staffLogin(origin);
  const startsAt = Date.parse('2026-11-20T15:00:00.000Z');
  const blocks = service.staffCreateBlocks({ pharmacyId: PHARMACY, staffUser: 'pharm', startsAt, count: 1 });
  assert.equal(blocks.ok, true);
  const created = await http(origin, '/consultation/api/staff/cases', {
    method: 'POST', cookie: session.cookie, csrf: session.csrf,
    body: {
      locale: 'fr', kind: 'consultation', channel: 'phone',
      publicAnswers: PUBLIC, privateAnswers: { ...PRIVATE, phone: '514 555 0199' },
      consent: { collection: true, recordRetention: true, deidentifiedAiHelp: false },
      blockId: blocks.blocks[0].id,
    },
  });
  assert.equal(created.response.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.consultation.kind, 'consultation');
  assert.equal(created.data.consultation.channel, 'phone');
  assert.equal(created.data.consultation.status, 'booked');
  assert.equal(created.data.booking.id, blocks.blocks[0].id);
  assert.equal(store.getBlock(blocks.blocks[0].id).state, 'booked');
  const month = await http(origin, '/consultation/api/calendar/staff/month?month=2026-11', { cookie: session.cookie });
  assert.deepEqual(month.data.days, [{ day: '2026-11-20', count: 1 }]);
  // A window taken by the first call cannot be double-booked by a second case.
  const second = await http(origin, '/consultation/api/staff/cases', {
    method: 'POST', cookie: session.cookie, csrf: session.csrf,
    body: { locale: 'fr', kind: 'consultation', channel: 'counter', blockId: blocks.blocks[0].id },
  });
  assert.equal(second.response.status, 409);
  assert.equal(second.data.code, 'slot-taken');
  // The failed booking rolled the whole case back.
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 1);
});

test('an attachment is refused BEFORE storage when the tenant would lose its recoverable export', () => {
  const f = fixture();
  try {
    const { consultation } = createConsultation(f);
    const big = base64(Buffer.alloc(1_400_000, 0x61)); // 1.4 MB of "a": plausible TXT, under 2 MB
    const first = f.service.staffAddDocument({
      pharmacyId: PHARMACY, consultationId: consultation.id, staffUser: 'tech',
      filename: 'contexte-1.txt', mimeType: 'text/plain', dataBase64: big,
    });
    assert.equal(first.ok, true, JSON.stringify(first));
    const second = f.service.staffAddDocument({
      pharmacyId: PHARMACY, consultationId: consultation.id, staffUser: 'tech',
      filename: 'contexte-2.txt', mimeType: 'text/plain', dataBase64: big,
    });
    // The 4 MiB encrypted envelope cannot carry more than the bounded tenant budget, so the second
    // upload is refused instead of being accepted into a state with no supported recovery.
    assert.equal(second.code, 'document-storage-full');
    assert.equal(f.store.listDocuments(consultation.id).length, 1);
    // A smaller file still fits.
    const small = f.service.staffAddDocument({
      pharmacyId: PHARMACY, consultationId: consultation.id, staffUser: 'tech',
      filename: 'contexte-3.txt', mimeType: 'text/plain', dataBase64: base64(Buffer.from('petit contexte fictif')),
    });
    assert.equal(small.ok, true, JSON.stringify(small));
    assert.equal(f.store.listDocuments(consultation.id).length, 2);
  } finally {
    f.close();
  }
});

test('the assisted-submit route is authenticated, consented, attributable and idempotent', async (t) => {
  const { service, origin } = await startHttp(t);
  const created = service.staffCreateCase({
    pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'counter',
    privateAnswers: { fullName: 'Patient Fictif Assistance', dateOfBirth: '1985-04-12' },
  });
  const id = created.consultation.id;
  const session = await staffLogin(origin);

  // Unauthenticated and unknown-case calls fail closed.
  const anonymous = await http(origin, `/consultation/api/staff/consultations/${id}/assisted-submit`, {
    method: 'POST', body: { revision: 0 },
  });
  assert.equal(anonymous.response.status, 401);
  const missing = await http(origin, '/consultation/api/staff/consultations/00000000-0000-4000-8000-000000000000/assisted-submit', {
    method: 'POST', cookie: session.cookie, csrf: session.csrf, body: { revision: 0, operationId: 'assist-http-none' },
  });
  assert.equal(missing.response.status, 404);

  const body = {
    revision: 0,
    operationId: 'assist-http-0001',
    publicAnswers: { reason: 'Motif fictif saisi au comptoir.', forSelf: 'self' },
    privateAnswers: { fullName: 'Patient Fictif Assistance', dateOfBirth: '1985-04-12' },
    consentDetails: { collection: true, recordRetention: true, deidentifiedAiHelp: false },
  };
  const noConsent = await http(origin, `/consultation/api/staff/consultations/${id}/assisted-submit`, {
    method: 'POST', cookie: session.cookie, csrf: session.csrf,
    body: { ...body, consentDetails: { collection: true, recordRetention: false, deidentifiedAiHelp: false } },
  });
  assert.equal(noConsent.response.status, 409);
  assert.equal(noConsent.data.code, 'consent-required');

  const accepted = await http(origin, `/consultation/api/staff/consultations/${id}/assisted-submit`, {
    method: 'POST', cookie: session.cookie, csrf: session.csrf, body,
  });
  assert.equal(accepted.response.status, 200, JSON.stringify(accepted.data));
  assert.equal(accepted.data.status, 'submitted');
  assert.equal(accepted.data.assistedBy, 'tech');

  // The browser retry after a lost acknowledgement replays to the same operation.
  const replay = await http(origin, `/consultation/api/staff/consultations/${id}/assisted-submit`, {
    method: 'POST', cookie: session.cookie, csrf: session.csrf, body,
  });
  assert.equal(replay.response.status, 200, JSON.stringify(replay.data));
  assert.equal(replay.data.idempotent, true);

  const view = await http(origin, `/consultation/api/staff/consultations/${id}`, { cookie: session.cookie });
  assert.equal(view.data.consultation.originalSource, 'staff-assisted-submission');
  assert.equal(view.data.consultation.assistedBy, 'tech');
  assert.equal(view.data.originalAnswers, null);

  // The pharmacist role still gates attestation, and a non-pharmacist session is refused by role.
  const refused = await http(origin, `/consultation/api/staff/consultations/${id}/review`, {
    method: 'POST', cookie: session.cookie, csrf: session.csrf, body: {},
  });
  assert.equal(refused.response.status, 403);
  assert.equal(refused.data.code, 'role-unverified');
});

test('the dossier route addresses opaque ids and the association route refuses a guess or another tenant', async (t) => {
  const { service, origin } = await startHttp(t);
  const created = service.staffCreateCase({
    pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'counter',
    publicAnswers: PUBLIC, privateAnswers: PRIVATE,
  });
  const other = service.staffCreateCase({
    pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'phone',
    publicAnswers: PUBLIC, privateAnswers: { ...PRIVATE, fullName: 'Patient Fictif Deux' },
  });
  const session = await staffLogin(origin);
  const list = await http(origin, '/consultation/api/staff/patients', { cookie: session.cookie });
  const firstId = list.data.patients.find((row) => row.cases.some((item) => item.id === created.consultation.id)).patientId;
  const secondId = list.data.patients.find((row) => row.cases.some((item) => item.id === other.consultation.id)).patientId;
  assert.match(firstId, /^p_[0-9a-f-]{36}$/);
  assert.equal(JSON.stringify(list.data).includes('ramq:'), false);

  // A RAMQ-shaped or unknown id is not a dossier identifier.
  assert.equal((await http(origin, `/consultation/api/staff/patients/${encodeURIComponent('ramq:ABCD12345678')}`, {
    cookie: session.cookie,
  })).response.status, 404);
  assert.equal((await http(origin, `/consultation/api/staff/patients/${firstId}`, { cookie: session.cookie }))
    .response.status, 200);

  // An unknown id and a dossier that belongs to another pharmacy are both refused.
  assert.equal((await http(origin, `/consultation/api/staff/consultations/${other.consultation.id}/patient`, {
    method: 'POST', cookie: session.cookie, csrf: session.csrf, body: { patientId: 'p_00000000-0000-4000-8000-000000000000' },
  })).response.status, 404);
  const foreign = service.staffCreateCase({
    pharmacyId: BETA, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'counter',
    publicAnswers: PUBLIC, privateAnswers: PRIVATE,
  });
  const foreignId = service.staffPatientList({ pharmacyId: BETA }).patients
    .find((row) => row.cases.some((item) => item.id === foreign.consultation.id)).patientId;
  assert.equal((await http(origin, `/consultation/api/staff/consultations/${other.consultation.id}/patient`, {
    method: 'POST', cookie: session.cookie, csrf: session.csrf, body: { patientId: foreignId },
  })).response.status, 404);

  const linked = await http(origin, `/consultation/api/staff/consultations/${other.consultation.id}/patient`, {
    method: 'POST', cookie: session.cookie, csrf: session.csrf, body: { patientId: firstId },
  });
  assert.equal(linked.response.status, 200, JSON.stringify(linked.data));
  assert.equal(linked.data.patient.patientId, firstId);
  assert.equal(linked.data.patient.caseCount, 2);
});
