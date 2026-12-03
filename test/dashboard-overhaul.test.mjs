// Clinical backend overhaul tests (schema v16): opening hours CRUD, direct slot booking +
// conflict refusal, standalone multi-interval Nouveau suivi + month calendar counts, 6-step workflow
// progress + urgency alongside v2 review attestation, and encrypted backup/restore round-trip.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { randomBytes, scryptSync } from 'node:crypto';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { createStaffAuth } from '../clinical/consultation/staff-auth.mjs';
import { mountConsultation } from '../clinical/consultation/http.mjs';

const ORIGIN = 'https://aipharmagent.com';
const PHARMACY = 'pharmacie-overhaul-fictive';
const AT = '2026-11-18T15:00:00.000Z';
const PASS = 'synthetic-patient-pass-1';
const STAFF_PASS = 'synthetic-staff-pass-1';

const PUBLIC = {
  reason: 'Symptômes fictifs pour test overhaul.',
  forSelf: 'self',
  onset: 'Depuis ce matin',
  course: 'progressive',
  associated: 'Aucun',
  tried: 'Aucun',
};
const PRIVATE = {
  firstName: 'Camille',
  lastName: 'Fictive',
  fullName: 'Camille Fictive',
  phone: '5145550199',
  sex: 'female',
  ramq: 'FICC90510100',
  priorFile: 'no',
};

function hash(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

async function call(base, route, { method = 'GET', body, cookie, csrf } = {}) {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: {
      origin: ORIGIN,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}),
      ...(csrf ? { 'x-consultation-csrf': csrf } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { response, data: text ? JSON.parse(text) : null };
}

test('opening hours, direct slot booking conflict, multi-interval follow-ups and month counts work across service and HTTP', async () => {
  const store = new ConsultationStore(':memory:');
  store.ensurePharmacy(PHARMACY, 'Pharmacie Overhaul');
  const service = createConsultationService({
    store,
    now: () => new Date(AT),
    staffRoleResolver: (uid) => (uid === 'pharm-overhaul' ? 'pharmacist' : 'technician'),
  });
  const staffPassHash = hash(STAFF_PASS);
  store.setStaffPassword({ pharmacyId: PHARMACY, username: 'pharm-overhaul', role: 'pharmacist', passwordHash: staffPassHash, at: AT });
  store.setStaffPassword({ pharmacyId: PHARMACY, username: 'tech-overhaul', role: 'technician', passwordHash: staffPassHash, at: AT });
  const staffAccounts = {
    'pharm-overhaul': { pharmacyId: PHARMACY, hash: staffPassHash, role: 'pharmacist' },
    'tech-overhaul': { pharmacyId: PHARMACY, hash: staffPassHash, role: 'technician' },
  };
  const staffAuth = createStaffAuth({ store, accounts: {} });
  const app = express();
  mountConsultation(app, {
    store, service, staffAccounts, staffAuth, sessionKey: randomBytes(32), origin: ORIGIN, secureCookies: false,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const pharmLogin = await call(base, '/consultation/api/staff/login', {
      method: 'POST', body: { username: 'pharm-overhaul', password: STAFF_PASS },
    });
    assert.equal(pharmLogin.response.status, 200);
    const cookie = pharmLogin.response.headers.get('set-cookie').split(';')[0];
    const csrf = pharmLogin.data.csrf;

    const techLogin = await call(base, '/consultation/api/staff/login', {
      method: 'POST', body: { username: 'tech-overhaul', password: STAFF_PASS },
    });
    const techCookie = techLogin.response.headers.get('set-cookie').split(';')[0];
    const techCsrf = techLogin.data.csrf;

    // 1. Opening hours CRUD via service + HTTP (pharmacist-only write).
    const initialHours = await call(base, '/consultation/api/staff/opening-hours', { cookie });
    assert.equal(initialHours.response.status, 200);
    assert.equal(initialHours.data.openingHours.slotMinutes, 30);

    const updatedHoursPayload = {
      slotMinutes: 45,
      days: {
        mon: { open: true, start: '08:30', end: '17:30' },
        tue: { open: true, start: '08:30', end: '17:30' },
        wed: { open: true, start: '09:00', end: '18:00' },
        thu: { open: true, start: '09:00', end: '20:00' },
        fri: { open: true, start: '09:00', end: '18:00' },
        sat: { open: true, start: '10:00', end: '16:00' },
        sun: { open: false, start: '10:00', end: '17:00' },
      },
    };
    const techSaveHours = await call(base, '/consultation/api/staff/opening-hours', {
      method: 'POST', cookie: techCookie, csrf: techCsrf, body: { openingHours: updatedHoursPayload },
    });
    assert.equal(techSaveHours.response.status, 403);

    const savedHours = await call(base, '/consultation/api/staff/opening-hours', {
      method: 'POST', cookie, csrf, body: { openingHours: updatedHoursPayload },
    });
    assert.equal(savedHours.response.status, 200);
    assert.equal(savedHours.data.openingHours.slotMinutes, 45);
    assert.equal(savedHours.data.openingHours.days.sun.open, false);
    assert.equal(service.staffGetOpeningHours({ pharmacyId: PHARMACY }).openingHours.days.mon.start, '08:30');

    // 2. Direct startsAt slot booking + conflict (HTTP 409 block-unavailable), honoring configured 45-min window.
    const slot1 = Date.parse('2026-11-20T15:00:00.000Z'); // 10:00 EST
    const slot2 = Date.parse('2026-11-22T15:30:00.000Z'); // 10:30 EST
    const firstCase = await call(base, '/consultation/api/staff/cases', {
      method: 'POST',
      cookie,
      csrf,
      body: {
        locale: 'fr',
        kind: 'consultation',
        channel: 'phone',
        urgency: 'urgent',
        publicAnswers: { reason: 'Suivi tension' },
        privateAnswers: { firstName: 'Lucie', lastName: 'Exemple', phone: '5145550101', sex: 'female' },
        startsAt: slot1,
      },
    });
    assert.equal(firstCase.response.status, 200, JSON.stringify(firstCase.data));
    assert.equal(firstCase.data.consultation.urgency, 'urgent');
    assert.equal(firstCase.data.booking.startsAt, slot1);
    assert.equal(firstCase.data.booking.endsAt, slot1 + 45 * 60_000);

    const conflictCase = await call(base, '/consultation/api/staff/cases', {
      method: 'POST',
      cookie,
      csrf,
      body: {
        locale: 'fr',
        kind: 'consultation',
        channel: 'counter',
        urgency: 'semi-urgent',
        publicAnswers: { reason: 'Autre motif' },
        privateAnswers: { firstName: 'Marc', lastName: 'Exemple', phone: '5145550102', sex: 'male' },
        startsAt: slot1,
      },
    });
    assert.equal(conflictCase.response.status, 409);
    assert.equal(conflictCase.data.code, 'block-unavailable');

    // 3. Standalone multi-interval Nouveau suivi + month calendar counts.
    const followUp = await call(base, '/consultation/api/staff/follow-ups', {
      method: 'POST',
      cookie,
      csrf,
      body: {
        locale: 'fr',
        firstName: 'Jean',
        lastName: 'Fictif',
        phone: '5145550111',
        ramq: 'FICJ80010100',
        rxNumber: 'RX-9001',
        rxRef: 'REF-42',
        actType: 'Suivi clinique',
        firstDueOn: '2026-11-22',
        intervalDays: 14,
        plannedCount: 3,
        urgency: 'semi-urgent',
        initials: 'PO',
        note: 'Vérifier tolérance au jour 14.',
        scheduledAt: slot2,
      },
    });
    assert.equal(followUp.response.status, 200, JSON.stringify(followUp.data));
    assert.equal(followUp.data.followUps.length, 3);
    assert.deepEqual(followUp.data.followUps.map((f) => f.dueOn), ['2026-11-22', '2026-12-06', '2026-12-20']);
    assert.equal(followUp.data.booking.startsAt, slot2);
    assert.equal(followUp.data.followUps[0].rxNumber, 'RX-9001');
    assert.equal(followUp.data.followUps[0].rxRef, 'REF-42');
    assert.equal(followUp.data.followUps[0].urgency, 'semi-urgent');
    assert.equal(followUp.data.followUps[0].initials, 'PO');

    const nov = service.staffMonthCalendar({ pharmacyId: PHARMACY, month: '2026-11' });
    assert.equal(nov.ok, true);
    const novByDay = Object.fromEntries(nov.days.map((d) => [d.day, d.count]));
    assert.equal(novByDay['2026-11-20'], 1);
    assert.ok(novByDay['2026-11-22'] >= 1);

    const dec = service.staffMonthCalendar({ pharmacyId: PHARMACY, month: '2026-12' });
    const decByDay = Object.fromEntries(dec.days.map((d) => [d.day, d.count]));
    assert.equal(decByDay['2026-12-06'], 1);
    assert.equal(decByDay['2026-12-20'], 1);

    // 4. Progress toggles & urgency updates over HTTP.
    const cid = firstCase.data.consultation.id;
    const stepRes = await call(base, `/consultation/api/staff/consultations/${cid}/progress`, {
      method: 'POST', cookie, csrf, body: { step: 'pharmacist_eval', done: true },
    });
    assert.equal(stepRes.response.status, 200);
    assert.equal(stepRes.data.progressSteps.find((s) => s.id === 'pharmacist_eval')?.done, true);

    const urgRes = await call(base, `/consultation/api/staff/consultations/${cid}/urgency`, {
      method: 'POST', cookie, csrf, body: { urgency: 'semi-urgent' },
    });
    assert.equal(urgRes.response.status, 200);
    assert.equal(urgRes.data.urgency, 'semi-urgent');
  } finally {
    server.close();
    store.close();
  }
});

test('workflow progress and urgency keep v2 review attestation intact and survive encrypted backup/restore', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-overhaul-backup-'));
  const backupKey = randomBytes(32);
  const store = new ConsultationStore(':memory:');
  store.ensurePharmacy(PHARMACY, 'Pharmacie Backup Overhaul');
  store.db.prepare('UPDATE pharmacies SET connected = 1 WHERE id = ?').run(PHARMACY);
  const service = createConsultationService({
    store,
    now: () => new Date(AT),
    backupKey,
    backupDir: dir,
    staffRoleResolver: () => 'pharmacist',
  });
  const targetStore = new ConsultationStore(':memory:');
  targetStore.ensurePharmacy(PHARMACY, 'Pharmacie Backup Overhaul');
  targetStore.db.prepare('UPDATE pharmacies SET connected = 1 WHERE id = ?').run(PHARMACY);
  const targetService = createConsultationService({
    store: targetStore,
    now: () => new Date(AT),
    backupKey,
    backupDir: dir,
    staffRoleResolver: () => 'pharmacist',
  });

  try {
    // Configure custom opening hours.
    const customHours = {
      slotMinutes: 15,
      days: {
        mon: { open: true, start: '08:00', end: '17:00' },
        tue: { open: true, start: '08:00', end: '17:00' },
        wed: { open: true, start: '08:00', end: '17:00' },
        thu: { open: true, start: '08:00', end: '20:00' },
        fri: { open: true, start: '08:00', end: '18:00' },
        sat: { open: false, start: '09:00', end: '17:00' },
        sun: { open: false, start: '10:00', end: '17:00' },
      },
    };
    assert.equal(service.staffSetOpeningHours({ pharmacyId: PHARMACY, hours: customHours }).ok, true);

    // Submit a full patient consultation so provenance + v2 review attestation apply.
    const reg = service.register({ email: 'overhaul-backup@example.invalid', password: PASS, locale: 'fr' });
    const session = service.sessionFromToken(reg.token);
    const created = service.createConsultation({ accountId: session.account.id, locale: 'fr' });
    const saved = service.saveConsultation({
      accountId: session.account.id,
      consultationId: created.consultation.id,
      revision: 0,
      operationId: 'op-overhaul-1',
      publicAnswers: PUBLIC,
      privateAnswers: PRIVATE,
    });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const submitted = service.submitConsultation({
      accountId: session.account.id,
      consultationId: created.consultation.id,
      revision: saved.revision,
      pharmacyId: PHARMACY,
      publicAnswers: PUBLIC,
      privateAnswers: PRIVATE,
      submissionId: 'aaaaaaaa-bbbb-4ccc-8ddd-000000000099',
    });
    assert.equal(submitted.ok, true, JSON.stringify(submitted));

    const attested = service.staffAttestReview({
      pharmacyId: PHARMACY,
      consultationId: created.consultation.id,
      staffUser: 'pharm-overhaul',
      role: 'pharmacist',
    });
    assert.equal(attested.ok, true, JSON.stringify(attested));
    assert.equal(attested.review.digestVersion, 2);

    // Mutate workflow progress steps and urgency AFTER v2 review attestation.
    assert.equal(service.staffSetUrgency({
      pharmacyId: PHARMACY, consultationId: created.consultation.id, urgency: 'urgent',
    }).ok, true);
    assert.equal(service.staffUpdateProgressStep({
      pharmacyId: PHARMACY, consultationId: created.consultation.id, step: 'documentation', done: true,
    }).ok, true);
    assert.equal(service.staffAttestReview({
      pharmacyId: PHARMACY,
      consultationId: created.consultation.id,
      staffUser: 'pharm-overhaul',
      role: 'pharmacist',
    }).idempotent, true);

    // Standalone multi-interval follow-up.
    const fu = service.staffCreateStandaloneFollowUp({
      pharmacyId: PHARMACY,
      staffUser: 'pharm-overhaul',
      firstName: 'Jean',
      lastName: 'Backup',
      phone: '5145550198',
      ramq: 'BACJ85020200',
      rxNumber: 'RX-777',
      rxRef: 'REF-777',
      actType: 'Labo',
      firstDueOn: '2026-11-25',
      intervalDays: 7,
      plannedCount: 2,
      urgency: 'urgent',
      initials: 'PO',
      note: 'Contrôle créatinine',
    });
    assert.equal(fu.ok, true, JSON.stringify(fu));

    // Export and restore into a clean store.
    const backup = service.createBackup({ pharmacyId: PHARMACY });
    assert.equal(backup.ok, true, JSON.stringify(backup));
    const restored = targetService.restoreBackup({
      pharmacyId: PHARMACY, envelope: backup.envelope, confirm: true,
    });
    assert.equal(restored.ok, true, JSON.stringify(restored));

    // Assert opening hours, urgency, progressSteps, standalone follow-ups, and v2 review survived!
    const restoredHours = targetService.staffGetOpeningHours({ pharmacyId: PHARMACY });
    assert.deepEqual(restoredHours.openingHours, customHours);

    const restoredCase = targetService.staffCase({
      pharmacyId: PHARMACY, consultationId: created.consultation.id,
    });
    assert.equal(restoredCase.ok, true, JSON.stringify(restoredCase));
    assert.equal(restoredCase.consultation.urgency, 'urgent');
    assert.equal(restoredCase.currentReview?.digestVersion, 2);
    assert.equal(restoredCase.currentReview?.reviewer, 'pharm-overhaul');
    assert.equal(restoredCase.currentReview?.role, 'pharmacist');
    assert.equal(
      restoredCase.progressSteps.find((s) => s.id === 'documentation')?.done,
      true,
    );

    const restoredFollowUpCase = targetService.staffCase({
      pharmacyId: PHARMACY, consultationId: fu.consultationId,
    });
    assert.equal(restoredFollowUpCase.ok, true);
    assert.equal(restoredFollowUpCase.followUps.length, 2);
    assert.equal(restoredFollowUpCase.followUps[0].rxNumber, 'RX-777');
    assert.equal(restoredFollowUpCase.followUps[0].rxRef, 'REF-777');
    assert.equal(restoredFollowUpCase.followUps[0].actType, 'Labo');
    assert.equal(restoredFollowUpCase.followUps[0].intervalDays, 7);
    assert.equal(restoredFollowUpCase.followUps[0].plannedCount, 2);
    assert.equal(restoredFollowUpCase.followUps[0].initials, 'PO');
    assert.equal(restoredFollowUpCase.followUps[0].urgency, 'urgent');
    assert.equal(restoredFollowUpCase.followUps[1].dueOn, '2026-12-02');
    assert.equal(restoredFollowUpCase.followUps[1].occurrenceIndex, 2);
  } finally {
    store.close();
    targetStore.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
