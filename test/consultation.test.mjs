import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CollecteStore } from '../clinical/collecte-store.mjs';
import { ConsultationStore, SCHEMA_VERSION } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { CATALOG } from '../clinical/consultation/i18n.mjs';
import { LOCALES, CONSULTATION_QUESTIONS, PRIVATE_FIELDS, STATIC_QUESTION_ORDER, buildSummary } from '../clinical/consultation/schema.mjs';
import { closingQuestion, createTestAssistantTransport, openingQuestion, loadInstructions, staticTurn, TURN_CAP } from '../clinical/consultation/assistant.mjs';

const PASSWORD = 'synthetic-pass-1';
const PHARMACY = 'pharmacie-test-synthetique';
const PRIVATE = {
  fullName: 'Patient Fictif Consultation',
  dateOfBirth: '1985-04-12',
  phone: '555-0100',
  allergies: 'Allergie fictive aux arachides',
};
const PUBLIC = {
  reason: 'Démangeaisons fictives depuis deux jours.',
  forSelf: 'self',
  onset: 'Depuis deux jours',
  course: 'progressive',
  associated: 'Aucun autre symptôme rapporté.',
  tried: 'Crème fictive pendant un jour, effet partiel.',
};
const SUBMISSION = 'cccccccc-dddd-4eee-8fff-000000000001';

function fixture() {
  const store = new ConsultationStore(':memory:');
  const service = createConsultationService({ store, now: () => new Date('2030-01-01T12:00:00.000Z') });
  return { store, service };
}

function register(service, email = 'fictif@example.test', locale = 'fr') {
  const result = service.register({ email, password: PASSWORD, locale });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}

function accountFor(service, result) {
  const session = service.sessionFromToken(result.token);
  assert.ok(session);
  return session;
}

function draft(service, result, locale = 'fr') {
  const session = accountFor(service, result);
  const created = service.createConsultation({ accountId: session.account.id, locale });
  assert.equal(created.ok, true, JSON.stringify(created));
  return { session, consultation: created.consultation };
}

function save(service, session, id, revision, operationId, publicAnswers = PUBLIC, privateAnswers = PRIVATE) {
  return service.saveConsultation({
    accountId: session.account.id, consultationId: id, revision, operationId, publicAnswers, privateAnswers,
  });
}

function submit(service, session, id, revision, submissionId = SUBMISSION, publicAnswers = PUBLIC, privateAnswers = PRIVATE) {
  return service.submitConsultation({
    accountId: session.account.id, consultationId: id, revision, pharmacyId: PHARMACY,
    publicAnswers, privateAnswers, submissionId,
  });
}

test('registration, login and logout use a normalized email and an opaque patient session', () => {
  const { store, service } = fixture();
  const created = service.register({ email: '  FICTIF@Example.TEST ', password: PASSWORD, locale: 'fr' });
  assert.equal(created.ok, true);
  assert.equal(created.account.email, 'fictif@example.test');
  assert.equal(service.login({ email: 'fictif@example.test', password: PASSWORD }).ok, true);
  assert.equal(service.login({ email: 'fictif@example.test', password: 'wrong-password-1' }).code, 'invalid-credentials');
  assert.equal(service.register({ email: 'fictif@example.test', password: PASSWORD, locale: 'fr' }).code, 'registration-refused');
  assert.equal(service.register({ email: 'not-an-email', password: PASSWORD, locale: 'fr' }).code, 'invalid-email');
  assert.equal(service.register({ email: 'autre@example.test', password: 'short', locale: 'fr' }).code, 'weak-password');
  assert.equal(service.register({ email: 'autre@example.test', password: PASSWORD, locale: 'xx' }).code, 'invalid-locale');

  const session = service.sessionFromToken(created.token);
  assert.equal(session.account.emailNormalized, 'fictif@example.test');
  assert.equal(service.logout({ session: session.session }).ok, true);
  assert.equal(service.sessionFromToken(created.token), null);
  store.close();
});

test('forgot-password refuses without a mailer and never issues a token; reset consumption works', () => {
  const { store, service } = fixture();
  const created = register(service);
  const refused = service.requestReset({ email: 'fictif@example.test' });
  assert.deepEqual(refused, { ok: false, code: 'mail-unavailable' });
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM patient_reset_tokens').get().n, 0);

  const session = accountFor(service, created);
  const issued = service.issueResetToken({ accountId: session.account.id });
  assert.equal(issued.ok, true);
  assert.match(issued.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM patient_reset_tokens').get().n, 1);

  assert.equal(service.resetPassword({ token: issued.token, password: 'short' }).code, 'weak-password');
  assert.equal(service.resetPassword({ token: `${issued.token}x`, password: 'another-pass-123' }).code, 'reset-invalid');
  assert.equal(service.resetPassword({ token: issued.token, password: 'another-pass-123' }).ok, true);
  // Single use and session revocation.
  assert.equal(service.resetPassword({ token: issued.token, password: 'third-pass-1234' }).code, 'reset-invalid');
  assert.equal(service.sessionFromToken(created.token), null);
  assert.equal(service.login({ email: 'fictif@example.test', password: PASSWORD }).code, 'invalid-credentials');
  assert.equal(service.login({ email: 'fictif@example.test', password: 'another-pass-123' }).ok, true);
  store.close();
});

test('a patient account can only read its own consultations', () => {
  const { store, service } = fixture();
  const alpha = register(service, 'alpha@example.test');
  const beta = register(service, 'beta@example.test');
  const alphaSession = accountFor(service, alpha);
  const betaSession = accountFor(service, beta);
  const created = service.createConsultation({ accountId: alphaSession.account.id, locale: 'fr' });
  assert.equal(service.getConsultation({ accountId: betaSession.account.id, consultationId: created.consultation.id }).code, 'consultation-not-found');
  assert.equal(save(service, betaSession, created.consultation.id, 0, 'op-cross-1').code, 'consultation-not-found');
  assert.equal(submit(service, betaSession, created.consultation.id, 0, SUBMISSION).code, 'consultation-not-found');
  assert.deepEqual(service.listConsultations({ accountId: betaSession.account.id }).consultations, []);
  store.close();
});

test('draft saves keep the revision ledger: exact replay, conflicts and monotonic revisions', () => {
  const { store, service } = fixture();
  const created = register(service);
  const { session, consultation } = draft(service, created);
  const first = save(service, session, consultation.id, 0, 'op-save-1');
  assert.equal(first.ok, true);
  assert.equal(first.revision, 1);
  const replay = save(service, session, consultation.id, 0, 'op-save-1');
  assert.equal(replay.ok, true);
  assert.equal(replay.idempotent, true);
  assert.equal(replay.revision, 1);
  const altered = save(service, session, consultation.id, 0, 'op-save-1', { reason: 'Autre motif.' }, PRIVATE);
  assert.equal(altered.code, 'operation-conflict');
  const second = save(service, session, consultation.id, 1, 'op-save-2', { ...PUBLIC, onset: 'Depuis une semaine' }, PRIVATE);
  assert.equal(second.revision, 2);
  const older = save(service, session, consultation.id, 0, 'op-save-1');
  assert.equal(older.code, 'operation-already-used');
  const stale = save(service, session, consultation.id, 1, 'op-save-3');
  assert.equal(stale.code, 'revision-conflict');
  const current = service.getConsultation({ accountId: session.account.id, consultationId: consultation.id });
  assert.equal(current.consultation.revision, 2);
  assert.equal(current.consultation.publicAnswers.onset, 'Depuis une semaine');
  assert.equal(current.consultation.privateAnswers.fullName, PRIVATE.fullName);
  store.close();
});

test('submission routes to a connected synthetic pharmacy, freezes the snapshot and is payload-bound', () => {
  const { store, service } = fixture();
  const created = register(service);
  const { session, consultation } = draft(service, created);
  assert.equal(save(service, session, consultation.id, 0, 'op-submit-1').revision, 1);
  const submitted = submit(service, session, consultation.id, 1);
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  assert.equal(submitted.status, 'submitted');
  const exact = submit(service, session, consultation.id, 1);
  assert.equal(exact.ok, true);
  assert.equal(exact.idempotent, true);
  assert.equal(submit(service, session, consultation.id, 1, 'dddddddd-eeee-4fff-8000-000000000002').code, 'already-submitted');
  const altered = submit(service, session, consultation.id, 1, SUBMISSION, { ...PUBLIC, reason: 'Motif substitué.' }, PRIVATE);
  assert.equal(altered.code, 'submission-conflict');
  assert.equal(save(service, session, consultation.id, submitted.revision, 'op-after-submit').code, 'already-submitted');

  const stored = service.getConsultation({ accountId: session.account.id, consultationId: consultation.id });
  assert.equal(stored.consultation.publicAnswers.reason, PUBLIC.reason);
  assert.equal(stored.consultation.privateAnswers.fullName, PRIVATE.fullName);
  assert.equal(stored.consultation.summary.unverified, true);
  assert.equal(JSON.stringify(stored.consultation.summary).includes(PRIVATE.fullName), false);
  assert.equal(JSON.stringify(stored.consultation.summary).includes('555-0100'), false);
  assert.deepEqual(stored.consultation.summary.redFlags, []);
  assert.ok(Array.isArray(stored.consultation.summary.missing));

  assert.equal(service.submitConsultation({
    accountId: session.account.id, consultationId: consultation.id, revision: 1,
    pharmacyId: 'pharmacie-inconnue', publicAnswers: PUBLIC, privateAnswers: PRIVATE, submissionId: SUBMISSION,
  }).code, 'pharmacy-unavailable');
  store.close();
});

test('the summary stores red-flag codes only and drops anything that is not a known code', () => {
  const summary = buildSummary({ reason: 'Motif fictif.' }, {
    redFlags: ['chest-pain', 'anaphylaxis', 'douleur thoracique', 'TRJL 850412 99', {}, 'chest-pain'],
  });
  assert.deepEqual(summary.redFlags, ['chest-pain', 'anaphylaxis', 'chest-pain']);
  assert.equal(JSON.stringify(summary).includes('douleur'), false);
});

test('submission reports incomplete layers instead of storing a partial case', () => {
  const { store, service } = fixture();
  const created = register(service);
  const { session, consultation } = draft(service, created);
  save(service, session, consultation.id, 0, 'op-incomplete-1', { onset: 'Depuis hier' }, { allergies: 'x' });
  const missingReason = submit(service, session, consultation.id, 1, SUBMISSION, { onset: 'Depuis hier' }, PRIVATE);
  assert.equal(missingReason.code, 'consultation-incomplete');
  const missingName = submit(service, session, consultation.id, 1, SUBMISSION, PUBLIC, { allergies: 'x' });
  assert.equal(missingName.code, 'private-layer-incomplete');
  assert.equal(service.getConsultation({ accountId: session.account.id, consultationId: consultation.id }).consultation.status, 'draft');
  store.close();
});

test('a submission notifies exactly the chosen pharmacy and never leaks the private layer', () => {
  const { store, service } = fixture();
  const created = register(service);
  const { session, consultation } = draft(service, created);
  save(service, session, consultation.id, 0, 'op-notify-1');
  assert.equal(submit(service, session, consultation.id, 1).ok, true);

  const alpha = service.staffQueue({ pharmacyId: PHARMACY });
  assert.equal(alpha.consultations.length, 1);
  const item = alpha.consultations[0];
  assert.deepEqual(Object.keys(item).sort(), ['assignedAt', 'assignedTo', 'booking', 'channel', 'consent', 'createdAt', 'followUp', 'hasUnread', 'id', 'kind', 'locale', 'overdue', 'patientDescription', 'patientName', 'progressSteps', 'status', 'submittedAt', 'updatedAt', 'urgency']);
  // The authenticated worklist shows the bounded name and request description only.
  assert.equal(item.patientName, PRIVATE.fullName);
  assert.equal(item.patientDescription, PUBLIC.reason);
  assert.equal(JSON.stringify(item).includes(PRIVATE.dateOfBirth), false);
  assert.equal(JSON.stringify(item).includes(PRIVATE.ramq), false);
  assert.equal('privateAnswers' in item, false);

  const beta = service.staffQueue({ pharmacyId: 'pharmacie-synthetique-beta' });
  assert.deepEqual(beta.consultations, []);
  assert.equal(service.staffCase({ pharmacyId: 'pharmacie-synthetique-beta', consultationId: consultation.id }).code, 'consultation-not-found');
  assert.equal(service.staffCase({ pharmacyId: PHARMACY, consultationId: consultation.id }).ok, true);

  assert.equal(service.notificationCount({ pharmacyId: PHARMACY }).count, 1);
  // Replay must not create a second notification.
  submit(service, session, consultation.id, 1);
  assert.equal(service.notificationCount({ pharmacyId: PHARMACY }).count, 1);
  assert.equal(service.notificationCount({ pharmacyId: 'pharmacie-synthetique-beta' }).count, 0);
  const notifications = store.listNotifications(PHARMACY);
  assert.equal(notifications.length, 1);
  assert.equal(JSON.stringify(notifications).includes(PRIVATE.fullName), false);
  assert.equal(JSON.stringify(notifications).includes(PUBLIC.reason), false);
  store.close();
});

test('acknowledging one case leaves another case unread for the pharmacy', () => {
  const { store, service } = fixture();
  const created = register(service);
  const first = draft(service, created);
  save(service, first.session, first.consultation.id, 0, 'op-unread-1');
  assert.equal(submit(service, first.session, first.consultation.id, 1).ok, true);
  const second = service.createConsultation({ accountId: first.session.account.id, locale: 'en' });
  save(service, first.session, second.consultation.id, 0, 'op-unread-2');
  assert.equal(submit(
    service, first.session, second.consultation.id, 1, 'cccccccc-dddd-4eee-8fff-000000000002',
  ).ok, true);

  assert.equal(service.notificationCount({ pharmacyId: PHARMACY }).count, 2);
  assert.equal(service.markNotificationsRead({
    pharmacyId: PHARMACY, consultationId: first.consultation.id,
  }).marked, 1);
  assert.equal(service.notificationCount({ pharmacyId: PHARMACY }).count, 1);
  const unread = store.listNotifications(PHARMACY).filter((entry) => entry.readAt === null);
  assert.deepEqual(unread.map((entry) => entry.consultationId), [second.consultation.id]);
  // An id the pharmacy does not own acknowledges nothing.
  assert.equal(service.markNotificationsRead({
    pharmacyId: PHARMACY, consultationId: '00000000-0000-4000-8000-000000000000',
  }).marked, 0);
  assert.equal(service.notificationCount({ pharmacyId: PHARMACY }).count, 1);
  // The bulk call with no id stays available and clears the remaining row.
  assert.equal(service.markNotificationsRead({ pharmacyId: PHARMACY }).marked, 1);
  assert.equal(service.notificationCount({ pharmacyId: PHARMACY }).count, 0);
  assert.equal(service.notificationCount({ pharmacyId: 'pharmacie-synthetique-beta' }).count, 0);
  store.close();
});

test('the pharmacist case view carries both layers and completion requires a documented note', () => {
  const { store, service } = fixture();
  const created = register(service);
  const { session, consultation } = draft(service, created);
  save(service, session, consultation.id, 0, 'op-case-1');
  submit(service, session, consultation.id, 1);

  const view = service.staffCase({ pharmacyId: PHARMACY, consultationId: consultation.id });
  assert.equal(view.ok, true);
  assert.equal(view.consultation.privateAnswers.fullName, PRIVATE.fullName);
  assert.equal(view.consultation.publicAnswers.reason, PUBLIC.reason);
  assert.equal(view.consultation.summary.unverified, true);
  assert.match(view.consultation.summary.missing.join(','), /preferences/);

  assert.equal(service.staffComplete({ pharmacyId: PHARMACY, consultationId: consultation.id, staffUser: 'owner', note: '' }).code, 'note-required');
  const added = service.staffAddNote({ pharmacyId: PHARMACY, consultationId: consultation.id, staffUser: 'owner', body: 'Appel effectué (test).' });
  assert.equal(added.ok, true);
  assert.equal(service.getConsultation({ accountId: session.account.id, consultationId: consultation.id }).consultation.status, 'submitted');

  const completed = service.staffComplete({
    pharmacyId: PHARMACY, consultationId: consultation.id, staffUser: 'owner', note: 'Intervention fictive documentée.', followUp: true,
  });
  assert.equal(completed.ok, true);
  assert.equal(completed.status, 'completed');
  const after = service.getConsultation({ accountId: session.account.id, consultationId: consultation.id });
  assert.equal(after.consultation.status, 'completed');
  assert.equal(after.consultation.followUp, true);
  assert.equal(service.staffComplete({
    pharmacyId: 'pharmacie-synthetique-alpha', consultationId: consultation.id, staffUser: 'owner', note: 'x',
  }).code, 'consultation-not-found');
  store.close();
});

test('the static assistant sequence starts at the instruction opening question and ends with the closing one', async () => {
  const { store, service } = fixture();
  const created = register(service);
  const { session, consultation } = draft(service, created);
  const started = service.startInterview({ accountId: session.account.id, consultationId: consultation.id });
  assert.equal(started.ok, true);
  assert.equal(started.messages[0].content, openingQuestion('fr'));
  assert.equal(service.getConsultation({ accountId: session.account.id, consultationId: consultation.id }).consultation.status, 'interviewing');

  let last;
  for (let index = 0; index < TURN_CAP; index += 1) {
    last = await service.assistantTurn({ accountId: session.account.id, consultationId: consultation.id, message: `Réponse fictive ${index + 1}.` });
    assert.equal(last.ok, true, JSON.stringify(last));
    if (last.complete) break;
  }
  assert.equal(last.complete, true);
  const assistant = last.messages.filter((entry) => entry.role === 'assistant');
  assert.equal(assistant.length, TURN_CAP);
  assert.equal(assistant.at(-1).content, closingQuestion('fr'));
  assert.equal(JSON.stringify(last.messages).includes(PRIVATE.fullName), false);
  store.close();
});

test('a private value typed into the interview is redacted before storage and provider use', async () => {
  const { store, service } = fixture();
  const created = register(service);
  const { session, consultation } = draft(service, created);
  save(service, session, consultation.id, 0, 'op-redact-1');
  const turn = await service.assistantTurn({
    accountId: session.account.id, consultationId: consultation.id,
    message: `Je m'appelle ${PRIVATE.fullName} et j'ai mal au bras.`,
  });
  assert.equal(turn.ok, true);
  const serialized = JSON.stringify(turn.messages);
  assert.equal(serialized.includes(PRIVATE.fullName), false);
  assert.match(serialized, /\[retiré\]/);
  const stored = store.listMessages(consultation.id).map((entry) => entry.content).join(' ');
  assert.equal(stored.includes(PRIVATE.fullName), false);
  store.close();
});

test('submitted consultations refuse further edits and transcript turns', async () => {
  const { store, service } = fixture();
  const created = register(service);
  const { session, consultation } = draft(service, created);
  save(service, session, consultation.id, 0, 'op-freeze-1');
  submit(service, session, consultation.id, 1);
  assert.equal(save(service, session, consultation.id, 2, 'op-freeze-2').code, 'already-submitted');
  assert.equal(service.startInterview({ accountId: session.account.id, consultationId: consultation.id }).code, 'already-submitted');
  assert.equal((await service.assistantTurn({ accountId: session.account.id, consultationId: consultation.id, message: 'x' })).code, 'already-submitted');
  store.close();
});

test('user_version only moves forward across the collecte and consultation stores', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'consultation-version-'));
  const db = path.join(dir, 'db.sqlite');
  const read = (store) => Number(store.db.prepare('PRAGMA user_version').get().user_version);
  try {
    let collecte = new CollecteStore(db);
    let consultation = new ConsultationStore(db);
    assert.equal(read(consultation), SCHEMA_VERSION);
    assert.equal(read(collecte), SCHEMA_VERSION, 'the consultation module raised the shared file and collecte reads it back');
    consultation.close();
    collecte.close();

    // Re-opening collecte after the consultation module must not downgrade the file.
    collecte = new CollecteStore(db);
    assert.equal(read(collecte), SCHEMA_VERSION);
    collecte.close();
    consultation = new ConsultationStore(db);
    assert.equal(read(consultation), SCHEMA_VERSION);
    consultation.close();

    // A genuine v2 database still migrates forward through both modules.
    const older = new CollecteStore(db);
    older.db.exec('PRAGMA user_version = 2');
    older.close();
    collecte = new CollecteStore(db);
    assert.equal(read(collecte), 3);
    collecte.close();
    consultation = new ConsultationStore(db);
    assert.equal(read(consultation), SCHEMA_VERSION);
    consultation.close();

    // A v4 database written by the previous consultation slice is raised, not rebuilt.
    const previous = new CollecteStore(db);
    previous.db.exec('PRAGMA user_version = 4');
    previous.close();
    consultation = new ConsultationStore(db);
    assert.equal(read(consultation), SCHEMA_VERSION);
    consultation.close();

    const inspection = new CollecteStore(db);
    const names = inspection.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
    inspection.close();
    for (const table of ['forms', 'consultations', 'patient_accounts', 'pharmacies', 'notifications', 'calendar_blocks']) {
      assert.ok(names.includes(table), table);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reformatted private values and short free-text values are redacted from the transcript', async () => {
  const { store, service } = fixture();
  const created = register(service);
  const { session, consultation } = draft(service, created);
  const privateAnswers = {
    fullName: 'AB', ramq: 'CD', dateOfBirth: '1985-04-12', phone: '5145550123', weightKg: 71.5, heightCm: 168,
  };
  save(service, session, consultation.id, 0, 'op-redact-short', { reason: 'Motif fictif.' }, privateAnswers);
  const turn = await service.assistantTurn({
    accountId: session.account.id, consultationId: consultation.id,
    message: '.. AB .. CD .. Né le 12 avril 1985, téléphone (514) 555-0123, １６８, 71.5 kg',
  });
  assert.equal(turn.ok, true);
  const joined = store.listMessages(consultation.id).map((entry) => entry.content).join(' | ');
  assert.match(joined, /\[retiré\]/);
  for (const leaked of ['AB', 'CD', '12 avril 1985', '(514) 555-0123', '１６８', '71.5']) {
    assert.equal(joined.includes(leaked), false, `${leaked} leaked into ${joined}`);
  }
  const stored = service.getConsultation({ accountId: session.account.id, consultationId: consultation.id }).consultation;
  assert.equal(stored.privateAnswers.fullName, 'AB');
  assert.equal(stored.privateAnswers.dateOfBirth, '1985-04-12');
  assert.equal(stored.privateAnswers.phone, '5145550123');
  store.close();
});

test('every locale resolves for the consultation catalogue and question labels', () => {
  assert.deepEqual(LOCALES, ['fr', 'en', 'vi', 'zh-Hans', 'zh-Hant', 'es', 'el', 'it']);
  const keys = (object) => Object.keys(object).sort().join(',');
  const reference = CATALOG.fr;
  for (const locale of LOCALES) {
    const catalog = CATALOG[locale];
    assert.ok(catalog, locale);
    assert.equal(keys(catalog.auth), keys(reference.auth), locale);
    assert.equal(keys(catalog.draft), keys(reference.draft), locale);
    // Staff authentication is French/English only; patient locales never render the staff namespace.
    if (locale === 'fr' || locale === 'en') {
      assert.equal(keys(catalog.staff), keys(reference.staff), locale);
    }
    assert.equal(keys(catalog.print), keys(reference.print), locale);
    for (const question of CONSULTATION_QUESTIONS) {
      assert.ok(catalog.questions[question.id]?.q, `${locale}:${question.id}`);
      if (question.kind === 'enum') {
        for (const value of question.values) assert.ok(catalog.enum[question.id]?.[value], `${locale}:${question.id}:${value}`);
      }
    }
    for (const id of Object.keys(PRIVATE_FIELDS)) assert.ok(catalog.fields[id], `${locale}:${id}`);
    assert.equal(catalog.review === 'authored', locale === 'fr' || locale === 'en', locale);
    if (locale !== 'fr' && locale !== 'en') assert.equal(catalog.review, 'draft-machine-unreviewed');
  }
  assert.match(CATALOG.el.questions.reason.q, /[\u0370-\u03ff]/);
  assert.match(CATALOG['zh-Hans'].questions.reason.q, /[\u4e00-\u9fff]/);
  assert.match(loadInstructions().version, /^Version: 2/);
});

// ---- terminal state, concurrency, login parity, atomic completion ----

const PROVIDER_ECHO = JSON.stringify({
  locale: 'fr', nextQuestion: 'Une autre question fictive?', complete: false,
  collected: {}, redFlags: [], missing: [], requestedHuman: false,
});

function assistantFixture({ configured = true, transport } = {}) {
  const store = new ConsultationStore(':memory:');
  let calls = 0;
  const service = createConsultationService({
    store,
    now: () => new Date('2030-01-01T12:00:00.000Z'),
    ...(configured
      ? {
        assistant: { enabled: true, processor: 'deepseek', approvedAssessmentRef: 'test-fixture', key: 'k'.repeat(32) },
        assistantTransport: createTestAssistantTransport(async (payload) => { calls += 1; return transport ? transport(payload) : PROVIDER_ECHO; }),
      }
      : {}),
  });
  return { store, service, calls: () => calls };
}

test('the turn cap closes after exactly one final answer and never reopens', async () => {
  for (const configured of [true, false]) {
    const { store, service, calls } = assistantFixture({ configured });
    const created = register(service);
    const { session, consultation } = draft(service, created);
    service.startInterview({ accountId: session.account.id, consultationId: consultation.id });
    const phases = [];
    for (let index = 1; index <= 11; index += 1) {
      const turn = await service.assistantTurn({
        accountId: session.account.id, consultationId: consultation.id, message: `Réponse fictive ${index}.`,
      });
      phases.push({ turn: index, phase: turn.phase, complete: turn.complete, nextQuestion: turn.nextQuestion });
      if (index < 11) assert.equal(turn.phase, 'questioning', `${configured ? 'provider' : 'static'} turn ${index}`);
    }
    assert.equal(phases.at(-1).phase, 'closing-awaiting-answer');
    assert.equal(phases.at(-1).complete, false);
    assert.equal(calls(), configured ? 11 : 0, 'provider calls stop at the closing question');
    const assistants = store.listMessages(consultation.id).filter((entry) => entry.role === 'assistant');
    assert.equal(assistants.at(-1).content, closingQuestion('fr'));

    // Exactly one bounded final answer is accepted, bound to an operation for replay safety.
    const first = await service.assistantTurn({
      accountId: session.account.id, consultationId: consultation.id,
      message: 'Dernier commentaire fictif.', operationId: 'final-operation-0001',
    });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.phase, 'complete');
    assert.equal(first.complete, true);
    const replay = await service.assistantTurn({
      accountId: session.account.id, consultationId: consultation.id,
      message: 'Dernier commentaire fictif.', operationId: 'final-operation-0001',
    });
    assert.equal(replay.ok, true);
    assert.equal(replay.replay, true, JSON.stringify(replay));
    const patientLines = store.listMessages(consultation.id).filter((entry) => entry.role === 'patient');
    assert.equal(patientLines.length, 12, '11 answers + the one final answer, no replay duplicate');
    const extra = await service.assistantTurn({
      accountId: session.account.id, consultationId: consultation.id,
      message: 'Encore un message.', operationId: 'final-operation-0002',
    });
    assert.equal(extra.ok, false);
    assert.equal(extra.code, 'interview-complete');
    assert.equal(store.listMessages(consultation.id).filter((entry) => entry.role === 'patient').length, 12);
    assert.equal(calls(), configured ? 11 : 0, 'a closed interview never calls the provider');
    store.close();
  }
});

test('a human request is terminal and never stores the model question', async () => {
  const { store, service, calls } = assistantFixture({
    transport: async () => JSON.stringify({
      locale: 'fr', nextQuestion: 'Another question anyway', complete: false,
      collected: {}, redFlags: [], missing: [], requestedHuman: true,
    }),
  });
  const created = register(service);
  const { session, consultation } = draft(service, created);
  service.startInterview({ accountId: session.account.id, consultationId: consultation.id });
  const turn = await service.assistantTurn({
    accountId: session.account.id, consultationId: consultation.id, message: 'Je veux parler à quelqu’un.',
  });
  assert.equal(turn.ok, true);
  assert.equal(turn.complete, true);
  assert.equal(turn.requestedHuman, true);
  assert.equal(turn.nextQuestion, '');
  const stored = store.listMessages(consultation.id).map((entry) => entry.content);
  assert.equal(stored.includes('Another question anyway'), false);
  const view = service.getConsultation({ accountId: session.account.id, consultationId: consultation.id });
  assert.equal(view.consultation.complete, true);
  assert.equal(view.consultation.requestedHuman, true);
  const before = store.listMessages(consultation.id).length;
  const followUp = await service.assistantTurn({
    accountId: session.account.id, consultationId: consultation.id, message: 'Autre message fictif.',
  });
  assert.equal(followUp.ok, false);
  assert.equal(followUp.code, 'interview-complete');
  assert.equal(calls(), 1, 'a completed interview never calls the provider again');
  assert.equal(
    store.listMessages(consultation.id).filter((entry) => entry.role === 'assistant').length,
    store.listMessages(consultation.id).filter((entry) => entry.role === 'assistant').length,
  );
  assert.equal(store.listMessages(consultation.id).length, before, 'a closed interview appends nothing');
  store.close();
});

test('one in-flight turn per consultation', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { store, service, calls } = assistantFixture({ transport: async () => { await gate; return PROVIDER_ECHO; } });
  const created = register(service);
  const { session, consultation } = draft(service, created);
  service.startInterview({ accountId: session.account.id, consultationId: consultation.id });
  const first = service.assistantTurn({
    accountId: session.account.id, consultationId: consultation.id, message: 'Premier message fictif.',
  });
  const second = await service.assistantTurn({
    accountId: session.account.id, consultationId: consultation.id, message: 'Deuxième message fictif.',
  });
  assert.equal(second.ok, false);
  assert.equal(second.code, 'turn-in-progress');
  release();
  const result = await first;
  assert.equal(result.ok, true);
  assert.equal(calls(), 1, 'exactly one provider call');
  const assistants = store.listMessages(consultation.id).filter((entry) => entry.role === 'assistant');
  assert.equal(assistants.length, 2, 'opening + one reply');
  store.close();
});

test('an unknown email and a wrong password return the same typed refusal', () => {
  const { store, service } = fixture();
  register(service);
  const unknown = service.login({ email: 'absent@example.test', password: PASSWORD });
  const wrong = service.login({ email: 'fictif@example.test', password: 'not-the-right-pass' });
  assert.deepEqual(unknown, wrong);
  assert.equal(unknown.code, 'invalid-credentials');
  store.close();
});

test('a refused completion leaves no note behind', () => {
  const { store, service } = fixture();
  const created = register(service);
  const { session, consultation } = draft(service, created);
  save(service, session, consultation.id, 0, 'op-atomic-1');
  submit(service, session, consultation.id, 1);
  const snapshot = () => store.db.prepare('SELECT * FROM consultation_notes ORDER BY created_at, id').all();

  // The transition is refused after the row was read: a stale status must not leave the note.
  store.db.prepare("UPDATE consultations SET status = 'cancelled' WHERE id = ?").run(consultation.id);
  const beforeCancelled = snapshot();
  const refused = service.staffComplete({
    pharmacyId: PHARMACY, consultationId: consultation.id, staffUser: 'owner', note: 'note qui ne devrait pas rester',
  });
  assert.equal(refused.code, 'not-submittable');
  assert.deepEqual(snapshot(), beforeCancelled);

  // The status update itself refuses: the inserted note is rolled back with it.
  const second = draft(service, register(service, 'second@example.test'));
  save(service, second.session, second.consultation.id, 0, 'op-atomic-2');
  submit(service, second.session, second.consultation.id, 1);
  const beforePatch = snapshot();
  const original = store.completeConsultation.bind(store);
  store.completeConsultation = () => false;
  try {
    const rolled = service.staffComplete({
      pharmacyId: PHARMACY, consultationId: second.consultation.id, staffUser: 'owner', note: 'note annulée',
    });
    assert.equal(rolled.code, 'not-submittable');
    assert.deepEqual(snapshot(), beforePatch);
  } finally {
    store.completeConsultation = original;
  }
  store.close();
});

test('completing a consultation twice is refused without a second note', () => {
  const { store, service } = fixture();
  const created = register(service);
  const { session, consultation } = draft(service, created);
  save(service, session, consultation.id, 0, 'op-twice-1');
  submit(service, session, consultation.id, 1);
  const first = service.staffComplete({
    pharmacyId: PHARMACY, consultationId: consultation.id, staffUser: 'owner', note: 'Note documentée.',
  });
  assert.equal(first.ok, true);
  const snapshot = store.db.prepare('SELECT * FROM consultation_notes ORDER BY created_at, id').all();
  const again = service.staffComplete({
    pharmacyId: PHARMACY, consultationId: consultation.id, staffUser: 'owner', note: 'Seconde note.',
  });
  assert.equal(again.code, 'not-submittable');
  assert.deepEqual(store.db.prepare('SELECT * FROM consultation_notes ORDER BY created_at, id').all(), snapshot);
  store.close();
});

// ---- locale-bound saves (owner-authorised corrective round) ----

test('a locale-bound save writes answers and locale in one revision and replays idempotently', () => {
  const { store, service } = fixture();
  const created = register(service);
  const { session, consultation } = draft(service, created);
  const bound = (extra = {}) => ({
    accountId: session.account.id, consultationId: consultation.id, revision: 0,
    operationId: 'op-locale-1', publicAnswers: PUBLIC, privateAnswers: PRIVATE, locale: 'en', ...extra,
  });
  const saved = service.saveConsultation(bound());
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(saved.revision, 1);
  assert.equal(saved.locale, 'en');
  const stored = service.getConsultation({ accountId: session.account.id, consultationId: consultation.id });
  assert.equal(stored.consultation.locale, 'en');
  assert.equal(stored.consultation.revision, 1);
  assert.equal(stored.consultation.publicAnswers.reason, PUBLIC.reason);
  assert.equal(stored.consultation.privateAnswers.fullName, PRIVATE.fullName);

  // The exact same operation and payload replays without a second write.
  const replay = service.saveConsultation(bound());
  assert.equal(replay.ok, true);
  assert.equal(replay.idempotent, true);
  assert.equal(replay.revision, 1);
  assert.equal(replay.locale, 'en');

  // A different locale or payload on the same operation conflicts and changes nothing.
  const localeConflict = service.saveConsultation(bound({ locale: 'vi' }));
  assert.equal(localeConflict.code, 'operation-conflict');
  const payloadConflict = service.saveConsultation(bound({
    publicAnswers: { ...PUBLIC, reason: 'Autre motif fictif.' },
  }));
  assert.equal(payloadConflict.code, 'operation-conflict');
  const afterConflicts = service.getConsultation({ accountId: session.account.id, consultationId: consultation.id });
  assert.equal(afterConflicts.consultation.revision, 1);
  assert.equal(afterConflicts.consultation.locale, 'en');
  assert.equal(afterConflicts.consultation.publicAnswers.reason, PUBLIC.reason);

  // Invalid locale, stale revision, foreign account and an immutable record all refuse without a write.
  const invalid = service.saveConsultation(bound({ revision: 1, operationId: 'op-locale-2', locale: 'de' }));
  assert.equal(invalid.code, 'invalid-locale');
  const stale = service.saveConsultation(bound({ revision: 0, operationId: 'op-locale-3', locale: 'it' }));
  assert.equal(stale.code, 'revision-conflict');
  const other = accountFor(service, register(service, 'autre-locale@example.test'));
  const foreign = service.saveConsultation(bound({
    accountId: other.account.id, revision: 1, operationId: 'op-locale-4', locale: 'es',
  }));
  assert.equal(foreign.code, 'consultation-not-found');
  const afterRefusals = service.getConsultation({ accountId: session.account.id, consultationId: consultation.id });
  assert.equal(afterRefusals.consultation.revision, 1);
  assert.equal(afterRefusals.consultation.locale, 'en');

  // A legacy omitted-locale caller keeps its own binding and never rewrites the locale.
  const legacy = service.saveConsultation({
    accountId: session.account.id, consultationId: consultation.id, revision: 1,
    operationId: 'op-legacy-locale', publicAnswers: { ...PUBLIC, onset: 'Depuis trois jours' }, privateAnswers: PRIVATE,
  });
  assert.equal(legacy.ok, true);
  assert.equal(legacy.revision, 2);
  assert.equal(legacy.locale, 'en');
  assert.equal(service.saveConsultation({
    accountId: session.account.id, consultationId: consultation.id, revision: 1,
    operationId: 'op-legacy-locale', publicAnswers: { ...PUBLIC, onset: 'Depuis trois jours' }, privateAnswers: PRIVATE,
  }).idempotent, true);
  store.close();
});

test('every locale is accepted by a locale-bound save and survives fetch', () => {
  const { store, service } = fixture();
  const created = register(service);
  const { session, consultation } = draft(service, created);
  let revision = 0;
  for (const locale of LOCALES) {
    const saved = service.saveConsultation({
      accountId: session.account.id, consultationId: consultation.id, revision,
      operationId: `op-locale-${locale}`, publicAnswers: PUBLIC, privateAnswers: PRIVATE, locale,
    });
    assert.equal(saved.ok, true, `${locale}: ${JSON.stringify(saved)}`);
    assert.equal(saved.locale, locale);
    revision = saved.revision;
    const stored = service.getConsultation({ accountId: session.account.id, consultationId: consultation.id });
    assert.equal(stored.consultation.locale, locale);
  }
  store.close();
});

test('a locale save on a submitted consultation is refused and changes nothing', () => {
  const { store, service } = fixture();
  const created = register(service);
  const { session, consultation } = draft(service, created);
  save(service, session, consultation.id, 0, 'op-immutable-locale');
  submit(service, session, consultation.id, 1);
  const before = service.getConsultation({ accountId: session.account.id, consultationId: consultation.id });
  const refused = service.saveConsultation({
    accountId: session.account.id, consultationId: consultation.id, revision: before.consultation.revision,
    operationId: 'op-immutable-locale-2', publicAnswers: PUBLIC, privateAnswers: PRIVATE, locale: 'en',
  });
  assert.equal(refused.code, 'already-submitted');
  const after = service.getConsultation({ accountId: session.account.id, consultationId: consultation.id });
  assert.equal(after.consultation.locale, 'fr');
  assert.equal(after.consultation.revision, before.consultation.revision);
  assert.equal(after.consultation.status, 'submitted');
  store.close();
});

test('a locale change during an in-flight turn is refused and no stale reply is appended', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { store, service } = assistantFixture({ transport: async () => { await gate; return PROVIDER_ECHO; } });
  const created = register(service);
  const { session, consultation } = draft(service, created);
  service.startInterview({ accountId: session.account.id, consultationId: consultation.id });
  const turn = service.assistantTurn({
    accountId: session.account.id, consultationId: consultation.id, message: 'Message fictif pendant le changement de langue.',
  });
  const during = service.saveConsultation({
    accountId: session.account.id, consultationId: consultation.id, revision: 0,
    operationId: 'op-locale-race', publicAnswers: PUBLIC, privateAnswers: PRIVATE, locale: 'en',
  });
  assert.equal(during.ok, false);
  assert.equal(during.code, 'turn-in-progress');
  const unchanged = service.getConsultation({ accountId: session.account.id, consultationId: consultation.id });
  assert.equal(unchanged.consultation.locale, 'fr');
  release();
  const result = await turn;
  assert.equal(result.ok, true);
  const assistants = store.listMessages(consultation.id).filter((entry) => entry.role === 'assistant');
  assert.ok(assistants.every((entry) => entry.locale === 'fr'), JSON.stringify(assistants));
  assert.equal(store.getConsultation(consultation.id).locale, 'fr', 'the turn never changes the saved locale');
  store.close();
});

test('the static question sequence is the same position the browser renders without a turn', () => {
  // The browser rebuilds the pending question from the transcript counts and DEFINITION.staticOrder;
  // this pins the position logic so a locale switch cannot shift the question.
  for (const locale of LOCALES) {
    for (const assistantTurns of [0, 1, 4]) {
      for (const answeredCount of [0, 1, assistantTurns]) {
        const turn = staticTurn({ locale, assistantTurns, answeredCount });
        const index = Math.max(assistantTurns, answeredCount);
        const expected = assistantTurns + 1 >= TURN_CAP || index >= STATIC_QUESTION_ORDER.length
          ? closingQuestion(locale)
          : CATALOG[locale].questions[STATIC_QUESTION_ORDER[index]].q;
        assert.equal(turn.nextQuestion, expected, `${locale}:${assistantTurns}:${answeredCount}`);
      }
    }
  }
});

test('a completed case flagged for follow-up stays visible in its own queue', () => {
  const { store, service } = fixture();
  const registered = register(service, 'followup@example.test');
  const { session, consultation } = draft(service, registered);
  const saved = save(service, session, consultation.id, 0, 'op-followup-1');
  assert.equal(saved.ok, true);
  const submitted = submit(service, session, consultation.id, saved.revision, 'aaaaaaaa-bbbb-4ccc-8ddd-00000000f001');
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  const completed = service.staffComplete({
    pharmacyId: PHARMACY, consultationId: consultation.id, staffUser: 'owner',
    note: 'Suivi demandé pour réévaluation.', followUp: true,
  });
  assert.equal(completed.ok, true, JSON.stringify(completed));
  const followUps = service.staffQueue({ pharmacyId: PHARMACY, followUp: true });
  assert.equal(followUps.ok, true);
  assert.equal(followUps.followUps.length, 1);
  assert.equal(followUps.followUps[0].consultationId, consultation.id);
  assert.equal(followUps.followUps[0].status, 'pending');
  assert.equal(followUps.followUps[0].dueOn, null);
  const submittedQueue = service.staffQueue({ pharmacyId: PHARMACY, statuses: ['submitted'] });
  assert.equal(submittedQueue.consultations.some((item) => item.id === consultation.id), false);
  store.close();
});
