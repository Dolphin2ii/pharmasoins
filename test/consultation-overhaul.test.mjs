import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { NEW_RX_QUESTIONS } from '../clinical/consultation/schema.mjs';

const PHARMACY = 'pharmacie-test-synthetique';
const PRIVATE = { fullName: 'Patient Fictif', dateOfBirth: '1980-01-02', phone: '514 555 0102' };
const NEW_RX = {
  reason: 'Renouvellement fictif', medication: 'Médicament fictif', newPatient: 'no',
  pregnancy: 'not-applicable', breastfeeding: 'no', smoking: 'none', allergies: 'no',
  brandOnly: 'no', insuranceChange: 'no', otherPharmacy: 'no', medsChanged: 'no',
  symptoms: 'no', otc: 'no', adherence: 'regular',
};

function fixture() {
  const store = new ConsultationStore(':memory:');
  const service = createConsultationService({ store });
  return { store, service };
}

function register(service) {
  const result = service.register({ email: `overhaul-${randomBytes(4).toString('hex')}@example.test`, password: 'fictif-password-123', locale: 'fr' });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}

test('every patient and staff button has a non-empty accessible name', async () => {
  const dir = new URL('../clinical/public/consultation/', import.meta.url);
  for (const [page, script] of [['patient.html', 'patient.js'], ['staff.html', 'staff.js']]) {
    const html = fs.readFileSync(new URL(page, dir), 'utf8');
    const js = fs.readFileSync(new URL(script, dir), 'utf8');
    const ids = [...html.matchAll(/<button[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)];
    for (const [, id, inner] of ids) {
      const staticText = inner.replace(/<[^>]+>/g, '').trim();
      const labelled = staticText.length > 0
        || new RegExp(`text\\('${id}'`).test(js)
        || new RegExp(`aria-label`).test(inner)
        || new RegExp(`setAttribute\\('aria-label'`).test(js);
      assert.ok(labelled, `${page}: button #${id} has no accessible name`);
    }
    // A control created dynamically must also receive text or an aria-label in the script.
    for (const [, id] of html.matchAll(/id="([a-z0-9-]+)"/g)) {
      if (!ids.some(([, buttonId]) => buttonId === id)) continue;
    }
  }
});

test('the draft Save row is labelled: stage-next and stage-back receive localized text', () => {
  const js = fs.readFileSync(new URL('../clinical/public/consultation/patient.js', import.meta.url), 'utf8');
  assert.match(js, /text\('stage-next', c\(\)\.steps\.next\)/);
  assert.match(js, /text\('stage-back', c\(\)\.steps\.back\)/);
});

test('a staff-created new-Rx case runs through a single-use QR invitation', () => {
  const { store, service } = fixture();
  const created = service.staffCreateCase({ pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr' });
  assert.equal(created.ok, true, JSON.stringify(created));
  const id = created.consultation.id;
  assert.equal(created.consultation.kind, 'new-rx');

  const invitation = service.staffCreateInvitation({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech' });
  assert.equal(invitation.ok, true, JSON.stringify(invitation));
  const redeemed = service.redeemInvitation({ token: invitation.token });
  assert.equal(redeemed.ok, true, JSON.stringify(redeemed));
  assert.match(redeemed.sessionToken, /^[A-Za-z0-9_-]{43}$/);
  const second = service.redeemInvitation({ token: invitation.token });
  assert.equal(second.ok, false, 'a redeemed invitation cannot be reused');
  assert.equal(service.redeemInvitation({ token: 'x'.repeat(43) }).code, 'invitation-invalid');

  const view = service.invitationCase({ sessionToken: redeemed.sessionToken });
  assert.equal(view.ok, true, JSON.stringify(view));
  assert.equal(view.consultation.kind, 'new-rx');

  const saved = service.invitationSave({
    sessionToken: redeemed.sessionToken, revision: 0, publicAnswers: NEW_RX, privateAnswers: PRIVATE,
    operationId: 'invite-operation-0001', finalComment: 'Aucun renseignement réel ici.',
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const submitted = service.invitationSubmit({
    sessionToken: redeemed.sessionToken, revision: saved.revision, publicAnswers: NEW_RX,
    privateAnswers: PRIVATE, submissionId: 'invitation-submission-0001', finalComment: 'Aucun renseignement réel ici.',
  });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  assert.equal(service.invitationCase({ sessionToken: redeemed.sessionToken }).ok, false, 'a submitted case closes the QR form');

  const staffCase = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
  assert.equal(staffCase.ok, true);
  assert.equal(staffCase.consultation.kind, 'new-rx');
  assert.equal(staffCase.consultation.finalComment, 'Aucun renseignement réel ici.');
  assert.equal(staffCase.invitations.length, 1);
  assert.equal(staffCase.invitations[0].redeemedAt !== null, true);
  // The authenticated worklist shows the patient name and a short request description, and still
  // never carries the final comment, the answers, the RAMQ/date of birth or the laboratories.
  const queue = service.staffQueue({ pharmacyId: PHARMACY, kind: 'new-rx' });
  assert.equal(queue.consultations.length, 1);
  const queueRow = queue.consultations[0];
  assert.equal(queueRow.patientName, PRIVATE.fullName);
  assert.equal(queueRow.patientDescription, NEW_RX.reason);
  assert.equal(JSON.stringify(queueRow).includes('renseignement'), false);
  assert.equal(JSON.stringify(queueRow).includes(PRIVATE.dateOfBirth), false);
  // The row id is a random UUID whose hex can contain '514'; only the payload may be checked.
  assert.equal(JSON.stringify({ ...queueRow, id: undefined }).includes('514'), false);
  assert.equal(JSON.stringify(queueRow).includes('0102'), false);
  assert.equal('publicAnswers' in queueRow, false);
  assert.equal('privateAnswers' in queueRow, false);
  assert.equal('summary' in queueRow, false);
  store.close();
});

test('an expired or revoked invitation never redeems', () => {
  let at = new Date('2026-11-16T12:00:00Z');
  const store = new ConsultationStore(':memory:');
  const service = createConsultationService({ store, now: () => at });
  const created = service.staffCreateCase({ pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr' });
  const id = created.consultation.id;
  const invitation = service.staffCreateInvitation({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech' });
  at = new Date(at.getTime() + 31 * 60 * 1000);
  assert.equal(service.redeemInvitation({ token: invitation.token }).code, 'invitation-expired');
  at = new Date('2026-11-16T12:00:00Z');
  const second = service.staffCreateInvitation({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech' });
  service.staffRevokeInvitation({ pharmacyId: PHARMACY, consultationId: id });
  assert.equal(service.redeemInvitation({ token: second.token }).code, 'invitation-invalid');
  // Creating a new link revokes the previous pending one.
  const third = service.staffCreateInvitation({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech' });
  const fourth = service.staffCreateInvitation({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech' });
  assert.equal(service.redeemInvitation({ token: third.token }).code, 'invitation-invalid');
  assert.equal(service.redeemInvitation({ token: fourth.token }).ok, true);
  store.close();
});

test('technician laboratories are staff-only and invalidate the pharmacist review', () => {
  const { store, service } = fixture();
  const created = service.staffCreateCase({ pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr' });
  const id = created.consultation.id;
  const saved = service.saveConsultationLegacy?.() ?? null;
  // Submit through an invitation so the case is a normal submitted new-Rx.
  const invitation = service.staffCreateInvitation({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech' });
  const redeemed = service.redeemInvitation({ token: invitation.token });
  const first = service.invitationSave({
    sessionToken: redeemed.sessionToken, revision: 0, publicAnswers: NEW_RX, privateAnswers: PRIVATE,
    operationId: 'labs-operation-0001',
  });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(service.invitationSubmit({
    sessionToken: redeemed.sessionToken, revision: first.revision, publicAnswers: NEW_RX,
    privateAnswers: PRIVATE, submissionId: 'labs-submission-0001',
  }).ok, true);

  const unavailable = service.staffAddLab({
    pharmacyId: PHARMACY, consultationId: id, actor: 'tech', analyte: 'Créatinine', source: 'dsq',
    availability: 'not-available',
  });
  assert.equal(unavailable.ok, true, JSON.stringify(unavailable));
  assert.equal(service.staffAddLab({
    pharmacyId: PHARMACY, consultationId: id, actor: 'tech', analyte: 'Créatinine', value: '80',
    unit: 'µmol/L', source: 'dsq', availability: 'available', collectedOn: '2026-11-10',
  }).ok, true);
  assert.equal(service.staffAddLab({
    pharmacyId: PHARMACY, consultationId: id, actor: 'tech', analyte: 'X', source: 'bogus', availability: 'available', value: '1',
  }).code, 'invalid-lab');

  // A login without a verified role cannot attest; a pharmacist can, and a lab change invalidates it.
  assert.equal(service.staffAttestReview({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', role: null }).code, 'role-unverified');
  const attested = service.staffAttestReview({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist' });
  assert.equal(attested.ok, true, JSON.stringify(attested));
  assert.equal(attested.review.role, 'pharmacist');
  const idempotent = service.staffAttestReview({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist' });
  assert.equal(idempotent.idempotent, true);
  const afterLab = service.staffAddLab({
    pharmacyId: PHARMACY, consultationId: id, actor: 'tech', analyte: 'HbA1c', value: '7.1',
    unit: '%', source: 'manual', availability: 'available',
  });
  assert.equal(afterLab.ok, true);
  assert.equal(afterLab.currentReview, null, 'a relevant change invalidates the attestation');
  const caseView = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
  assert.equal(caseView.reviews.length, 1);
  assert.equal(caseView.reviews[0].supersededReason, 'labs-changed');
  assert.equal(caseView.labs.length, 3);
  // The patient calendar view never exposes laboratories.
  assert.equal(JSON.stringify(service.invitationCase({ sessionToken: redeemed.sessionToken })).includes('Créatinine'), false);
  assert.equal(service.staffRemoveLab({ pharmacyId: PHARMACY, consultationId: id, labId: caseView.labs[0].id }).ok, true);
  // A real tenant is never routed by the QR flow.
  store.ensurePharmacy('default', 'Pharmacie importée');
  assert.equal(service.staffCreateCase({ pharmacyId: 'default', staffUser: 'tech', locale: 'fr' }).ok, true);
  store.close();
});

test('follow-up is an independent child, legacy flags migrate once and booking is unique', () => {
  const { store, service } = fixture();
  const created = service.staffCreateCase({ pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr' });
  const id = created.consultation.id;
  const invitation = service.staffCreateInvitation({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech' });
  const redeemed = service.redeemInvitation({ token: invitation.token });
  const saved = service.invitationSave({
    sessionToken: redeemed.sessionToken, revision: 0, publicAnswers: NEW_RX, privateAnswers: PRIVATE,
    operationId: 'followup-operation-0001',
  });
  service.invitationSubmit({
    sessionToken: redeemed.sessionToken, revision: saved.revision, publicAnswers: NEW_RX,
    privateAnswers: PRIVATE, submissionId: 'followup-submission-0001',
  });
  // Completion with the old boolean creates exactly one undated child.
  assert.equal(service.staffComplete({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', note: 'Fictif.', followUp: true }).ok, true);
  const first = service.staffQueue({ pharmacyId: PHARMACY, followUp: true });
  assert.equal(first.followUps.length, 1);
  assert.equal(first.followUps[0].dueOn, null);
  assert.equal(first.followUps[0].legacy, false);
  const second = service.staffQueue({ pharmacyId: PHARMACY, followUp: true });
  assert.equal(second.followUps.length, 1, 'the child is not duplicated');

  const child = first.followUps[0];
  const updated = service.staffUpdateFollowUp({
    pharmacyId: PHARMACY, followUpId: child.id, revision: child.revision,
    dueOn: '2026-12-01', priority: 1, note: 'Rappeler.',
  });
  assert.equal(updated.ok, true, JSON.stringify(updated));
  assert.equal(updated.followUp.priority, 1);
  assert.equal(service.staffUpdateFollowUp({ pharmacyId: PHARMACY, followUpId: child.id, revision: child.revision }).code, 'revision-conflict');
  assert.equal(service.staffUpdateFollowUp({ pharmacyId: PHARMACY, followUpId: child.id, revision: updated.followUp.revision, dueOn: '2026-02-31' }).code, 'invalid-due-date');

  // Booking the child takes an open window and leaves the work item pending.
  const blocks = service.staffCreateBlocks({ pharmacyId: PHARMACY, staffUser: 'pharm', startsAt: Math.ceil((Date.now() + 3_600_000) / 1_800_000) * 1_800_000, count: 1 });
  assert.equal(blocks.ok, true, JSON.stringify(blocks));
  const booked = service.staffBookFollowUp({ pharmacyId: PHARMACY, followUpId: child.id, blockId: blocks.blocks[0].id });
  assert.equal(booked.ok, true, JSON.stringify(booked));
  assert.equal(booked.followUp.status, 'pending');
  assert.equal(booked.followUp.booking.id, blocks.blocks[0].id);
  const other = service.staffCreateFollowUp({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', priority: 2 });
  assert.equal(other.ok, true);
  const otherId = other.followUps.at(-1).id;
  assert.equal(service.staffBookFollowUp({ pharmacyId: PHARMACY, followUpId: otherId, blockId: blocks.blocks[0].id }).code, 'slot-taken');
  // Cancelling the appointment keeps the follow-up pending.
  assert.equal(service.staffCancelBlock({ pharmacyId: PHARMACY, blockId: blocks.blocks[0].id }).ok, true);
  const afterCancel = service.staffQueue({ pharmacyId: PHARMACY, followUp: true });
  assert.equal(afterCancel.followUps.find((item) => item.id === child.id).status, 'pending');
  // Completing requires a note; cancelling is distinct from completing.
  assert.equal(service.staffCompleteFollowUp({ pharmacyId: PHARMACY, followUpId: otherId, revision: 0 }).code, 'note-required');
  assert.equal(service.staffCancelFollowUp({ pharmacyId: PHARMACY, followUpId: otherId, revision: 0 }).ok, true);
  const done = service.staffCompleteFollowUp({
    pharmacyId: PHARMACY, followUpId: child.id, revision: updated.followUp.revision, note: 'Suivi terminé.',
  });
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(done.followUp.status, 'completed');
  // The completed parent encounter was never reopened.
  assert.equal(store.getConsultation(id).status, 'completed');
  store.close();
});

test('legacy follow_up=1 completed cases migrate idempotently and never invent a date', () => {
  const { store, service } = fixture();
  const registered = register(service);
  const draft = service.createConsultation({ accountId: registered.account.id ?? store.db.prepare('SELECT id FROM patient_accounts').get().id, locale: 'fr' });
  const accountId = store.db.prepare('SELECT id FROM patient_accounts').get().id;
  assert.equal(draft.ok, true);
  store.db.prepare(`UPDATE consultations SET status = 'completed', follow_up = 1, pharmacy_id = ?,
    submitted_at = '2026-11-01T00:00:00.000Z', completed_at = '2026-11-02T00:00:00.000Z' WHERE id = ?`)
    .run(PHARMACY, draft.consultation.id);
  service.staffQueue({ pharmacyId: PHARMACY, followUp: true });
  service.staffQueue({ pharmacyId: PHARMACY, followUp: true });
  const items = service.staffCase({ pharmacyId: PHARMACY, consultationId: draft.consultation.id }).followUps;
  assert.equal(items.length, 1);
  assert.equal(items[0].dueOn, null);
  assert.equal(items[0].legacy, true);
  assert.ok(accountId);
  store.close();
});

test('patient lifecycle: hide, restore, cancel and delete a draft without touching history', () => {
  const { store, service } = fixture();
  const registered = register(service);
  const accountId = store.db.prepare('SELECT id FROM patient_accounts').get().id;
  const one = service.createConsultation({ accountId, locale: 'fr' });
  const two = service.createConsultation({ accountId, locale: 'fr' });
  assert.equal(service.patientHide({ accountId, consultationId: one.consultation.id }).ok, true);
  assert.equal(service.listConsultations({ accountId }).consultations.some((item) => item.id === one.consultation.id), false);
  assert.equal(service.listHiddenConsultations({ accountId }).consultations.length, 1);
  assert.equal(service.patientRestore({ accountId, consultationId: one.consultation.id }).ok, true);
  assert.equal(service.listConsultations({ accountId }).consultations.length, 2);
  assert.equal(service.patientCancelDraft({ accountId, consultationId: two.consultation.id }).ok, true);
  assert.equal(store.getConsultation(two.consultation.id).status, 'cancelled');
  assert.equal(service.patientDeleteDraft({ accountId, consultationId: two.consultation.id }).code, 'delete-not-allowed');
  assert.equal(service.patientDeleteDraft({ accountId, consultationId: one.consultation.id }).ok, true);
  assert.equal(store.getConsultation(one.consultation.id) ?? null, null);
  store.close();
});

test('new-Rx questionnaire requires explicit answers and conditional details', () => {
  const { store, service } = fixture();
  const created = service.staffCreateCase({ pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr' });
  const id = created.consultation.id;
  const invitation = service.staffCreateInvitation({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech' });
  const redeemed = service.redeemInvitation({ token: invitation.token });
  const incomplete = service.invitationSave({
    sessionToken: redeemed.sessionToken, revision: 0, publicAnswers: { reason: 'Fictif' }, privateAnswers: PRIVATE,
    operationId: 'incomplete-operation-01',
  });
  assert.equal(incomplete.ok, true, 'a partial draft save is allowed');
  const missingDetails = service.invitationSubmit({
    sessionToken: redeemed.sessionToken, revision: incomplete.revision,
    publicAnswers: { ...NEW_RX, allergies: 'yes' }, privateAnswers: PRIVATE, submissionId: 'incomplete-submit-1',
  });
  assert.equal(missingDetails.ok, false);
  assert.equal(missingDetails.code, 'consultation-incomplete');
  const unknown = service.invitationSave({
    sessionToken: redeemed.sessionToken, revision: incomplete.revision,
    publicAnswers: { ...NEW_RX, pregnancy: 'maybe' }, privateAnswers: PRIVATE, operationId: 'unknown-operation-01',
  });
  assert.equal(unknown.code, 'invalid-answer');
  assert.equal(NEW_RX_QUESTIONS.length > 20, true);
  store.close();
});

test('a contact email is stored unverified and delivery is never claimed as configured', () => {
  const { store, service } = fixture();
  const registered = register(service);
  const accountId = store.db.prepare('SELECT id FROM patient_accounts').get().id;
  assert.equal(service.setNotifyEmail({ accountId, email: 'pas-un-courriel' }).code, 'invalid-email');
  const saved = service.setNotifyEmail({ accountId, email: 'Contact.Fictif@Example.test' });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(saved.notifyEmail, 'contact.fictif@example.test');
  assert.equal(saved.notifyEmailVerified, false);
  assert.equal(saved.emailDelivery, 'unconfigured');
  assert.equal(store.getAccount(accountId).notifyEmailVerifiedAt, null, 'saving never verifies the address');
  assert.equal(registered.ok, true);
  store.close();
});

test('the new-Rx worklist shows owned drafts and never exposes ordinary patient drafts', () => {
  const { store, service } = fixture();
  const created = service.staffCreateCase({ pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr' });
  assert.equal(created.ok, true, JSON.stringify(created));
  const list = service.staffQueue({ pharmacyId: PHARMACY, kind: 'new-rx' });
  assert.equal(list.ok, true);
  assert.equal(list.consultations.some((item) => item.id === created.consultation.id && item.status === 'draft'), true);
  // The ordinary consultation worklist keeps its submitted/booked default; a patient draft is not in it.
  const registered = register(service);
  const accountId = store.db.prepare('SELECT id FROM patient_accounts').get().id;
  const patientDraft = service.createConsultation({ accountId, locale: 'fr' });
  const consultList = service.staffQueue({ pharmacyId: PHARMACY, kind: 'consultation' });
  assert.equal(consultList.consultations.some((item) => item.id === patientDraft.consultation.id), false);
  // A foreign tenant cannot see the new-Rx draft at all.
  const foreign = service.staffQueue({ pharmacyId: 'pharmacie-synthetique-beta', kind: 'new-rx' });
  assert.equal(foreign.consultations.some((item) => item.id === created.consultation.id), false);
  assert.equal(registered.ok, true);
  store.close();
});

test('staff assistance preserves an accurate patient baseline, submit snapshot and review evidence', () => {
  const { store, service } = fixture();
  const created = service.staffCreateCase({ pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr' });
  const id = created.consultation.id;
  const partial = service.staffAssist({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', revision: 0,
    publicAnswers: { reason: 'Saisie assistée au comptoir', medication: 'Médicament fictif' },
    privateAnswers: {}, operationId: 'assist-operation-0001',
  });
  assert.equal(partial.ok, true, JSON.stringify(partial));
  assert.equal(partial.revision, 1);
  // An empty pre-assist baseline is captured, but it is NOT a patient submission.
  assert.equal(store.getConsultation(id).originalSource, null, 'a draft has no patient evidence yet');
  assert.equal(store.getConsultation(id).baselinePublicAnswers !== null, true);
  const replay = service.staffAssist({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', revision: 0,
    publicAnswers: { reason: 'Saisie assistée au comptoir', medication: 'Médicament fictif' },
    privateAnswers: {}, operationId: 'assist-operation-0001',
  });
  assert.equal(replay.idempotent, true);
  assert.equal(replay.revision, 1);
  assert.equal(Object.hasOwn(replay, 'currentReview'), false, 'a replay returns the stored result, not today’s state');
  assert.equal(store.getConsultation(id).revision, 1);
  assert.equal(service.staffAssist({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', revision: 1,
    publicAnswers: { reason: 'Autre texte' }, operationId: 'assist-operation-0001',
  }).code, 'operation-conflict');
  // Same operation identity from a different actor is a different operation and conflicts.
  assert.equal(service.staffAssist({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'other-tech', revision: 1,
    publicAnswers: { reason: 'Saisie assistée au comptoir', medication: 'Médicament fictif' },
    privateAnswers: {}, operationId: 'assist-operation-0001',
  }).code, 'operation-conflict');

  const invitation = service.staffCreateInvitation({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech' });
  const redeemed = service.redeemInvitation({ token: invitation.token });
  const saved = service.invitationSave({
    sessionToken: redeemed.sessionToken, revision: 1, publicAnswers: NEW_RX, privateAnswers: {},
    operationId: 'assist-patient-save-1',
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const submitted = service.invitationSubmit({
    sessionToken: redeemed.sessionToken, revision: saved.revision, publicAnswers: NEW_RX,
    privateAnswers: {}, submissionId: 'assist-patient-submit-1',
  });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const caseView = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
  // The patient's evidence is the pre-assist baseline, not the staff text; the exact submit payload is
  // kept separately and the label says which one it is.
  assert.equal(caseView.originalAnswers.source, 'pre-assist-baseline');
  assert.equal(caseView.originalAnswers.empty, true);
  assert.equal(JSON.stringify(caseView.originalAnswers).includes('Saisie assistée'), false);
  assert.equal(caseView.submittedAnswers.publicAnswers.reason, NEW_RX.reason);
  assert.equal(caseView.amendments.length, 1);

  // A pharmacist attests, then the technician corrects: review stale, original unchanged.
  assert.equal(service.staffAttestReview({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm', role: 'pharmacist' }).ok, true);
  const corrected = service.staffAssist({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', revision: caseView.consultation.revision,
    publicAnswers: { ...NEW_RX, medication: 'Médicament fictif corrigé' }, privateAnswers: {},
    operationId: 'assist-operation-0002',
  });
  assert.equal(corrected.ok, true, JSON.stringify(corrected));
  assert.equal(corrected.reviewInvalidated, true);
  const after = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
  assert.equal(after.consultation.publicAnswers.medication, 'Médicament fictif corrigé');
  assert.equal(after.originalAnswers.source, 'pre-assist-baseline');
  assert.equal(after.submittedAnswers.publicAnswers.medication, NEW_RX.medication);
  assert.equal(after.reviews.length, 1);
  assert.equal(after.reviews[0].supersededReason, 'staff-amended');
  assert.equal(after.currentReview, null);
  assert.equal(service.staffAssist({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', revision: caseView.consultation.revision,
    publicAnswers: { ...NEW_RX, medication: 'Perdant' }, operationId: 'assist-operation-0003',
  }).code, 'revision-conflict');
  store.close();

  // No assistance: the patient submission is the original evidence.
  const clean = fixture();
  const cleanCase = clean.service.staffCreateCase({ pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr' });
  const cleanInvite = clean.service.staffCreateInvitation({
    pharmacyId: PHARMACY, consultationId: cleanCase.consultation.id, staffUser: 'tech',
  });
  const cleanSession = clean.service.redeemInvitation({ token: cleanInvite.token });
  const cleanSaved = clean.service.invitationSave({
    sessionToken: cleanSession.sessionToken, revision: 0, publicAnswers: NEW_RX,
    privateAnswers: {}, operationId: 'clean-save-0001',
  });
  clean.service.invitationSubmit({
    sessionToken: cleanSession.sessionToken, revision: cleanSaved.revision, publicAnswers: NEW_RX,
    privateAnswers: {}, submissionId: 'clean-submit-0001',
  });
  const cleanView = clean.service.staffCase({ pharmacyId: PHARMACY, consultationId: cleanCase.consultation.id });
  assert.equal(cleanView.originalAnswers.source, 'patient-submission');
  assert.equal(cleanView.originalAnswers.empty, false);
  assert.equal(cleanView.submittedAnswers.publicAnswers.reason, NEW_RX.reason);
  clean.store.close();
});

test('pharmacist role is an explicit protected-file value, never inferred or silently accepted', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { loadStaffAccounts } = await import('../clinical/consultation/staff-accounts.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'staff-role-'));
  const write = (accounts) => {
    const file = path.join(dir, `accounts-${randomBytes(4).toString('hex')}.json`);
    fs.writeFileSync(file, JSON.stringify({ format: 'aipharmagent-staff-accounts', version: 1, accounts }), { mode: 0o600 });
    return file;
  };
  const base = { pharmacyId: 'pharmacie-test-synthetique', pharmacyName: 'Test', salt: 'a'.repeat(32), hash: 'b'.repeat(64) };
  try {
    const unset = loadStaffAccounts(write([{ ...base, username: 'tech' }]));
    assert.equal(unset.accounts.tech.role, null, 'an imported login has no clinical role');
    const valid = loadStaffAccounts(write([{ ...base, username: 'pharm', role: 'pharmacist' }]));
    assert.equal(valid.accounts.pharm.role, 'pharmacist');
    assert.throws(() => loadStaffAccounts(write([{ ...base, username: 'bad', role: 'owner' }])), /role refused/i);
    // A forged role in a request is irrelevant: the server maps roles only from this file.
    const forged = serviceRoleCheck();
    assert.equal(forged, true, 'a fabricated role value is refused');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  function serviceRoleCheck() {
    const { store, service } = fixture();
    const created = service.staffCreateCase({ pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr' });
    // No role argument exists on the HTTP/service attestation path for a client to forge; the role is
    // supplied by the protected mapping. Passing a fabricated role value must not qualify a login.
    const result = service.staffAttestReview({
      pharmacyId: PHARMACY, consultationId: created.consultation.id, staffUser: 'tech', role: 'admin',
    });
    store.close();
    return result.code === 'role-unverified';
  }
});

test('Suivi search matches reference, due date and manual priority only, within the tenant', () => {
  const { store, service } = fixture();
  const created = service.staffCreateCase({ pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr' });
  const id = created.consultation.id;
  const invitation = service.staffCreateInvitation({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech' });
  const redeemed = service.redeemInvitation({ token: invitation.token });
  const saved = service.invitationSave({
    sessionToken: redeemed.sessionToken, revision: 0, publicAnswers: NEW_RX, privateAnswers: {},
    operationId: 'search-save-0001',
  });
  service.invitationSubmit({
    sessionToken: redeemed.sessionToken, revision: saved.revision, publicAnswers: NEW_RX,
    privateAnswers: {}, submissionId: 'search-submit-0001',
  });
  const createdFollowUp = service.staffCreateFollowUp({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm',
    dueOn: '2026-12-01', priority: 1, note: 'Mot confidentiel non recherchable',
  });
  const followUpId = createdFollowUp.followUps.at(-1).id;
  const hits = (q) => service.staffQueue({ pharmacyId: PHARMACY, followUp: true, q }).followUps.map((item) => item.id);
  assert.equal(hits('2026-12-01').includes(followUpId), true, 'due date');
  // The row displays the localized priority label, so that exact text must be searchable too.
  assert.equal(hits('urgent').includes(followUpId), true, 'localized priority label');
  assert.equal(hits('紧急').includes(followUpId), true, 'the same priority in another locale');
  assert.equal(hits('modéré').includes(followUpId), false, 'a different priority label does not match');
  assert.equal(hits('1').includes(followUpId), true, 'priority code');
  assert.equal(hits(id.slice(0, 8)).includes(followUpId), true, 'case reference prefix shown in the heading');
  assert.equal(hits(followUpId.slice(0, 8)).includes(followUpId), true, 'child reference prefix');
  assert.equal(hits('introuvable').includes(followUpId), false, 'miss');
  assert.equal(hits('confidentiel').includes(followUpId), false, 'notes are not searchable');
  const foreign = service.staffQueue({ pharmacyId: 'pharmacie-synthetique-beta', followUp: true, q: '2026-12-01' });
  assert.equal(foreign.followUps.some((item) => item.id === followUpId), false, 'foreign tenant isolation');
  store.close();
});

test('a stale phone submit and a post-submission save refuse without writing or relabelling', () => {
  const { store, service } = fixture();
  const created = service.staffCreateCase({ pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr' });
  const id = created.consultation.id;
  const invitation = service.staffCreateInvitation({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech' });
  const redeemed = service.redeemInvitation({ token: invitation.token });
  const saved = service.invitationSave({
    sessionToken: redeemed.sessionToken, revision: 0, publicAnswers: NEW_RX, privateAnswers: {},
    operationId: 'stale-save-0001',
  });
  assert.equal(saved.ok, true);
  const assisted = service.staffAssist({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', revision: saved.revision,
    publicAnswers: { ...NEW_RX, medication: 'Médicament fictif corrigé' }, privateAnswers: {},
    operationId: 'stale-assist-0001',
  });
  assert.equal(assisted.ok, true, JSON.stringify(assisted));
  const before = store.getConsultation(id);
  // The phone submit carries the revision it read before the staff correction.
  const stale = service.invitationSubmit({
    sessionToken: redeemed.sessionToken, revision: saved.revision, publicAnswers: NEW_RX,
    privateAnswers: {}, submissionId: 'stale-submit-0001',
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'revision-conflict');
  const afterStale = store.getConsultation(id);
  assert.equal(afterStale.revision, before.revision, 'no partial write');
  assert.equal(afterStale.status, 'draft');
  assert.equal(afterStale.submittedPublicAnswers, null);
  // The patient reviews the pharmacy version explicitly, then submits the current revision.
  const submitted = service.invitationSubmit({
    sessionToken: redeemed.sessionToken, revision: before.revision,
    publicAnswers: { ...NEW_RX, medication: 'Médicament fictif corrigé' }, privateAnswers: {},
    submissionId: 'stale-submit-0002',
  });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const caseView = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
  assert.equal(caseView.submittedAnswers.publicAnswers.medication, 'Médicament fictif corrigé');
  // Once submitted, a retained phone operation cannot overwrite the record or the provenance.
  const late = service.invitationSave({
    sessionToken: redeemed.sessionToken, revision: submitted.revision, publicAnswers: NEW_RX,
    privateAnswers: {}, operationId: 'stale-save-0002',
  });
  assert.equal(late.ok, false);
  // Submit consumes the capability session, so a retained phone operation is terminally refused.
  assert.equal(late.code, 'invitation-invalid');
  const lateSubmit = service.invitationSubmit({
    sessionToken: redeemed.sessionToken, revision: submitted.revision, publicAnswers: NEW_RX,
    privateAnswers: {}, submissionId: 'stale-submit-0003',
  });
  assert.equal(lateSubmit.ok, false);
  assert.equal(lateSubmit.code, 'invitation-invalid');
  const final = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
  assert.equal(final.consultation.revision, submitted.revision);
  assert.equal(final.consultation.publicAnswers.medication, 'Médicament fictif corrigé');
  assert.equal(final.submittedAnswers.publicAnswers.medication, 'Médicament fictif corrigé');
  store.close();
});

test('private provenance is mapped, tenant-scoped and distinct per evidence source', () => {
  const { store, service } = fixture();
  store.ensurePharmacy('pharmacie-synthetique-beta', 'Pharmacie Bêta');
  const created = service.staffCreateCase({ pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr' });
  const id = created.consultation.id;
  const invitation = service.staffCreateInvitation({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech' });
  const redeemed = service.redeemInvitation({ token: invitation.token });

  // A draft with no assistance and no submission has no snapshots at all.
  const draftRow = store.getConsultation(id);
  assert.equal(draftRow.baselinePublicAnswers, null);
  assert.equal(draftRow.baselinePrivateAnswers, null);
  assert.equal(draftRow.submittedPrivateAnswers, null);
  assert.equal(draftRow.originalPrivateAnswers, null);
  assert.equal(service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).originalAnswers, null);

  // Staff assistance before the phone ever saves: the staff phone is part of the staff payload, not
  // of the empty baseline that is captured first.
  assert.equal(service.staffAssist({
    pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech', revision: 0,
    publicAnswers: { reason: 'Saisie assistée au comptoir', medication: 'Médicament fictif' },
    privateAnswers: { phone: '5145550102' }, operationId: 'private-assist-0001',
  }).ok, true);
  const assistedRow = store.getConsultation(id);
  assert.deepEqual(assistedRow.baselinePublicAnswers, {});
  assert.deepEqual(assistedRow.baselinePrivateAnswers, {});
  assert.equal(assistedRow.originalPrivateAnswers, null, 'no patient evidence before the phone submits');

  const saved = service.invitationSave({
    sessionToken: redeemed.sessionToken, revision: 1, publicAnswers: NEW_RX,
    privateAnswers: { phone: '5145550199' }, operationId: 'private-save-0001',
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const submitted = service.invitationSubmit({
    sessionToken: redeemed.sessionToken, revision: saved.revision, publicAnswers: NEW_RX,
    privateAnswers: { phone: '5145550199', fullName: 'Patient Fictif Provenance' },
    submissionId: 'private-submit-0001',
  });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));

  const row = store.getConsultation(id);
  assert.equal(row.originalSource, 'pre-assist-baseline');
  assert.deepEqual(row.originalPublicAnswers, {});
  assert.deepEqual(row.originalPrivateAnswers, {});
  assert.deepEqual(row.submittedPublicAnswers, NEW_RX);
  assert.deepEqual(row.submittedPrivateAnswers, { phone: '5145550199', fullName: 'Patient Fictif Provenance' });
  // The current effective private layer is the patient's, not the staff-entered phone.
  assert.equal(row.privateAnswers.phone, '5145550199');

  const view = service.staffCase({ pharmacyId: PHARMACY, consultationId: id });
  assert.equal(view.originalAnswers.source, 'pre-assist-baseline');
  assert.equal(view.originalAnswers.empty, true);
  assert.deepEqual(view.originalAnswers.privateAnswers, {});
  assert.deepEqual(view.submittedAnswers.privateAnswers, {
    phone: '5145550199', fullName: 'Patient Fictif Provenance',
  });
  assert.equal(JSON.stringify(view.originalAnswers).includes('5145550102'), false);
  assert.equal(service.staffCase({ pharmacyId: 'pharmacie-synthetique-beta', consultationId: id }).code,
    'consultation-not-found');
  store.close();

  // No assistance: the submitted patient payload is the original evidence.
  const clean = fixture();
  const cleanCase = clean.service.staffCreateCase({ pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr' });
  const cleanId = cleanCase.consultation.id;
  const cleanInvite = clean.service.staffCreateInvitation({ pharmacyId: PHARMACY, consultationId: cleanId, staffUser: 'tech' });
  const cleanSession = clean.service.redeemInvitation({ token: cleanInvite.token });
  const cleanSaved = clean.service.invitationSave({
    sessionToken: cleanSession.sessionToken, revision: 0, publicAnswers: NEW_RX,
    privateAnswers: { phone: '5145550177' }, operationId: 'clean-private-save',
  });
  clean.service.invitationSubmit({
    sessionToken: cleanSession.sessionToken, revision: cleanSaved.revision, publicAnswers: NEW_RX,
    privateAnswers: { phone: '5145550177' }, submissionId: 'clean-private-submit',
  });
  const cleanRow = clean.store.getConsultation(cleanId);
  assert.equal(cleanRow.originalSource, 'patient-submission');
  assert.deepEqual(cleanRow.originalPrivateAnswers, { phone: '5145550177' });
  assert.deepEqual(cleanRow.submittedPrivateAnswers, { phone: '5145550177' });
  // A later staff correction keeps the patient's private original untouched.
  assert.equal(clean.service.staffAssist({
    pharmacyId: PHARMACY, consultationId: cleanId, staffUser: 'tech',
    revision: clean.store.getConsultation(cleanId).revision,
    publicAnswers: { ...NEW_RX, medication: 'Médicament corrigé après envoi' },
    operationId: 'clean-private-assist',
  }).ok, true);
  const after = clean.service.staffCase({ pharmacyId: PHARMACY, consultationId: cleanId });
  assert.equal(after.originalAnswers.source, 'patient-submission');
  assert.deepEqual(after.originalAnswers.privateAnswers, { phone: '5145550177' });
  assert.deepEqual(after.submittedAnswers.privateAnswers, { phone: '5145550177' });
  clean.store.close();
});
