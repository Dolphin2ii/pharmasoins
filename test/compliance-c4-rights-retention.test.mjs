// C4: legal holds, retention schedule and the patient-rights workflows (access/portability export,
// correction annotation, lawful erasure). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import express from 'express';
import { once } from 'node:events';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService, hashPassword } from '../clinical/consultation/service.mjs';
import { createConsultationApp } from '../clinical/consultation/http.mjs';
import { createStaffAuth } from '../clinical/consultation/staff-auth.mjs';

const PHARMACY = 'pharmacie-c4';
const ORIGIN = 'https://aipharmagent.com';
const PASSWORD = 'synthetic-c4-pass-1';
const RAMQ = 'ABCD12345678';
const FULL_NAME = 'Patient C4 Fictif';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'c4-rights-'));
}

function fixture({ at = new Date('2026-11-19T12:00:00.000Z') } = {}) {
  const dir = tempDir();
  let clock = at;
  const store = new ConsultationStore(path.join(dir, 'db.sqlite'));
  store.ensurePharmacy(PHARMACY, 'Pharmacie C4');
  const service = createConsultationService({ store, now: () => clock });
  const create = () => {
    const result = service.staffCreateCase({
      pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'counter',
      publicAnswers: { reason: 'Motif fictif C4', forSelf: 'self' },
      privateAnswers: { fullName: FULL_NAME, phone: '5145550123', ramq: RAMQ },
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.consultation;
  };
  return {
    store, service, create, dir,
    setClock: (value) => { clock = value; },
    close: () => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

test('a legal hold blocks erasure, a release allows it, and the access log survives', () => {
  const f = fixture();
  try {
    const created = f.create();
    const hold = f.service.staffPlaceHold({
      pharmacyId: PHARMACY, consultationId: created.id, staffUser: 'owner', reason: 'Demande juridique fictive',
    });
    assert.equal(hold.ok, true, JSON.stringify(hold));
    assert.equal(f.service.staffErasePatient({ pharmacyId: PHARMACY, patientId: `p_${created.id}`, confirm: true }).code, 'legal-hold-active');
    const holds = f.service.staffListHolds({ pharmacyId: PHARMACY, patientId: `p_${created.id}` });
    assert.equal(holds.holds.filter((row) => !row.releasedAt).length, 1);

    f.store.insertClinicalAudit({
      id: 'audit-before-erase', at: '2026-11-19T12:00:00.000Z', pharmacyId: PHARMACY, actor: 'owner',
      actorRole: 'pharmacist', action: 'note-add', objectType: 'consultation', objectId: created.id, outcome: 'success',
    });
    assert.equal(f.service.staffReleaseHold({ pharmacyId: PHARMACY, holdId: hold.hold.id, staffUser: 'owner' }).ok, true);
    const erased = f.service.staffErasePatient({ pharmacyId: PHARMACY, patientId: `p_${created.id}`, confirm: true });
    assert.equal(erased.ok, true, JSON.stringify(erased));
    assert.equal(erased.erased.cases, 1);
    assert.match(erased.warning, /sauvegardes chiffrées/i);

    const after = f.store.getConsultation(created.id);
    assert.deepEqual(after.publicAnswers, {});
    assert.deepEqual(after.privateAnswers, {});
    assert.equal(after.ramqNormalized, null);
    assert.equal(after.ramqTagged, false);
    assert.equal(f.store.verifyClinicalAuditChain(PHARMACY).ok, true, 'erasure never removes audit history');
  } finally {
    f.close();
  }
});

test('erasure requires an explicit confirmation and a real dossier', () => {
  const f = fixture();
  try {
    const created = f.create();
    assert.equal(f.service.staffErasePatient({ pharmacyId: PHARMACY, patientId: `p_${created.id}` }).code, 'erase-unconfirmed');
    assert.equal(f.service.staffErasePatient({ pharmacyId: PHARMACY, patientId: 'p_not-a-dossier', confirm: true }).code, 'patient-not-found');
    assert.equal(f.service.staffErasePatient({ pharmacyId: PHARMACY, patientId: `p_${created.id}`, confirm: true }).ok, true);
  } finally {
    f.close();
  }
});

test('the portability export carries answers, metadata and corrections but no auth or audit secrets', () => {
  const f = fixture();
  try {
    const created = f.create();
    const patientId = `p_${created.id}`;
    const correction = f.service.staffCorrection({
      pharmacyId: PHARMACY, consultationId: created.id, staffUser: 'owner',
      note: 'Correction fictive demandée par la patiente.',
    });
    assert.equal(correction.ok, true, JSON.stringify(correction));
    const exported = f.service.staffExportPatient({ pharmacyId: PHARMACY, patientId });
    assert.equal(exported.ok, true, JSON.stringify(exported));
    assert.equal(exported.json.format, 'pharmasoins-patient-export');
    assert.equal(exported.json.patient.fullName, FULL_NAME);
    assert.equal(exported.json.caseCount, 1);
    assert.equal(exported.json.cases[0].privateAnswers.phone, '5145550123');
    assert.equal(exported.json.cases[0].corrections.length, 1);
    assert.match(exported.text, /Dossier p_/);
    assert.match(exported.text, /Correction fictive/);
    const serialized = JSON.stringify(exported.json);
    assert.equal(serialized.includes('password_hash'), false);
    assert.equal(serialized.includes('entry_hash'), false, 'the audit chain is not part of a patient export');
    // A correction never overwrites the patient's own submission.
    assert.equal(f.store.getConsultation(created.id).privateAnswers.fullName, FULL_NAME);
  } finally {
    f.close();
  }
});

test('retention applies to old dossiers only, never to a held one', () => {
  const f = fixture();
  try {
    const old = f.create();
    assert.equal(f.service.staffSetRetention({ pharmacyId: PHARMACY, clinicalRetentionDays: 30 }).ok, true);
    assert.equal(f.service.staffSetRetention({ pharmacyId: PHARMACY, clinicalRetentionDays: 5 }).code, 'retention-policy-invalid');
    f.setClock(new Date('2026-11-19T12:00:00.000Z'));
    // A fresh case is inside the retention period.
    assert.equal(f.service.staffRetentionPreview({ pharmacyId: PHARMACY }).total, 0);
    // Move well past it: the dossier becomes eligible.
    f.setClock(new Date('2027-05-19T12:00:00.000Z'));
    const preview = f.service.staffRetentionPreview({ pharmacyId: PHARMACY });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    assert.equal(preview.policy.clinicalRetentionDays, 30);
    assert.equal(preview.total, 1);
    // A hold on the case excludes its dossier from the schedule.
    const hold = f.service.staffPlaceHold({
      pharmacyId: PHARMACY, consultationId: old.id, staffUser: 'owner', reason: 'Litige fictif',
    });
    assert.equal(hold.ok, true);
    assert.equal(f.service.staffRetentionPreview({ pharmacyId: PHARMACY }).total, 0);
    assert.equal(f.service.staffRetentionRun({ pharmacyId: PHARMACY, confirm: true }).total, 0);
    assert.equal(f.service.staffErasePatient({ pharmacyId: PHARMACY, patientId: `p_${old.id}`, confirm: true }).code, 'legal-hold-active');
    // Released: the run anonymizes it.
    f.service.staffReleaseHold({ pharmacyId: PHARMACY, holdId: hold.hold.id, staffUser: 'owner' });
    const run = f.service.staffRetentionRun({ pharmacyId: PHARMACY, confirm: true });
    assert.equal(run.ok, true, JSON.stringify(run));
    assert.equal(run.total, 1);
    assert.match(run.note, /Sauvegardes chiffrées/i);
    assert.deepEqual(f.store.getConsultation(old.id).privateAnswers, {});
    assert.equal(f.service.staffRetentionRun({ pharmacyId: PHARMACY }).code, 'retention-unconfirmed');
  } finally {
    f.close();
  }
});

test('the patient-rights routes are pharmacist-only and audited', async () => {
  const dir = tempDir();
  const store = new ConsultationStore(path.join(dir, 'db.sqlite'));
  store.ensurePharmacy(PHARMACY, 'Pharmacie C4');
  const passwordHash = hashPassword(PASSWORD);
  store.setStaffPassword({ pharmacyId: PHARMACY, username: 'tech', role: 'technician', passwordHash, at: new Date().toISOString() });
  store.setStaffPassword({ pharmacyId: PHARMACY, username: 'owner', role: 'pharmacist', passwordHash, at: new Date().toISOString() });
  const staffAccounts = {
    tech: { pharmacyId: PHARMACY, hash: passwordHash, role: 'technician' },
    owner: { pharmacyId: PHARMACY, hash: passwordHash, role: 'pharmacist' },
  };
  const staffAuth = createStaffAuth({ store, accounts: {} });
  const service = createConsultationService({ store });
  const created = service.staffCreateCase({
    pharmacyId: PHARMACY, staffUser: 'tech', locale: 'fr', kind: 'consultation', channel: 'counter',
    privateAnswers: { fullName: FULL_NAME, ramq: RAMQ },
  });
  assert.equal(created.ok, true, JSON.stringify(created));
  const patientId = `p_${created.consultation.id}`;
  const app = express();
  app.use('/consultation', createConsultationApp({
    store, service, staffAccounts, staffAuth, sessionKey: randomBytes(32), origin: ORIGIN, secureCookies: false,
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (pathname, body, { cookie, csrf } = {}) => {
    const headers = { 'content-type': 'application/json', origin: ORIGIN };
    if (cookie) headers.cookie = cookie;
    if (csrf) headers['x-consultation-csrf'] = csrf;
    return fetch(`${base}/consultation${pathname}`, { method: 'POST', headers, body: JSON.stringify(body) });
  };
  const get = (pathname, cookie) => fetch(`${base}/consultation${pathname}`, { headers: { cookie } });
  const signIn = async (username) => {
    const response = await post('/api/staff/login', { username, password: PASSWORD });
    const result = await response.json();
    assert.equal(result.ok, true, JSON.stringify(result));
    return { cookie: response.headers.get('set-cookie').split(';')[0], csrf: result.csrf };
  };
  try {
    const technician = await signIn('tech');
    const specialist = await signIn('owner');
    // A technician keeps the preparatory workflow but cannot place a hold, export or erase.
    const refusedHold = await post(`/api/staff/consultations/${created.consultation.id}/hold`, { reason: 'Motif fictif' }, technician);
    assert.equal(refusedHold.status, 403, await refusedHold.clone().text());
    assert.equal((await refusedHold.json()).code, 'role-unverified');
    assert.equal((await get(`/api/staff/patients/${patientId}/export`, technician.cookie)).status, 403);
    assert.equal((await post(`/api/staff/patients/${patientId}/erase`, { confirm: true }, technician)).status, 403);

    const hold = await post(`/api/staff/consultations/${created.consultation.id}/hold`, { reason: 'Motif fictif' }, specialist);
    assert.equal(hold.status, 200, await hold.clone().text());
    const holdBody = await hold.json();
    const blocked = await post(`/api/staff/patients/${patientId}/erase`, { confirm: true }, specialist);
    assert.equal(blocked.status, 409);
    assert.equal((await blocked.json()).code, 'legal-hold-active');
    assert.equal((await post(`/api/staff/holds/${holdBody.hold.id}/release`, {}, specialist)).status, 200);

    const exported = await get(`/api/staff/patients/${patientId}/export`, specialist.cookie);
    assert.equal(exported.status, 200, await exported.clone().text());
    assert.equal((await exported.json()).json.caseCount, 1);

    const erased = await post(`/api/staff/patients/${patientId}/erase`, { confirm: true }, specialist);
    assert.equal(erased.status, 200, await erased.clone().text());

    const audit = await (await get('/api/staff/clinical-audit', specialist.cookie)).json();
    assert.equal(audit.chainValid, true);
    const actions = audit.entries.map((entry) => entry.action);
    for (const action of ['hold-place', 'hold-release', 'patient-export', 'patient-erase']) {
      assert.ok(actions.includes(action), `${action} missing from ${actions.join(',')}`);
    }
    // An erase is recorded even though the clinical row was scrubbed.
    assert.ok(audit.entries.some((entry) => entry.action === 'patient-erase' && entry.outcome === 'success'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
