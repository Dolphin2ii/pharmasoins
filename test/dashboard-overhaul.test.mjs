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
import {
  VAULT_ACTIVE_SESSION_KEY,
  VAULT_ACTIVE_SESSION_TTL_MS,
  isRecoveryKeyLike,
  setActiveVaultSession,
  peekActiveVaultSession,
  clearActiveVaultSession,
} from '../site/vault-adapters.js';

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

test('dashboard surface exposes the six-step workflow, modal dialogs, patients/settings panels and retired-section removal', () => {
  const WORKFLOW_STEPS = ['patient_form', 'tech_confirmed', 'pharmacist_eval', 'intervention', 'follow_up', 'completed'];
  const tableauHtml = fs.readFileSync(new URL('../site/tableau.html', import.meta.url), 'utf8');
  const tableauJs = fs.readFileSync(new URL('../site/tableau.js', import.meta.url), 'utf8');
  const vaultJs = fs.readFileSync(new URL('../site/pharmacy-vault.js', import.meta.url), 'utf8');

  const progressSteps = (source) => {
    const start = source.indexOf('const PROGRESS_STEPS = [');
    assert.ok(start >= 0, 'PROGRESS_STEPS declaration');
    const end = source.indexOf('];', start);
    assert.ok(end > start, 'PROGRESS_STEPS close');
    return [...source.slice(start, end).matchAll(/id:\s*'([^']+)'/g)].map((match) => match[1]);
  };
  assert.deepEqual(progressSteps(tableauJs), WORKFLOW_STEPS);
  assert.deepEqual(progressSteps(vaultJs), WORKFLOW_STEPS);

  // Resolve an element's character range from the marker index so containment and ordering
  // can be asserted on the real markup (handles nested elements of the same tag).
  const rangeFromIndex = (markerIndex) => {
    if (markerIndex < 0) return null;
    const openStart = tableauHtml.lastIndexOf('<', markerIndex);
    const openEnd = tableauHtml.indexOf('>', markerIndex);
    const tag = /^<([a-zA-Z0-9-]+)/.exec(tableauHtml.slice(openStart))?.[1]?.toLowerCase();
    if (openStart < 0 || openEnd < 0 || !tag) return null;
    const tagRe = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
    tagRe.lastIndex = openStart;
    let depth = 0;
    let match;
    while ((match = tagRe.exec(tableauHtml))) {
      if (match[1] === '/') {
        depth -= 1;
        if (depth === 0) {
          return { start: openStart, innerStart: openEnd + 1, innerEnd: match.index, end: tagRe.lastIndex };
        }
      } else if (!/\/>$/.test(match[0])) {
        depth += 1;
      }
    }
    return { start: openStart, innerStart: openEnd + 1, innerEnd: tableauHtml.length, end: tableauHtml.length };
  };
  const byId = (id) => rangeFromIndex(tableauHtml.indexOf(`id="${id}"`));
  const byClass = (className) => rangeFromIndex(tableauHtml.indexOf(`class="${className}"`));
  const inside = (outer, inner, label) => {
    assert.ok(outer, `missing container for ${label}`);
    assert.ok(inner, `missing element for ${label}`);
    assert.ok(inner.start > outer.innerStart && inner.end < outer.innerEnd, label);
  };

  // Patients tab/panel and the core capture dialogs are present in the markup.
  assert.match(tableauHtml, /id="patients-panel"/);
  assert.match(tableauHtml, /data-panel="patients"[^>]*>\s*Patients/);
  assert.match(tableauHtml, /id="tech-capture-dropzone"/);
  assert.match(tableauHtml, /id="pharm-capture-dropzone"/);
  assert.match(tableauHtml, /id="complete-confirm-dialog"/);

  // The claim workflow moved into its own modal, launched from the cases panel.
  const claimDialog = byId('claim-dialog');
  inside(claimDialog, byId('claim-panel'), '#claim-panel inside #claim-dialog');
  inside(claimDialog, byId('claim-close'), '#claim-close inside #claim-dialog');
  inside(byId('cases-panel'), byId('cases-claim-open'), '#cases-claim-open inside #cases-panel');

  // Settings panel keeps a clean tablist, the posters card, QR opener and all six KPI stats inline …
  const settingsPanel = byId('settings-panel');
  const settingsTabs = byId('settings-tabs');
  inside(settingsPanel, settingsTabs, '#settings-tabs inside #settings-panel');
  for (const tabKey of ['pharmacy', 'hours', 'accueil', 'ai', 'storage', 'stats']) {
    inside(settingsTabs, byId(`settings-tab-${tabKey}`), `#settings-tab-${tabKey} inside #settings-tabs`);
    inside(settingsPanel, byId(`settings-pane-${tabKey}`), `#settings-pane-${tabKey} inside #settings-panel`);
  }
  inside(settingsPanel, byId('settings-posters-card'), '#settings-posters-card inside #settings-panel');
  inside(settingsPanel, byId('settings-qr-open'), '#settings-qr-open inside #settings-panel');
  const statsSection = byId('settings-stats-section');
  inside(settingsPanel, statsSection, '#settings-stats-section inside #settings-panel');
  for (const statId of [
    'stat-cases-open', 'stat-cases-done', 'stat-cases-urgent',
    'stat-followups-count', 'stat-avg-duration', 'stat-categories-breakdown',
  ]) {
    inside(statsSection, byId(statId), `#${statId} inside #settings-stats-section`);
  }
  // … while the QR studio itself now lives inside its own dialog.
  const qrDialog = byId('settings-qr-dialog');
  const qrStudio = byId('settings-qr-studio');
  inside(qrDialog, qrStudio, '#settings-qr-studio inside #settings-qr-dialog');
  inside(qrDialog, byId('settings-qr-close'), '#settings-qr-close inside #settings-qr-dialog');
  assert.ok(qrStudio.start < settingsPanel.start || qrStudio.end > settingsPanel.end,
    '#settings-qr-studio must live outside #settings-panel');

  // The case header is a collapsible identity row (no close button) with urgency + timer actions.
  assert.ok(byId('case-detail-identity'), '#case-detail-identity exists');
  assert.equal(tableauHtml.includes('id="case-detail-close"'), false, '#case-detail-close is retired');
  const contextActions = byClass('case-detail-context-actions');
  inside(contextActions, byId('case-urgent-toggle'), '#case-urgent-toggle inside .case-detail-context-actions');
  inside(contextActions, byId('case-elapsed-timer'), '#case-elapsed-timer inside .case-detail-context-actions');

  // Right rail hosts the toolbox, patient-history and scroll-top controls; the patient dialog exists.
  const rail = byId('workflow-progress-panel');
  for (const railId of ['rail-toolbox-btn', 'rail-patient-link-btn', 'rail-scroll-top-btn']) {
    inside(rail, byId(railId), `#${railId} inside #workflow-progress-panel`);
  }
  assert.ok(byId('patient-link-dialog'), '#patient-link-dialog exists');

  // Tech collection sections are ordered above the biometrics details.
  const complements = byId('tech-complements-details');
  const ingest = byId('tech-ingest-block');
  const biometrics = byId('tech-biometrics-details');
  assert.ok(complements.start < biometrics.start, '#tech-complements-details above #tech-biometrics-details');
  assert.ok(ingest.start < biometrics.start, '#tech-ingest-block above #tech-biometrics-details');

  // New-dossier validation and the hidden AI/manual follow-up controls are wired in the markup.
  for (const id of [
    'new-dossier-validate-btn', 'case-fu-nl-input', 'case-fu-ai-plan-btn', 'case-fu-manual-details',
    'quick-ai-note', 'quick-ai-fill-btn', 'quick-ai-items', 'quick-manual-details',
  ]) {
    assert.ok(byId(id), `#${id} exists`);
  }
  assert.match(tableauHtml, /<input type="hidden" id="case-fu-act"/);
  assert.match(tableauHtml, /<input type="hidden" id="quick-act-type"/);

  // The dashboard script drives the modal/panel/rail controls and the six KPI stats.
  for (const id of [
    'claim-dialog', 'claim-panel', 'claim-close', 'cases-claim-open',
    'settings-qr-open', 'settings-qr-dialog', 'settings-qr-close', 'settings-qr-studio',
    'rail-toolbox-btn', 'rail-patient-link-btn', 'rail-scroll-top-btn', 'patient-link-dialog',
    'case-detail-identity', 'case-urgent-toggle', 'case-elapsed-timer', 'new-dossier-validate-btn',
    'case-fu-nl-input', 'case-fu-ai-plan-btn', 'quick-ai-note', 'quick-ai-fill-btn', 'quick-ai-items',
    'stat-cases-open', 'stat-cases-done', 'stat-cases-urgent', 'stat-followups-count',
    'stat-avg-duration', 'stat-categories-breakdown',
  ]) {
    assert.match(tableauJs, new RegExp(`['"]${id}['"]`), id);
  }

  // Retired sections/controls and the old "Sans PII" badge are gone from the rendered dashboard.
  for (const id of ['section-documentation', 'section-closure', 'workflow-jump-ai', 'tech-complements-none-missing']) {
    assert.equal(tableauHtml.includes(`id="${id}"`), false, id);
  }
  assert.doesNotMatch(tableauHtml, /Sans PII/);
  assert.doesNotMatch(tableauJs, /Sans PII/);
  assert.doesNotMatch(vaultJs, /Sans PII/);
  assert.doesNotMatch(tableauJs, /section-documentation|section-closure/);
});

test('Wave 2B: vault session TTL, recovery key guard, and direct-mode secret stripping', () => {
  assert.equal(VAULT_ACTIVE_SESSION_TTL_MS, 0);
  assert.equal(isRecoveryKeyLike('PS-ABCD-EFGH-IJKL-MNOP'), true);
  assert.equal(isRecoveryKeyLike('PS-ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ23-4567'), true);
  assert.equal(isRecoveryKeyLike('PSABCDEFGH23456723'), true);
  assert.equal(isRecoveryKeyLike('phrase-secrete-longue-12'), false);

  const store = new Map();
  const hadOwn = Object.hasOwn(globalThis, 'sessionStorage');
  const prevStorage = globalThis.sessionStorage;
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); },
    },
  });
  try {
    clearActiveVaultSession();
    setActiveVaultSession({ mode: 'folder', secret: 'PS-ABCD-EFGH-IJKL-MNOP', direct: false, pharmacyName: 'Test' });
    assert.equal(store.has(VAULT_ACTIVE_SESSION_KEY), false, 'recovery key must not be persisted');
    assert.equal(peekActiveVaultSession(), null);

    setActiveVaultSession({ mode: 'folder', secret: 'PS-ABCD-EFGH-IJKL-MNOP', direct: true, pharmacyName: 'Direct' });
    const directSession = peekActiveVaultSession();
    assert.equal(directSession?.direct, true);
    assert.equal(directSession?.secret, '', 'direct mode must strip secret');

    clearActiveVaultSession();
    setActiveVaultSession({ mode: 'folder', secret: 'mot-de-passe-equipe-123', direct: false, pharmacyName: 'Protected' });
    const pwSession = peekActiveVaultSession();
    assert.equal(pwSession?.direct, false);
    assert.equal(pwSession?.secret, 'mot-de-passe-equipe-123');
    clearActiveVaultSession();
  } finally {
    if (hadOwn) {
      Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, writable: true, value: prevStorage });
    } else {
      delete globalThis.sessionStorage;
    }
  }
});

test('Wave 2B: zero innerHTML in site JS, reset recovery link, dead DOM pruning, and dark-mode contrast', () => {
  const siteDir = new URL('../site/', import.meta.url);
  const jsFiles = fs.readdirSync(siteDir).filter((name) => name.endsWith('.js'));
  assert.ok(jsFiles.length >= 5, 'expected site JS files');
  for (const name of jsFiles) {
    const src = fs.readFileSync(new URL(name, siteDir), 'utf8');
    assert.equal(/\.innerHTML\b/.test(src), false, `${name} must not use .innerHTML`);
  }

  const tableauHtml = fs.readFileSync(new URL('../site/tableau.html', import.meta.url), 'utf8');
  const tableauJs = fs.readFileSync(new URL('../site/tableau.js', import.meta.url), 'utf8');
  const connexionHtml = fs.readFileSync(new URL('../site/connexion.html', import.meta.url), 'utf8');
  const connexionJs = fs.readFileSync(new URL('../site/connexion.js', import.meta.url), 'utf8');
  const siteLangJs = fs.readFileSync(new URL('../site/site-lang.js', import.meta.url), 'utf8');
  const intakeCss = fs.readFileSync(new URL('../site/intake.css', import.meta.url), 'utf8');

  assert.match(tableauHtml, /<template id="vacc-workspace-template">/);
  assert.doesNotMatch(siteLangJs, /\bfrHtmlCache\b|\bsetHtml\b/);

  const formEnd = connexionHtml.indexOf('</form>', connexionHtml.indexOf('id="reset-request-form"'));
  const panelEnd = connexionHtml.indexOf('</section>', connexionHtml.indexOf('id="reset-request-panel"'));
  const linkIdx = connexionHtml.indexOf('id="reset-vault-tableau-link"');
  const cancelIdx = connexionHtml.indexOf('id="reset-request-cancel"');
  assert.ok(formEnd > 0 && panelEnd > formEnd);
  assert.ok(linkIdx > formEnd && linkIdx < panelEnd, '#reset-vault-tableau-link outside form inside panel');
  assert.ok(cancelIdx > formEnd && cancelIdx < panelEnd, '#reset-request-cancel outside form inside panel');
  assert.match(connexionJs, /reset-vault-tableau-link/);
  assert.match(siteLangJs, /resetTableauLink/);

  assert.match(tableauJs, /sessionStorage\.getItem\(AI_BYOK_STORAGE_KEY\)/);
  assert.match(tableauJs, /sessionStorage\.setItem\(AI_BYOK_STORAGE_KEY/);
  assert.doesNotMatch(tableauJs, /localStorage\.getItem\(AI_BYOK_STORAGE_KEY\)|localStorage\.setItem\(AI_BYOK_STORAGE_KEY/);
  assert.match(tableauJs, /function clearSensitiveDashboardDom\(\)/);
  assert.match(tableauJs, /clearByokConfig\(\)/);
  assert.doesNotMatch(tableauJs, /Clé de reprise externe : \$\{recoveryKey\}/);
  assert.match(tableauJs, /summary:\s*selectedCase\?\.clinical\?\.intervention\?\.summary\s*\?\?\s*''/);
  for (const deadId of [
    'doc-final-note', 'doc-save-btn', 'doc-ai-generate-btn', 'doc-copy-erp-btn',
    'eval-conditions', 'eval-meds', 'workflow-jump-ai', 'case-state',
    'case-appointment-at', 'case-appointment-slot', 'save-state', 'save-appointment',
    'clear-appointment', 'patient-link-select', 'patient-link-btn',
    'tech-complements-none-missing', 'intervention-inferred-badge', 'appointment-status',
  ]) {
    assert.equal(tableauJs.includes(`'${deadId}'`), false, `dead selector ${deadId} removed from tableau.js`);
  }

  assert.match(intakeCss, /\.collecte-btns button\[aria-pressed="true"\]\[data-val="yes"\]\s*\{[^}]*color:\s*var\(--accent-ink\)/);
  assert.match(intakeCss, /\.month-day\.selected \.day-count,\s*\.month-day\[aria-pressed="true"\] \.day-count\s*\{\s*background:\s*var\(--ps-surface\);\s*color:\s*var\(--ps-ink\);/);
  assert.match(intakeCss, /\.assisted-ai-btns button\[aria-pressed="true"\]\s*\{[^}]*color:\s*var\(--accent-ink\)/);
  assert.match(intakeCss, /\.assisted-category-grid \.category-card\[aria-checked="true"\] \.category-card-icon\s*\{[^}]*color:\s*var\(--accent-ink\)/);
});

test('Wave 3B hygiene: copy, print CSS, ARIA controls, language fallbacks and URL safety hold', () => {
  const readSite = (name) => fs.readFileSync(new URL(`../site/${name}`, import.meta.url), 'utf8');
  const docsHtml = readSite('documents.html');
  const faqHtml = readSite('faq.html');
  const conditionsHtml = readSite('conditions.html');
  const siteLangJs = readSite('site-lang.js');
  const tableauHtml = readSite('tableau.html');
  const tableauJs = readSite('tableau.js');
  const vaccJs = readSite('vaccination-view.js');
  const intakeCss = readSite('intake.css');
  const formHtml = readSite('formulaire.html');
  const remiseHtml = readSite('remise.html');
  const remiseJs = readSite('remise.js');
  const themeJs = readSite('theme.js');
  const registerJs = readSite('register.js');
  const handoffJs = readSite('consultation-handoff.js');

  assert.doesNotMatch(docsHtml, /\bResend\b/);
  for (const [name, text] of Object.entries({
    'documents.html': docsHtml,
    'faq.html': faqHtml,
    'conditions.html': conditionsHtml,
    'site-lang.js': siteLangJs,
    'tableau.html': tableauHtml,
    'vaccination-view.js': vaccJs,
  })) {
    assert.doesNotMatch(text, /\bcoffre\b|encrypted vault/i, `${name} must not expose coffre/encrypted vault wording`);
  }
  assert.match(tableauJs, /--dir "<dossier-partage>"/);
  assert.doesNotMatch(tableauJs, /--dir "<dossier-du-coffre>"/);

  // Print CSS hygiene & screen hiding for QR print sheets.
  const normalizedCss = intakeCss.replace(/\r\n/g, '\n');
  for (const marker of [
    'print-color-adjust: exact;',
    'body.print-settings-qr[data-settings-qr-template="counter-stand"]',
    'body.print-settings-qr[data-settings-qr-template="bilingual-poster"]',
    'body.print-settings-qr[data-settings-qr-template="label"]',
    'body.print-settings-qr[data-settings-qr-template="receipt"]',
    '@media screen {\n  .patient-qr-print-sheet { display: none !important; }\n}',
    '@media screen {\n  .settings-qr-print-sheet { display: none !important; }\n}',
  ]) {
    assert.ok(normalizedCss.includes(marker), `Missing CSS rule: ${marker}`);
  }
  assert.doesNotMatch(intakeCss, /body\.print-poster\b/);

  // ARIA & keyboard fixes.
  assert.match(formHtml, /<input id="intake-photo-input" class="sr-only" type="file" accept="image\/\*">/);
  assert.doesNotMatch(formHtml, /id="intake-photo-input"[^>]*hidden/);
  assert.match(tableauHtml, /id="assisted-places-suggestions"[^>]*role="listbox"/);
  assert.doesNotMatch(tableauHtml, /<button\b[^>]*role="radio"[^>]*aria-pressed=/);
  assert.doesNotMatch(tableauHtml, /<button\b[^>]*aria-pressed=[^>]*role="radio"/);
  assert.match(tableauHtml, /<details id="patient-link-details"[^>]*\bopen\b/);
  for (const detailId of [
    'assisted-allergies-detail',
    'assisted-intolerances-detail',
    'assisted-due-date',
    'assisted-smoking-amount',
    'assisted-alcohol-per-week',
    'assisted-other-pharmacy-details',
    'assisted-meds-changed-details',
    'assisted-otc-natural-details',
  ]) {
    assert.match(tableauHtml, new RegExp(`id="${detailId}"[^>]*aria-label="[^"]+"`), detailId);
  }
  assert.match(remiseHtml, /<p id="apercu-banner"[^>]*tabindex="-1"/);
  const drawerStart = tableauJs.indexOf('function renderPatientDossierDrawer(entry)');
  const drawerEnd = tableauJs.indexOf('function renderPatientsPanel()', drawerStart);
  assert.ok(drawerStart > 0 && drawerEnd > drawerStart);
  assert.equal(tableauJs.slice(drawerStart, drawerEnd).includes('drawer.replaceChildren'), false);

  // theme.js, site-lang.js, register.js, and safeHref guards.
  assert.match(themeJs, /\.doc-cards a\[href="\/tableau"\]/);
  assert.match(themeJs, /footer a\[href="\/professionnel\.html"\]/);
  assert.match(themeJs, /header nav a\[href="\/don\.html"\]/);
  assert.match(siteLangJs, /b2Title:\s*'Simple teamwork between technicians and pharmacists'/);
  assert.match(registerJs, /if \(\$\('register-manual'\)\) \$\('register-manual'\)\.hidden = false;/);
  for (const [name, src] of [['register.js', registerJs], ['consultation-handoff.js', handoffJs], ['remise.js', remiseJs]]) {
    assert.match(src, /function safeHref\(/, `${name} defines safeHref`);
  }
  assert.match(registerJs, /safeHref\(result\?\.devConfirmUrl\)/);
  assert.match(handoffJs, /safeHref\(receipt\.url\)/);
  assert.match(remiseJs, /safeHref\(data\.qr\.url\)/);
  assert.match(remiseJs, /safeHref\(result\.url\)/);

  // Local-folder-first + no browser-only vault + default-off password & idle lock + remote access UI.
  assert.equal(tableauHtml.includes('id="vault-use-browser"'), false, 'browser-only gate button removed');
  assert.equal(tableauHtml.includes('id="vault-migrate-browser"'), false, 'browser-only migration button removed');
  assert.equal(tableauHtml.includes('<option value="browser"'), false, 'browser-only restore option removed');
  assert.doesNotMatch(tableauHtml, /id="vault-create-use-password"[^>]*\bchecked\b/);
  assert.match(tableauHtml, /<select id="vault-idle-timeout">[\s\S]*?<option value="0" selected>/);
  assert.match(tableauHtml, /<details id="vault-remote-details"/);
});

test('UX2: professional lightbox, vault test-mode guidance and remote-vault setup stay wired', () => {
  const readSite = (name) => fs.readFileSync(new URL(`../site/${name}`, import.meta.url), 'utf8');
  const professionnelHtml = readSite('professionnel.html');
  assert.match(professionnelHtml, /id="pro-shot-lightbox"/);
  assert.match(professionnelHtml, /class="pro-shot-trigger"/);
  assert.match(professionnelHtml, /id="pro-remote-signin-link"/);
  assert.match(professionnelHtml, /src="\/pro-lightbox\.js\?v=/);
  // The retired central /equipe page no longer appears in the professional page.
  assert.doesNotMatch(professionnelHtml, /href="\/equipe"/);

  const tableauHtml = readSite('tableau.html');
  const tableauJs = readSite('tableau.js');
  for (const id of [
    'vault-browser-guide', 'vault-copy-brave-flag', 'vault-test-mode-details',
    'vault-try-test-mode', 'vault-test-mode-banner',
  ]) {
    assert.match(tableauHtml, new RegExp(`id="${id}"`), `tableau.html missing #${id}`);
  }
  // The script wires every interactive control except the static <details> wrapper.
  for (const id of ['vault-browser-guide', 'vault-copy-brave-flag', 'vault-try-test-mode', 'vault-test-mode-banner']) {
    assert.match(tableauJs, new RegExp(`['"]${id}['"]`), `tableau.js missing #${id}`);
  }

  // The local-folder vocabulary keeps "coffre" out of the professional and dashboard copy.
  for (const [name, text] of Object.entries({
    'professionnel.html': professionnelHtml, 'tableau.html': tableauHtml, 'tableau.js': tableauJs,
  })) {
    assert.doesNotMatch(text, /\bcoffre\b|encrypted vault/i, `${name} must not expose coffre/encrypted vault wording`);
  }

  // The one-time Cloudflare remote-vault setup script stays documented and callable.
  const setupScript = fs.readFileSync(new URL('../scripts/setup-remote-vault-cloudflare.mjs', import.meta.url), 'utf8');
  assert.match(setupScript, /REMOTE_VAULT_DB/);
  assert.match(setupScript, /--generate-pepper/);
});

test('20261208 a11y refresh: patient workspace vocabulary, signup/pro trust banners and kiosk places status', () => {
  const readSite = (name) => fs.readFileSync(new URL(`../site/${name}`, import.meta.url), 'utf8');
  const patientHtml = readSite('patient.html');
  const inscriptionHtml = readSite('inscription.html');
  const professionnelHtml = readSite('professionnel.html');
  const intakeJs = readSite('intake.js');

  // The patient page speaks about a barcode and a workspace, never a local encrypted vault.
  assert.match(patientHtml, /espace de travail/i);
  assert.match(patientHtml, /code-barres/i);
  assert.match(patientHtml, /id="a11y-text-toggle"/);
  assert.doesNotMatch(patientHtml, /espace chiffré local/i);

  // Signup keeps the pharmacy-space framing without the retired "coffre" wording.
  assert.match(inscriptionHtml, /Pourquoi créer votre espace pharmacie/);
  assert.doesNotMatch(inscriptionHtml, /\bcoffre\b/i);

  // The professional page shows the trust banner and the same pharmacy-space framing.
  assert.match(professionnelHtml, /id="pro-trust-banner"/);
  assert.match(professionnelHtml, /Pourquoi créer votre espace pharmacie/);

  // Kiosk boot reads the places capability status before starting the standalone intake.
  const kioskStart = intakeJs.indexOf('async function startKioskMode(');
  assert.ok(kioskStart >= 0, 'startKioskMode exists');
  const kioskEnd = intakeJs.indexOf('\nasync function startOfflinePinQr(', kioskStart);
  assert.ok(kioskEnd > kioskStart, 'startKioskMode body bounded');
  assert.match(intakeJs.slice(kioskStart, kioskEnd), /getPlacesStatus\(/);
});

test('20261208 pre-public: Autres outils suite, Places autofill hints, and editable poster pharmacy name', () => {
  const readSite = (name) => fs.readFileSync(new URL(`../site/${name}`, import.meta.url), 'utf8');
  const tableauHtml = readSite('tableau.html');
  const tableauJs = readSite('tableau.js');
  const extraToolsJs = readSite('extra-tools-view.js');

  assert.match(tableauHtml, /data-panel="tools"[^>]*>\s*Autres outils/);
  assert.match(tableauHtml, /id="tools-panel"/);
  assert.match(tableauHtml, /id="tools-print-sheet"/);
  assert.match(tableauHtml, /id="vault-create-places-hint"/);
  assert.match(tableauHtml, /id="patient-qr-custom-name"/);
  assert.match(tableauHtml, /id="settings-qr-custom-name"/);
  assert.equal(tableauHtml.includes('id="poster-card"'), false, 'duplicate waiting-room poster card removed');
  assert.match(tableauHtml, /id="settings-qr-direct-link"/);
  assert.doesNotMatch(tableauHtml, /class="qr-sheet-brand"/);
  assert.doesNotMatch(tableauJs, /settings-qr-print-brand/);

  assert.equal(extraToolsJs.includes('innerHTML'), false, 'extra-tools-view.js must never use innerHTML');
  assert.doesNotMatch(extraToolsJs, /reclamacie|\bcoffre\b|encrypted vault/i);
  for (const subTab of ['transfer', 'calculator', 'dispill', 'timesheet']) {
    assert.match(extraToolsJs, new RegExp(`tools-tab-${subTab}`), `missing ${subTab} sub-tab`);
  }
});
