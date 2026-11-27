import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { IntakeStore } from '../connector/intake-store.mjs';
import { createIntakeService } from '../connector/intake-service.mjs';

const PHARMACY = {
  id: 'pharmacie-fictive', name: 'Pharmacie fictive', address: '1 rue Test', city: 'Montréal',
  phone: '5145550100', timezone: 'America/Toronto', weeklyHours: Array(7).fill(null), closedDays: [],
};
const PUBLIC = { reason: 'Motif fictif de test', forSelf: 'self' };
const PRIVATE = { fullName: 'Patient Fictif', phone: '5145550199', priorFile: 'no' };

const KEY_ID = '0123456789abcdef0123456789abcdef';

function makeFixture({
  trackingTtlMs = 7 * 24 * 60 * 60 * 1000, allowSynthetic = false, failReceiptOnce = false,
  receiptRetentionMs = 30 * 24 * 60 * 60 * 1000,
} = {}) {
  const store = new ConsultationStore(':memory:');
  store.ensurePharmacy(PHARMACY.id, PHARMACY.name);
  const intakeStore = new IntakeStore(':memory:');
  let at = new Date('2026-11-16T14:00:00Z');
  // Test-only fault injection at the receipt finalization boundary; production code has no hook. The
  // clinical commit has already happened when this throws, exactly like a crash before the receipt write.
  let receiptFailure = failReceiptOnce;
  const originalSetState = intakeStore.setSubmissionState.bind(intakeStore);
  intakeStore.setSubmissionState = (args) => {
    if (receiptFailure && args?.state === 'committed') {
      receiptFailure = false;
      throw new Error('injected-receipt-finalize-failure');
    }
    return originalSetState(args);
  };
  const service = createIntakeService({
    intakeStore, store, pharmacy: PHARMACY, now: () => at,
    settings: {
      trackingTtlMs, keyId: KEY_ID, allowSyntheticUnverifiedIntake: allowSynthetic, receiptRetentionMs,
    },
  });
  const verified = service.verifyKey({ code: KEY_ID });
  assert.equal(verified.ok, true, JSON.stringify(verified));
  return {
    store, intakeStore, service, keyVerification: verified.keyVerification,
    advance: (ms) => { at = new Date(at.getTime() + ms); },
    setNow: (date) => { at = date; },
    now: () => at,
  };
}

function created(fixture) {
  // Re-verify for this call: the fixture clock can advance past a previous token's 30-minute life.
  const verified = fixture.service.verifyKey({ code: KEY_ID });
  assert.equal(verified.ok, true, JSON.stringify(verified));
  const result = fixture.service.createIntake({ locale: 'fr', keyVerification: verified.keyVerification });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}

function save(fixture, capability, revision, overrides = {}) {
  return fixture.service.save({
    capability, revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
    operationId: `op_${randomBytes(8).toString('hex')}`, ...overrides,
  });
}

function submit(fixture, capability, revision, overrides = {}) {
  return fixture.service.submit({
    capability, revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
    submissionId: `sub_${randomBytes(10).toString('hex')}`, consent: true, ...overrides,
  });
}

test('a public form is created with a bounded capability and expires without sliding', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  assert.equal(Date.parse(result.expiresAt) - fixture.now().getTime(), 15 * 60 * 1000);
  assert.equal(result.definition.formVersion, 'consultation-v1');
  assert.equal(result.definition.copy.translation, 'authored');
  const loaded = fixture.service.load({ capability: result.capability });
  assert.equal(loaded.ok, true);
  assert.equal(loaded.revision, 0);
  fixture.advance(15 * 60 * 1000 + 1);
  const expired = save(fixture, result.capability, 0);
  assert.equal(expired.code, 'intake-expired');
  assert.equal(fixture.intakeStore.getCase(fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get().id).status, 'expired');
  // The expiry is explicit, never a silent extension.
  assert.equal(fixture.service.load({ capability: result.capability }).code, 'intake-expired');
});

test('staff extension revokes the old capability and issues exactly one new one', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const id = fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get().id;
  fixture.advance(10 * 60 * 1000);
  const extended = fixture.service.staffExtend({ pharmacyId: PHARMACY.id, caseId: id.slice(0, 8), ttlMs: 15 * 60 * 1000 });
  assert.equal(extended.ok, true, JSON.stringify(extended));
  assert.equal(fixture.service.load({ capability: result.capability }).code, 'intake-invalid');
  assert.equal(fixture.service.load({ capability: extended.capability }).ok, true);
  // Bound: a case cannot be kept open indefinitely with repeated long extensions.
  fixture.advance(5 * 60 * 1000);
  assert.equal(fixture.service.staffExtend({ pharmacyId: PHARMACY.id, caseId: id, ttlMs: 60 * 60 * 1000 }).ok, true);
  fixture.advance(60 * 60 * 1000);
  assert.equal(fixture.service.staffExtend({ pharmacyId: PHARMACY.id, caseId: id, ttlMs: 60 * 60 * 1000 }).code, 'extension-limit');
  assert.equal(fixture.service.staffExtend({ pharmacyId: 'autre-pharmacie', caseId: id, ttlMs: 60_000 }).code, 'intake-not-found');
});

test('draft saves are operation-bound, revision-guarded and replay only the stored result', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const operationId = 'op_draft_000000000001';
  const first = save(fixture, result.capability, 0, { operationId });
  assert.equal(first.revision, 1);
  const replay = save(fixture, result.capability, 0, { operationId });
  assert.equal(replay.idempotent, true);
  assert.equal(replay.revision, 1);
  assert.equal(save(fixture, result.capability, 0, { operationId, privateAnswers: { fullName: 'Autre Fictif', phone: '5145550198' } }).code, 'operation-conflict');
  assert.equal(save(fixture, result.capability, 0).code, 'revision-conflict');
  // Unknown answer codes are refused rather than stored.
  assert.equal(save(fixture, result.capability, 1, { publicAnswers: { reason: 'x', bogus: 'y' } }).code, 'unknown-field');
});

test('final submission commits one case, refuses a changed payload and reconciles a crash', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  assert.equal(fixture.service.submit({ capability: result.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE, submissionId: 'sub_x_000000000001' }).code, 'consent-required');
  const submissionId = 'sub_final_000000000001';
  const submitted = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  assert.equal(submitted.status, 'submitted');
  assert.ok(submitted.tracking.token);
  const rows = fixture.store.db.prepare('SELECT id, status, original_source, submission_id FROM consultations').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].original_source, 'public-intake');
  assert.equal(rows[0].submission_id, submissionId);

  // A lost success response: the form capability is already revoked, but the exact same submission id,
  // payload and capability replay the stored receipt instead of creating another case.
  const replay = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.idempotent, true);
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  const changed = submit(fixture, result.capability, saved.revision, {
    submissionId, publicAnswers: { reason: 'Autre motif fictif', forSelf: 'self' },
  });
  assert.equal(changed.code, 'submission-conflict', 'a different payload for the same id is refused');
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);

  // A crash after the clinical commit but before the receipt was confirmed leaves the form capability
  // active and the receipt in `committing`; replaying the exact submission reconciles to one case.
  const caseRow = fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get();
  fixture.intakeStore.db.prepare("UPDATE intake_cases SET status = 'active', submitted_at = NULL WHERE id = ?").run(caseRow.id);
  fixture.intakeStore.db.prepare("UPDATE intake_capabilities SET revoked_at = NULL WHERE case_id = ?").run(caseRow.id);
  fixture.intakeStore.db.prepare("UPDATE intake_submissions SET state = 'committing', consultation_id = NULL WHERE case_id = ?").run(caseRow.id);
  const reconciled = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(reconciled.ok, true, JSON.stringify(reconciled));
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  assert.equal(fixture.intakeStore.getSubmissionByCase(caseRow.id).state, 'committed');

  // Same submission id with a different payload is a conflict, not a second case.
  const conflict = submit(fixture, result.capability, saved.revision, {
    submissionId, publicAnswers: { reason: 'Autre motif fictif', forSelf: 'self' },
  });
  assert.equal(conflict.ok, false);
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
});

test('submission requires the callback identity and a complete consultation', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  assert.equal(submit(fixture, result.capability, 0, { privateAnswers: { fullName: 'Sans Téléphone' } }).code, 'private-layer-incomplete');
  assert.equal(submit(fixture, result.capability, 0, { publicAnswers: { forSelf: 'self' } }).code, 'consultation-incomplete');
  assert.equal(submit(fixture, result.capability, 0, { privateAnswers: { fullName: 'X', phone: '5145550197', inconnu: 'x' } }).code, 'unknown-field');
});

test('tracking is read-only, minimal, separate and indistinguishable when invalid', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  const submitted = submit(fixture, result.capability, saved.revision);
  const token = submitted.tracking.token;
  const status = fixture.service.trackingStatus({ token });
  assert.equal(status.ok, true);
  assert.equal(status.status, 'received');
  assert.equal(JSON.stringify(status).includes(PRIVATE.fullName), false);
  assert.equal(JSON.stringify(status).includes(PRIVATE.phone), false);
  assert.equal(JSON.stringify(status).includes('Motif fictif'), false);
  // The form capability cannot read a tracking-scoped token and vice versa.
  assert.equal(fixture.service.save({ capability: token, revision: 0, publicAnswers: PUBLIC, privateAnswers: PRIVATE, operationId: 'op_t_000000000001' }).code, 'intake-invalid');
  assert.equal(fixture.service.trackingStatus({ token: 'x'.repeat(43) }).code, 'tracking-invalid');
  fixture.advance(8 * 24 * 60 * 60 * 1000);
  assert.equal(fixture.service.trackingStatus({ token }).code, 'tracking-invalid');
  // A cancelled booking is shown as cancelled, never as completed.
  const consultation = fixture.store.db.prepare('SELECT id FROM consultations').get();
  fixture.store.db.prepare("UPDATE consultations SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?")
    .run(fixture.now().toISOString(), fixture.now().toISOString(), consultation.id);
  fixture.intakeStore.db.prepare('UPDATE intake_tracking SET expires_at = ?').run(new Date(fixture.now().getTime() + 60_000).toISOString());
  assert.equal(fixture.service.trackingStatus({ token }).status, 'completed');
});

test('staff reissue returns the key the public link must bind before releasing the bearer', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  const submitted = submit(fixture, result.capability, saved.revision);
  const id = fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get().id;
  const reissued = fixture.service.staffReissueTracking({ pharmacyId: PHARMACY.id, caseId: id.slice(0, 8) });
  assert.equal(reissued.ok, true, JSON.stringify(reissued));
  assert.equal(reissued.keyId, KEY_ID, 'the link carries the connector fingerprint, not a directory echo');
  assert.match(reissued.tracking.token, /^[A-Za-z0-9_-]{40,128}$/);
  assert.notEqual(reissued.tracking.token, submitted.tracking.token, 'reissue replaces the capability');
  assert.equal(fixture.service.trackingStatus({ token: submitted.tracking.token }).ok, false);
  assert.equal(fixture.service.trackingStatus({ token: reissued.tracking.token }).ok, true);
  // A different pharmacy cannot reissue another tenant's tracking link.
  assert.equal(fixture.service.staffReissueTracking({ pharmacyId: 'autre-pharmacie', caseId: id.slice(0, 8) }).code, 'intake-not-found');
});

test('tracking retention has no hidden default and is refused when unconfigured', () => {
  const fixture = makeFixture({ trackingTtlMs: null });
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  const submitted = submit(fixture, result.capability, saved.revision);
  assert.equal(submitted.ok, true);
  assert.equal(submitted.tracking, null);
  assert.equal(submitted.trackingUnavailable, true);
  assert.equal(fixture.service.trackingStatus({ token: 'x'.repeat(43) }).code, 'tracking-unavailable');
});

test('cleanup preserves every unconfirmed handoff and bounded retention deletes the rest', () => {
  const fixture = makeFixture();
  // An active draft expires and is cleaned after the grace period.
  const draft = created(fixture);
  fixture.advance(16 * 60 * 1000);
  fixture.service.load({ capability: draft.capability }); // records the expiry
  fixture.advance(25 * 60 * 60 * 1000);
  fixture.service.purge();
  assert.equal(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS count FROM intake_cases').get().count, 0);

  // A failed handoff is never deleted, no matter how old.
  const second = created(fixture);
  const saved = save(fixture, second.capability, 0);
  const submissionId = 'sub_never_000000000001';
  assert.equal(submit(fixture, second.capability, saved.revision, { submissionId }).ok, true);
  const caseRow = fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get();
  fixture.intakeStore.db.prepare("UPDATE intake_submissions SET state = 'failed' WHERE case_id = ?").run(caseRow.id);
  fixture.intakeStore.db.prepare("UPDATE intake_cases SET status = 'revoked', updated_at = ? WHERE id = ?")
    .run('2000-01-01T00:00:00.000Z', caseRow.id);
  fixture.service.purge();
  assert.equal(fixture.intakeStore.getCase(caseRow.id)?.status, 'revoked', 'an unconfirmed receipt keeps its case');
  fixture.intakeStore.db.prepare("UPDATE intake_submissions SET state = 'committed' WHERE case_id = ?").run(caseRow.id);
  fixture.intakeStore.db.prepare("UPDATE intake_submissions SET updated_at = ? WHERE case_id = ?").run('2000-01-01T00:00:00.000Z', caseRow.id);
  fixture.service.purge();
  assert.equal(fixture.intakeStore.getCase(caseRow.id), null);
});


test('a public-intake case passes the encrypted backup and restore provenance gate', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'intake-backup-'));
  try {
    const store = new ConsultationStore(':memory:');
    store.ensurePharmacy(PHARMACY.id, PHARMACY.name);
    const intakeStore = new IntakeStore(':memory:');
    const intake = createIntakeService({
      intakeStore, store, pharmacy: PHARMACY,
      settings: { trackingTtlMs: 7 * 24 * 60 * 60 * 1000, keyId: KEY_ID },
    });
    const verification = intake.verifyKey({ code: KEY_ID });
    assert.equal(verification.ok, true, JSON.stringify(verification));
    const backupKey = randomBytes(32);
    const consultation = createConsultationService({ store, backupKey, backupDir: dir });
    const result = intake.createIntake({ locale: 'fr', keyVerification: verification.keyVerification });
    const saved = intake.save({
      capability: result.capability, revision: 0, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      operationId: 'op_backup_000000001',
    });
    assert.equal(intake.submit({
      capability: result.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId: 'sub_backup_000000001', consent: true,
    }).ok, true);
    const exported = consultation.createBackup({ pharmacyId: PHARMACY.id });
    assert.equal(exported.ok, true, JSON.stringify(exported));
    const preview = consultation.restoreBackup({
      pharmacyId: PHARMACY.id, envelope: exported.envelope, preview: true,
    });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    assert.equal(preview.preview.consultations, 1);
    const restored = consultation.restoreBackup({
      pharmacyId: PHARMACY.id, envelope: exported.envelope, confirm: true,
    });
    assert.equal(restored.ok, true, JSON.stringify(restored));
    assert.equal(store.db.prepare("SELECT original_source FROM consultations").get().original_source, 'public-intake');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a public form fails closed until the connector key token is presented', () => {
  const store = new ConsultationStore(':memory:');
  store.ensurePharmacy(PHARMACY.id, PHARMACY.name);
  const intakeStore = new IntakeStore(':memory:');
  const service = createIntakeService({
    intakeStore, store, pharmacy: PHARMACY, settings: { trackingTtlMs: 86_400_000, keyId: KEY_ID },
  });
  assert.equal(service.createIntake({ locale: 'fr' }).code, 'key-verification-required');
  assert.equal(service.createIntake({ locale: 'fr', keyVerification: 'A'.repeat(43) }).code, 'key-verification-required');
  assert.equal(service.verifyKey({ code: KEY_ID.slice(0, 12) }).code, 'key-code-invalid');
  assert.equal(service.verifyKey({ code: 'f'.repeat(32) }).code, 'key-code-invalid');
  const verified = service.verifyKey({ code: `${KEY_ID.slice(0, 16)}-${KEY_ID.slice(16)}` });
  assert.equal(verified.ok, true, JSON.stringify(verified));
  const result = service.createIntake({ locale: 'fr', keyVerification: verified.keyVerification });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.syntheticUnverified, false);
});

test('the synthetic unverified flag is explicit and still labelled', () => {
  const fixture = makeFixture({ allowSynthetic: true });
  const result = fixture.service.createIntake({ locale: 'fr' });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.syntheticUnverified, true);
});

test('constructing the intake service without a key id is refused', () => {
  const store = new ConsultationStore(':memory:');
  const intakeStore = new IntakeStore(':memory:');
  assert.throws(() => createIntakeService({ intakeStore, store, pharmacy: PHARMACY }), /intake-key-id-required/);
});

test('the prior-file answer is patient-authored evidence and accepts only the bounded values', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = fixture.service.save({
    capability: result.capability, revision: 0,
    publicAnswers: PUBLIC, privateAnswers: { ...PRIVATE, priorFile: 'no' },
    operationId: 'op_prior_file_evidence',
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const loaded = fixture.service.load({ capability: result.capability });
  assert.equal(loaded.privateAnswers.priorFile, 'no');
  const refused = fixture.service.save({
    capability: result.capability, revision: loaded.revision,
    publicAnswers: PUBLIC, privateAnswers: { ...PRIVATE, priorFile: 'yes-because-chart' },
    operationId: 'op_prior_file_invalid',
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'invalid-answer');
});

test('a post-commit receipt failure is not unsent and reconciles to exactly one consultation', () => {
  const fixture = makeFixture({ failReceiptOnce: true });
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  const submissionId = 'sub_receipt_0000000001';
  const failed = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(failed.code, 'intake-reconcile-required', 'the receipt failure is not reported as unsent');
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1,
    'the clinical commit already happened');
  assert.equal(fixture.intakeStore.getSubmissionByCase(
    fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get().id,
  ).state, 'committing');

  // Replaying the exact operation finalizes the receipt without a second consultation.
  const retried = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(retried.ok, true, JSON.stringify(retried));
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  assert.equal(fixture.intakeStore.getSubmissionByCase(
    fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get().id,
  ).state, 'committed');
});

test('the clinical ledger answers when the transient case is gone; an unknown id is never called unsent', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  const submissionId = 'sub_ledger_0000000001';
  const submitted = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));

  // Simulate cleanup/restore removing the transient case, capability and receipt row entirely.
  const caseId = fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get().id;
  for (const table of ['intake_tracking', 'intake_operations', 'intake_submissions']) {
    fixture.intakeStore.db.prepare(`DELETE FROM ${table} WHERE case_id = ?`).run(caseId);
  }
  fixture.intakeStore.db.prepare('DELETE FROM intake_capabilities WHERE case_id = ?').run(caseId);
  fixture.intakeStore.db.prepare('DELETE FROM intake_cases WHERE id = ?').run(caseId);

  const recovered = submit(fixture, 'y'.repeat(43), saved.revision, { submissionId });
  assert.equal(recovered.ok, true, JSON.stringify(recovered));
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.tracking, null, 'no tracking token is invented without the transients');
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);

  // A different payload for the same committed id is refused. Without a capability that proves the
  // case the answer is the same bounded reconciliation, so the id alone is not an existence oracle.
  const conflict = submit(fixture, 'y'.repeat(43), saved.revision, {
    submissionId, publicAnswers: { reason: 'Autre motif fictif', forSelf: 'self' },
  });
  assert.equal(conflict.code, 'intake-reconcile-required');
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);

  // With neither a transient record nor a clinical row and no capability, nothing is called unsent and
  // nothing durable is allocated for the id.
  const fresh = submit(fixture, 'z'.repeat(43), saved.revision, { submissionId: 'sub_ledger_0000000002' });
  assert.equal(fresh.code, 'intake-reconcile-required');
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  assert.equal(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS n FROM intake_submissions').get().n, 0);
});

// ---- exact-operation binding across live/restored/missing transient forms ----
function firstCase(fixture) {
  return fixture.intakeStore.db.prepare("SELECT * FROM intake_cases WHERE pharmacy_id = ? ORDER BY created_at LIMIT 1")
    .get(PHARMACY.id);
}
function deleteCase(fixture, caseId) {
  for (const table of ['intake_tracking', 'intake_operations', 'intake_submissions']) {
    fixture.intakeStore.db.prepare(`DELETE FROM ${table} WHERE case_id = ?`).run(caseId);
  }
  fixture.intakeStore.db.prepare('DELETE FROM intake_capabilities WHERE case_id = ?').run(caseId);
  fixture.intakeStore.db.prepare('DELETE FROM intake_cases WHERE id = ?').run(caseId);
}
// Restores the transient form to its PRE-submit state while the clinical record stays committed: exactly
// the backup-restore window the reviewer reproduced.
function restorePreSubmit(fixture, caseId, { expire = false } = {}) {
  fixture.intakeStore.db.prepare('DELETE FROM intake_submissions WHERE case_id = ?').run(caseId);
  fixture.intakeStore.db.prepare('UPDATE intake_capabilities SET revoked_at = NULL WHERE case_id = ?').run(caseId);
  fixture.intakeStore.db.prepare("UPDATE intake_cases SET status = 'active', submitted_at = NULL WHERE id = ?").run(caseId);
  if (expire) {
    fixture.intakeStore.db.prepare('UPDATE intake_cases SET expires_at = ? WHERE id = ?').run('2026-11-16T13:00:00Z', caseId);
  }
}

test('a restored pre-submit form cannot replay the same id with different answers over a committed record', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  const submissionId = 'sub_binding_000000001';
  const submitted = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const caseId = firstCase(fixture).id;
  const trackingBefore = Number(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS count FROM intake_tracking').get().count);
  restorePreSubmit(fixture, caseId);

  const replay = submit(fixture, result.capability, saved.revision, {
    submissionId, publicAnswers: { ...PUBLIC, reason: 'Autre motif fictif restauré' },
  });
  assert.equal(replay.code, 'submission-conflict', 'different answers for the same id are a bounded conflict');
  assert.equal(replay.tracking, undefined, 'no tracking token for the refused replay');
  const clinical = JSON.parse(fixture.store.db.prepare('SELECT public_answers FROM consultations').get().public_answers);
  assert.equal(clinical.reason, PUBLIC.reason, 'the committed clinical payload is untouched');
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  const restored = fixture.intakeStore.getCase(caseId);
  assert.equal(restored.status, 'active', 'the unrelated transient form is not marked submitted');
  assert.equal(fixture.intakeStore.getSubmissionByCase(caseId), null, 'no receipt is fabricated for the refused replay');
  assert.equal(
    Number(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS count FROM intake_tracking').get().count),
    trackingBefore,
    'no tracking capability is issued for the refused replay',
  );
});

test('the identical restored operation reconciles to its authoritative receipt exactly once', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  const submissionId = 'sub_binding_000000002';
  assert.equal(submit(fixture, result.capability, saved.revision, { submissionId }).ok, true);
  const caseId = firstCase(fixture).id;
  const consultationId = JSON.parse(JSON.stringify(
    fixture.intakeStore.getSubmissionByCase(caseId)?.consultation_id ?? null,
  ));
  restorePreSubmit(fixture, caseId);

  const replay = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.idempotent, true);
  assert.ok(replay.tracking?.token, 'the exact original operation receives a tracking capability');
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  const receipt = fixture.intakeStore.getSubmissionByCase(caseId);
  assert.equal(receipt.state, 'committed');
  assert.equal(receipt.submission_id, submissionId);
  assert.equal(fixture.intakeStore.getCase(caseId).status, 'submitted');
  // Replaying again stays a receipt, never a second case.
  const again = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(again.ok, true);
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  void consultationId;
});

test('a fresh case after transient cleanup cannot reuse a committed id', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  const submissionId = 'sub_binding_000000003';
  assert.equal(submit(fixture, result.capability, saved.revision, { submissionId }).ok, true);
  deleteCase(fixture, firstCase(fixture).id);

  const fresh = created(fixture);
  const replay = submit(fixture, fresh.capability, 0, { submissionId });
  assert.equal(replay.code, 'submission-conflict', 'a different originating case is refused, not given the old receipt');
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  assert.equal(fixture.intakeStore.getSubmissionByCase(firstCase(fixture).id), null);
  assert.equal(fixture.intakeStore.getCase(firstCase(fixture).id).status, 'active');
});

test('a cross-case reuse with the original receipt present is a bounded conflict with no side effects', () => {
  const fixture = makeFixture();
  const first = created(fixture);
  const firstSaved = save(fixture, first.capability, 0);
  const submissionId = 'sub_binding_000000004';
  const submitted = submit(fixture, first.capability, firstSaved.revision, { submissionId });
  assert.equal(submitted.ok, true);
  const firstCaseId = firstCase(fixture).id;
  const firstTracking = submitted.tracking.token;

  const second = created(fixture);
  const secondSaved = save(fixture, second.capability, 0);
  const replay = submit(fixture, second.capability, secondSaved.revision, {
    submissionId, publicAnswers: { ...PUBLIC, reason: 'Motif de la deuxième demande' },
  });
  assert.equal(replay.code, 'submission-conflict');
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  // The original receipt and tracking are untouched.
  assert.equal(fixture.intakeStore.getSubmissionByCase(firstCaseId).state, 'committed');
  assert.equal(fixture.intakeStore.getCase(firstCaseId).status, 'submitted');
  const tokenRow = fixture.intakeStore.db.prepare('SELECT COUNT(*) AS count FROM intake_tracking WHERE case_id = ?').get(firstCaseId);
  assert.equal(Number(tokenRow.count) >= 1, true);
  // The second case is neither submitted nor receipted.
  const secondCase = fixture.intakeStore.db.prepare(
    "SELECT * FROM intake_cases WHERE id != ? ORDER BY created_at DESC LIMIT 1",
  ).get(firstCaseId);
  assert.equal(fixture.intakeStore.getSubmissionByCase(secondCase.id), null);
  assert.equal(fixture.intakeStore.getCase(secondCase.id).status, 'active');
  void firstTracking;
});

test('a submission id bound to another pharmacy is refused even with an identical payload', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  const submissionId = 'sub_binding_000000005';
  assert.equal(submit(fixture, result.capability, saved.revision, { submissionId }).ok, true);
  const caseId = firstCase(fixture).id;
  restorePreSubmit(fixture, caseId);
  // Synthetic isolation change: the same id now points at another pharmacy's record.
  fixture.store.db.prepare('UPDATE consultations SET pharmacy_id = ? WHERE submission_id = ?')
    .run('autre-pharmacie', submissionId);

  const replay = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(replay.code, 'submission-conflict');
  assert.equal(fixture.intakeStore.getSubmissionByCase(caseId), null);
  assert.equal(fixture.intakeStore.getCase(caseId).status, 'active');
});

test('an expired restored capability still reconciles the exact operation and conflicts on a different one', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  const submissionId = 'sub_binding_000000006';
  assert.equal(submit(fixture, result.capability, saved.revision, { submissionId }).ok, true);
  const caseId = firstCase(fixture).id;
  restorePreSubmit(fixture, caseId, { expire: true });

  const wrong = submit(fixture, result.capability, saved.revision, {
    submissionId, privateAnswers: { ...PRIVATE, fullName: 'Autre Patient Fictif' },
  });
  assert.equal(wrong.code, 'submission-conflict');
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);

  const exact = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(exact.ok, true, JSON.stringify(exact));
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  assert.equal(fixture.intakeStore.getCase(caseId).status, 'submitted');
});

test('an unknown capability is an exact-id receipt only, never an oracle for other operations', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  const submissionId = 'sub_binding_000000007';
  assert.equal(submit(fixture, result.capability, saved.revision, { submissionId }).ok, true);
  const unknownCap = 'q'.repeat(43);

  const wrongPayload = submit(fixture, unknownCap, saved.revision, {
    submissionId, publicAnswers: { ...PUBLIC, reason: 'Motif inconnu' },
  });
  // A mismatched payload from an unauthenticated caller gets the same answer as any other unknown
  // operation, so it cannot learn whether the id exists.
  assert.equal(wrongPayload.code, 'intake-reconcile-required');
  const unknownId = submit(fixture, unknownCap, saved.revision, { submissionId: 'sub_binding_unknown_1' });
  assert.equal(unknownId.code, 'intake-reconcile-required', 'an unknown operation allocates nothing');
  assert.equal(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS n FROM intake_submissions').get().n, 1);
  const exact = submit(fixture, unknownCap, saved.revision, { submissionId });
  assert.equal(exact.ok, true, JSON.stringify(exact));
  assert.equal(exact.recovered, true);
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
});

// ---- origin binding: legacy rows fail closed, known origins are never discarded ----
test('a legacy clinical row without origin fails closed for another case and trusts a matching receipt', () => {
  const fixture = makeFixture();
  const a = created(fixture);
  const savedA = save(fixture, a.capability, 0);
  const submissionId = 'sub_origin_00000001';
  assert.equal(submit(fixture, a.capability, savedA.revision, { submissionId }).ok, true);
  const caseA = firstCase(fixture).id;
  // Model a clinical row written before the origin column existed.
  fixture.store.db.prepare('UPDATE consultations SET intake_case_id = NULL WHERE submission_id = ?').run(submissionId);

  // A different case with the same payload cannot claim it: no receipt for that case proves the origin.
  const b = created(fixture);
  const savedB = save(fixture, b.capability, 0);
  const wrong = submit(fixture, b.capability, savedB.revision, { submissionId });
  assert.equal(wrong.code, 'intake-reconcile-required', 'legacy ambiguity fails closed, not a wildcard');
  assert.equal(wrong.tracking, undefined);
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  const caseB = fixture.intakeStore.db.prepare('SELECT id FROM intake_cases WHERE id != ?').get(caseA).id;
  assert.equal(fixture.intakeStore.getSubmissionByCase(caseB), null);
  assert.equal(fixture.intakeStore.getCase(caseB).status, 'active');

  // The same case is proven by its own durable committed receipt (revoked capability still identifies it).
  const replay = submit(fixture, a.capability, savedA.revision, { submissionId });
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.recovered, true);
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  assert.equal(fixture.intakeStore.getCase(caseA).status, 'submitted');
});

test('another case\x27s revoked capability cannot recover a foreign submission id', () => {
  const fixture = makeFixture();
  const a = created(fixture);
  const savedA = save(fixture, a.capability, 0);
  const submissionId = 'sub_origin_00000002';
  assert.equal(submit(fixture, a.capability, savedA.revision, { submissionId }).ok, true);
  const caseA = firstCase(fixture).id;
  const receiptBefore = fixture.intakeStore.getSubmissionByCase(caseA);

  const b = created(fixture);
  save(fixture, b.capability, 0);
  const caseB = fixture.intakeStore.db.prepare('SELECT id FROM intake_cases WHERE id != ?').get(caseA).id;
  fixture.intakeStore.revokeCapabilities({ caseId: caseB, at: '2026-11-16T14:05:00Z' });

  const hijack = submit(fixture, b.capability, 0, { submissionId });
  assert.equal(hijack.code, 'submission-conflict', 'the known case is enforced even though its capability is revoked');
  assert.equal(hijack.tracking, undefined);
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  assert.equal(fixture.intakeStore.getSubmissionByCase(caseA).state, receiptBefore.state);
  assert.equal(fixture.intakeStore.getSubmissionByCase(caseB), null);
  assert.equal(fixture.intakeStore.getCase(caseB).status, 'active');
});

// ---- durable accepted intent: never "unsent" while the operation may still commit ----
function makeFileFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'intake-file-'));
  const clinicalFile = path.join(dir, 'consultation.sqlite');
  const intakeFile = path.join(dir, 'intake.sqlite');
  const store = new ConsultationStore(clinicalFile);
  store.ensurePharmacy(PHARMACY.id, PHARMACY.name);
  const intakeStore = new IntakeStore(intakeFile);
  const at = new Date('2026-11-16T14:00:00Z');
  const settings = { trackingTtlMs: 7 * 24 * 60 * 60 * 1000, keyId: KEY_ID };
  const build = (overrides = {}) => createIntakeService({
    intakeStore, store, pharmacy: PHARMACY, now: () => at, settings, ...overrides,
  });
  const service = build();
  const verified = service.verifyKey({ code: KEY_ID });
  assert.equal(verified.ok, true, JSON.stringify(verified));
  // A genuinely independent pair of connections over the same files (not another service over the same
  // objects): used by the cross-connection regressions and closed by the caller.
  const open = () => ({
    store: new ConsultationStore(clinicalFile),
    intakeStore: new IntakeStore(intakeFile),
  });
  const buildOn = (connections) => createIntakeService({
    intakeStore: connections.intakeStore, store: connections.store,
    pharmacy: PHARMACY, now: () => at, settings,
  });
  return {
    dir, clinicalFile, intakeFile, store, intakeStore, build, open, buildOn,
    advance: (ms) => { at.setTime(at.getTime() + ms); },
    create: (svc = service) => {
      const created = svc.createIntake({ locale: 'fr', keyVerification: verified.keyVerification });
      assert.equal(created.ok, true, JSON.stringify(created));
      return created;
    },
    save: (svc, capability, revision) => svc.save({
      capability, revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      operationId: `op_${randomBytes(8).toString('hex')}`,
    }),
    submit: (svc, capability, revision, submissionId) => svc.submit({
      capability, revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE, submissionId, consent: true,
    }),
    close: () => {
      store.close();
      intakeStore.close?.();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('an accepted preclinical failure keeps its intent: unknown-capability replay is never unsent, retry commits once', () => {
  const fixture = makeFileFixture();
  try {
    const a = fixture.create();
    const saved = fixture.save(fixture.build(), a.capability, 0);
    const submissionId = 'sub_intent_00000001';
    // Fail the clinical write once (before any commit); the durable intent row survives as failed.
    const originalTx = fixture.store.tx.bind(fixture.store);
    let failed = false;
    fixture.store.tx = (fn) => {
      if (!failed) { failed = true; throw new Error('injected-clinical-write-failure'); }
      return originalTx(fn);
    };
    const before = fixture.build().submit({
      capability: a.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId, consent: true,
    });
    assert.equal(before.code, 'intake-unavailable');
    fixture.store.tx = originalTx;
    assert.equal(fixture.intakeStore.getSubmissionByCase(
      fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get().id,
    ).state, 'failed');

    // A reconstructed service (new instance, same stores) must not declare the accepted intent unsent.
    const reconstructed = fixture.build();
    const unknownCap = 'q'.repeat(43);
    const probe = reconstructed.submit({
      capability: unknownCap, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId, consent: true,
    });
    assert.equal(probe.code, 'intake-reconcile-required', 'accepted intent blocks any replacement claim');
    assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 0);

    // The original capability then commits the one operation.
    const retried = reconstructed.submit({
      capability: a.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId, consent: true,
    });
    assert.equal(retried.ok, true, JSON.stringify(retried));
    assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  } finally {
    fixture.close();
  }
});

test('an independent second connection sees the committing intent and never returns unsent', () => {
  const fixture = makeFileFixture();
  const second = fixture.open();
  try {
    const a = fixture.create();
    const saved = fixture.save(fixture.build(), a.capability, 0);
    const submissionId = 'sub_intent_00000002';
    const submitted = fixture.submit(fixture.build(), a.capability, saved.revision, submissionId);
    assert.equal(submitted.ok, true, JSON.stringify(submitted));
    const caseId = fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get().id;
    // Model the durable intent left in `committing` while the clinical commit already exists (crash
    // window), through the second connection rather than by mutating the first service's objects.
    second.intakeStore.db.prepare("UPDATE intake_submissions SET state = 'committing' WHERE case_id = ?").run(caseId);
    second.intakeStore.db.prepare("UPDATE intake_capabilities SET revoked_at = NULL WHERE case_id = ?").run(caseId);
    second.intakeStore.db.prepare("UPDATE intake_cases SET status = 'active', submitted_at = NULL WHERE id = ?").run(caseId);
    second.intakeStore.db.prepare("UPDATE intake_submissions SET state = 'committing', consultation_id = NULL WHERE case_id = ?").run(caseId);

    // A fresh independent connection/service reconciles the durable intent instead of guessing.
    const service = fixture.buildOn(second);
    const probe = service.submit({
      capability: 'q'.repeat(43), revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId, consent: true,
    });
    assert.notEqual(probe.code, 'intake-unsent', 'a committing intent is never reported unsent');
    if (probe.ok) {
      assert.equal(probe.recovered, true, 'a bound operation can only answer with its read-only receipt');
      assert.equal(probe.tracking, null, 'no tracking is issued without the exact capability');
    } else {
      assert.equal(probe.code, 'intake-reconcile-required', JSON.stringify(probe));
    }
    const exact = service.submit({
      capability: a.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId, consent: true,
    });
    assert.equal(exact.ok, true, JSON.stringify(exact));
    assert.equal(second.store.db.prepare('SELECT COUNT(*) AS count FROM consultations').get().count, 1);
  } finally {
    second.store.close();
    second.intakeStore.close?.();
    fixture.close();
  }
});

test('an unauthenticated id allocates nothing and cannot pre-empt the legitimate operation', () => {
  const fixture = makeFixture();
  const a = created(fixture);
  const saved = save(fixture, a.capability, 0);
  const submissionId = 'sub_intent_00000003';
  const unknownCap = 'q'.repeat(43);

  // A foreign caller naming a future id with different answers writes nothing and cannot deny it.
  const preempt = submit(fixture, unknownCap, saved.revision, {
    submissionId, publicAnswers: { ...PUBLIC, reason: 'Motif étranger fictif' },
  });
  assert.equal(preempt.code, 'intake-reconcile-required');
  assert.equal(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS n FROM intake_submissions').get().n, 0);

  // The legitimate operation is completely unaffected by that attempt.
  const real = submit(fixture, a.capability, saved.revision, { submissionId });
  assert.equal(real.ok, true, JSON.stringify(real));

  // Arbitrary unknown ids never accumulate durable state.
  for (const id of ['sub_unknown_00000001', 'sub_unknown_00000002', 'sub_unknown_00000003']) {
    assert.equal(submit(fixture, unknownCap, saved.revision, { submissionId: id }).code, 'intake-reconcile-required');
  }
  assert.equal(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS n FROM intake_submissions').get().n, 1);
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 1);
});

test('a revoked case answers unsent read-only, and the same id stays usable by a live case', () => {
  const fixture = makeFixture();
  const revoked = created(fixture);
  const saved = save(fixture, revoked.capability, 0);
  const caseId = firstCase(fixture).id;
  fixture.intakeStore.revokeCapabilities({ caseId, at: '2026-11-16T13:59:00Z' });
  fixture.intakeStore.setCaseStatus({ caseId, status: 'revoked', at: '2026-11-16T13:59:00Z' });
  const submissionId = 'sub_intent_00000007';
  const unsent = submit(fixture, revoked.capability, saved.revision, { submissionId });
  assert.equal(unsent.code, 'intake-unsent');
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 0);
  assert.equal(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS n FROM intake_submissions').get().n, 0);

  // No durable reservation exists, so a different live case may still use that exact id.
  const live = created(fixture);
  const liveSaved = save(fixture, live.capability, 0);
  const accepted = submit(fixture, live.capability, liveSaved.revision, { submissionId });
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 1);
});

test('a fault before durable acceptance leaves no state and the exact retry commits once', () => {
  const fixture = makeFileFixture();
  try {
    const a = fixture.create();
    const saved = fixture.save(fixture.build(), a.capability, 0);
    const submissionId = 'sub_intent_00000005';
    const originalTx = fixture.intakeStore.tx.bind(fixture.intakeStore);
    fixture.intakeStore.tx = () => { throw new Error('injected-pre-acceptance-failure'); };
    assert.throws(() => fixture.build().submit({
      capability: a.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId, consent: true,
    }), /injected-pre-acceptance-failure/);
    fixture.intakeStore.tx = originalTx;
    // Nothing was accepted: no durable intent, no tombstone, no clinical row.
    assert.equal(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS n FROM intake_submissions').get().n, 0);
    assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 0);

    const retried = fixture.build().submit({
      capability: a.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId, consent: true,
    });
    assert.equal(retried.ok, true, JSON.stringify(retried));
    assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 1);
  } finally {
    fixture.close();
  }
});

test('a real cross-process clinical write lock delays the commit without a duplicate or false unsent', async () => {
  const { spawn } = await import('node:child_process');
  const fixture = makeFileFixture();
  let child;
  try {
    const a = fixture.create();
    const saved = fixture.save(fixture.build(), a.capability, 0);
    const submissionId = 'sub_intent_00000006';
    const storeHref = new URL('../clinical/consultation/store.mjs', import.meta.url).href;
    const script = `
      import { ConsultationStore } from ${JSON.stringify(storeHref)};
      const store = new ConsultationStore(process.argv[1]);
      store.db.exec('BEGIN IMMEDIATE');
      // Force a write reservation on the clinical database, then release it after a real delay.
      store.db.prepare('UPDATE consultations SET updated_at = updated_at WHERE 0').run();
      console.log('locked');
      setTimeout(() => { store.db.exec('COMMIT'); store.close(); }, 400);
    `;
    child = spawn(process.execPath, ['--input-type=module', '-e', script, fixture.clinicalFile], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await new Promise((resolve, reject) => {
      let output = '';
      child.stdout.on('data', (chunk) => {
        output += String(chunk);
        if (output.includes('locked')) resolve();
      });
      child.on('error', reject);
      child.on('exit', (code) => reject(new Error(`lock child exited early: ${code}`)));
    });

    const started = Date.now();
    const submitted = fixture.submit(fixture.build(), a.capability, saved.revision, submissionId);
    assert.ok(Date.now() - started >= 250, 'the commit really waited for the other process lock');
    assert.equal(submitted.ok, true, JSON.stringify(submitted));
    assert.equal(submitted.idempotent, false);
    assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 1);
    assert.equal(fixture.intakeStore.getSubmissionByCase(
      fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get().id,
    ).state, 'committed');
  } finally {
    child?.kill('SIGKILL');
    fixture.close();
  }
});

test('a revocation during the blocked clinical commit keeps the receipt but issues no usable tracking', async () => {
  const { spawn } = await import('node:child_process');
  const fixture = makeFileFixture();
  let child;
  try {
    const a = fixture.create();
    const saved = fixture.save(fixture.build(), a.capability, 0);
    const caseId = fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get().id;
    const submissionId = 'sub_revoke_00000001';
    const storeHref = new URL('../clinical/consultation/store.mjs', import.meta.url).href;
    const intakeHref = new URL('../connector/intake-store.mjs', import.meta.url).href;
    const script = `
      import { ConsultationStore } from ${JSON.stringify(storeHref)};
      import { IntakeStore } from ${JSON.stringify(intakeHref)};
      const clinical = new ConsultationStore(process.argv[1]);
      const intake = new IntakeStore(process.argv[2]);
      const caseId = process.argv[3];
      clinical.db.exec('BEGIN IMMEDIATE');
      clinical.db.prepare('UPDATE consultations SET updated_at = updated_at WHERE 0').run();
      console.log('locked');
      setTimeout(() => {
        // A separate intake connection revokes the case while the clinical write is blocked.
        try {
          const at = new Date().toISOString();
          intake.tx(() => {
            intake.revokeCapabilities({ caseId, at });
            intake.setCaseStatus({ caseId, status: 'revoked', at });
          });
        } finally {
          clinical.db.exec('COMMIT');
          clinical.close();
          intake.close?.();
          console.log('done');
        }
      }, 400);
    `;
    child = spawn(process.execPath,
      ['--input-type=module', '-e', script, fixture.clinicalFile, fixture.intakeFile, caseId],
      { stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise((resolve, reject) => {
      let output = '';
      child.stdout.on('data', (chunk) => {
        output += String(chunk);
        if (output.includes('locked')) resolve();
      });
      child.on('error', reject);
      child.on('exit', (code) => reject(new Error(`revoke child exited early: ${code}`)));
    });

    const started = Date.now();
    const submitted = fixture.submit(fixture.build(), a.capability, saved.revision, submissionId);
    assert.ok(Date.now() - started >= 350, 'the clinical commit really waited behind the child lock');
    assert.equal(submitted.ok, true, JSON.stringify(submitted));
    assert.equal(submitted.tracking, null, 'no usable tracking link for a revoked case');
    assert.equal(submitted.trackingUnavailable, true);
    const row = fixture.intakeStore.getCase(caseId);
    assert.equal(row.status, 'revoked', 'the revocation is not overwritten by the finalization');
    assert.equal(row.submitted_at, null);
    const receipt = fixture.intakeStore.getSubmissionByCase(caseId);
    assert.equal(receipt.state, 'committed', 'the accepted clinical record still has its receipt');
    assert.ok(receipt.consultation_id);
    assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 1);
    assert.equal(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS n FROM intake_tracking WHERE case_id = ?')
      .get(caseId).n, 0);

    const retry = fixture.submit(fixture.build(), a.capability, saved.revision, submissionId);
    assert.equal(retry.ok, true, JSON.stringify(retry));
    assert.equal(retry.recovered, true);
    assert.equal(retry.tracking, null);
    assert.equal(fixture.intakeStore.getCase(caseId).status, 'revoked');
    assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 1);
  } finally {
    child?.kill('SIGKILL');
    fixture.close();
  }
});

test('a normally submitted receipt is minimized at its retention; the case waits for tracking to expire', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const fixture = makeFixture({ receiptRetentionMs: 2 * DAY, trackingTtlMs: 7 * DAY });
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  const submissionId = 'sub_retention_0000001';
  const submitted = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const caseId = fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get().id;
  const original = fixture.store.db.prepare(
    'SELECT id, submission_id, submission_hash, intake_case_id FROM consultations',
  ).get();
  // The transient receipt never stores the answers; during retention the case is still the working copy.
  assert.deepEqual(JSON.parse(fixture.intakeStore.getSubmissionByCase(caseId).payload_json), {});
  const liveCase = fixture.intakeStore.getCase(caseId);
  assert.equal(JSON.parse(liveCase.public_answers).reason, PUBLIC.reason);
  assert.equal(JSON.parse(liveCase.private_answers).fullName, PRIVATE.fullName);
  const clinical = fixture.store.db.prepare('SELECT public_answers, private_answers FROM consultations').get();
  // Simulate a receipt row written by the rejected build, which kept a plaintext payload copy.
  fixture.intakeStore.db.prepare('UPDATE intake_submissions SET payload_json = ? WHERE case_id = ?')
    .run(JSON.stringify(PRIVATE), caseId);

  // Past the committed-receipt retention but inside the tracking lifetime: every redundant transient
  // answer copy is cleared, the minimal case/status metadata and the tracking link remain, and the
  // authoritative clinical payload is untouched.
  fixture.advance(3 * DAY);
  fixture.service.purge();
  const receipt = fixture.intakeStore.getSubmissionByCase(caseId);
  assert.equal(receipt.state, 'committed');
  assert.deepEqual(JSON.parse(receipt.payload_json), {});
  const retainedCase = fixture.intakeStore.getCase(caseId);
  assert.deepEqual(JSON.parse(retainedCase.public_answers), {}, 'transient public answers are minimized');
  assert.deepEqual(JSON.parse(retainedCase.private_answers), {}, 'transient private answers are minimized');
  assert.equal(retainedCase.status, 'submitted');
  assert.equal(retainedCase.locale, 'fr');
  assert.equal(retainedCase.expires_at, liveCase.expires_at);
  assert.equal(fixture.service.trackingStatus({ token: submitted.tracking.token }).ok, true);
  const clinicalAfter = fixture.store.db.prepare('SELECT public_answers, private_answers FROM consultations').get();
  assert.deepEqual(clinicalAfter, clinical, 'the clinical answers are unchanged');
  const tables = ['intake_cases', 'intake_submissions', 'intake_operations', 'intake_capabilities',
    'intake_tracking', 'intake_events'];
  const leaks = tables.flatMap((table) => fixture.intakeStore.db.prepare(`SELECT * FROM ${table}`).all())
    .filter((row) => JSON.stringify(row).includes(PRIVATE.fullName));
  assert.equal(leaks.length, 0, 'no transient table keeps a plaintext private-answer copy');
  // The supported API never reopens the emptied case as a question, save target or false unsent answer.
  assert.equal(fixture.service.load({ capability: result.capability }).code, 'intake-invalid');
  assert.equal(save(fixture, result.capability, 1).code, 'intake-invalid');

  // The exact operation reconciles from the supplied original payload hash (not the cleared mutable case
  // answers): one clinical row, no second case, nothing repopulated. The expired form capability was
  // cleaned, so the answer is the read-only ledger receipt without a new link.
  const replay = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.recovered, true);
  assert.equal(replay.tracking, null);
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 1);
  assert.deepEqual(JSON.parse(fixture.intakeStore.getCase(caseId).public_answers), {});
  assert.deepEqual(JSON.parse(fixture.intakeStore.getCase(caseId).private_answers), {});

  // A different case cannot claim it.
  const other = created(fixture);
  const otherSaved = save(fixture, other.capability, 0);
  const hijack = submit(fixture, other.capability, otherSaved.revision, { submissionId });
  assert.equal(hijack.code, 'submission-conflict');
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 1);

  // Past the tracking lifetime reissued above: the transient case and receipt are gone, the clinical
  // record remains with its exact identity.
  fixture.advance(8 * DAY);
  fixture.service.purge();
  assert.equal(fixture.intakeStore.getCase(caseId), null);
  assert.equal(fixture.intakeStore.getSubmissionByCase(caseId), null);
  assert.equal(fixture.service.trackingStatus({ token: submitted.tracking.token }).code, 'tracking-invalid');
  const after = fixture.store.db.prepare(
    'SELECT id, submission_id, submission_hash, intake_case_id FROM consultations',
  ).get();
  assert.equal(after.id, original.id);
  assert.equal(after.submission_id, submissionId);
  assert.equal(after.submission_hash, original.submission_hash);
  assert.equal(after.intake_case_id, original.intake_case_id);

  // A legacy row with a NULL origin has no receipt proof after cleanup: it fails closed to manual
  // reconciliation instead of being called unsent or duplicated.
  fixture.store.db.prepare('UPDATE consultations SET intake_case_id = NULL WHERE id = ?').run(original.id);
  const manual = submit(fixture, 'q'.repeat(43), saved.revision, { submissionId });
  assert.equal(manual.code, 'intake-reconcile-required');
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 1);
});

test('unresolved receipts survive receipt retention with a minimized payload and retry once', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const fixture = makeFixture({ receiptRetentionMs: 2 * DAY, trackingTtlMs: 7 * DAY });
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  const submissionId = 'sub_retention_0000002';
  const originalTx = fixture.store.tx.bind(fixture.store);
  let failed = false;
  fixture.store.tx = (fn) => {
    if (!failed) { failed = true; throw new Error('injected-clinical-write-failure'); }
    return originalTx(fn);
  };
  const first = submit(fixture, result.capability, saved.revision, { submissionId });
  fixture.store.tx = originalTx;
  assert.equal(first.code, 'intake-unavailable');
  const caseId = fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get().id;
  fixture.intakeStore.db.prepare('UPDATE intake_submissions SET payload_json = ? WHERE case_id = ?')
    .run(JSON.stringify(PRIVATE), caseId);

  fixture.advance(40 * DAY);
  fixture.service.purge();
  const receipt = fixture.intakeStore.getSubmissionByCase(caseId);
  assert.ok(receipt, 'an accepted but uncommitted operation is never deleted');
  assert.equal(receipt.state, 'failed');
  assert.deepEqual(JSON.parse(receipt.payload_json), {}, 'its private payload copy is still minimized');

  const retried = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(retried.ok, true, JSON.stringify(retried));
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 1);
});

test('an abandoned saved draft expires without a visit and is removed at its own deadline plus grace', () => {
  const HOUR = 60 * 60 * 1000;
  const GRACE = 24 * HOUR;
  const fixture = makeFixture();
  const first = created(fixture);
  const firstSaved = save(fixture, first.capability, 0);
  const second = created(fixture);
  save(fixture, second.capability, 0);
  const rows = fixture.intakeStore.db.prepare('SELECT id, expires_at FROM intake_cases ORDER BY created_at').all();
  const [a, b] = rows;
  const expiresA = Date.parse(a.expires_at);
  const expiresB = Date.parse(b.expires_at);
  assert.equal(fixture.intakeStore.getCase(a.id).public_answers.includes(PUBLIC.reason), true);

  // A staff extension just before the deadline moves the deadline; housekeeping uses the current one.
  fixture.setNow(new Date(expiresA - 1));
  const extended = fixture.service.staffExtend({ pharmacyId: PHARMACY.id, caseId: a.id, ttlMs: 15 * 60 * 1000 });
  assert.equal(extended.ok, true, JSON.stringify(extended));
  const newExpiresA = Date.parse(fixture.intakeStore.getCase(a.id).expires_at);

  // Draft B, never opened again: inside the grace period it is kept; at deadline + grace it is removed.
  fixture.setNow(new Date(expiresB + GRACE - 1));
  fixture.service.purge();
  assert.ok(fixture.intakeStore.getCase(b.id), 'a draft inside its grace period is kept');
  fixture.setNow(new Date(expiresB + GRACE));
  fixture.service.purge();
  assert.equal(fixture.intakeStore.getCase(b.id), null, 'the abandoned draft is gone at its own deadline plus grace');
  assert.equal(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS n FROM intake_capabilities WHERE case_id = ?')
    .get(b.id).n, 0);
  // The extended draft is still inside its own (later) deadline plus grace.
  assert.ok(fixture.intakeStore.getCase(a.id), 'the extension moved the deadline');

  // At the extended deadline plus grace it is removed too, and repeated purges stay idempotent.
  fixture.setNow(new Date(newExpiresA + GRACE));
  fixture.service.purge();
  fixture.service.purge();
  assert.equal(fixture.intakeStore.getCase(a.id), null);
  assert.equal(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS n FROM intake_cases').get().n, 0);
  // A saved draft is not a clinical record: nothing was created by cleanup.
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 0);
  void firstSaved;
});

// ---- expired form: terminal, never accepted, answer-preserving recovery ----
test('an expired form with no accepted operation answers unsent and stays recoverable', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  const submissionId = 'sub_expired_00000001';
  fixture.advance(15 * 60 * 1000 + 1); // clock past the form life without any load/save

  const first = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(first.code, 'intake-unsent', 'a provably never-accepted operation is unsent, not a dead end');
  const caseId = fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get().id;
  assert.equal(fixture.intakeStore.getCase(caseId).status, 'expired');
  assert.equal(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS n FROM intake_submissions').get().n, 0);
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 0);

  // The same exact retry stays authoritative unsent (no allocation, no indefinite intake-expired).
  const repeat = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(repeat.code, 'intake-unsent');
  assert.equal(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS n FROM intake_submissions').get().n, 0);

  // An unknown capability gets the bounded reconciliation, never unsent authority.
  const foreign = submit(fixture, 'q'.repeat(43), saved.revision, { submissionId });
  assert.equal(foreign.code, 'intake-reconcile-required');
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 0);

  // The replacement path still works with a new case and a new operation id, once.
  const replacement = created(fixture);
  const replacementSaved = save(fixture, replacement.capability, 0);
  const sent = submit(fixture, replacement.capability, replacementSaved.revision, {
    submissionId: 'sub_expired_00000002',
  });
  assert.equal(sent.ok, true, JSON.stringify(sent));
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 1);
});

test('a form expired by prior access reconciles the same way as the first expiry', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  fixture.advance(15 * 60 * 1000 + 1);
  // The patient opened the form first, which records the expiry and marks the case.
  assert.equal(fixture.service.load({ capability: result.capability }).code, 'intake-expired');
  const submissionId = 'sub_expired_00000003';
  const first = submit(fixture, result.capability, saved.revision, { submissionId });
  assert.equal(first.code, 'intake-unsent');
  assert.equal(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS n FROM intake_submissions').get().n, 0);
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 0);
});

test('an accepted intent aged past form expiry still finalizes exactly once', () => {
  const fixture = makeFileFixture();
  try {
    const a = fixture.create();
    const saved = fixture.save(fixture.build(), a.capability, 0);
    const submissionId = 'sub_expired_00000004';
    const originalTx = fixture.store.tx.bind(fixture.store);
    let failed = false;
    fixture.store.tx = (fn) => {
      if (!failed) { failed = true; throw new Error('injected-clinical-write-failure'); }
      return originalTx(fn);
    };
    const before = fixture.build().submit({
      capability: a.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId, consent: true,
    });
    fixture.store.tx = originalTx;
    assert.equal(before.code, 'intake-unavailable');

    fixture.advance(16 * 60 * 1000);
    const retried = fixture.build().submit({
      capability: a.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId, consent: true,
    });
    assert.equal(retried.ok, true, JSON.stringify(retried));
    assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 1);
    const again = fixture.build().submit({
      capability: a.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId, consent: true,
    });
    assert.equal(again.ok, true, JSON.stringify(again));
    assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 1);
  } finally {
    fixture.close();
  }
});

test('a committed operation with a lost receipt is reconciled after expiry, never unsent', () => {
  const fixture = makeFileFixture();
  try {
    const a = fixture.create();
    const saved = fixture.save(fixture.build(), a.capability, 0);
    const submissionId = 'sub_expired_00000005';
    const submitted = fixture.submit(fixture.build(), a.capability, saved.revision, submissionId);
    assert.equal(submitted.ok, true, JSON.stringify(submitted));
    const caseId = fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get().id;
    // Lost receipt after the clinical commit: only the capability and clinical ledger remain.
    fixture.intakeStore.db.prepare('DELETE FROM intake_submissions WHERE case_id = ?').run(caseId);
    fixture.advance(16 * 60 * 1000);

    const replay = fixture.submit(fixture.build(), a.capability, saved.revision, submissionId);
    assert.equal(replay.ok, true, JSON.stringify(replay));
    assert.equal(replay.recovered, true);
    assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM consultations').get().n, 1);
    assert.equal(fixture.intakeStore.getSubmissionByCase(caseId).state, 'committed');
  } finally {
    fixture.close();
  }
});

test('two independent processes submitting the same open window: one booking, one honest waiting-list fallback', async () => {
  const { spawn } = await import('node:child_process');
  const fixture = makeFileFixture();
  try {
    const blockId = 'block-race-0001';
    const startsAt = new Date('2026-11-16T17:00:00Z').getTime();
    fixture.store.insertBlock({
      id: blockId, pharmacyId: PHARMACY.id, startsAt,
      createdBy: 'staff', createdAt: new Date(startsAt - 3_600_000).toISOString(),
      updatedAt: new Date(startsAt - 3_600_000).toISOString(),
    });
    // Two different patients, each with its own live capability and saved revision.
    const first = fixture.create();
    const firstSaved = fixture.save(fixture.build(), first.capability, 0);
    const second = fixture.create();
    const secondSaved = fixture.save(fixture.build(), second.capability, 0);

    const storeHref = new URL('../clinical/consultation/store.mjs', import.meta.url).href;
    const intakeHref = new URL('../connector/intake-store.mjs', import.meta.url).href;
    const serviceHref = new URL('../connector/intake-service.mjs', import.meta.url).href;
    const script = `
      import { ConsultationStore } from ${JSON.stringify(storeHref)};
      import { IntakeStore } from ${JSON.stringify(intakeHref)};
      import { createIntakeService } from ${JSON.stringify(serviceHref)};
      const [clinicalFile, intakeFile, capability, revision, submissionId, blockId, target, tag] = process.argv.slice(1);
      const store = new ConsultationStore(clinicalFile);
      const intakeStore = new IntakeStore(intakeFile);
      const service = createIntakeService({
        intakeStore, store,
        pharmacy: ${JSON.stringify(PHARMACY)},
        now: () => new Date('2026-11-16T14:00:00Z'),
        settings: { trackingTtlMs: 604800000, keyId: ${JSON.stringify(KEY_ID)} },
      });
      while (Date.now() < Number(target)) { /* start both processes together */ }
      const result = service.submit({
        capability, revision: Number(revision),
        publicAnswers: ${JSON.stringify(PUBLIC)}, privateAnswers: ${JSON.stringify(PRIVATE)},
        submissionId, preferredBlockId: blockId, consent: true,
      });
      store.close();
      intakeStore.close();
      console.log(JSON.stringify({ tag, ok: result.ok, code: result.code ?? null, booking: result.booking ?? null }));
    `;
    const target = Date.now() + 2500;
    const run = (capability, revision, submissionId, tag) => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [
        '--input-type=module', '-e', script, fixture.clinicalFile, fixture.intakeFile,
        capability, String(revision), submissionId, blockId, String(target), tag,
      ]);
      let out = '';
      let err = '';
      child.stdout.on('data', (chunk) => { out += chunk; });
      child.stderr.on('data', (chunk) => { err += chunk; });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) reject(new Error(`child exited ${code}: ${err}`));
        else resolve(JSON.parse(out.trim()));
      });
    });
    const forms = [
      { tag: 'first', capability: first.capability, revision: firstSaved.revision, submissionId: 'sub_race_window_0001' },
      { tag: 'second', capability: second.capability, revision: secondSaved.revision, submissionId: 'sub_race_window_0002' },
    ];
    const outcomes = await Promise.all(forms.map((form) => run(
      form.capability, form.revision, form.submissionId, form.tag,
    )));
    assert.equal(outcomes.every((outcome) => outcome.ok), true, JSON.stringify(outcomes));
    const booked = outcomes.filter((outcome) => outcome.booking?.booked === true);
    const waiting = outcomes.filter((outcome) => outcome.booking?.booked === false);
    assert.equal(booked.length, 1, JSON.stringify(outcomes));
    assert.equal(waiting.length, 1, JSON.stringify(outcomes));
    // The loser is told the truth: its request is recorded, the window was taken, and it is on the
    // waiting list. It is never shown a confirmed time it does not have.
    assert.equal(waiting[0].booking.conflict, true);
    assert.equal(waiting[0].booking.startsAt, null);

    const bookedRows = fixture.store.db.prepare("SELECT id FROM calendar_blocks WHERE state = 'booked'").all();
    assert.equal(bookedRows.length, 1, 'exactly one booking for one window');
    assert.equal(bookedRows[0].id, blockId);
    const statuses = fixture.store.db.prepare('SELECT status, COUNT(*) AS n FROM consultations GROUP BY status').all();
    assert.equal(statuses.find((row) => row.status === 'booked')?.n, 1);
    assert.equal(statuses.find((row) => row.status === 'submitted')?.n, 1);

    // A replay of the losing request returns the same real outcome (still on the waiting list), never a
    // second booking and never a fabricated confirmation.
    const replayConnections = fixture.open();
    const replayFixture = fixture.buildOn(replayConnections);
    // Whichever process lost the race is the one whose replay must stay honest.
    const loser = forms.find((form) => outcomes.find((outcome) => outcome.tag === form.tag)?.booking?.conflict === true);
    assert.ok(loser, JSON.stringify(outcomes));
    try {
      const replay = replayFixture.submit({
        capability: loser.capability, revision: loser.revision, publicAnswers: PUBLIC,
        privateAnswers: PRIVATE, submissionId: loser.submissionId, preferredBlockId: blockId, consent: true,
      });
      assert.equal(replay.ok, true, JSON.stringify(replay));
      assert.equal(replay.idempotent, true);
      assert.equal(replay.booking.booked, false);
      assert.equal(replay.booking.conflict, true);
      assert.equal(fixture.store.db.prepare("SELECT COUNT(*) AS n FROM calendar_blocks WHERE state = 'booked'").get().n, 1);
    } finally {
      replayConnections.intakeStore.close();
      replayConnections.store.close();
    }
  } finally {
    fixture.close();
  }
});

test('the chosen window and the claimed consents are bound to the submission identity', () => {
  const fixture = makeFixture();
  try {
    const startsAt = new Date('2026-11-16T18:00:00Z').getTime();
    for (const id of ['block-bind-0001', 'block-bind-0002']) {
      fixture.store.insertBlock({
        id, pharmacyId: PHARMACY.id, startsAt: startsAt + (id.endsWith('2') ? 1_800_000 : 0),
        createdBy: 'staff', createdAt: new Date(startsAt - 3_600_000).toISOString(),
        updatedAt: new Date(startsAt - 3_600_000).toISOString(),
      });
    }
    const intake = created(fixture);
    const saved = save(fixture, intake.capability, 0);
    const submissionId = 'sub_bind_window_0001';
    const accepted = fixture.service.submit({
      capability: intake.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId, preferredBlockId: 'block-bind-0001', consent: true,
      consentDetails: { collection: true, recordRetention: true, deidentifiedAiHelp: false },
    });
    assert.equal(accepted.ok, true, JSON.stringify(accepted));
    assert.equal(accepted.booking.booked, true);

    // Same id, different window: refused as a changed operation, not silently rebooked or confirmed.
    const changedSlot = fixture.service.submit({
      capability: intake.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId, preferredBlockId: 'block-bind-0002', consent: true,
      consentDetails: { collection: true, recordRetention: true, deidentifiedAiHelp: false },
    });
    assert.equal(changedSlot.code, 'submission-conflict');

    // Consent is stored once at commit; a replay without the optional consentDetails (an older client)
    // still reconciles to its own operation instead of becoming a conflict.
    const legacyReplay = fixture.service.submit({
      capability: intake.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId, preferredBlockId: 'block-bind-0001', consent: true,
    });
    assert.equal(legacyReplay.ok, true, JSON.stringify(legacyReplay));
    assert.equal(legacyReplay.idempotent, true);

    // The exact replay (same window, same statements) is idempotent and returns the same booking.
    const replay = fixture.service.submit({
      capability: intake.capability, revision: saved.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId, preferredBlockId: 'block-bind-0001', consent: true,
      consentDetails: { collection: true, recordRetention: true, deidentifiedAiHelp: false },
    });
    assert.equal(replay.ok, true, JSON.stringify(replay));
    assert.equal(replay.idempotent, true);
    assert.equal(replay.booking.booked, true);
    assert.equal(replay.booking.startsAt, startsAt);
  } finally {
    fixture.store.close();
    fixture.intakeStore.close();
  }
});

test('patient tracking projects only the contact count and the last outcome', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0);
  const submitted = submit(fixture, result.capability, saved.revision, {});
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const caseId = fixture.intakeStore.db.prepare('SELECT id FROM intake_cases').get().id;
  const consultationId = fixture.intakeStore.getSubmissionByCase(caseId).consultation_id;
  const at = fixture.now().toISOString();
  for (const outcome of ['no-answer', 'voicemail']) {
    fixture.store.addContactAttempt({
      id: consultationId, pharmacyId: PHARMACY.id,
      attempt: { outcome, note: 'note interne du personnel', actor: 'pharm-a', at }, at,
    });
  }
  const status = fixture.service.trackingStatus({ token: submitted.tracking.token });
  assert.equal(status.ok, true, JSON.stringify(status));
  assert.equal(status.contactAttemptCount, 2);
  assert.equal(status.lastContactOutcome, 'voicemail');
  // Staff identity and the internal note never reach the patient-safe projection.
  const raw = JSON.stringify(status);
  assert.equal(raw.includes('note interne du personnel'), false);
  assert.equal(raw.includes('pharm-a'), false);
  assert.equal(raw.includes(consultationId), false);
});

test('a pharmacy that stopped new intake refuses new public forms while existing ones keep working', () => {
  const fixture = makeFixture();
  const existing = created(fixture);
  // The staff Settings profile save persists this in the same local profile the service reads.
  fixture.intakeStore.setProfile({ acceptingIntake: false }, new Date().toISOString());
  const verified = fixture.service.verifyKey({ code: KEY_ID });
  assert.equal(fixture.service.createIntake({ locale: 'fr', keyVerification: verified.keyVerification }).code, 'pharmacy-not-accepting');
  // Existing accepted work is untouched: the form still loads and saves.
  assert.equal(fixture.service.load({ capability: existing.capability }).ok, true);
  assert.equal(save(fixture, existing.capability, 0).ok, true);
  fixture.intakeStore.setProfile({ acceptingIntake: true }, new Date().toISOString());
  const verifiedAgain = fixture.service.verifyKey({ code: KEY_ID });
  assert.equal(fixture.service.createIntake({ locale: 'fr', keyVerification: verifiedAgain.keyVerification }).ok, true);
});

test('a public self-start submission requires the prior-file answer', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = fixture.service.save({
    capability: result.capability, revision: 0, publicAnswers: PUBLIC, privateAnswers: { fullName: 'Patient Fictif', phone: '5145550199' },
    operationId: 'op_prior_missing',
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const refused = fixture.service.submit({
    capability: result.capability, revision: saved.revision, publicAnswers: PUBLIC,
    privateAnswers: { fullName: 'Patient Fictif', phone: '5145550199' },
    submissionId: 'sub_prior_00000000001', consent: true,
  });
  assert.equal(refused.code, 'prior-file-required');
  const accepted = submit(fixture, result.capability, saved.revision, {});
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
});

test('the optional reason category is localized, persisted, carried and never required', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  assert.equal(result.definition.intent.values.length, 8);
  assert.equal(result.definition.intent.blank, 'Ne pas préciser');
  assert.equal(result.definition.intent.values.find((entry) => entry.value === 'renewal').label, 'Renouvellement');
  assert.notEqual(result.definition.intent.label, result.definition.questions[0].label);

  const saved = save(fixture, result.capability, 0, { intent: 'renewal' });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(saved.reportedIntent, 'renewal');
  assert.equal(fixture.service.load({ capability: result.capability }).reportedIntent, 'renewal');
  assert.equal(save(fixture, result.capability, 0, { intent: 'not-a-code' }).code, 'invalid-intent');

  const submitted = submit(fixture, result.capability, saved.revision, { intent: 'renewal' });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const row = fixture.store.db.prepare('SELECT clinical_meta_json FROM consultations').get();
  const meta = JSON.parse(row.clinical_meta_json);
  assert.equal(meta.pl67.reportedIntent, 'renewal');

  const older = created(fixture);
  const olderSaved = save(fixture, older.capability, 0);
  assert.equal(olderSaved.ok, true);
  assert.equal(olderSaved.reportedIntent, null);
  assert.equal(submit(fixture, older.capability, olderSaved.revision).ok, true);
});

test('clearing the reason is persisted as null and staff cannot replace it', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0, { intent: 'renewal' });
  assert.equal(saved.reportedIntent, 'renewal');
  const cleared = save(fixture, result.capability, saved.revision, { intent: null });
  assert.equal(cleared.ok, true, JSON.stringify(cleared));
  assert.equal(cleared.reportedIntent, null);
  assert.equal(fixture.service.load({ capability: result.capability }).reportedIntent, null);

  const kept = save(fixture, result.capability, cleared.revision, { intent: 'renewal' });
  assert.equal(kept.reportedIntent, 'renewal');
  const submitted = submit(fixture, result.capability, kept.revision, { intent: 'renewal' });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const id = fixture.store.db.prepare('SELECT id FROM consultations').get().id;
  const clinical = createConsultationService({ store: fixture.store });
  const metaSave = clinical.staffUpdateClinicalMeta({
    pharmacyId: PHARMACY.id, consultationId: id, clinicalMeta: { meds: 'Médicament fictif' },
  });
  assert.equal(metaSave.ok, true, JSON.stringify(metaSave));
  assert.equal(metaSave.consultation.clinicalMeta.pl67.reportedIntent, 'renewal');
  const attempted = clinical.staffUpdateClinicalMeta({
    pharmacyId: PHARMACY.id, consultationId: id,
    clinicalMeta: { pl67: { reportedIntent: 'prevention' } },
  });
  assert.equal(attempted.ok, true, JSON.stringify(attempted));
  const view = clinical.staffCase({ pharmacyId: PHARMACY.id, consultationId: id });
  assert.equal(view.consultation.clinicalMeta.pl67.reportedIntent, 'renewal');
});

test('submit without the optional field keeps the intent already saved in the draft', () => {
  const fixture = makeFixture();
  const result = created(fixture);
  const saved = save(fixture, result.capability, 0, { intent: 'renewal' });
  assert.equal(saved.reportedIntent, 'renewal');
  const submitted = submit(fixture, result.capability, saved.revision, {});
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const row = fixture.store.db.prepare('SELECT clinical_meta_json FROM consultations').get();
  assert.equal(JSON.parse(row.clinical_meta_json).pl67.reportedIntent, 'renewal');
});

test('expired or revoked intake with a selected reason-for-visit returns unsent when no durable intent exists, and reconcile when one exists', () => {
  const fixture = makeFileFixture();
  try {
    // 1. Expired without any durable submission intent: must answer intake-unsent even when intent is selected.
    const a = fixture.create();
    const savedA = fixture.build().save({
      capability: a.capability, revision: 0, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      intent: 'renewal', operationId: 'op_expired_intent_1',
    });
    assert.equal(savedA.ok, true, JSON.stringify(savedA));
    fixture.advance(15 * 60 * 1000 + 1);
    const unsentExpired = fixture.build().submit({
      capability: a.capability, revision: savedA.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId: 'sub_expired_intent_1', intent: 'renewal', consent: true,
    });
    assert.equal(unsentExpired.code, 'intake-unsent', JSON.stringify(unsentExpired));
    assert.equal(fixture.intakeStore.db.prepare('SELECT COUNT(*) AS n FROM intake_submissions').get().n, 0);

    // 2. Revoked without any durable submission intent: must answer intake-unsent even when intent is selected.
    fixture.advance(1000);
    const r = fixture.create();
    const savedR = fixture.build().save({
      capability: r.capability, revision: 0, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      intent: 'renewal', operationId: 'op_revoked_intent_1',
    });
    assert.equal(savedR.ok, true, JSON.stringify(savedR));
    const revokedCaseId = fixture.intakeStore.db.prepare('SELECT id FROM intake_cases ORDER BY created_at DESC LIMIT 1').get().id;
    fixture.intakeStore.revokeCapabilities({ caseId: revokedCaseId, at: '2026-11-16T14:20:00Z' });
    fixture.intakeStore.setCaseStatus({ caseId: revokedCaseId, status: 'revoked', at: '2026-11-16T14:20:00Z' });
    const unsentRevoked = fixture.build().submit({
      capability: r.capability, revision: savedR.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId: 'sub_revoked_intent_1', intent: 'renewal', consent: true,
    });
    assert.equal(unsentRevoked.code, 'intake-unsent', JSON.stringify(unsentRevoked));

    // 3. Revoked with a durable priorIntent (e.g. clinical write failed after acceptance): must answer intake-reconcile-required.
    fixture.advance(1000);
    const b = fixture.create();
    const savedB = fixture.build().save({
      capability: b.capability, revision: 0, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      intent: 'renewal', operationId: 'op_expired_intent_2',
    });
    assert.equal(savedB.ok, true, JSON.stringify(savedB));
    const originalTx = fixture.store.tx.bind(fixture.store);
    let failOnce = true;
    fixture.store.tx = (fn) => {
      if (failOnce) { failOnce = false; throw new Error('injected-clinical-write-failure'); }
      return originalTx(fn);
    };
    const failed = fixture.build().submit({
      capability: b.capability, revision: savedB.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId: 'sub_expired_intent_2', intent: 'renewal', consent: true,
    });
    fixture.store.tx = originalTx;
    assert.equal(failed.code, 'intake-unavailable');

    const bCaseId = fixture.intakeStore.db.prepare('SELECT case_id FROM intake_submissions WHERE submission_id = ?')
      .get('sub_expired_intent_2').case_id;
    fixture.intakeStore.revokeCapabilities({ caseId: bCaseId, at: '2026-11-16T14:25:00Z' });
    fixture.intakeStore.setCaseStatus({ caseId: bCaseId, status: 'revoked', at: '2026-11-16T14:25:00Z' });
    const reconcile = fixture.build().submit({
      capability: b.capability, revision: savedB.revision, publicAnswers: PUBLIC, privateAnswers: PRIVATE,
      submissionId: 'sub_expired_intent_2', intent: 'renewal', consent: true,
    });
    assert.equal(reconcile.code, 'intake-reconcile-required', JSON.stringify(reconcile));
  } finally {
    fixture.close();
  }
});
