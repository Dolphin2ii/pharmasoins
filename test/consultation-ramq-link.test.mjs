// Same-pharmacy RAMQ dossier linking: exact normalized number only, one tenant, reversible.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';

const A = 'pharmacie-a';
const B = 'pharmacie-b';
const RAMQ = 'ABCD12345678';
const OTHER = 'EFGH12345678';

function fixture() {
  const store = new ConsultationStore(':memory:');
  store.ensurePharmacy(A, 'Pharmacie A');
  store.ensurePharmacy(B, 'Pharmacie B');
  const service = createConsultationService({ store });
  const create = (pharmacyId, ramq, name = 'Patient Test') => {
    const result = service.staffCreateCase({
      pharmacyId, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'counter',
      privateAnswers: { fullName: name, ramq },
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.consultation;
  };
  return { store, service, create };
}

test('the same valid RAMQ in one pharmacy shares one dossier; a name alone never does', () => {
  const { store, create } = fixture();
  const first = create(A, RAMQ, 'Patient Un');
  const same = create(A, RAMQ, 'Autre Orthographe');
  const other = create(A, OTHER, 'Patient Un');
  const anonymous = create(A, '', 'Patient Un');

  const firstId = store.getConsultation(first.id).patientId;
  assert.equal(store.getConsultation(same.id).patientId, firstId);
  assert.notEqual(store.getConsultation(other.id).patientId, firstId);
  assert.notEqual(store.getConsultation(anonymous.id).patientId, firstId);
  // The normalized value is tenant-local metadata and is not in the dossier identifier.
  assert.match(firstId, /^p_[0-9a-f-]{36}$/);
  assert.equal(store.getConsultation(first.id).ramqNormalized, RAMQ);
});

test('a RAMQ association never crosses pharmacies', () => {
  const { store, create } = fixture();
  const first = create(A, RAMQ);
  const foreign = create(B, RAMQ);
  assert.notEqual(store.getConsultation(foreign.id).patientId, store.getConsultation(first.id).patientId);
  assert.equal(store.getConsultation(foreign.id).ramqNormalized, RAMQ);
});

test('an explicit split returns a case to its own dossier and a restart does not relink it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ramq-link-'));
  const file = path.join(dir, 'db.sqlite');
  try {
    let store = new ConsultationStore(file);
    store.ensurePharmacy(A, 'Pharmacie A');
    let service = createConsultationService({ store });
    const create = (ramq) => service.staffCreateCase({
      pharmacyId: A, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'counter',
      privateAnswers: { fullName: 'Patient Test', ramq },
    }).consultation;
    const first = create(RAMQ);
    const second = create(RAMQ);
    const firstId = store.getConsultation(first.id).patientId;
    assert.equal(store.getConsultation(second.id).patientId, firstId);

    const split = service.staffSplitPatient({ pharmacyId: A, consultationId: second.id });
    assert.equal(split.ok, true, JSON.stringify(split));
    assert.notEqual(store.getConsultation(second.id).patientId, firstId);
    const splitId = store.getConsultation(second.id).patientId;
    assert.match(splitId, /^p_[0-9a-f-]{36}$/);
    store.close();

    store = new ConsultationStore(file);
    assert.equal(store.getConsultation(second.id).patientId, splitId, 'a restart must not undo the split');
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('version 10 backfills existing rows once and groups them by exact RAMQ per tenant', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ramq-backfill-'));
  const file = path.join(dir, 'db.sqlite');
  try {
    let store = new ConsultationStore(file);
    store.ensurePharmacy(A, 'Pharmacie A');
    store.ensurePharmacy(B, 'Pharmacie B');
    const insert = (pharmacyId, ramq, at) => {
      const id = randomUUID();
      const accountId = randomUUID();
      store.insertSystemAccount({
        id: accountId, emailNormalized: `x+${accountId}@invalid.local`,
        passwordHash: `disabled:${'0'.repeat(64)}`, locale: 'fr', createdAt: at, disabledAt: at,
      });
      store.insertConsultation({
        id, accountId, locale: 'fr', publicAnswers: {}, privateAnswers: { fullName: 'Patient', ramq }, createdAt: at,
      });
      store.db.prepare('UPDATE consultations SET pharmacy_id = ? WHERE id = ?').run(pharmacyId, id);
      return id;
    };
    const earlier = insert(A, RAMQ, '2026-01-01T00:00:00.000Z');
    const later = insert(A, RAMQ, '2026-02-01T00:00:00.000Z');
    const foreign = insert(B, RAMQ, '2026-01-15T00:00:00.000Z');
    const anonymous = insert(A, '', '2026-01-20T00:00:00.000Z');
    const before = store.getConsultation(earlier).patientId;
    store.close();

    // Simulate a database created by version 9: no normalized value yet and the older recorded version.
    const raw = new DatabaseSync(file);
    raw.exec('PRAGMA user_version = 9');
    raw.exec('UPDATE consultations SET ramq_normalized = NULL');
    raw.close();

    store = new ConsultationStore(file);
    const earlierId = store.getConsultation(earlier).patientId;
    assert.equal(store.getConsultation(earlier).ramqNormalized, RAMQ);
    assert.equal(store.getConsultation(later).ramqNormalized, RAMQ);
    assert.equal(store.getConsultation(later).patientId, earlierId);
    assert.equal(earlierId, before, 'the earliest row keeps its own dossier id');
    assert.equal(store.getConsultation(anonymous).ramqNormalized, null);
    assert.notEqual(store.getConsultation(anonymous).patientId, earlierId);
    // A different tenant is never linked to the first tenant's dossier.
    assert.notEqual(store.getConsultation(foreign).patientId, earlierId);
    // Idempotent: a second open does not change anything.
    store.close();
    store = new ConsultationStore(file);
    assert.equal(store.getConsultation(later).patientId, earlierId);
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
