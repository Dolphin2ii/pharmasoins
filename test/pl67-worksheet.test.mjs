// Bill 67 worksheet: synthetic round-trip, role boundary, confirmation rules and output exclusions.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { decryptBackup, encryptBackup } from '../clinical/consultation/backup.mjs';
import { PL67_LISTS } from '../clinical/consultation/pl67.mjs';
import { IntakeStore } from '../connector/intake-store.mjs';
import { createIntakeService } from '../connector/intake-service.mjs';

const PHARMACY = 'pharmacie-test-synthetique';
const OTHER = 'pharmacie-synthetique-beta';
const PASSWORD = 'synthetic-pass-1';
const PUBLIC = { reason: 'Renouvellement fictif de mon médicament.', forSelf: 'self' };
const PRIVATE = { fullName: 'Patient Fictif PL67', phone: '514 555 0199', priorFile: 'no' };

function fixture(now = new Date('2030-01-01T12:00:00.000Z')) {
  const store = new ConsultationStore(':memory:');
  const service = createConsultationService({ store, now: () => now });
  return { store, service };
}

function submittedCase(service, submissionId = 'eeeeeeee-dddd-4eee-8fff-000000000001') {
  const registered = service.register({ email: 'pl67@example.test', password: PASSWORD, locale: 'fr' });
  assert.equal(registered.ok, true, JSON.stringify(registered));
  const session = service.sessionFromToken(registered.token);
  const created = service.createConsultation({ accountId: session.account.id, locale: 'fr' });
  assert.equal(created.ok, true);
  const saved = service.saveConsultation({
    accountId: session.account.id, consultationId: created.consultation.id, revision: 0,
    operationId: 'op-pl67-save-1', publicAnswers: PUBLIC, privateAnswers: PRIVATE,
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const submitted = service.submitConsultation({
    accountId: session.account.id, consultationId: created.consultation.id, revision: saved.revision,
    pharmacyId: PHARMACY, publicAnswers: PUBLIC, privateAnswers: PRIVATE, submissionId,
  });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  return { id: created.consultation.id, accountId: session.account.id };
}

const FULL = {  serviceDate: '2029-12-20',
  activityCategory: 'renewal',
  authorityBasis: 'Fondement fictif saisi par le pharmacien.',
  coverageBasis: '',
  basisUnknownAcknowledged: true,
  activityRationale: 'Justification fictive de démonstration.',
  citations: [{
    source: 'Source fictive', edition: 'Édition fictive du 19 novembre',
    locator: 'Section fictive', consultedOn: '2029-12-20',
  }],
  lists: {
    requiredConditions: [
      { id: 'service-date', state: 'confirmed', note: '' },
      { id: 'activity-qualifies', state: 'confirmed', note: '' },
      { id: 'product-and-indication', state: 'confirmed', note: '' },
      { id: 'documentation', state: 'missing', note: 'Note fictive manquante' },
    ],
    exclusions: [
      { id: 'product-exclusion', state: 'not-applicable', note: 'Fictif' },
      { id: 'indication-exclusion', state: 'not-applicable', note: 'Fictif' },
      { id: 'qualifier-exclusion', state: 'not-applicable', note: 'Fictif' },
    ],
    documentationPresent: [
      { id: 'assessment-note', state: 'confirmed', note: '' },
      { id: 'activity-rationale', state: 'confirmed', note: '' },
      { id: 'duration', state: 'missing', note: '' },
      { id: 'follow-up-plan', state: 'confirmed', note: '' },
    ],
  },
  unresolvedQuestions: [{ text: 'Question fictive non résolue', by: 'tech-fictif', at: '2030-01-01T12:00:00.000Z' }],
  dimensions: {
    clinicalJudgment: { state: 'pharmacist-confirmed', reason: '' },
    professionalAuthority: { state: 'pharmacist-confirmed', reason: '' },
    reimbursementEligibility: { state: 'needs-information', reason: '', missingItem: 'documentation' },
    claimSubmissionPayment: { state: 'not-applicable', reason: 'Aucune demande pour la démonstration.' },
  },
};

test('worksheet: technician clarifies only; pharmacist confirms with four separate states', () => {
  const { service } = fixture();
  const { id } = submittedCase(service);

  const caseView = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
  assert.equal(caseView.ok, true, JSON.stringify(caseView));
  assert.equal(caseView.workflow.responsibility.code, 'unassigned');
  assert.equal(caseView.workflow.callback.state, 'needed');
  assert.equal(caseView.workflow.reportedIntent, null);

  const refused = service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech-fictif', role: 'technician',
    patch: { serviceDate: '2029-12-20' },
  });
  assert.equal(refused.code, 'role-unverified');

  const clarified = service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech-fictif', role: 'technician',
    patch: { clarification: 'Clarification fictive du technicien.' },
  });
  assert.equal(clarified.ok, true, JSON.stringify(clarified));
  assert.equal(clarified.pl67.clarification, 'Clarification fictive du technicien.');
  assert.equal(clarified.pl67.dimensions.clinicalJudgment.state, 'unknown');

  const saved = service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-fictif', role: 'pharmacist', patch: FULL,
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));

  const blank = service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-fictif', role: 'pharmacist',
    patch: { activityRationale: '   ' },
  });
  assert.equal(blank.code, 'rationale-required');
  assert.equal(service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).currentReview, null);

  const confirmed = service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-fictif', role: 'pharmacist', patch: {},
  });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  assert.equal(confirmed.pl67.confirmed, true);
  assert.equal(confirmed.pl67.dimensions.reimbursementEligibility.state, 'needs-information');
  assert.ok(confirmed.currentReview);
  assert.equal(confirmed.currentReview.reviewer, 'pharm-fictif');

  const reopened = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
  assert.equal(reopened.consultation.clinicalMeta.pl67.dimensions.claimSubmissionPayment.state, 'not-applicable');
  assert.equal(reopened.consultation.clinicalMeta.pl67.unresolvedQuestions.length, 1);
  assert.equal(reopened.consultation.status, 'submitted', 'the worksheet never changes the case to billed or paid');

  // A tenant that is not this pharmacy cannot read the case or its worksheet.
  assert.equal(service.staffCase({ pharmacyId: OTHER, consultationId: id }).code, 'consultation-not-found');

  // The worksheet markers stay out of the tracking projection, the identifying copy and the AI copy.
  const preview = service.staffPreview({ pharmacyId: PHARMACY, consultationId: id });
  for (const marker of ['Justification fictive', 'Question fictive', 'Source fictive']) {
    assert.equal(preview.preview.includes(marker), false, `identifying copy leaked ${marker}`);
    assert.equal(preview.deidentifiedPreview.includes(marker), false, `AI copy leaked ${marker}`);
  }
});

test('worksheet confirmation rejects contradictions and missing dates visibly', () => {
  const { service } = fixture(new Date('2030-01-15T12:00:00.000Z'));
  const { id } = submittedCase(service, 'eeeeeeee-dddd-4eee-8fff-000000000002');
  assert.equal(service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist',
    patch: { serviceDate: '2030-02-01' },
  }).code, 'service-date-future');

  const missing = service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist',
    patch: { ...FULL, serviceDate: '' },
  });
  assert.equal(missing.code, 'service-date-required');
  assert.ok(missing.issues.includes('service-date-required'));

  const notApplicable = service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist',
    patch: { ...FULL, dimensions: { ...FULL.dimensions, clinicalJudgment: { state: 'not-applicable', reason: '' } } },
  });
  assert.equal(notApplicable.code, 'clinicalJudgment-reason-required');

  const noBasis = service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist',
    patch: {
      ...FULL,
      authorityBasis: '',
      basisUnknownAcknowledged: false,
      dimensions: { ...FULL.dimensions, professionalAuthority: { state: 'pharmacist-confirmed', reason: '' } },
    },
  });
  assert.equal(noBasis.code, 'professionalAuthority-basis-required');
});

test('the encrypted backup round-trips the worksheet and its confirmation', () => {
  const key = randomBytes(32);
  const alphaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl67-backup-a-'));
  const betaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl67-backup-b-'));
  const alphaStore = new ConsultationStore(':memory:');
  const alpha = createConsultationService({
    store: alphaStore, backupKey: key, backupDir: alphaDir, staffRoleResolver: () => 'pharmacist',
    now: () => new Date('2030-01-01T12:00:00.000Z'),
  });
  try {
    const { id } = submittedCase(alpha, 'eeeeeeee-dddd-4eee-8fff-000000000003');
    assert.equal(alpha.saveWorksheet({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: FULL,
    }).ok, true);
    assert.equal(alpha.confirmWorksheet({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: {},
    }).ok, true);
    const exported = alpha.createBackup({ pharmacyId: PHARMACY });
    assert.equal(exported.ok, true, JSON.stringify(exported));
    assert.equal(JSON.stringify(exported.envelope).includes('Justification fictive'), false, 'backup is ciphertext');
    const betaStore = new ConsultationStore(':memory:');
    const beta = createConsultationService({
      store: betaStore, backupKey: key, backupDir: betaDir, staffRoleResolver: () => 'pharmacist',
      now: () => new Date('2030-01-01T12:00:00.000Z'),
    });
    try {
      const restored = beta.restoreBackup({ pharmacyId: PHARMACY, envelope: exported.envelope, confirm: true });
      assert.equal(restored.ok, true, JSON.stringify(restored));
      const view = beta.staffCase({ pharmacyId: PHARMACY, consultationId: id });
      assert.equal(view.consultation.clinicalMeta.pl67.confirmed, true);
      assert.equal(view.consultation.clinicalMeta.pl67.dimensions.reimbursementEligibility.state, 'needs-information');
      assert.equal(view.currentReview.reviewer, 'pharm');
    } finally {
      betaStore.close();
      fs.rmSync(betaDir, { recursive: true, force: true });
    }
  } finally {
    alphaStore.close();
    fs.rmSync(alphaDir, { recursive: true, force: true });
  }
});

const DRAFT_BASE = {
  serviceDate: '',
  activityCategory: 'renewal',
  authorityBasis: '',
  coverageBasis: '',
  basisUnknownAcknowledged: false,
  activityRationale: 'Justification fictive.',
  citations: [],
  lists: {
    requiredConditions: PL67_LISTS.requiredConditions.map((id) => ({ id, state: 'confirmed', note: '' })),
    exclusions: PL67_LISTS.exclusions.map((id) => ({ id, state: 'not-applicable', note: 'Fictif' })),
    documentationPresent: PL67_LISTS.documentationPresent.map((id) => ({ id, state: 'confirmed', note: '' })),
  },
  unresolvedQuestions: [],
  dimensions: {
    clinicalJudgment: { state: 'pharmacist-confirmed', reason: '', missingItem: '' },
    professionalAuthority: { state: 'not-applicable', reason: 'Fictif', missingItem: '' },
    reimbursementEligibility: { state: 'not-applicable', reason: 'Fictif', missingItem: '' },
    claimSubmissionPayment: { state: 'not-applicable', reason: 'Fictif', missingItem: '' },
  },
};

test('confirmation without a service date is allowed when authority and coverage are not confirmed', () => {
  const { service } = fixture();
  const { id } = submittedCase(service, 'ffffffff-dddd-4eee-8fff-000000000005');
  const saved = service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: DRAFT_BASE,
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const confirmed = service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: {},
  });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  assert.equal(confirmed.pl67.serviceDate, '');
});

test('a prompt left unverified blocks confirmation and a needs-information state needs a linked missing item', () => {
  const { service } = fixture();
  const { id } = submittedCase(service, 'ffffffff-dddd-4eee-8fff-000000000006');
  const unverified = {
    ...DRAFT_BASE,
    lists: {
      ...DRAFT_BASE.lists,
      requiredConditions: DRAFT_BASE.lists.requiredConditions.map((entry, index) => (
        index === 0 ? { ...entry, state: 'unverified' } : entry
      )),
    },
  };
  assert.equal(service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: unverified,
  }).ok, true);
  const blocked = service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: {},
  });
  assert.equal(blocked.code, 'requiredConditions-unverified');

  const unlinked = {
    ...DRAFT_BASE,
    dimensions: {
      ...DRAFT_BASE.dimensions,
      reimbursementEligibility: { state: 'needs-information', reason: '', missingItem: '' },
    },
  };
  assert.equal(service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: unlinked,
  }).code, 'reimbursementEligibility-missing-item-required');
});

test('no-op and clarification-only saves do not supersede a review; confirmed worksheets are immutable', () => {
  const { service } = fixture();
  const { id } = submittedCase(service, 'ffffffff-dddd-4eee-8fff-000000000007');
  const firstSave = service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: DRAFT_BASE,
  });
  assert.equal(firstSave.ok, true, JSON.stringify(firstSave));
  const attested = service.staffAttestReview({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist',
  });
  assert.equal(attested.ok, true, JSON.stringify(attested));
  const reviewId = attested.review.id;
  const noop = service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: DRAFT_BASE,
  });
  assert.equal(noop.ok, true);
  assert.equal(service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).currentReview?.id, reviewId);

  const clarified = service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', role: 'technician',
    patch: { clarification: 'Precision fictive du technicien.' },
  });
  assert.equal(clarified.ok, true, JSON.stringify(clarified));
  assert.equal(service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).currentReview?.id, reviewId);

  const confirmed = service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: {},
  });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  assert.equal(service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist',
    patch: { activityRationale: 'Autre justification fictive.' },
  }).code, 'worksheet-confirmed');
  assert.ok(service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).currentReview);
});

test('unresolved questions are stamped with the server actor and time', () => {
  const { service } = fixture();
  const { id } = submittedCase(service, 'ffffffff-dddd-4eee-8fff-000000000008');
  const result = service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist',
    patch: { unresolvedQuestions: [{ text: 'Question fictive', by: 'forge', at: '1999-01-01T00:00:00.000Z' }] },
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  const stored = service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).consultation.clinicalMeta.pl67.unresolvedQuestions[0];
  assert.equal(stored.by, 'pharm');
  assert.notEqual(stored.at, '1999-01-01T00:00:00.000Z');
});

test('a first substantive save after review supersedes it and confirmation is one-way', () => {
  const { service } = fixture();
  const { id } = submittedCase(service, 'ffffffff-dddd-4eee-8fff-000000000009');
  assert.equal(service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: DRAFT_BASE,
  }).ok, true);
  const attested = service.staffAttestReview({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist',
  });
  assert.equal(attested.ok, true);
  const changed = service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist',
    patch: { activityRationale: 'Justification fictive modifiée.' },
  });
  assert.equal(changed.ok, true, JSON.stringify(changed));
  assert.equal(service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).currentReview, null);

  const confirmed = service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: {},
  });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  assert.equal(service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: {},
  }).code, 'worksheet-confirmed');

  const meta = service.staffUpdateClinicalMeta({
    pharmacyId: PHARMACY, consultationId: id, clinicalMeta: { meds: 'Médicament fictif' },
  });
  assert.equal(meta.ok, true, JSON.stringify(meta));
  const after = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
  assert.equal(after.consultation.clinicalMeta.pl67.confirmed, false);
  assert.equal(after.currentReview, null);
});

test('the first worksheet save after a review supersedes it and confirmation audits its fields', () => {
  const { service, store } = fixture();
  const { id } = submittedCase(service, 'ffffffff-dddd-4eee-8fff-000000000010');
  const attested = service.staffAttestReview({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist',
  });
  assert.equal(attested.ok, true);
  assert.ok(service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).currentReview);
  const first = service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: DRAFT_BASE,
  });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).currentReview, null);

  const confirmed = service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: {},
  });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  const actions = store.db.prepare("SELECT action FROM clinical_access_audit WHERE action LIKE 'worksheet-change:%'").all()
    .map((row) => row.action);
  assert.ok(actions.includes('worksheet-change:confirmed'));
  assert.ok(actions.includes('worksheet-change:confirmedBy'));
});

test('no-op clinical-meta and next-action saves keep a confirmed worksheet', () => {
  const { service } = fixture();
  const { id } = submittedCase(service, 'ffffffff-dddd-4eee-8fff-000000000011');
  assert.equal(service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: DRAFT_BASE,
  }).ok, true);
  assert.equal(service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: {},
  }).ok, true);
  assert.equal(service.staffUpdateClinicalMeta({
    pharmacyId: PHARMACY, consultationId: id, clinicalMeta: { meds: '' },
  }).ok, true);
  assert.equal(service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).consultation.clinicalMeta.pl67.confirmed, true);
  assert.equal(service.staffSetNextAction({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', nextAction: '',
  }).ok, true);
  assert.equal(service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).consultation.clinicalMeta.pl67.confirmed, true);
});

test('a reordered unresolved question keeps its original author and time', () => {
  const { service } = fixture();
  const { id } = submittedCase(service, 'ffffffff-dddd-4eee-8fff-000000000012');
  const first = service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist',
    patch: { unresolvedQuestions: [{ text: 'Question A' }] },
  });
  assert.equal(first.ok, true);
  const question = service.staffCase({ pharmacyId: PHARMACY, consultationId: id })
    .consultation.clinicalMeta.pl67.unresolvedQuestions[0];
  const reordered = service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'other', role: 'pharmacist',
    patch: { unresolvedQuestions: [{ id: question.id, text: 'Question A', by: 'forge', at: '1999-01-01T00:00:00.000Z' }] },
  });
  assert.equal(reordered.ok, true, JSON.stringify(reordered));
  const stored = service.staffCase({ pharmacyId: PHARMACY, consultationId: id })
    .consultation.clinicalMeta.pl67.unresolvedQuestions[0];
  assert.equal(stored.by, 'pharm');
  assert.equal(stored.at, question.at);
});

test('a same-id question replacement is new and keeps no old attribution', () => {
  const clock = new Date('2030-01-01T12:00:00.000Z');
  const { service } = fixture(clock);
  const { id } = submittedCase(service, 'ffffffff-dddd-4eee-8fff-000000000014');
  assert.equal(service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist',
    patch: { unresolvedQuestions: [{ text: 'Question A' }] },
  }).ok, true);
  const old = service.staffCase({ pharmacyId: PHARMACY, consultationId: id })
    .consultation.clinicalMeta.pl67.unresolvedQuestions[0];
  clock.setUTCMinutes(clock.getUTCMinutes() + 5);
  const replaced = service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'other', role: 'pharmacist',
    patch: { unresolvedQuestions: [{ id: old.id, text: 'Question A remplacée' }] },
  });
  assert.equal(replaced.ok, true, JSON.stringify(replaced));
  const stored = service.staffCase({ pharmacyId: PHARMACY, consultationId: id })
    .consultation.clinicalMeta.pl67.unresolvedQuestions[0];
  assert.equal(stored.text, 'Question A remplacée');
  assert.notEqual(stored.id, old.id);
  assert.equal(stored.by, 'other');
  assert.notEqual(stored.at, old.at);
});

test('a confirm patch audits the fields it changes', () => {
  const { service, store } = fixture();
  const { id } = submittedCase(service, 'ffffffff-dddd-4eee-8fff-000000000015');
  assert.equal(service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: DRAFT_BASE,
  }).ok, true);
  const confirmed = service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist',
    patch: { activityRationale: 'Justification fictive confirmée.' },
  });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  const actions = store.db.prepare("SELECT action FROM clinical_access_audit WHERE action LIKE 'worksheet-change:%'").all()
    .map((row) => row.action);
  assert.ok(actions.includes('worksheet-change:activityRationale'));
  assert.ok(actions.includes('worksheet-change:confirmed'));
});

test('worksheet markers stay out of patient export, preview and AI copy', () => {
  const { service } = fixture();
  const { id } = submittedCase(service, 'ffffffff-dddd-4eee-8fff-000000000013');
  const markers = {
    ...DRAFT_BASE,
    activityRationale: 'MARKER-RATIONALE-FICTIF',
    authorityBasis: 'MARKER-AUTHORITY-FICTIF',
    coverageBasis: 'MARKER-COVERAGE-FICTIF',
    unresolvedQuestions: [{ text: 'MARKER-QUESTION-FICTIVE' }],
  };
  assert.equal(service.saveWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: markers,
  }).ok, true);
  assert.equal(service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: {},
  }).ok, true);
  const preview = service.staffPreview({ pharmacyId: PHARMACY, consultationId: id });
  const view = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
  const exported = service.staffExportPatient({ pharmacyId: PHARMACY, patientId: view.consultation.patientId });
  for (const marker of ['MARKER-RATIONALE-FICTIF', 'MARKER-AUTHORITY-FICTIF', 'MARKER-COVERAGE-FICTIF', 'MARKER-QUESTION-FICTIVE']) {
    assert.equal(preview.preview.includes(marker), false, `preview ${marker}`);
    assert.equal(preview.deidentifiedPreview.includes(marker), false, `AI copy ${marker}`);
    assert.equal(JSON.stringify(exported).includes(marker), false, `patient export ${marker}`);
  }
});

test('public intake with reportedIntent and attestation round-trips through encrypted backup and legacy partial rows restore cleanly', () => {
  const key = randomBytes(32);
  const alphaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl67-intent-a-'));
  const betaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl67-intent-b-'));
  const alphaStore = new ConsultationStore(':memory:');
  const intakeStore = new IntakeStore(':memory:');
  alphaStore.ensurePharmacy(PHARMACY, 'Pharmacie Fictive');
  const now = new Date('2030-01-01T12:00:00.000Z');
  const alpha = createConsultationService({
    store: alphaStore, backupKey: key, backupDir: alphaDir, staffRoleResolver: () => 'pharmacist',
    now: () => now,
  });
  const intake = createIntakeService({
    intakeStore, store: alphaStore,
    pharmacy: { id: PHARMACY, name: 'Pharmacie Fictive', timezone: 'America/Toronto', weeklyHours: Array(7).fill(null), closedDays: [] },
    now: () => now, settings: { trackingTtlMs: 7 * 24 * 60 * 60 * 1000, keyId: '0123456789abcdef0123456789abcdef' },
  });
  try {
    const verified = intake.verifyKey({ code: '0123456789abcdef0123456789abcdef' });
    assert.equal(verified.ok, true);
    const created = intake.createIntake({ locale: 'fr', keyVerification: verified.keyVerification });
    assert.equal(created.ok, true);
    const saved = intake.save({
      capability: created.capability, revision: 0, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      intent: 'renewal', operationId: 'op_intent_backup_1',
    });
    assert.equal(saved.ok, true);
    const submitted = intake.submit({
      capability: created.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId: 'eeeeeeee-dddd-4eee-8fff-000000000020', intent: 'renewal', consent: true,
    });
    assert.equal(submitted.ok, true, JSON.stringify(submitted));

    const submittedId = alphaStore.db.prepare('SELECT id FROM consultations WHERE submission_id = ?')
      .get('eeeeeeee-dddd-4eee-8fff-000000000020').id;

    // Also create a second case modelling a legacy un-normalized partial row before review attestation.
    const { id: legacyId } = submittedCase(alpha, 'eeeeeeee-dddd-4eee-8fff-000000000021');
    alphaStore.db.prepare('UPDATE consultations SET clinical_meta_json = ? WHERE id = ?')
      .run(JSON.stringify({ pl67: { reportedIntent: 'renewal' } }), legacyId);

    assert.equal(alpha.staffAttestReview({
      pharmacyId: PHARMACY, consultationId: submittedId, staffUser: 'pharm', role: 'pharmacist',
    }).ok, true);
    assert.equal(alpha.staffAttestReview({
      pharmacyId: PHARMACY, consultationId: legacyId, staffUser: 'pharm', role: 'pharmacist',
    }).ok, true);

    const exported = alpha.createBackup({ pharmacyId: PHARMACY });
    assert.equal(exported.ok, true, JSON.stringify(exported));

    const betaStore = new ConsultationStore(':memory:');
    const beta = createConsultationService({
      store: betaStore, backupKey: key, backupDir: betaDir, staffRoleResolver: () => 'pharmacist',
      now: () => now,
    });
    try {
      const restored = beta.restoreBackup({ pharmacyId: PHARMACY, envelope: exported.envelope, confirm: true });
      assert.equal(restored.ok, true, JSON.stringify(restored));
      for (const id of [submittedId, legacyId]) {
        const view = beta.staffCase({ pharmacyId: PHARMACY, consultationId: id });
        assert.equal(view.consultation.clinicalMeta.pl67.reportedIntent, 'renewal');
        assert.ok(view.currentReview, `review preserved for ${id}`);
      }
    } finally {
      betaStore.close();
      fs.rmSync(betaDir, { recursive: true, force: true });
    }
  } finally {
    alphaStore.close();
    intakeStore.close?.();
    fs.rmSync(alphaDir, { recursive: true, force: true });
  }
});

test('full-size valid Bill 67 worksheets exceeding 16 KiB round-trip through encrypted backup', () => {
  const key = randomBytes(32);
  const alphaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl67-big-a-'));
  const betaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl67-big-b-'));
  const alphaStore = new ConsultationStore(':memory:');
  const alpha = createConsultationService({
    store: alphaStore, backupKey: key, backupDir: alphaDir, staffRoleResolver: () => 'pharmacist',
    now: () => new Date('2030-01-01T12:00:00.000Z'),
  });
  try {
    const { id } = submittedCase(alpha, 'eeeeeeee-dddd-4eee-8fff-000000000022');
    const largePatch = {
      ...FULL,
      authorityBasis: 'A'.repeat(900),
      coverageBasis: 'B'.repeat(900),
      activityRationale: 'R'.repeat(3900),
      citations: Array.from({ length: 5 }, (_, i) => ({
        source: `Source-${i}-${'S'.repeat(180)}`,
        edition: `Edition-${i}-${'E'.repeat(100)}`,
        locator: `Locator-${i}-${'L'.repeat(180)}`,
        consultedOn: '2029-12-20',
      })),
      unresolvedQuestions: Array.from({ length: 20 }, (_, i) => ({
        text: `Question-${i}-${'Q'.repeat(450)}`,
      })),
    };
    const saved = alpha.saveWorksheet({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', patch: largePatch,
    });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const rawMeta = alphaStore.db.prepare('SELECT clinical_meta_json FROM consultations WHERE id = ?').get(id).clinical_meta_json;
    assert.ok(rawMeta.length > 16384, `expected serialized clinical_meta_json > 16384, got ${rawMeta.length}`);

    const exported = alpha.createBackup({ pharmacyId: PHARMACY });
    assert.equal(exported.ok, true, JSON.stringify(exported));

    const betaStore = new ConsultationStore(':memory:');
    const beta = createConsultationService({
      store: betaStore, backupKey: key, backupDir: betaDir, staffRoleResolver: () => 'pharmacist',
      now: () => new Date('2030-01-01T12:00:00.000Z'),
    });
    try {
      const restored = beta.restoreBackup({ pharmacyId: PHARMACY, envelope: exported.envelope, confirm: true });
      assert.equal(restored.ok, true, JSON.stringify(restored));
      const view = beta.staffCase({ pharmacyId: PHARMACY, consultationId: id });
      assert.equal(view.consultation.clinicalMeta.pl67.unresolvedQuestions.length, 20);
      assert.equal(view.consultation.clinicalMeta.pl67.activityRationale.length, 3900);
    } finally {
      betaStore.close();
      fs.rmSync(betaDir, { recursive: true, force: true });
    }
  } finally {
    alphaStore.close();
    fs.rmSync(alphaDir, { recursive: true, force: true });
  }
});

test('confirmWorksheet stamps unresolved questions server-side and permits unknown coverage/claim dimensions', () => {
  const { service } = fixture(new Date('2030-01-15T12:00:00.000Z'));
  const { id } = submittedCase(service, 'eeeeeeee-dddd-4eee-8fff-000000000023');
  const unknownCoveragePatch = {
    ...DRAFT_BASE,
    serviceDate: '2030-01-10',
    authorityBasis: 'Fondement fictif',
    dimensions: {
      clinicalJudgment: { state: 'pharmacist-confirmed', reason: '', missingItem: '' },
      professionalAuthority: { state: 'pharmacist-confirmed', reason: '', missingItem: '' },
      reimbursementEligibility: { state: 'unknown', reason: '', missingItem: '' },
      claimSubmissionPayment: { state: 'unknown', reason: '', missingItem: '' },
    },
    unresolvedQuestions: [
      { id: 'forged-id', text: 'Question forgée', by: 'spoofed-actor', at: '1999-01-01T00:00:00.000Z' },
    ],
  };

  // Clinical judgment or authority left unknown still fails completion.
  const missingClinical = service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'real-pharm', role: 'pharmacist',
    patch: {
      ...unknownCoveragePatch,
      dimensions: { ...unknownCoveragePatch.dimensions, clinicalJudgment: { state: 'unknown', reason: '', missingItem: '' } },
    },
  });
  assert.equal(missingClinical.code, 'clinicalJudgment-required');

  const missingAuthority = service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'real-pharm', role: 'pharmacist',
    patch: {
      ...unknownCoveragePatch,
      dimensions: { ...unknownCoveragePatch.dimensions, professionalAuthority: { state: 'unknown', reason: '', missingItem: '' } },
    },
  });
  assert.equal(missingAuthority.code, 'professionalAuthority-required');

  // Finalizing with unknown reimbursement/claim succeeds and overrides forged question attribution.
  const confirmed = service.confirmWorksheet({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'real-pharm', role: 'pharmacist',
    patch: unknownCoveragePatch,
  });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  assert.equal(confirmed.pl67.dimensions.reimbursementEligibility.state, 'unknown');
  assert.equal(confirmed.pl67.dimensions.claimSubmissionPayment.state, 'unknown');
  const storedQuestion = confirmed.pl67.unresolvedQuestions[0];
  assert.notEqual(storedQuestion.id, 'forged-id');
  assert.equal(storedQuestion.by, 'real-pharm');
  assert.notEqual(storedQuestion.at, '1999-01-01T00:00:00.000Z');
  assert.equal(storedQuestion.at, confirmed.pl67.confirmedAt);
});

test('previous-version (9670d09) attested intake backup restores, round-trips again, and fails closed on tampering', () => {
  const legacyCanonicalJson = (value) => {
    if (Array.isArray(value)) return `[${value.map(legacyCanonicalJson).join(',')}]`;
    if (value && typeof value === 'object') {
      const keys = Object.keys(value).sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${legacyCanonicalJson(value[k])}`).join(',')}}`;
    }
    return JSON.stringify(value ?? null);
  };
  const legacySha256 = (value) => createHash('sha256').update(value).digest('hex');

  const key = randomBytes(32);
  const alphaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl67-9670d09-a-'));
  const betaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl67-9670d09-b-'));
  const gammaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl67-9670d09-c-'));
  const alphaStore = new ConsultationStore(':memory:');
  const intakeStore = new IntakeStore(':memory:');
  alphaStore.ensurePharmacy(PHARMACY, 'Pharmacie Fictive');
  const now = new Date('2030-01-01T12:00:00.000Z');
  const alpha = createConsultationService({
    store: alphaStore, backupKey: key, backupDir: alphaDir, staffRoleResolver: () => 'pharmacist',
    now: () => now,
  });
  const intake = createIntakeService({
    intakeStore, store: alphaStore,
    pharmacy: { id: PHARMACY, name: 'Pharmacie Fictive', timezone: 'America/Toronto', weeklyHours: Array(7).fill(null), closedDays: [] },
    now: () => now, settings: { trackingTtlMs: 7 * 24 * 60 * 60 * 1000, keyId: '0123456789abcdef0123456789abcdef' },
  });
  try {
    const verified = intake.verifyKey({ code: '0123456789abcdef0123456789abcdef' });
    assert.equal(verified.ok, true);
    const created = intake.createIntake({ locale: 'fr', keyVerification: verified.keyVerification });
    assert.equal(created.ok, true);
    const saved = intake.save({
      capability: created.capability, revision: 0, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      intent: 'renewal', operationId: 'op_9670d09_fixture_1',
    });
    assert.equal(saved.ok, true);
    const submitted = intake.submit({
      capability: created.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId: 'eeeeeeee-dddd-4eee-8fff-000000000024', intent: 'renewal', consent: true,
    });
    assert.equal(submitted.ok, true, JSON.stringify(submitted));

    const caseId = alphaStore.db.prepare('SELECT id FROM consultations WHERE submission_id = ?')
      .get('eeeeeeee-dddd-4eee-8fff-000000000024').id;
    const baseExport = alpha.createBackup({ pharmacyId: PHARMACY });
    assert.equal(baseExport.ok, true);
    const legacyPayload = decryptBackup(key, PHARMACY, baseExport.envelope);
    const row = legacyPayload.data.consultations.find((entry) => entry.id === caseId);
    assert.ok(row);

    // Model exact 9670d09 storage & v2 attestation digest computed over unexpanded { pl67: { reportedIntent: 'renewal' } }.
    const rawLegacyMeta = { pl67: { reportedIntent: 'renewal' } };
    row.clinical_meta_json = JSON.stringify(rawLegacyMeta);
    const legacyDigest = legacySha256(legacyCanonicalJson({
      version: 2,
      id: row.id,
      kind: row.kind ?? 'consultation',
      formVersion: row.form_version ?? 'consultation-v1',
      revision: row.revision,
      locale: row.locale,
      publicAnswers: JSON.parse(row.public_answers),
      privateAnswers: JSON.parse(row.private_answers),
      finalComment: row.final_comment ?? '',
      patientMessages: [],
      labs: [],
      vitals: [],
      documents: [],
      clinicalMeta: rawLegacyMeta,
      provenance: {
        source: row.original_source,
        originalPublic: JSON.parse(row.original_public_answers),
        originalPrivate: JSON.parse(row.original_private_answers),
        baselinePublic: null,
        baselinePrivate: null,
        submittedPublic: JSON.parse(row.submitted_public_answers),
        submittedPrivate: JSON.parse(row.submitted_private_answers),
      },
    }));
    legacyPayload.data.reviews = [{
      id: 'rev-legacy-9670d09-1',
      consultation_id: row.id,
      pharmacy_id: PHARMACY,
      reviewer: 'pharm',
      role: 'pharmacist',
      digest: legacyDigest,
      digest_version: 2,
      revision: row.revision,
      created_at: now.toISOString(),
      superseded_at: null,
      superseded_reason: null,
    }];
    const legacyEnvelope = encryptBackup(key, PHARMACY, legacyPayload);

    // 1. Restoring the true 9670d09 backup succeeds and preserves reportedIntent & verified currentReview.
    const betaStore = new ConsultationStore(':memory:');
    const beta = createConsultationService({
      store: betaStore, backupKey: key, backupDir: betaDir, staffRoleResolver: () => 'pharmacist',
      now: () => now,
    });
    let secondEnvelope;
    try {
      const restored = beta.restoreBackup({ pharmacyId: PHARMACY, envelope: legacyEnvelope, confirm: true });
      assert.equal(restored.ok, true, JSON.stringify(restored));
      const view = beta.staffCase({ pharmacyId: PHARMACY, consultationId: caseId });
      assert.equal(view.consultation.clinicalMeta.pl67.reportedIntent, 'renewal');
      assert.equal(view.currentReview?.digest, legacyDigest);
      const idempotent = beta.staffAttestReview({
        pharmacyId: PHARMACY, consultationId: caseId, staffUser: 'pharm', role: 'pharmacist',
      });
      assert.equal(idempotent.ok, true);
      assert.equal(idempotent.idempotent, true);

      // 2. A second createBackup() -> restoreBackup() round-trip from the restored store also succeeds.
      const second = beta.createBackup({ pharmacyId: PHARMACY });
      assert.equal(second.ok, true, JSON.stringify(second));
      secondEnvelope = second.envelope;
    } finally {
      betaStore.close();
      fs.rmSync(betaDir, { recursive: true, force: true });
    }

    const gammaStore = new ConsultationStore(':memory:');
    const gamma = createConsultationService({
      store: gammaStore, backupKey: key, backupDir: gammaDir, staffRoleResolver: () => 'pharmacist',
      now: () => now,
    });
    try {
      const restoredAgain = gamma.restoreBackup({ pharmacyId: PHARMACY, envelope: secondEnvelope, confirm: true });
      assert.equal(restoredAgain.ok, true, JSON.stringify(restoredAgain));
      const viewAgain = gamma.staffCase({ pharmacyId: PHARMACY, consultationId: caseId });
      assert.equal(viewAgain.consultation.clinicalMeta.pl67.reportedIntent, 'renewal');
      assert.equal(viewAgain.currentReview?.digest, legacyDigest);
    } finally {
      gammaStore.close();
      fs.rmSync(gammaDir, { recursive: true, force: true });
    }

    // 3. Tampering with reportedIntent, adding metadata fields, or altering answers/provenance fails closed with zero DB writes.
    const tamperMutations = [
      ['reportedIntent', (target) => { target.clinical_meta_json = JSON.stringify({ pl67: { reportedIntent: 'other' } }); }],
      ['added-meta-top', (target) => { target.clinical_meta_json = JSON.stringify({ pl67: { reportedIntent: 'renewal' }, meds: 'Tampered' }); }],
      ['added-meta-pl67', (target) => { target.clinical_meta_json = JSON.stringify({ pl67: { reportedIntent: 'renewal', clarification: 'Tampered' } }); }],
      ['altered-answers', (target) => {
        const pub = { ...JSON.parse(target.public_answers), reason: 'Tampered reason' };
        target.public_answers = JSON.stringify(pub);
      }],
      ['altered-provenance', (target) => {
        const pub = { ...JSON.parse(target.original_public_answers), reason: 'Tampered provenance' };
        target.public_answers = JSON.stringify(pub);
        target.original_public_answers = JSON.stringify(pub);
        target.submitted_public_answers = JSON.stringify(pub);
      }],
    ];
    for (const [label, mutate] of tamperMutations) {
      const tamperedPayload = structuredClone(legacyPayload);
      mutate(tamperedPayload.data.consultations.find((entry) => entry.id === caseId));
      const tamperedEnvelope = encryptBackup(key, PHARMACY, tamperedPayload);
      const tDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl67-tamper-'));
      const tStore = new ConsultationStore(':memory:');
      const tService = createConsultationService({
        store: tStore, backupKey: key, backupDir: tDir, staffRoleResolver: () => 'pharmacist',
        now: () => now,
      });
      try {
        const res = tService.restoreBackup({ pharmacyId: PHARMACY, envelope: tamperedEnvelope, confirm: true });
        assert.equal(res.ok, false, `tamper ${label} must fail`);
        assert.equal(res.code, 'backup-invalid', `tamper ${label} code`);
        assert.equal(tStore.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 0, `tamper ${label} zero consultations`);
        assert.equal(tStore.db.prepare('SELECT COUNT(*) AS n FROM consultation_reviews').get().n, 0, `tamper ${label} zero reviews`);
      } finally {
        tStore.close();
        fs.rmSync(tDir, { recursive: true, force: true });
      }
    }
  } finally {
    alphaStore.close();
    intakeStore.close?.();
    fs.rmSync(alphaDir, { recursive: true, force: true });
  }
});
