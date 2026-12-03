// Slice 1 usability contract: the counter QR is one click, the central registration link is canonical
// on a pharmacy-local origin, the staff boot payload is fr/en only, the review role comes from the
// current local authority, and static assets are versioned/cacheable while pages and API stay no-store.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { once } from 'node:events';
import { randomBytes, scryptSync } from 'node:crypto';
import express from 'express';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { mountConsultation } from '../clinical/consultation/http.mjs';
import { createStaffAuth } from '../clinical/consultation/staff-auth.mjs';
import { verifyImportedPassword } from '../clinical/consultation/staff-accounts.mjs';
import { LOCALES } from '../clinical/consultation/schema.mjs';

const ORIGIN = 'https://demo.aipharmagent.com';
const RELAY = 'https://aipharmagent.com';
const PHARMACY = 'pharmacie-demo-synthetique';
const PASSWORD = 'synthetic-staff-pass-s1';
const site = (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

// The imported bootstrap hash format: scrypt over the raw 16-byte salt, N=32768, 32-byte key.
function imported(password) {
  const salt = randomBytes(16).toString('hex');
  const digest = scryptSync(password, Buffer.from(salt, 'hex'), 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
    .toString('hex');
  return { verify: (candidate) => verifyImportedPassword(candidate, salt, digest), verifyPassword: password };
}

async function start() {
  const sessionKey = randomBytes(32);
  const store = new ConsultationStore(':memory:');
  const service = createConsultationService({ store });
  store.ensurePharmacy(PHARMACY, 'Pharmacie de démonstration synthétique (fictive)');
  const staffAccounts = {
    // Imported bootstrap mapping: a credential but no clinical role.
    'demo.pharmacien': { pharmacyId: PHARMACY, pharmacyName: 'Pharmacie synthétique', ...imported(PASSWORD) },
    'demo.tech': { pharmacyId: PHARMACY, pharmacyName: 'Pharmacie synthétique', ...imported(PASSWORD) },
  };
  const staffAuth = createStaffAuth({ store, accounts: staffAccounts });
  // The pharmacist role is a local appointment, so it exists only in the credential table and the
  // imported password stays authoritative.
  store.setStaffPassword({ pharmacyId: PHARMACY, username: 'demo.pharmacien', passwordHash: null, role: 'pharmacist' });
  const app = express();
  mountConsultation(app, {
    store, service, staffAccounts, staffAuth, sessionKey, origin: ORIGIN, relayOrigin: RELAY,
    secureCookies: false,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    store, server, base: `http://127.0.0.1:${server.address().port}`,
    async close() { server.close(); store.close(); },
  };
}

function cookiePair(setCookie) {
  return setCookie.split(';')[0];
}

async function call(base, path, { method = 'GET', body, cookie, csrf, headers = {}, raw = false } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body === undefined || raw ? {} : { 'content-type': 'application/json' }),
      origin: ORIGIN,
      ...(cookie ? { cookie } : {}),
      ...(csrf ? { 'x-consultation-csrf': csrf } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  const type = response.headers.get('content-type') || '';
  const data = type.includes('application/json')
    ? await response.json().catch(() => null)
    : await response.text();
  return { response, data };
}

async function login(base, username) {
  const result = await call(base, '/consultation/api/staff/login', { method: 'POST', body: { username, password: PASSWORD } });
  assert.equal(result.response.status, 200, JSON.stringify(result.data));
  return {
    cookie: cookiePair(result.response.headers.getSetCookie()[0]),
    csrf: result.data.csrf,
    role: result.data.role,
    pharmacyId: result.data.pharmacyId,
  };
}

const NEW_RX = {
  reason: 'Renouvellement fictif d’un médicament synthétique.',
  medication: 'Médicament fictif 10 mg',
  newPatient: 'no', pregnancy: 'not-applicable', breastfeeding: 'not-applicable',
  smoking: 'none', allergies: 'no', brandOnly: 'no', insuranceChange: 'no',
  otherPharmacy: 'no', medsChanged: 'no', symptoms: 'no', otc: 'no', adherence: 'regular',
};

test('the central staff discovery page is a clean Québec-French document with real pharmacy cards', () => {
  const html = site('site/equipe.html');
  assert.match(html, /<html lang="fr-CA">/);
  assert.match(html, /href="\/intake\.css\?v=[\w-]+"/);
  assert.doesNotMatch(html, /class="shell"/, 'no two-column dashboard grid on a discovery page');
  assert.doesNotMatch(html, /Accueil \/ Home|Home \/ Accueil/, 'no bilingual duplicated labels');
  assert.doesNotMatch(html, /<main[^>]*>[\s\S]*<header/, 'the top bar is outside main, so it cannot overlap');
  assert.match(html, /<header class="top">[\s\S]*class="brand-mark"[^>]*>\+<\/span> PharmaSoins[\s\S]*Pharmacie · Québec/);
  assert.match(html, /<nav class="lang"[^>]*>[\s\S]*Patient[\s\S]*Pharmacien[\s\S]*Accueil/);
  assert.match(html, /class="pharmacy-cards" id="staff-origins"/, 'cards, not a bare link list');
  assert.match(html, /id="staff-retry"/);
  assert.match(html, /class="button secondary" id="register-link" href="\/inscription"/);
  assert.match(html, /src="\/staff-discovery\.js\?v=[\w-]+"/);

  const script = site('site/staff-discovery.js');
  assert.match(script, /AbortSignal\.timeout\(TIMEOUT_MS\)/, 'bounded fetch');
  assert.match(script, /Annuaire injoignable[^']*réessayez/i, 'clean retry message');
  assert.doesNotMatch(script, /Accueil \/ Home/);
  assert.match(script, /Aucun lien de connexion affiché sur cette page/);
  assert.match(script, /Aucune pharmacie ne propose de lien de connexion pour le moment/);
  assert.match(html, /Le technicien peut ajouter une précision; le pharmacien confirme et indique la prochaine action/);
  assert.match(html, /Inscrire ma pharmacie/);
  assert.match(html, /L’inscription en ligne n’est pas disponible/);
  assert.doesNotMatch(html, /Demander l’inscription au nom de ma pharmacie/);
  assert.doesNotMatch(html, /d’essai|fictif|démonstration|synthétique|Inscriptions fermées/i);
  assert.match(html, /href="\/professionnel\.html">Retour à l’espace pharmacie<\/a>/);
  assert.doesNotMatch(html, /Mot de passe oublié/);
  // Each card carries a real primary action, never a tiny underlined URL.
  assert.match(script, /link\.className = 'button primary'|action\.className = 'button primary'/);
  assert.match(script, /Ouvrir l’espace pharmacien →/);
  assert.match(script, /origin-badge/);
});

test('the staff login card states its French labels before any script runs, with a real password toggle', () => {
  const html = site('clinical/public/consultation/staff.html');
  assert.match(html, /<html lang="fr-CA">/);
  assert.match(html, /id="login-title"[^>]*>Connexion du personnel</);
  assert.match(html, /id="username-label">Nom d’utilisateur</);
  assert.match(html, /id="password-label">Mot de passe</);
  assert.match(html, /id="login-submit">Se connecter</);
  assert.match(html, /id="reset-toggle">Mot de passe oublié\?</);
  assert.match(html, /id="password-toggle"[^>]*aria-controls="password"[^>]*aria-pressed="false"[^>]*>Afficher</);
  // The schedule-first dashboard: three views, counter/phone actions, month calendar and dossier.
  assert.match(html, /id="nav-horaire"[^>]*aria-pressed="true"[^>]*>Horaire</);
  assert.match(html, /id="nav-patients"[^>]*>Patients</);
  assert.match(html, /id="nav-historique"[^>]*>Historique</);
  assert.match(html, /id="counter-open">Consultation comptoir</);
  assert.match(html, /id="phone-open">Téléphone</);
  assert.match(html, /id="assisted-open">Mode assisté</);
  assert.match(html, /id="quick-panel"/);
  assert.match(html, /id="workflow-progress-panel"/);
  assert.match(html, /id="theme-toggle"/);
  assert.match(html, /id="month-grid"/);
  assert.match(html, /id="dossier-view"/);
  assert.match(html, /id="patient-rail"|class="patient-rail"/);
  assert.match(html, /id="vitals-panel"/);
  assert.match(html, /id="lab-panels"/);
  assert.match(html, /id="calc-clcr"/);
  assert.match(html, /id="calc-frs"/);
  assert.match(html, /id="preview-copy-ai"/);
  assert.match(html, /id="consent-retention-label"/);
  assert.doesNotMatch(html, /Nouvelle ordonnance/, 'the new-Rx workflow leaves the primary navigation');
  assert.match(html, /src="\/consultation\/assets\/staff\.js\?v=[\w-]+"/);
  assert.match(html, /href="\/consultation\/assets\/consultation\.css\?v=[\w-]+"/);

  const js = site('clinical/public/consultation/staff.js');
  assert.match(js, /from '\/consultation\/staff-i18n\.js\?v=[\w-]+'/);
  assert.match(js, /DEFINITION\.relay\?\.origin \|\| location\.origin/);
  assert.match(js, /register\.href = `\$\{CENTRAL\}\/inscription`/);
  assert.match(js, /\$\{CENTRAL\}\/formulaire#t=/, 'tracking links point at the central directory');
  assert.match(js, /let queueSearchTimer = null;/);
  assert.match(js, /clearTimeout\(queueSearchTimer\)/);
  assert.doesNotMatch(js, /queueSearch\._timer/);
  assert.match(js, /AbortSignal\.timeout\(20_000\)/);
  assert.match(js, /function openConsultationModal\(mode\)/);
  assert.match(js, /copyPreview\(true\)/, 'the deidentified copy is a separate action');
  assert.match(js, /function setView\(next\)/);

  const http = site('clinical/consultation/http.mjs');
  assert.match(http, /role: resolveStaff\(session\.uid\)\?\.role \?\? null/);
  assert.doesNotMatch(http, /role: staffAccounts\[session\.uid\]\?\.role/);
});

test('the staff boot catalog is fr/en only and much smaller than the eight-locale bundle', async () => {
  const context = await start();
  try {
    const staff = await call(context.base, '/consultation/staff-i18n.js');
    assert.equal(staff.response.status, 200);
    assert.match(staff.response.headers.get('content-type'), /javascript/);
    assert.match(staff.response.headers.get('cache-control'), /max-age=3600/);
    assert.match(staff.data, /export const LOCALES = \["fr","en"\];/);
    assert.equal(/"(?:vi|es|el|it|zh-Hans|zh-Hant)"/.test(staff.data), false);

    const full = await call(context.base, '/consultation/i18n.js');
    assert.equal(full.response.status, 200);
    for (const locale of LOCALES) assert.ok(full.data.includes(`"${locale}"`), locale);
    assert.equal(full.response.headers.get('cache-control'), 'no-store', 'the shared patient catalog stays uncached');

    const staffBytes = Buffer.byteLength(staff.data);
    const fullBytes = Buffer.byteLength(full.data);
    // Wave 3 adds required clinical-safety labels (age ambiguity, unvalidated Framingham model,
    // explicit acknowledgement, staff-assisted submission, structured AI copy). The bound stays a
    // small constant so the module can never creep back toward the eight-locale patient catalog.
    assert.ok(staffBytes < 64 * 1024, `staff boot catalog is ${staffBytes} bytes`);
    assert.ok(fullBytes > 150 * 1024, `full catalog is ${fullBytes} bytes`);
    assert.ok(staffBytes * 2 < fullBytes, `measured drop ${fullBytes} → ${staffBytes}`);
  } finally {
    await context.close();
  }
});

test('definition states the central origin; assets are bounded-cache, pages and API stay no-store', async () => {
  const context = await start();
  try {
    const definition = await call(context.base, '/consultation/definition.js');
    assert.equal(definition.response.status, 200);
    assert.equal(definition.response.headers.get('cache-control'), 'no-store');
    assert.match(definition.data, new RegExp(`relay":\\{"origin":"${RELAY.replaceAll('.', '\\.')}"`));

    const page = await call(context.base, '/consultation/equipe');
    assert.equal(page.response.status, 200);
    assert.equal(page.response.headers.get('cache-control'), 'no-store');

    const asset = await call(context.base, '/consultation/assets/staff.js?v=test');
    assert.equal(asset.response.status, 200);
    assert.equal(asset.response.headers.get('cache-control'), 'public, max-age=3600');

    const api = await call(context.base, '/consultation/api/status');
    assert.equal(api.response.headers.get('cache-control'), 'no-store');
  } finally {
    await context.close();
  }
});

test('one-click counter QR: create, issue, redeem form-only, submit, then pharmacist attestation', async () => {  const context = await start();
  try {
    const staff = await login(context.base, 'demo.pharmacien');
    assert.equal(staff.role, 'pharmacist');

    // The prominent toolbar action is exactly these two calls; nothing else is required first.
    const created = await call(context.base, '/consultation/api/staff/cases', {
      method: 'POST', cookie: staff.cookie, csrf: staff.csrf, body: { locale: 'fr' },
    });
    assert.equal(created.response.status, 200, JSON.stringify(created.data));
    const caseId = created.data.consultation.id;

    const invitation = await call(context.base, `/consultation/api/staff/consultations/${caseId}/invitations`, {
      method: 'POST', cookie: staff.cookie, csrf: staff.csrf, body: {},
    });
    assert.equal(invitation.response.status, 200, JSON.stringify(invitation.data));
    assert.match(invitation.data.url, new RegExp(`^${ORIGIN.replaceAll('.', '\\.')}/consultation/invitation#`));
    assert.match(invitation.data.qrSvg, /^data:image\/svg\+xml;base64,/);
    assert.ok(invitation.data.expiresAt);

    // A scanned phone: no staff cookie, only the capability in the fragment.
    const token = invitation.data.url.split('#')[1];
    const redeemed = await call(context.base, '/consultation/api/invitations/redeem', { method: 'POST', body: { token } });
    assert.equal(redeemed.response.status, 200, JSON.stringify(redeemed.data));
    const phone = { cookie: cookiePair(redeemed.response.headers.getSetCookie()[0]), csrf: redeemed.data.csrf };
    const save = await call(context.base, '/consultation/api/invite/save', {
      method: 'POST', cookie: phone.cookie, csrf: phone.csrf,
      body: { revision: redeemed.data.consultation.revision, publicAnswers: NEW_RX, privateAnswers: {}, operationId: 's1-counter-qr-save' },
    });
    assert.equal(save.response.status, 200, JSON.stringify(save.data));
    const submitted = await call(context.base, '/consultation/api/invite/submit', {
      method: 'POST', cookie: phone.cookie, csrf: phone.csrf,
      body: { revision: save.data.revision, publicAnswers: NEW_RX, privateAnswers: {}, submissionId: 's1-counter-qr-submit' },
    });
    assert.equal(submitted.response.status, 200, JSON.stringify(submitted.data));

    // The submitted case reaches the pharmacist queue.
    const queue = await call(context.base, '/consultation/api/staff/queue?kind=new-rx', { cookie: staff.cookie });
    assert.equal(queue.response.status, 200);
    assert.ok(queue.data.consultations.some((entry) => entry.id === caseId), 'case is in the counter queue');

    // Attestation uses the current local role, not a role kept in the imported mapping only.
    const review = await call(context.base, `/consultation/api/staff/consultations/${caseId}/review`, {
      method: 'POST', cookie: staff.cookie, csrf: staff.csrf, body: {},
    });
    assert.equal(review.response.status, 200, JSON.stringify(review.data));
    assert.equal(review.data.review.role, 'pharmacist');

    // An imported account without the local appointment is still refused.
    const tech = await login(context.base, 'demo.tech');
    assert.equal(tech.role, null);
    const refused = await call(context.base, `/consultation/api/staff/consultations/${caseId}/review`, {
      method: 'POST', cookie: tech.cookie, csrf: tech.csrf, body: {},
    });
    assert.equal(refused.response.status, 403);
    assert.equal(refused.data.code, 'role-unverified');
  } finally {
    await context.close();
  }
});

const CONSULTATION = {
  reason: 'Démangeaisons fictives depuis deux jours.',
  forSelf: 'self',
  onset: 'Depuis deux jours',
  course: 'progressive',
  associated: 'Aucun autre symptôme rapporté.',
  tried: 'Crème fictive pendant un jour, effet partiel.',
};

test('a counter consultation QR form serves consultation cases and records the retention consent', async () => {
  const context = await start();
  try {
    const staff = await login(context.base, 'demo.pharmacien');
    const created = await call(context.base, '/consultation/api/staff/cases', {
      method: 'POST', cookie: staff.cookie, csrf: staff.csrf,
      body: { locale: 'fr', kind: 'consultation', channel: 'counter' },
    });
    assert.equal(created.response.status, 200, JSON.stringify(created.data));
    const caseId = created.data.consultation.id;
    assert.equal(created.data.consultation.kind, 'consultation');
    assert.equal(created.data.consultation.channel, 'counter');

    const invitation = await call(context.base, `/consultation/api/staff/consultations/${caseId}/invitations`, {
      method: 'POST', cookie: staff.cookie, csrf: staff.csrf, body: {},
    });
    assert.equal(invitation.response.status, 200, JSON.stringify(invitation.data));
    const token = invitation.data.url.split('#')[1];
    const redeemed = await call(context.base, '/consultation/api/invitations/redeem', { method: 'POST', body: { token } });
    assert.equal(redeemed.data.consultation.kind, 'consultation');
    const phone = { cookie: cookiePair(redeemed.response.headers.getSetCookie()[0]), csrf: redeemed.data.csrf };
    const save = await call(context.base, '/consultation/api/invite/save', {
      method: 'POST', cookie: phone.cookie, csrf: phone.csrf,
      body: {
        revision: 0, publicAnswers: CONSULTATION,
        privateAnswers: { fullName: 'Patient Fictif Comptoir', phone: '5145550101' },
        operationId: 'w2-consult-save-01',
      },
    });
    assert.equal(save.response.status, 200, JSON.stringify(save.data));
    const submitted = await call(context.base, '/consultation/api/invite/submit', {
      method: 'POST', cookie: phone.cookie, csrf: phone.csrf,
      body: {
        revision: save.data.revision, publicAnswers: CONSULTATION,
        privateAnswers: { fullName: 'Patient Fictif Comptoir', phone: '5145550101' },
        submissionId: 'w2-consult-submit-01',
        consentDetails: { collection: true, recordRetention: true, deidentifiedAiHelp: false },
      },
    });
    assert.equal(submitted.response.status, 200, JSON.stringify(submitted.data));

    const view = await call(context.base, `/consultation/api/staff/consultations/${caseId}`, { cookie: staff.cookie });
    assert.equal(view.response.status, 200);
    assert.equal(view.data.consultation.kind, 'consultation');
    assert.equal(view.data.consultation.consent.collection, true);
    assert.equal(view.data.consultation.consent.recordRetention, true);
    assert.equal(view.data.consultation.consent.deidentifiedAiHelp, false);
    assert.equal(typeof view.data.consultation.consent.consentedAt, 'string');
    assert.equal(Boolean(view.data.submittedAnswers), true, 'the patient submission is the review evidence');
    assert.equal(view.data.calculations.age, null, 'no date of birth means no invented age');

    // Technician assistance now works on a consultation case too, with the same provenance rules.
    const assisted = await call(context.base, `/consultation/api/staff/consultations/${caseId}/assist`, {
      method: 'POST', cookie: staff.cookie, csrf: staff.csrf,
      body: {
        revision: view.data.consultation.revision,
        publicAnswers: { ...CONSULTATION, tried: 'Crème fictive, deux jours' },
        privateAnswers: { fullName: 'Patient Fictif Comptoir', phone: '5145550101' },
        operationId: 'w2-consult-assist-1',
      },
    });
    assert.equal(assisted.response.status, 200, JSON.stringify(assisted.data));
    assert.equal(view.data.consultation.revision < assisted.data.revision, true);
    const afterAssist = await call(context.base, `/consultation/api/staff/consultations/${caseId}`, { cookie: staff.cookie });
    assert.equal(afterAssist.data.originalAnswers.source, 'patient-submission');
    assert.equal(afterAssist.data.consultation.publicAnswers.tried, 'Crème fictive, deux jours');

    // The unique pharmacien attestation stays role-gated and is bound to the submitted evidence.
    const review = await call(context.base, `/consultation/api/staff/consultations/${caseId}/review`, {
      method: 'POST', cookie: staff.cookie, csrf: staff.csrf, body: {},
    });
    assert.equal(review.response.status, 200, JSON.stringify(review.data));
  } finally {
    await context.close();
  }
});

test('open-slot discovery is capability-gated through the relay operation set', async () => {
  const relayClient = site('connector/relay-client.mjs');
  const operations = site('connector/operations.mjs');
  const relayServer = site('relay/server.mjs');
  const intake = site('connector/intake-service.mjs');
  for (const [name, source] of [['relay-client', relayClient], ['operations', operations], ['relay-server', relayServer]]) {
    assert.match(source, /intake\.slots/, name);
  }
  assert.match(intake, /function slots\(\{ capability \}/);
  assert.match(intake, /SLOT_WINDOW_MS/, 'two-week horizon');
  assert.match(intake, /MAX_SLOTS/, 'bounded proposal count');
  assert.match(intake, /preferredBlockId/, 'the window is part of the operation');
  assert.match(intake, /bookOpenBlock/, 'the claim is atomic');

  const invite = site('clinical/public/consultation/invite.js');
  assert.match(invite, /const CONSULTATION_QUESTIONS = DEFINITION\.questions/);
  assert.match(invite, /kind = result\.consultation\?\.kind === 'consultation'/);
  assert.match(invite, /consentDetails/, 'the patient consent travels with the submission');
  const siteIntake = site('site/intake.js');
  assert.match(siteIntake, /'intake\.slots'/);
  assert.match(siteIntake, /preferredBlockId: state\.preferredBlockId \|\| null/);
  assert.match(siteIntake, /slotConflict/);
});
