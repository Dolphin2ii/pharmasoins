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

test('the central staff discovery page is a clean Québec-French document, not a dashboard grid', () => {
  const html = site('site/staff.html');
  assert.match(html, /<html lang="fr-CA">/);
  assert.match(html, /href="\/intake\.css\?v=[\w-]+"/);
  assert.doesNotMatch(html, /class="shell"/, 'no two-column dashboard grid on a discovery page');
  assert.doesNotMatch(html, /Accueil \/ Home|Home \/ Accueil/, 'no bilingual duplicated labels');
  assert.doesNotMatch(html, /<main[^>]*>[\s\S]*<header/, 'the top bar is outside main, so it cannot overlap');
  assert.match(html, /<header class="top">[\s\S]*<a class="brand" href="\/">AI PharmAgent<\/a>[\s\S]*Accueil/);
  assert.match(html, /id="staff-origins"/);
  assert.match(html, /id="staff-retry"/);
  assert.match(html, /id="register-link" href="\/register\.html"/);
  assert.match(html, /src="\/staff-discovery\.js\?v=[\w-]+"/);

  const script = site('site/staff-discovery.js');
  assert.match(script, /AbortSignal\.timeout\(TIMEOUT_MS\)/, 'bounded fetch');
  assert.match(script, /Annuaire injoignable[^']*réessayez/i, 'clean retry message');
  assert.doesNotMatch(script, /Accueil \/ Home/);
  assert.match(script, /Aucune pharmacie n’a encore publié/);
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
  assert.match(html, /id="nav-qr-new"[^>]*>Nouveau code QR \(comptoir\)</);
  assert.match(html, /src="\/consultation\/assets\/staff\.js\?v=[\w-]+"/);
  assert.match(html, /href="\/consultation\/assets\/consultation\.css\?v=[\w-]+"/);

  const js = site('clinical/public/consultation/staff.js');
  assert.match(js, /from '\/consultation\/staff-i18n\.js\?v=[\w-]+'/);
  assert.match(js, /DEFINITION\.relay\?\.origin \|\| location\.origin/);
  assert.match(js, /register\.href = `\$\{CENTRAL\}\/register\.html`/);
  assert.match(js, /\$\{CENTRAL\}\/intake\.html#t=/, 'tracking links point at the central directory');
  assert.match(js, /let queueSearchTimer = null;/);
  assert.match(js, /clearTimeout\(queueSearchTimer\)/);
  assert.doesNotMatch(js, /queueSearch\._timer/);
  assert.match(js, /AbortSignal\.timeout\(20_000\)/);
  assert.match(js, /async function quickCounterQr\(\)/);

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
    assert.ok(staffBytes < 60 * 1024, `staff boot catalog is ${staffBytes} bytes`);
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

    const page = await call(context.base, '/consultation/staff');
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

test('one-click counter QR: create, issue, redeem form-only, submit, then pharmacist attestation', async () => {
  const context = await start();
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
    assert.match(invitation.data.url, new RegExp(`^${ORIGIN.replaceAll('.', '\\.')}/consultation/invite#`));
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
