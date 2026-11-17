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
const PRIVATE = { fullName: 'Patient Fictif', phone: '5145550199' };

const KEY_ID = '0123456789abcdef0123456789abcdef';

function makeFixture({ trackingTtlMs = 7 * 24 * 60 * 60 * 1000, allowSynthetic = false } = {}) {
  const store = new ConsultationStore(':memory:');
  store.ensurePharmacy(PHARMACY.id, PHARMACY.name);
  const intakeStore = new IntakeStore(':memory:');
  let at = new Date('2026-11-16T14:00:00Z');
  const service = createIntakeService({
    intakeStore, store, pharmacy: PHARMACY, now: () => at,
    settings: { trackingTtlMs, keyId: KEY_ID, allowSyntheticUnverifiedIntake: allowSynthetic },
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

test('a public form fails closed until the pharmacy key is verified out of band', () => {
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
