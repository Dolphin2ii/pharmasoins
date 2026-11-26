// Selected-case workflow summary: responsibility, callback, missing information and next action.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';

const PHARMACY = 'pharmacie-test-synthetique';
const OTHER = 'pharmacie-synthetique-beta';
const PASSWORD = 'synthetic-pass-1';
const PUBLIC = {
  reason: 'Renouvellement fictif de mon médicament.',
  forSelf: 'self',
  onset: 'Depuis deux jours',
  course: 'progressive',
  associated: 'Aucun autre symptôme rapporté.',
  tried: 'Produit fictif pendant un jour.',
};
const PRIVATE = { fullName: 'Patient Fictif Suivi', phone: '514 555 0188', priorFile: 'no' };

function fixture(now = new Date('2030-01-01T12:00:00.000Z')) {
  const store = new ConsultationStore(':memory:');
  const service = createConsultationService({
    store, now: () => now,
    staffRoleResolver: (user, pharmacyId) => (
      pharmacyId === PHARMACY && String(user).startsWith('pharm') ? 'pharmacist' : 'technician'
    ),
  });
  return { store, service };
}

function submittedCase(service, submissionId = 'ffffffff-dddd-4eee-8fff-000000000001') {
  const registered = service.register({ email: 'workflow@example.test', password: PASSWORD, locale: 'fr' });
  assert.equal(registered.ok, true, JSON.stringify(registered));
  const session = service.sessionFromToken(registered.token);
  const created = service.createConsultation({ accountId: session.account.id, locale: 'fr' });
  const saved = service.saveConsultation({
    accountId: session.account.id, consultationId: created.consultation.id, revision: 0,
    operationId: 'op-workflow-save-1', publicAnswers: PUBLIC, privateAnswers: PRIVATE,
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const submitted = service.submitConsultation({
    accountId: session.account.id, consultationId: created.consultation.id, revision: saved.revision,
    pharmacyId: PHARMACY, publicAnswers: PUBLIC, privateAnswers: PRIVATE, submissionId,
  });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  return created.consultation.id;
}

test('a selected case answers responsibility, callback, missing information and next action', () => {
  const { service } = fixture();
  const id = submittedCase(service);

  const initial = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
  assert.equal(initial.ok, true, JSON.stringify(initial));
  assert.equal(initial.workflow.responsibility.code, 'unassigned');
  assert.equal(initial.workflow.responsibility.owner, 'unassigned');
  assert.equal(initial.workflow.callback.state, 'needed');
  assert.equal(initial.workflow.reportedIntent, null);
  assert.ok(Array.isArray(initial.workflow.missingInformation));
  assert.ok(initial.workflow.missingInformation.includes('product'));

  assert.equal(service.staffAssign({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-fictif' }).ok, true);
  assert.equal(service.staffContactAttempt({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-fictif', outcome: 'reached', note: '',
  }).ok, true);
  const afterContact = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
  assert.equal(afterContact.workflow.responsibility.code, 'review');
  assert.equal(afterContact.workflow.callback.state, 'reached');
  assert.equal(afterContact.workflow.callback.attempts, 1);

  assert.equal(service.staffCreateFollowUp({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-fictif', dueOn: '2030-01-05', priority: 2, note: '',
  }).ok, true);

  const refused = service.staffSetNextAction({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech-fictif', role: 'technician',
    nextAction: 'Appeler le patient.',
  });
  assert.equal(refused.code, 'role-unverified');

  const saved = service.staffSetNextAction({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-fictif', role: 'pharmacist',
    nextAction: 'Vérifier la durée réelle avec le patient.',
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const reopened = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
  assert.equal(reopened.consultation.clinicalMeta.nextAction, 'Vérifier la durée réelle avec le patient.');
  assert.equal(reopened.workflow.nextAction, 'Vérifier la durée réelle avec le patient.');
  assert.equal(reopened.consultation.status, 'submitted', 'the next action never changes the case to billed or paid');

  assert.equal(service.staffCase({ pharmacyId: OTHER, consultationId: id }).code, 'consultation-not-found');
});

test('the next action is bounded, audited by actor and never overwritten by a technician', () => {
  const { service } = fixture();
  const id = submittedCase(service, 'ffffffff-dddd-4eee-8fff-000000000002');
  assert.equal(service.staffSetNextAction({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist', nextAction: 'x'.repeat(201),
  }).code, 'invalid-next-action');
  const before = service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).consultation.clinicalMeta?.nextAction ?? '';
  assert.equal(service.staffSetNextAction({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', role: 'technician', nextAction: 'Tentative fictive.',
  }).code, 'role-unverified');
  const after = service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).consultation.clinicalMeta?.nextAction ?? '';
  assert.equal(after, before);
});

test('owner follows the assigned role, closed cases refuse writes, and the generic route cannot set the next action', () => {
  const { service } = fixture();
  const id = submittedCase(service, 'ffffffff-dddd-4eee-8fff-000000000003');

  assert.equal(service.staffAssign({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech-fictif' }).ok, true);
  assert.equal(service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).workflow.responsibility.owner, 'technician');

  const generic = service.staffUpdateClinicalMeta({
    pharmacyId: PHARMACY, consultationId: id, clinicalMeta: { nextAction: 'Écriture générique fictive', meds: 'Fictif' },
  });
  assert.equal(generic.ok, true, JSON.stringify(generic));
  assert.equal(service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).consultation.clinicalMeta.nextAction ?? '', '');

  assert.equal(service.staffComplete({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-fictif', note: 'Note fictive de fermeture.',
  }).ok, true);
  const closed = service.staffSetNextAction({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-fictif', role: 'pharmacist', nextAction: 'Étape fictive.',
  });
  assert.equal(closed.code, 'not-submittable');
  assert.equal(service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).workflow.responsibility.owner, 'none');
});

test('a next-action change supersedes the review attestation', () => {
  const { service } = fixture();
  const id = submittedCase(service, 'ffffffff-dddd-4eee-8fff-000000000004');
  const attested = service.staffAttestReview({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-fictif', role: 'pharmacist',
  });
  assert.equal(attested.ok, true, JSON.stringify(attested));
  const first = attested.review;
  assert.ok(first);
  const saved = service.staffSetNextAction({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-fictif', role: 'pharmacist',
    nextAction: 'Vérifier la durée réelle.',
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const view = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
  assert.equal(view.currentReview, null, 'a changed next action returns the case to not reviewed');
  assert.ok(view.reviews.some((entry) => entry.id === first.id && entry.supersededAt));
});
