// Bill 67 worksheet: synthetic round-trip, role boundary, confirmation rules and output exclusions.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { PL67_LISTS } from '../clinical/consultation/pl67.mjs';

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
