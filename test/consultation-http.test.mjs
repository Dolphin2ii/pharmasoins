import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes, scryptSync } from 'node:crypto';
import { CollecteStore } from '../clinical/collecte-store.mjs';
import { createCollecteService } from '../clinical/collecte.mjs';
import { createCollecteApp } from '../clinical/collecte-http.mjs';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { mountConsultation } from '../clinical/consultation/http.mjs';
import { CATALOG } from '../clinical/consultation/i18n.mjs';
import { openingQuestion } from '../clinical/consultation/assistant.mjs';

const ORIGIN = 'https://aipharmagent.com';
const BASE_URL = 'https://aipharmagent.com/collecte/p';
const PASSWORD = 'synthetic-test-pass';
const STAFF_PASSWORD = 'synthetic-staff-pass';
const PHARMACY = 'pharmacie-test-synthetique';
const PRIVATE = {
  fullName: 'Patient Fictif Http',
  dateOfBirth: '1985-04-12',
  phone: '555-0142',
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
const SUBMISSION = 'eeeeeeee-ffff-4aaa-8bbb-000000000001';

function hash(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

async function start(options = {}) {
  const sessionKey = randomBytes(32);
  const collecteStore = new CollecteStore(':memory:');
  const collecteService = createCollecteService({
    pharmacyId: PHARMACY, name: 'Pharmacie de test — données fictives', displayBaseUrl: BASE_URL, store: collecteStore,
  });
  const staffAccounts = {
    owner: { pharmacyId: PHARMACY, hash: hash(STAFF_PASSWORD) },
    betaOwner: { pharmacyId: 'pharmacie-synthetique-beta', hash: hash(STAFF_PASSWORD) },
  };
  const app = createCollecteApp({
    services: { [PHARMACY]: collecteService }, staffAccounts: { owner: staffAccounts.owner }, sessionKey, origin: ORIGIN,
    staffSessionRevocation: {
      isRevoked: (sid) => collecteStore.isStaffSessionRevoked(sid),
      revoke: (sid, at) => collecteStore.revokeStaffSession(sid, at),
    },
    secureCookies: false, loginLimit: options.loginLimit ?? 10,
  });
  const store = new ConsultationStore(':memory:');
  const service = createConsultationService({
    store,
    ...(options.assistantTransport
      ? { assistantTransport: options.assistantTransport, apiKey: options.apiKey ?? 'k'.repeat(32) }
      : {}),
  });
  mountConsultation(app, {
    store, service, staffAccounts, sessionKey, origin: ORIGIN,
    secureCookies: false, loginLimit: options.loginLimit ?? 10,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    store, service, server, base,
    async close() { server.close(); store.close(); collecteStore.close(); },
  };
}

function setCookies(response) {
  return response.headers.getSetCookie?.() ?? (response.headers.get('set-cookie') ? [response.headers.get('set-cookie')] : []);
}

function cookiePair(setCookie) {
  return setCookie.split(';')[0];
}

async function call(base, path, { method = 'GET', body, cookie, csrf, origin = ORIGIN, headers = {}, raw = false } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body === undefined || raw ? {} : { 'content-type': 'application/json' }),
      ...(origin === null ? {} : { origin }),
      ...(cookie ? { cookie } : {}),
      ...(csrf ? { 'x-consultation-csrf': csrf } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  let data = null;
  const type = response.headers.get('content-type') || '';
  if (type.includes('application/json')) {
    try { data = await response.json(); } catch { data = null; }
  } else {
    data = await response.text();
  }
  return { response, data, cookies: setCookies(response) };
}

async function patientSession(base, email = 'fictif@example.test') {
  const registered = await call(base, '/consultation/api/accounts/register', {
    method: 'POST', body: { email, password: PASSWORD, locale: 'fr' },
  });
  assert.equal(registered.response.status, 200, JSON.stringify(registered.data));
  return { cookie: cookiePair(registered.cookies[0]), csrf: registered.data.csrf, account: registered.data.account };
}

async function staffSession(base, username = 'owner') {
  const login = await call(base, '/consultation/api/staff/login', {
    method: 'POST', body: { username, password: STAFF_PASSWORD },
  });
  assert.equal(login.response.status, 200, JSON.stringify(login.data));
  return { cookie: cookiePair(login.cookies[0]), csrf: login.data.csrf, pharmacyId: login.data.pharmacyId };
}

test('the consultation module mounts beside /collecte/ with strict headers', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());
  const page = await call(fixture.base, '/consultation/', { origin: null });
  assert.equal(page.response.status, 200);
  assert.match(page.response.headers.get('content-type'), /text\/html/);
  assert.equal(page.response.headers.get('cache-control'), 'no-store');
  assert.equal(page.response.headers.get('referrer-policy'), 'no-referrer');
  assert.match(page.response.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(String(page.data), /\/consultation\/assets\/patient\.js/);

  const redirect = await fetch(`${fixture.base}/consultation`, { redirect: 'manual' });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), '/consultation/');

  const status = await call(fixture.base, '/consultation/api/status');
  assert.equal(status.response.status, 200);
  assert.equal(status.data.assistant, 'unconfigured');
  assert.equal(status.data.mail, 'unavailable');
  assert.equal(status.data.clinicalReady, false);

  // The collecte surface is unchanged and still answers its own status.
  const collecte = await call(fixture.base, '/collecte/api/status');
  assert.equal(collecte.response.status, 200);
  assert.equal(collecte.data.mode, 'synthetic-test');
  assert.equal(Object.hasOwn(collecte.data, 'assistant'), false);
});

test('patient registration, session, CSRF, logout and login errors are typed and bounded', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());
  const registered = await call(fixture.base, '/consultation/api/accounts/register', {
    method: 'POST', body: { email: ' FICTIF@Example.Test ', password: PASSWORD, locale: 'fr' },
  });
  assert.equal(registered.response.status, 200);
  const setCookie = registered.cookies[0];
  assert.match(setCookie, /^consultation_patient=/);
  assert.match(setCookie, /Path=\/consultation/);
  assert.match(setCookie, /HttpOnly/);
  assert.equal(registered.data.account.email, 'fictif@example.test');

  const cookie = cookiePair(setCookie);
  const session = await call(fixture.base, '/consultation/api/session', { cookie });
  assert.equal(session.response.status, 200);
  assert.equal(session.data.account.email, 'fictif@example.test');

  const saveWithoutCsrf = await call(fixture.base, '/consultation/api/consultations', { method: 'POST', cookie, body: { locale: 'fr' } });
  assert.equal(saveWithoutCsrf.response.status, 403);
  assert.equal(saveWithoutCsrf.data.code, 'csrf-refused');

  const duplicate = await call(fixture.base, '/consultation/api/accounts/register', {
    method: 'POST', body: { email: 'fictif@example.test', password: PASSWORD, locale: 'fr' },
  });
  assert.equal(duplicate.response.status, 409);
  assert.equal(duplicate.data.code, 'account-exists');

  const wrong = await call(fixture.base, '/consultation/api/accounts/login', {
    method: 'POST', body: { email: 'fictif@example.test', password: 'wrong-password' },
  });
  assert.equal(wrong.response.status, 401);
  assert.equal(wrong.data.code, 'invalid-credentials');

  const badOrigin = await call(fixture.base, '/consultation/api/accounts/login', {
    method: 'POST', origin: 'https://evil.example', body: { email: 'fictif@example.test', password: PASSWORD },
  });
  assert.equal(badOrigin.response.status, 403);

  const logout = await call(fixture.base, '/consultation/api/accounts/logout', {
    method: 'POST', cookie, csrf: registered.data.csrf, body: {},
  });
  assert.equal(logout.response.status, 200);
  const after = await call(fixture.base, '/consultation/api/session', { cookie });
  assert.equal(after.response.status, 401);
});

test('forgot-password refuses without a mailer and the reset path consumes a directly issued token', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());
  const account = await patientSession(fixture.base);
  const forgot = await call(fixture.base, '/consultation/api/accounts/forgot', {
    method: 'POST', body: { email: 'fictif@example.test' },
  });
  assert.equal(forgot.response.status, 409);
  assert.equal(forgot.data.code, 'mail-unavailable');
  assert.equal(JSON.stringify(forgot.data).includes('token'), false);
  assert.equal(fixture.store.db.prepare('SELECT COUNT(*) AS n FROM patient_reset_tokens').get().n, 0);

  const session = fixture.service.sessionFromToken(account.cookie.split('=')[1].split('.')[0]);
  const issued = fixture.service.issueResetToken({ accountId: session.account.id });
  assert.equal(issued.ok, true);
  const reset = await call(fixture.base, '/consultation/api/accounts/reset', {
    method: 'POST', body: { token: issued.token, password: 'another-pass-123' },
  });
  assert.equal(reset.response.status, 200);
  const reused = await call(fixture.base, '/consultation/api/accounts/reset', {
    method: 'POST', body: { token: issued.token, password: 'third-pass-1234' },
  });
  assert.equal(reused.response.status, 409);
  assert.equal(reused.data.code, 'reset-invalid');
  const login = await call(fixture.base, '/consultation/api/accounts/login', {
    method: 'POST', body: { email: 'fictif@example.test', password: 'another-pass-123' },
  });
  assert.equal(login.response.status, 200);
});

test('staff logout revokes the consultation staff session server-side', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());
  const staff = await staffSession(fixture.base);
  const before = await call(fixture.base, '/consultation/api/staff/queue', { cookie: staff.cookie });
  assert.equal(before.response.status, 200);
  const logout = await call(fixture.base, '/consultation/api/staff/logout', {
    method: 'POST', cookie: staff.cookie, csrf: staff.csrf, body: {},
  });
  assert.equal(logout.response.status, 200);
  const reused = await call(fixture.base, '/consultation/api/staff/queue', { cookie: staff.cookie });
  assert.equal(reused.response.status, 401);
  const session = await call(fixture.base, '/consultation/api/staff/session', { cookie: staff.cookie });
  assert.equal(session.response.status, 401);
});

test('the patient flow creates, saves, submits and lists only its own consultations', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());
  const patient = await patientSession(fixture.base);
  const created = await call(fixture.base, '/consultation/api/consultations', {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { locale: 'fr' },
  });
  assert.equal(created.response.status, 200, JSON.stringify(created.data));
  const id = created.data.consultation.id;

  const saved = await call(fixture.base, `/consultation/api/consultations/${id}/save`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf,
    body: { revision: 0, publicAnswers: PUBLIC, privateAnswers: PRIVATE, operationId: 'op-http-1' },
  });
  assert.equal(saved.response.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.revision, 1);

  const pharmacies = await call(fixture.base, '/consultation/api/pharmacies', { cookie: patient.cookie });
  assert.equal(pharmacies.response.status, 200);
  assert.equal(pharmacies.data.pharmacies.length, 3);
  assert.equal(pharmacies.data.pharmacies.every((entry) => entry.id.startsWith('pharmacie-')), true);

  const submitted = await call(fixture.base, `/consultation/api/consultations/${id}/submit`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf,
    body: { revision: 1, pharmacyId: PHARMACY, publicAnswers: PUBLIC, privateAnswers: PRIVATE, submissionId: SUBMISSION },
  });
  assert.equal(submitted.response.status, 200, JSON.stringify(submitted.data));
  const list = await call(fixture.base, '/consultation/api/consultations', { cookie: patient.cookie });
  assert.equal(list.data.consultations.length, 1);
  assert.equal(JSON.stringify(list.data).includes(PRIVATE.fullName), false);

  const other = await patientSession(fixture.base, 'other@example.test');
  const otherList = await call(fixture.base, '/consultation/api/consultations', { cookie: other.cookie });
  assert.deepEqual(otherList.data.consultations, []);
  const stolen = await call(fixture.base, `/consultation/api/consultations/${id}`, { cookie: other.cookie });
  assert.equal(stolen.response.status, 404);

  // Staff: notification, queue, case, completion gate and cross-pharmacy refusal.
  const staff = await staffSession(fixture.base);
  const count = await call(fixture.base, '/consultation/api/staff/notifications/count', { cookie: staff.cookie });
  assert.equal(count.data.count, 1);
  const notifications = await call(fixture.base, '/consultation/api/staff/notifications', { cookie: staff.cookie });
  assert.equal(JSON.stringify(notifications.data).includes(PRIVATE.fullName), false);

  const queue = await call(fixture.base, '/consultation/api/staff/queue?status=submitted', { cookie: staff.cookie });
  assert.equal(queue.data.consultations.length, 1);
  assert.equal(JSON.stringify(queue.data).includes(PRIVATE.fullName), false);
  assert.equal(JSON.stringify(queue.data).includes(PUBLIC.reason), false);

  const caseView = await call(fixture.base, `/consultation/api/staff/consultations/${id}`, { cookie: staff.cookie });
  assert.equal(caseView.response.status, 200);
  assert.equal(caseView.data.consultation.privateAnswers.fullName, PRIVATE.fullName);
  assert.equal(caseView.data.consultation.summary.unverified, true);

  const noNote = await call(fixture.base, `/consultation/api/staff/consultations/${id}/complete`, {
    method: 'POST', cookie: staff.cookie, csrf: staff.csrf, body: { note: '' },
  });
  assert.equal(noNote.response.status, 409);
  assert.equal(noNote.data.code, 'note-required');
  const completed = await call(fixture.base, `/consultation/api/staff/consultations/${id}/complete`, {
    method: 'POST', cookie: staff.cookie, csrf: staff.csrf, body: { note: 'Intervention fictive documentée.', followUp: true },
  });
  assert.equal(completed.response.status, 200, JSON.stringify(completed.data));

  const beta = await staffSession(fixture.base, 'betaOwner');
  const betaQueue = await call(fixture.base, '/consultation/api/staff/queue?status=completed', { cookie: beta.cookie });
  assert.deepEqual(betaQueue.data.consultations, []);
  const betaCase = await call(fixture.base, `/consultation/api/staff/consultations/${id}`, { cookie: beta.cookie });
  assert.equal(betaCase.response.status, 404);

  const patientOnStaff = await call(fixture.base, '/consultation/api/staff/queue', { cookie: patient.cookie });
  assert.equal(patientOnStaff.response.status, 401);
});

test('a provider turn echoing any private value is rejected before storage, summary and print', async (t) => {
  const sentinels = {
    fullName: 'SENTINELFULLNAME',
    dateOfBirth: '1985-04-12',
    ramq: 'SENTINELRAMQQX',
    sex: 'undisclosed',
    address: 'SENTINELADDRESS',
    phone: 'SENTINELPHONE1',
    phoneAlt: 'SENTINELPHONE2',
    insurer: 'SENTINELINSURER',
    weightKg: 71.5,
    heightCm: 168,
    allergies: 'SENTINELALLERGY',
    pregnant: 'not-applicable',
    breastfeeding: 'not-applicable',
    physician: 'SENTINELPHYSICIAN',
    emergencyContact: 'SENTINELCONTACT',
    limitations: 'SENTINELLIMITS',
  };
  let providerCalls = 0;
  const echo = {
    locale: 'fr',
    nextQuestion: `Bonjour ${sentinels.fullName}, depuis quand?`,
    complete: false,
    collected: { reason: 'poids 71.5 kg et taille 168', chronology: { onset: 'né le 1985-04-12' } },
    redFlags: [`dossier ${sentinels.ramq}`],
    missing: [],
    requestedHuman: false,
  };
  const fixture = await start({
    apiKey: 'k'.repeat(32),
    assistantTransport: async () => { providerCalls += 1; return JSON.stringify(echo); },
  });
  t.after(() => fixture.close());
  const patient = await patientSession(fixture.base);
  const created = await call(fixture.base, '/consultation/api/consultations', {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { locale: 'fr' },
  });
  const id = created.data.consultation.id;
  const saved = await call(fixture.base, `/consultation/api/consultations/${id}/save`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf,
    body: { revision: 0, publicAnswers: PUBLIC, privateAnswers: sentinels, operationId: 'op-sentinel-1' },
  });
  assert.equal(saved.response.status, 200, JSON.stringify(saved.data));
  await call(fixture.base, `/consultation/api/consultations/${id}/assistant/start`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: {},
  });
  const turn = await call(fixture.base, `/consultation/api/consultations/${id}/assistant/turn`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { message: 'Message fictif sans identifiant.' },
  });
  assert.equal(turn.response.status, 200, JSON.stringify(turn.data));
  assert.equal(providerCalls, 2, 'the invalid turn is retried once, then falls back to static');
  const assistantMessages = turn.data.messages.filter((entry) => entry.role === 'assistant');
  assert.equal(assistantMessages.at(-1).content.includes('SENTINEL'), false);
  assert.equal(assistantMessages.at(-1).content, 'Cette demande est-elle pour vous?');

  const variants = [];
  for (const value of Object.values(sentinels)) {
    variants.push(typeof value === 'number' ? String(value) : value);
  }
  variants.push('71.5', '71,5', '168');
  const row = fixture.store.db.prepare('SELECT public_answers, private_answers, summary, transcript_flags FROM consultations WHERE id = ?').get(id);
  assert.match(row.private_answers, /SENTINELFULLNAME/);
  const surfaces = [
    row.public_answers,
    row.summary ?? '',
    row.transcript_flags,
    JSON.stringify(fixture.store.listMessages(id)),
    JSON.stringify(fixture.store.listNotifications(PHARMACY)),
  ].join(' ');
  for (const value of variants) {
    assert.equal(surfaces.includes(value), false, `${value} leaked into ${surfaces.slice(0, 120)}`);
  }
  assert.deepEqual(JSON.parse(row.transcript_flags ?? '{"redFlags":[]}').redFlags, []);

  const submitted = await call(fixture.base, `/consultation/api/consultations/${id}/submit`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf,
    body: { revision: 1, pharmacyId: PHARMACY, publicAnswers: PUBLIC, privateAnswers: sentinels, submissionId: SUBMISSION },
  });
  assert.equal(submitted.response.status, 200, JSON.stringify(submitted.data));
  const after = fixture.store.db.prepare('SELECT summary FROM consultations WHERE id = ?').get(id);
  assert.deepEqual(JSON.parse(after.summary).redFlags, []);
  const print = await call(fixture.base, `/consultation/print/${id}`, { cookie: patient.cookie, origin: null });
  assert.equal(print.response.status, 200);
  for (const value of variants) {
    assert.equal(String(print.data).includes(value), false, `${value} leaked into the print document`);
  }
});

test('the print document carries the consultation layer only, never the private layer', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());
  const patient = await patientSession(fixture.base);
  const created = await call(fixture.base, '/consultation/api/consultations', {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { locale: 'fr' },
  });
  const id = created.data.consultation.id;
  await call(fixture.base, `/consultation/api/consultations/${id}/save`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf,
    body: { revision: 0, publicAnswers: PUBLIC, privateAnswers: PRIVATE, operationId: 'op-print-1' },
  });
  await call(fixture.base, `/consultation/api/consultations/${id}/submit`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf,
    body: { revision: 1, pharmacyId: PHARMACY, publicAnswers: PUBLIC, privateAnswers: PRIVATE, submissionId: SUBMISSION },
  });

  const own = await call(fixture.base, `/consultation/print/${id}`, { cookie: patient.cookie, origin: null });
  assert.equal(own.response.status, 200);
  assert.match(own.response.headers.get('content-type'), /text\/html/);
  assert.match(own.data, /Démangeaisons fictives depuis deux jours/);
  assert.match(own.data, /non vérifié par une personne/);
  assert.equal(own.data.includes(PRIVATE.fullName), false);
  assert.equal(own.data.includes(PRIVATE.phone), false);
  assert.equal(own.data.includes(PRIVATE.allergies), false);
  assert.equal(own.data.includes(PRIVATE.dateOfBirth), false);
  assert.match(own.data, /Les renseignements personnels ne figurent pas dans ce document/);

  const other = await patientSession(fixture.base, 'other@example.test');
  const denied = await call(fixture.base, `/consultation/print/${id}`, { cookie: other.cookie, origin: null });
  assert.equal(denied.response.status, 404);

  const staff = await staffSession(fixture.base);
  const staffPrint = await call(fixture.base, `/consultation/print/${id}`, { cookie: staff.cookie, origin: null });
  assert.equal(staffPrint.response.status, 200);
  assert.equal(staffPrint.data.includes(PRIVATE.fullName), false);
});

test('the print document carries patient-authored content only, never assistant prose or a red-flag code', async (t) => {
  const modelQuestion = 'Depuis quand exactement la démangeaison a-t-elle commencé?';
  const modelProse = 'MODELPROSE une démangeaison au bras est décrite.';
  let providerCalls = 0;
  const echo = {
    locale: 'fr', nextQuestion: modelQuestion, complete: false,
    collected: { reason: modelProse },
    redFlags: [], missing: [], requestedHuman: false,
  };
  const fixture = await start({
    assistantTransport: async () => { providerCalls += 1; return JSON.stringify(echo); },
  });
  t.after(() => fixture.close());
  const patient = await patientSession(fixture.base);
  const created = await call(fixture.base, '/consultation/api/consultations', {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { locale: 'fr' },
  });
  const id = created.data.consultation.id;
  await call(fixture.base, `/consultation/api/consultations/${id}/save`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf,
    body: { revision: 0, publicAnswers: PUBLIC, privateAnswers: PRIVATE, operationId: 'op-print-prose' },
  });
  await call(fixture.base, `/consultation/api/consultations/${id}/assistant/start`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: {},
  });
  const turn = await call(fixture.base, `/consultation/api/consultations/${id}/assistant/turn`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { message: 'Message fictif sans identifiant.' },
  });
  assert.equal(turn.response.status, 200, JSON.stringify(turn.data));
  assert.equal(providerCalls, 1, 'a valid turn is accepted on the first attempt');
  // The model question is stored in the transcript (that is the conversation), the code in the flags.
  assert.ok(turn.data.messages.some((entry) => entry.content === modelQuestion));
  const row = fixture.store.db.prepare('SELECT transcript_flags FROM consultations WHERE id = ?').get(id);
  assert.deepEqual(JSON.parse(row.transcript_flags ?? '{"redFlags":[]}').redFlags, []);

  await call(fixture.base, `/consultation/api/consultations/${id}/submit`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf,
    body: { revision: 1, pharmacyId: PHARMACY, publicAnswers: PUBLIC, privateAnswers: PRIVATE, submissionId: SUBMISSION },
  });
  const stored = fixture.store.db.prepare('SELECT summary FROM consultations WHERE id = ?').get(id);
  assert.deepEqual(JSON.parse(stored.summary).redFlags, []);

  const print = await call(fixture.base, `/consultation/print/${id}`, { cookie: patient.cookie, origin: null });
  assert.equal(print.response.status, 200);
  const html = String(print.data);
  assert.equal(html.includes(modelQuestion), false, 'assistant question leaked into the print');
  assert.equal(html.includes(modelProse), false, 'assistant collected prose leaked into the print');
  assert.equal(html.includes('chest-pain'), false, 'the raw code is not printed');
  assert.match(html, /Démangeaisons fictives depuis deux jours/, 'patient-authored answers stay');
  assert.match(html, /non vérifié par une personne/);
  assert.equal(html.includes(PRIVATE.fullName), false);
  assert.equal(html.includes(PRIVATE.allergies), false);

  // The authenticated pharmacist dashboard keeps the full case and the stored codes.
  const staff = await staffSession(fixture.base);
  const staffCase = await call(fixture.base, `/consultation/api/staff/consultations/${id}`, { cookie: staff.cookie });
  assert.equal(staffCase.response.status, 200);
  assert.deepEqual(staffCase.data.consultation.summary.redFlags, []);
  assert.deepEqual(
    staffCase.data.messages.filter((entry) => entry.content === modelQuestion).length, 1,
  );
  // Notifications carry no model text either.
  const notifications = JSON.stringify(fixture.store.listNotifications(PHARMACY));
  assert.equal(notifications.includes(modelProse), false);
});

test('the assistant endpoint falls back to the static opening question without a provider', async (t) => {
  const fixture = await start();
  t.after(() => fixture.close());
  const patient = await patientSession(fixture.base);
  const created = await call(fixture.base, '/consultation/api/consultations', {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { locale: 'fr' },
  });
  const id = created.data.consultation.id;
  const started = await call(fixture.base, `/consultation/api/consultations/${id}/assistant/start`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: {},
  });
  assert.equal(started.response.status, 200, JSON.stringify(started.data));
  assert.equal(started.data.messages[0].content, openingQuestion('fr'));
  assert.equal(started.data.assistant.assistant, 'unconfigured');

  const turn = await call(fixture.base, `/consultation/api/consultations/${id}/assistant/turn`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { message: 'Démangeaisons au bras.' },
  });
  assert.equal(turn.response.status, 200, JSON.stringify(turn.data));
  assert.equal(turn.data.messages.at(-1).role, 'assistant');
  assert.equal(turn.data.nextQuestion, turn.data.messages.at(-1).content);
  assert.equal(JSON.stringify(turn.data).includes(PRIVATE.fullName), false);
});

test('a red flag ends the interview with the fixed catalog message and no further provider call', async (t) => {
  const modelQuestion = 'Question du modèle qui ne doit jamais être affichée?';
  let providerCalls = 0;
  const echo = {
    locale: 'fr', nextQuestion: modelQuestion, complete: false, collected: {},
    redFlags: ['chest-pain'], missing: [], requestedHuman: false,
  };
  const fixture = await start({
    assistantTransport: async () => { providerCalls += 1; return JSON.stringify(echo); },
  });
  t.after(() => fixture.close());
  const patient = await patientSession(fixture.base);
  const created = await call(fixture.base, '/consultation/api/consultations', {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { locale: 'fr' },
  });
  const id = created.data.consultation.id;
  await call(fixture.base, `/consultation/api/consultations/${id}/save`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf,
    body: { revision: 0, publicAnswers: PUBLIC, privateAnswers: PRIVATE, operationId: 'op-emergency-fr' },
  });
  await call(fixture.base, `/consultation/api/consultations/${id}/assistant/start`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: {},
  });
  const turn = await call(fixture.base, `/consultation/api/consultations/${id}/assistant/turn`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { message: 'Douleur forte dans la poitrine.' },
  });
  assert.equal(turn.response.status, 200, JSON.stringify(turn.data));
  assert.equal(turn.data.complete, true);
  assert.deepEqual(turn.data.redFlags, ['chest-pain']);
  assert.equal(turn.data.nextQuestion, CATALOG.fr.draft.redFlag);
  const assistantMessages = turn.data.messages.filter((entry) => entry.role === 'assistant');
  assert.equal(assistantMessages.at(-1).content, CATALOG.fr.draft.redFlag);
  assert.equal(turn.data.messages.some((entry) => entry.content === modelQuestion), false);
  assert.equal(providerCalls, 1);
  assert.deepEqual(JSON.parse(fixture.store.db.prepare('SELECT transcript_flags FROM consultations WHERE id = ?').get(id).transcript_flags).redFlags, ['chest-pain']);

  const before = turn.data.messages.length;
  const followUp = await call(fixture.base, `/consultation/api/consultations/${id}/assistant/turn`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { message: 'Autre message fictif.' },
  });
  assert.equal(followUp.response.status, 200, JSON.stringify(followUp.data));
  assert.equal(followUp.data.complete, true);
  assert.deepEqual(followUp.data.redFlags, ['chest-pain']);
  assert.equal(followUp.data.nextQuestion, CATALOG.fr.draft.redFlag);
  assert.equal(providerCalls, 1, 'a stored red flag stops the provider entirely');
  assert.equal(followUp.data.messages.length, before, 'a follow-up after a red flag stores nothing new');
  assert.equal(followUp.data.messages.some((entry) => entry.content === 'Autre message fictif.'), false);

  // The patient's own view reopens in the closed state.
  const view = await call(fixture.base, `/consultation/api/consultations/${id}`, { cookie: patient.cookie });
  assert.deepEqual(view.data.consultation.redFlags, ['chest-pain']);

  await call(fixture.base, `/consultation/api/consultations/${id}/submit`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf,
    body: { revision: 1, pharmacyId: PHARMACY, publicAnswers: PUBLIC, privateAnswers: PRIVATE, submissionId: SUBMISSION },
  });
  const stored = fixture.store.db.prepare('SELECT summary FROM consultations WHERE id = ?').get(id);
  assert.deepEqual(JSON.parse(stored.summary).redFlags, ['chest-pain']);
  const print = await call(fixture.base, `/consultation/print/${id}`, { cookie: patient.cookie, origin: null });
  assert.equal(print.response.status, 200);
  assert.match(print.data, /Douleur thoracique/);
  assert.equal(String(print.data).includes(modelQuestion), false);
  assert.equal(String(print.data).includes(CATALOG.fr.draft.redFlag), false, 'the emergency message is not print content');
});

test('the fixed emergency message is localized in a non-Latin locale', async (t) => {
  const echo = {
    locale: 'zh-Hans', nextQuestion: '模型问题？', complete: false, collected: {},
    redFlags: ['chest-pain'], missing: [], requestedHuman: false,
  };
  const fixture = await start({ assistantTransport: async () => JSON.stringify(echo) });
  t.after(() => fixture.close());
  const patient = await patientSession(fixture.base, 'zh-emergency@example.test');
  const created = await call(fixture.base, '/consultation/api/consultations', {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { locale: 'zh-Hans' },
  });
  const id = created.data.consultation.id;
  await call(fixture.base, `/consultation/api/consultations/${id}/assistant/start`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: {},
  });
  const turn = await call(fixture.base, `/consultation/api/consultations/${id}/assistant/turn`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { message: '胸痛很严重。' },
  });
  assert.equal(turn.response.status, 200, JSON.stringify(turn.data));
  assert.equal(turn.data.complete, true);
  assert.deepEqual(turn.data.redFlags, ['chest-pain']);
  const last = turn.data.messages.filter((entry) => entry.role === 'assistant').at(-1);
  assert.equal(last.content, CATALOG['zh-Hans'].draft.redFlag);
  assert.match(last.content, /[\u4e00-\u9fff]/);
  assert.equal(turn.data.messages.some((entry) => entry.content === '模型问题？'), false);
});

test('the patient view exposes completion and turns outside the interview are refused', async (t) => {
  const echo = {
    locale: 'fr', nextQuestion: 'Question ignorée?', complete: true, collected: {},
    redFlags: [], missing: [], requestedHuman: false,
  };
  const fixture = await start({ assistantTransport: async () => JSON.stringify(echo) });
  t.after(() => fixture.close());
  const patient = await patientSession(fixture.base, 'completed-view@example.test');
  const created = await call(fixture.base, '/consultation/api/consultations', {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { locale: 'fr' },
  });
  const id = created.data.consultation.id;
  await call(fixture.base, `/consultation/api/consultations/${id}/save`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf,
    body: { revision: 0, publicAnswers: PUBLIC, privateAnswers: PRIVATE, operationId: 'op-complete-view' },
  });
  await call(fixture.base, `/consultation/api/consultations/${id}/assistant/start`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: {},
  });
  await call(fixture.base, `/consultation/api/consultations/${id}/assistant/turn`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { message: 'Message fictif.' },
  });
  const view = await call(fixture.base, `/consultation/api/consultations/${id}`, { cookie: patient.cookie });
  assert.equal(view.data.consultation.complete, true);
  assert.equal(view.data.consultation.requestedHuman, false);
  assert.deepEqual(view.data.consultation.redFlags, []);

  await call(fixture.base, `/consultation/api/consultations/${id}/submit`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf,
    body: { revision: 1, pharmacyId: PHARMACY, publicAnswers: PUBLIC, privateAnswers: PRIVATE, submissionId: SUBMISSION },
  });
  const before = fixture.store.listMessages(id).length;
  for (const status of ['submitted', 'completed', 'cancelled']) {
    fixture.store.db.prepare('UPDATE consultations SET status = ? WHERE id = ?').run(status, id);
    const refused = await call(fixture.base, `/consultation/api/consultations/${id}/assistant/turn`, {
      method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { message: 'Message hors entrevue.' },
    });
    assert.equal(refused.response.status, 409, status);
    assert.equal(refused.data.code, 'already-submitted', status);
    assert.equal(fixture.store.listMessages(id).length, before, `${status} gained a message`);
  }
});

test('overlapping assistant turns return 409 and call the provider once', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let started;
  const startedPromise = new Promise((resolve) => { started = resolve; });
  let providerCalls = 0;
  const fixture = await start({
    assistantTransport: async () => {
      providerCalls += 1;
      started();
      await gate;
      return JSON.stringify({
        locale: 'fr', nextQuestion: 'Question fictive?', complete: false,
        collected: {}, redFlags: [], missing: [], requestedHuman: false,
      });
    },
  });
  t.after(() => fixture.close());
  const patient = await patientSession(fixture.base, 'overlap@example.test');
  const created = await call(fixture.base, '/consultation/api/consultations', {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { locale: 'fr' },
  });
  const id = created.data.consultation.id;
  await call(fixture.base, `/consultation/api/consultations/${id}/assistant/start`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: {},
  });
  const first = call(fixture.base, `/consultation/api/consultations/${id}/assistant/turn`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { message: 'Premier message fictif.' },
  });
  await startedPromise;
  const second = await call(fixture.base, `/consultation/api/consultations/${id}/assistant/turn`, {
    method: 'POST', cookie: patient.cookie, csrf: patient.csrf, body: { message: 'Deuxième message fictif.' },
  });
  assert.equal(second.response.status, 409);
  assert.equal(second.data.code, 'turn-in-progress');
  release();
  const firstResult = await first;
  assert.equal(firstResult.response.status, 200, JSON.stringify(firstResult.data));
  assert.equal(providerCalls, 1);
  assert.equal(
    fixture.store.listMessages(id).filter((entry) => entry.role === 'assistant').length, 2,
    'opening + one reply',
  );
});

test('body limits, wrong content types, method guards and the native fallback behave like collecte', async (t) => {
  const fixture = await start({ loginLimit: 3 });
  t.after(() => fixture.close());
  const wrongType = await call(fixture.base, '/consultation/api/accounts/login', {
    method: 'POST', body: 'email=x', raw: true, headers: { 'content-type': 'text/plain' },
  });
  assert.equal(wrongType.response.status, 415);
  const malformed = await call(fixture.base, '/consultation/api/accounts/login', {
    method: 'POST', body: '{bad json', raw: true, headers: { 'content-type': 'application/json' },
  });
  assert.equal(malformed.response.status, 400);
  const tooBig = await call(fixture.base, '/consultation/api/accounts/login', {
    method: 'POST', raw: true, body: JSON.stringify({ email: 'x@example.test', password: 'y'.repeat(70 * 1024) }),
    headers: { 'content-type': 'application/json' },
  });
  assert.equal(tooBig.response.status, 413);
  const putWrite = await call(fixture.base, '/consultation/api/accounts/logout', { method: 'PUT', body: {} });
  assert.equal(putWrite.response.status, 405);
  const getWrite = await call(fixture.base, '/consultation/api/accounts/logout');
  assert.equal(getWrite.response.status, 404);

  const nativeGet = await call(fixture.base, '/consultation/native-refusal', { origin: null });
  assert.equal(nativeGet.response.status, 405);
  const nativePost = await call(fixture.base, '/consultation/native-refusal', {
    method: 'POST', body: 'email=a&password=b', raw: true, headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });
  assert.equal(nativePost.response.status, 200);
  assert.match(nativePost.data, /JavaScript/);
  assert.equal(String(nativePost.data).includes('email='), false);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await call(fixture.base, '/consultation/api/accounts/login', {
      method: 'POST', body: { email: 'nobody@example.test', password: 'wrong-password' },
    });
  }
  const limited = await call(fixture.base, '/consultation/api/accounts/login', {
    method: 'POST', body: { email: 'nobody@example.test', password: 'wrong-password' },
  });
  assert.equal(limited.response.status, 429);
  assert.equal(limited.data.code, 'rate-limited');
});
