// Care responsibility (schema v11): explicit pharmacist assignment, a bounded contact-attempt log,
// a separate closure kind, and exact preservation of all three through the encrypted pharmacy backup.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { decryptBackup } from '../clinical/consultation/backup.mjs';

const PHARMACY = 'pharmacie-soins';
const AT = '2026-11-18T15:00:00.000Z';

function openCase({ backupKey = null, backupDir = null } = {}) {
  const store = new ConsultationStore(':memory:');
  store.ensurePharmacy(PHARMACY, 'Pharmacie Soins');
  const service = createConsultationService({
    store, now: () => new Date(AT), backupKey, backupDir,
    staffRoleResolver: () => 'pharmacist',
  });
  const accountId = randomUUID();
  store.insertSystemAccount({
    id: accountId, emailNormalized: `case+${accountId}@invalid.local`,
    passwordHash: `disabled:${accountId}`, locale: 'fr', createdAt: AT, disabledAt: AT,
  });
  const id = randomUUID();
  store.insertConsultation({
    id, accountId, locale: 'fr', publicAnswers: { reason: 'Motif fictif de soins' },
    privateAnswers: { fullName: 'Patient Fictif Soins', phone: '5145550100' },
    kind: 'consultation', formVersion: 'consultation-v1', channel: 'counter', createdAt: AT,
  });
  store.db.prepare("UPDATE consultations SET pharmacy_id = ?, status = 'submitted', submitted_at = ? WHERE id = ?")
    .run(PHARMACY, AT, id);
  return { store, service, id };
}

test('assignment, contact attempts and closure kind are explicit, bounded and patient-safe', () => {
  const { store, service, id } = openCase();
  try {
    const assigned = service.staffAssign({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-a' });
    assert.equal(assigned.ok, true, JSON.stringify(assigned));
    assert.equal(assigned.assignedTo, 'pharm-a');
    assert.equal(assigned.unchanged, false);
    // A second acknowledgement by the same pharmacist is idempotent, not a new event.
    assert.equal(service.staffAssign({ pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-a' }).unchanged, true);

    assert.equal(service.staffContactAttempt({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-a', outcome: 'bogus',
    }).code, 'invalid-outcome');
    const first = service.staffContactAttempt({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-a', outcome: 'no-answer',
    });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.contactAttemptCount, 1);
    const second = service.staffContactAttempt({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'tech-b', outcome: 'voicemail',
      note: 'Message laissé — ne jamais envoyer au patient.',
    });
    assert.equal(second.contactAttemptCount, 2);
    assert.equal(second.lastContactOutcome, 'voicemail');

    const view = service.staffCase({ pharmacyId: PHARMACY, consultationId: id }).consultation;
    assert.equal(view.assignedTo, 'pharm-a');
    assert.equal(view.contactAttempts.length, 2);
    assert.equal(view.contactAttempts[1].outcome, 'voicemail');

    // Closure kind is a pharmacist decision with two allowed values, never free text.
    assert.equal(service.staffComplete({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-a', note: 'Note fictive.', closureKind: 'bogus',
    }).code, 'invalid-closure');
    const completed = service.staffComplete({
      pharmacyId: PHARMACY, consultationId: id, staffUser: 'pharm-a', note: 'Note fictive de fermeture.',
      closureKind: 'administrative',
    });
    assert.equal(completed.ok, true, JSON.stringify(completed));
    assert.equal(completed.closureKind, 'administrative');
    assert.equal(store.getConsultation(id).closureKind, 'administrative');
  } finally {
    store.close();
  }
});

test('the care facts survive the encrypted backup and restore exactly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aipharmagent-care-backup-'));
  const key = randomBytes(32);
  const source = openCase({ backupKey: key, backupDir: dir });
  try {
    source.service.staffAssign({ pharmacyId: PHARMACY, consultationId: source.id, staffUser: 'pharm-a' });
    source.service.staffContactAttempt({
      pharmacyId: PHARMACY, consultationId: source.id, staffUser: 'pharm-a', outcome: 'reached',
    });
    source.service.staffComplete({
      pharmacyId: PHARMACY, consultationId: source.id, staffUser: 'pharm-a', note: 'Fermeture fictive.',
      closureKind: 'clinical',
    });
    const exported = source.service.createBackup({ pharmacyId: PHARMACY });
    assert.equal(exported.ok, true, JSON.stringify(exported));
    const row = decryptBackup(key, PHARMACY, exported.envelope).data.consultations
      .find((entry) => entry.id === source.id);
    assert.equal(row.assigned_to, 'pharm-a');
    assert.equal(row.closure_kind, 'clinical');
    assert.equal(JSON.parse(row.contact_attempts_json)[0].outcome, 'reached');

    const target = new ConsultationStore(':memory:');
    try {
      target.ensurePharmacy(PHARMACY, 'Pharmacie Soins');
      const service = createConsultationService({ store: target, backupKey: key, backupDir: dir });
      const restored = service.restoreBackup({ pharmacyId: PHARMACY, envelope: exported.envelope, confirm: true });
      assert.equal(restored.ok, true, JSON.stringify(restored));
      const view = service.staffCase({ pharmacyId: PHARMACY, consultationId: source.id }).consultation;
      assert.equal(view.assignedTo, 'pharm-a');
      assert.equal(view.closureKind, 'clinical');
      assert.equal(view.contactAttempts.length, 1);
      assert.equal(view.contactAttempts[0].outcome, 'reached');
    } finally {
      target.close();
    }
  } finally {
    source.store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
