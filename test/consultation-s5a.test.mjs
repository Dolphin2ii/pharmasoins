import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { sha256 } from '../cloudflare/worker/util.mjs';
import { sendPasswordResetEmail } from '../cloudflare/worker/consultation-email.mjs';
import { requestPasswordReset, confirmPasswordReset } from '../cloudflare/worker/consultation-phone.mjs';
import { placesSearch, placesDetail, verifyPharmacyWithPlaces } from '../cloudflare/worker/consultation-places.mjs';
import { renderAnswers } from '../site/consultation-display.js';
import { LOCALES, standaloneDefinition } from '../clinical/consultation/handoff-definition.mjs';
import { consultationWorker, fixtureOtp, origin, prefix } from './helpers/consultation-handoff.mjs';

let runner;
const SECRET = 'a'.repeat(64);
const request = (action, body, cookie) => new Request(origin + (action.startsWith('/relay/v1/') ? action : prefix + action), {
  method: body ? 'POST' : 'GET',
  headers: { ...(body && { origin, 'content-type': 'application/json' }), ...(cookie && { cookie }) },
  body: body && JSON.stringify(body),
});
const send = (action, body, cookie) => runner.proxy(request(action, body, cookie));
const cookieFrom = (response) => response.headers.get('set-cookie')?.split(';')[0];
let owner;
let staff;

before(async () => {
  runner = await consultationWorker();
  await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' });
  owner = cookieFrom(await send('session', {}));
});

after(async () => { await runner?.mf.dispose(); });

function profile(overrides = {}) {
  return {
    phone: '5145550100', flow: 'signup', channel: 'voice',
    branch: { name: 'Pharmacie Fictive Nord', street: '100 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A1' },
    email: 'fictional@example.invalid', fax: '', password: 'fictional-pass-2026', applicantName: 'Fictional Applicant',
    authority: true, termsVersion: '2026-12-04-v1', ...overrides,
  };
}

async function signup(overrides = {}) {
  const phone = overrides.phone ?? '5145550100';
  const response = await send('pharmacy-start', profile({
    email: `fixture-${String(phone).replace(/\D/g, '')}@example.invalid`, ...overrides,
  }));
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  return response.json();
}

async function verify(challenge, code) {
  return send('pharmacy-verify', {
    challenge, code: code ?? await fixtureOtp(SECRET, challenge), authorized: true,
  });
}

const clearChallenge = (phone) => runner.db.prepare('DELETE FROM consultation_phone_challenges WHERE phone = ?').bind(phone).run();

function patientForm() {
  return {
    attempt: randomBytes(32).toString('hex'), locale: 'fr', intent: 'prevention', storageConsent: true,
    identity: { firstName: 'Fictional', lastName: 'Secret Name', phone: '5145550199', ramq: 'ABCD95031500', sex: 'female', dateOfBirth: '1995-03-15' },
    answers: { reason: 'Fictional free text with Fictional Secret Name and ABCD95031500', course: 'sudden', intensity: 7 },
  };
}

test('migration 0007 upgrades a populated 0006 database and preserves existing sessions', async () => {
  const upgraded = await consultationWorker({
    async beforeMigration(file, db) {
      if (file !== '0007_consultation_s5a.sql') return;
      await db.batch([
        db.prepare("INSERT INTO consultation_pharmacies (id, phone, address, created_at, eligible) VALUES ('fx-qc-founder', '5141111111', 'Montréal, QC', ?, 1)")
          .bind(Date.now()),
        db.prepare("INSERT INTO consultation_staff_sessions (token_hash, pharmacy_id, expires_at) VALUES (?, 'fx-qc-founder', ?)")
          .bind('a'.repeat(64), Date.now() + 60_000),
      ]);
    },
  });
  try {
    const pharmacy = await upgraded.db.prepare("SELECT verification_status, phone_control FROM consultation_pharmacies WHERE id = 'fx-qc-founder'").first();
    assert.equal(pharmacy.verification_status, 'verified');
    assert.equal(pharmacy.phone_control, 'unverified');
    const session = await upgraded.db.prepare('SELECT last_seen_at, created_at FROM consultation_staff_sessions').first();
    assert.ok(session.last_seen_at > Date.now());
    assert.ok(session.created_at < session.last_seen_at);
  } finally {
    await upgraded.mf.dispose();
  }
});

test('migration 0008 drops guest preview tables left by the earlier 0007 on an isolated database', async () => {
  const upgraded = await consultationWorker({
    async beforeMigration(file, db) {
      if (file !== '0008_consultation_s5a_cleanup.sql') return;
      await db.batch([
        db.prepare('CREATE TABLE consultation_preview_grants (creation_hash TEXT, grant_hash TEXT, expires_at INTEGER)'),
        db.prepare('CREATE TABLE consultation_preview_attempts (grant_hash TEXT, source_hash TEXT, attempted_at INTEGER)'),
      ]);
    },
  });
  try {
    const tables = await upgraded.db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'consultation_preview%' ORDER BY name").all();
    assert.deepEqual(tables.results, []);
  } finally {
    await upgraded.mf.dispose();
  }
});

test('registration stores a pending profile, verifies the fixture OTP and never returns the code', async () => {
  const started = await signup();
  assert.ok(started.challenge);
  assert.equal('code' in started, false);
  assert.equal(started.branch.name, 'Pharmacie Fictive Nord');
  const pending = await runner.db.prepare("SELECT eligible, verification_status, password_hash, password_salt FROM consultation_pharmacies WHERE phone = '5145550100'").first();
  assert.equal(pending.eligible, 0);
  assert.equal(pending.verification_status, 'pending');
  assert.notEqual(pending.password_hash, 'fictional-pass-2026');
  assert.ok(pending.password_hash && pending.password_salt);
  const verified = await verify(started.challenge);
  assert.equal(verified.status, 200);
  staff = cookieFrom(verified);
  const terms = await (await send('pharmacy-terms', null, staff)).json();
  assert.equal((await send('pharmacy-settings', { callbacks: false, accept: terms.hash }, staff)).status, 200);
  const self = await (await send('pharmacy-self', null, staff)).json();
  assert.equal(self.ok, true);
  assert.equal(self.pharmacy.verificationStatus, 'verified');
  const activated = await runner.db.prepare("SELECT eligible, verification_status, phone_verified_at FROM consultation_pharmacies WHERE phone = '5145550100'").first();
  assert.equal(activated.eligible, 1);
  assert.equal(activated.verification_status, 'verified');
  assert.ok(activated.phone_verified_at > 0);
});

test('wrong branch, invalid password, sign-in lockout and good sign-in are deterministic', async () => {
  const manual = await send('pharmacy-start', profile({ phone: '5145550100', branch: { name: 'Wrong', street: '999 Wrong', city: 'Laval', province: 'QC', postalCode: 'H7A 1A1' } }));
  assert.equal(manual.status, 422);
  assert.equal((await manual.json()).code, 'manual-review');

  const started = await signup({
    phone: '5145550102',
    branch: { name: 'Pharmacie Fictive Sud', street: '200 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A2' },
  });
  assert.equal((await send('pharmacy-verify', { challenge: started.challenge, code: '000000', authorized: true })).status, 403);
  for (let index = 0; index < 5; index += 1) {
    assert.equal((await send('pharmacy-signin', { phone: '5145550100', password: 'wrong-password' })).status, 401);
  }
  assert.equal((await send('pharmacy-signin', { phone: '5145550100', password: 'wrong-password' })).status, 429);
  await runner.db.prepare("DELETE FROM consultation_signin_attempts WHERE pharmacy_id = 'fx-qc-nord'").run();
  const signedIn = await send('pharmacy-signin', { phone: '5145550100', password: 'fictional-pass-2026' });
  assert.equal(signedIn.status, 200);
  const body = await signedIn.json();
  assert.equal('password_hash' in body.pharmacy, false);
  assert.equal('password_salt' in body.pharmacy, false);
  assert.equal('eligible' in body.pharmacy, false);
});

test('the owner followup returns the active reference and QR only while unclaimed', async () => {
  const created = await send('requests', patientForm(), owner);
  assert.equal(created.status, 201);
  const { ref, caseId } = await created.json();
  const followup = await send('followup', { caseId }, owner);
  assert.equal(followup.status, 200);
  const body = await followup.json();
  assert.equal(body.caseId, caseId);
  assert.equal(body.ref, ref);
  assert.match(body.qr.url, new RegExp('#r=' + ref + '$'));
  assert.equal(body.qr.matrix.length, 57);
  const other = cookieFrom(await send('session', {}));
  assert.equal((await send('followup', { caseId }, other)).status, 403);
  assert.equal((await send('pharmacy-claim', { ref, confirm: true }, staff)).status, 200);
  const claimed = await send('followup', { caseId }, owner);
  assert.equal(claimed.status, 200);
  const after = await claimed.json();
  assert.equal('ref' in after, false);
  assert.equal('qr' in after, false);
});

test('the removed guest preview endpoints are gone', async () => {
  const created = await send('requests', patientForm(), owner);
  const { ref } = await created.json();
  const direct = await runner.mf.dispatchFetch(origin + '/relay/v1/preview', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ previewToken: 'a'.repeat(64) }),
  });
  assert.equal(direct.status, 404);
  assert.equal((await send('preview-enable', { ref, consent: true }, owner)).status, 404);
  assert.equal((await send('preview-close', { ref }, owner)).status, 404);
  assert.equal((await send('patient', { ref }, owner)).status, 200);
});

test('SMS fixture, OTP attempt cap and expiry fail closed', async () => {
  const sms = await signup({
    phone: '5145550109', channel: 'sms',
    branch: { name: 'Pharmacie Fictive SMS', street: '375 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A4' },
  });
  assert.equal(sms.channel, 'sms');
  for (let index = 0; index < 5; index += 1) {
    assert.equal((await send('pharmacy-verify', { challenge: sms.challenge, code: '000000', authorized: true })).status, 403);
  }
  assert.equal((await verify(sms.challenge)).status, 403);

  const voice = await signup({
    phone: '5145550103',
    branch: { name: 'Pharmacie Fictive Voix', street: '350 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A3' },
  });
  await runner.db.prepare('UPDATE consultation_phone_challenges SET expires_at = ? WHERE challenge_hash = ?')
    .bind(1, await sha256(voice.challenge)).run();
  assert.equal((await verify(voice.challenge)).status, 403);
});

test('runtime demo phone follows the full fixture OTP flow only with the local env value', async () => {
  await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures', LOCAL_PREVIEW_DEMO_PHONES: '5145550199' });
  const started = await signup({
    phone: '5145550199',
    branch: { name: 'Pharmacie Démo', street: '42 Rue Démo', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A1' },
    applicantName: 'Demo Applicant', email: 'demo@example.invalid',
  });
  assert.ok(started.challenge);
  assert.equal('code' in started, false);
  assert.equal((await verify(started.challenge)).status, 200);
});

test('SMS requests fall back to voice for lines that are not SMS-capable', async () => {
  await clearChallenge('5145550103');
  const voiceOnly = await signup({
    phone: '5145550103', channel: 'sms',
    branch: { name: 'Pharmacie Fictive Voix', street: '350 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A3' },
  });
  assert.equal(voiceOnly.channel, 'voice');
  await clearChallenge('5145550102');
  const location = await signup({
    phone: '5145550102', channel: 'sms',
    branch: { name: 'Pharmacie Fictive Sud', street: '200 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A2' },
  });
  assert.equal(location.channel, 'voice');
});

test('a password over 128 characters is rejected as too long', async () => {
  const response = await send('pharmacy-start', profile({ password: 'x'.repeat(129) }));
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, 'password-too-long');
});

test('the local address stub returns suggestions and a Québec address only when enabled', async () => {
  await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures', PLACES_STUB: '1', GOOGLE_PLACES_API_KEY: '' });
  const config = await (await send('pharmacy-config')).json();
  assert.equal(config.places.enabled, true);
  assert.equal(config.places.stub, true);
  const search = await send('pharmacy-address-search', { query: 'Pharmacie Fictive' });
  assert.equal(search.status, 200);
  const { suggestions } = await search.json();
  assert.ok(suggestions.length > 0);
  const detail = await send('pharmacy-address-detail', { placeId: suggestions[0].placeId });
  assert.equal(detail.status, 200);
  assert.deepEqual((await detail.json()).address, {
    street: '100 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A1',
  });
  await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures', PLACES_STUB: '', GOOGLE_PLACES_API_KEY: '' });
  assert.equal((await send('pharmacy-address-search', { query: 'Pharmacie' })).status, 404);
});

test('a duplicate pharmacy email is refused without replacing the first account', async () => {
  await clearChallenge('5145550103');
  await signup({
    phone: '5145550103',
    branch: { name: 'Pharmacie Fictive Voix', street: '350 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A3' },
    email: 'shared-address@example.invalid',
  });
  const duplicate = await send('pharmacy-start', profile({
    phone: '5145550109', email: 'shared-address@example.invalid',
    branch: { name: 'Pharmacie Fictive SMS', street: '375 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A4' },
  }));
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json()).code, 'email-in-use');
});

const CLAIM_REF = 'a'.repeat(64);

// Minimal DOM fake shared by the page-script harness. Elements start hidden like the server HTML and
// only record the properties the pending-claim code touches.
function pageElement(tag = 'div') {
  return {
    tag, hidden: true, textContent: '', value: '', href: '', checked: false, disabled: false,
    width: 0, className: '', dataset: {}, style: {}, children: [],
    addEventListener() {}, removeEventListener() {}, setAttribute() {}, removeAttribute() {},
    getAttribute() { return null; }, append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; }, insertBefore() {},
    closest() { return null; }, focus() {}, setSelectionRange() {},
    reportValidity() { return true; }, querySelector() { return null; }, querySelectorAll() { return []; },
  };
}

// Runs a real site page script with a throwing sessionStorage (SecurityError-like) and a working
// in-memory location/history so the un-storable pending claim path is exercised as production code.
async function runPageScript(file, { hash = '', signedIn = false, configAvailable = true } = {}) {
  const source = (await fs.readFile(new URL('../site/' + file, import.meta.url), 'utf8'))
    .replace(/^import .*$/gm, '');
  const elements = new Map();
  const elementFor = (id) => {
    if (!elements.has(id)) elements.set(id, pageElement());
    return elements.get(id);
  };
  const links = { register: pageElement(), connexion: pageElement(), signin: pageElement() };
  links.register.href = '/inscription';
  links.connexion.href = '/connexion';
  links.signin.href = '/connexion';
  const rewrites = [];
  const replacements = [];
  const assignments = [];
  const document = {
    documentElement: {},
    getElementById: elementFor,
    createElement: (tag) => pageElement(tag),
    querySelector: (selector) => (selector === '#signin-link a' ? links.signin : null),
    querySelectorAll: (selector) => {
      if (selector.includes('/inscription')) return [links.register];
      if (selector.includes('/connexion')) return [links.connexion];
      return [];
    },
  };
  const pathname = { 'remise.js': '/remise', 'connexion.js': '/connexion', 'register.js': '/inscription', 'tableau.js': '/tableau' }[file];
  const location = {
    hash, pathname, search: '',
    replace(url) { replacements.push(url); },
    assign(url) { assignments.push(url); },
  };
  const history = { state: null, replaceState(state, title, url) { rewrites.push(url); } };
  const blockedStorage = {
    getItem() { throw new Error('SecurityError: session storage blocked'); },
    setItem() { throw new Error('SecurityError: session storage blocked'); },
    removeItem() { throw new Error('SecurityError: session storage blocked'); },
  };
  const handoffFetch = async (action) => {
    if (action === 'pharmacy-config') return { ok: configAvailable, fixtures: true };
    if (action === 'pharmacy-self') return { ok: signedIn, pharmacy: { address: '1 rue Fictive', phone: '5145550100' } };
    if (action === 'preview') {
      return {
        ok: true,
        preview: {
          locale: 'fr',
          intent: 'symptoms',
          caseCode: 'PS-TEST-0001',
          answers: { reason: 'Motif apercu', intensity: 5 },
          clinicalContext: {},
        },
      };
    }
    if (action === 'pharmacy-cases' || action === 'pharmacy-terms') return { ok: false };
    return { ok: false };
  };
  class Option { constructor(text, value) { this.text = text; this.value = value; } }
  const context = vm.createContext({
    document, location, history, sessionStorage: blockedStorage, localStorage: {},
    handoffFetch, fetch: async () => ({ ok: false }), AbortSignal: globalThis.AbortSignal,
    URL, URLSearchParams, Intl, crypto: globalThis.crypto, Option, console,
    addEventListener() {}, setTimeout, clearTimeout,
    handoffCopy: () => ({}), followupCopy: () => ({}),
    followupUrl: () => '', followupDate: () => '', preferredFollowupLocale: () => 'fr',
    statusLabel: () => '', renderAddenda() {}, renderAnswers() {}, drawHandoff() {},
    consultationStates: { received: 'Recue' }, needsIdentityConfirmation: () => false,
  });
  vm.runInContext(source, context, { filename: file });
  for (let tick = 0; tick < 6; tick += 1) await new Promise((resolve) => setImmediate(resolve));
  return {
    probe: (expression) => vm.runInContext(expression, context),
    elements, links, rewrites, replacements, assignments,
  };
}

test('blocked sessionStorage keeps a validated claim reference in page memory and the handoff links', async () => {
  // remise: guest scan reveals non-PII apercu and carries the reference on signup/signin links without sessionStorage.
  const guestScan = await runPageScript('remise.js', { hash: '#r=' + CLAIM_REF });
  assert.equal(guestScan.elements.get('apercu-panel').hidden, false);
  assert.equal(guestScan.elements.get('apercu-answers').hidden, false);
  assert.equal(guestScan.elements.get('apercu-signin').href, '/connexion#r=' + CLAIM_REF);
  assert.equal(guestScan.elements.get('apercu-signup').href, '/inscription#r=' + CLAIM_REF);
  assert.deepEqual(guestScan.replacements, []);
  const signedInScan = await runPageScript('remise.js', { hash: '#r=' + CLAIM_REF, signedIn: true });
  assert.deepEqual(signedInScan.replacements, ['/tableau#r=' + CLAIM_REF]);
  const rejectedScan = await runPageScript('remise.js', { hash: '#r=not-a-valid-reference' });
  assert.deepEqual(rejectedScan.replacements, []);
  assert.notEqual(rejectedScan.elements.get('apercu-panel')?.hidden, false);

  // connexion: keep the reference, reveal the pending banner and offer /inscription#r= after scrubbing.
  const connexion = await runPageScript('connexion.js', { hash: '#r=' + CLAIM_REF });
  assert.equal(connexion.probe('pendingRef'), CLAIM_REF);
  assert.equal(connexion.elements.get('connexion-pending').hidden, false);
  assert.equal(connexion.links.register.href, '/inscription#r=' + CLAIM_REF);
  assert.equal(connexion.rewrites.at(-1), '/connexion');
  const badConnexion = await runPageScript('connexion.js', { hash: '#r=not-a-valid-reference' });
  assert.equal(badConnexion.probe('pendingRef'), null);
  assert.equal(badConnexion.elements.get('connexion-pending')?.hidden ?? true, true);
  assert.equal(badConnexion.links.register.href, '/inscription');

  // register: keep the reference and hand it to sign-in through /connexion#r=.
  const register = await runPageScript('register.js', { hash: '#r=' + CLAIM_REF });
  assert.equal(register.probe('pendingRef'), CLAIM_REF);
  assert.equal(register.elements.get('register-pending').hidden, false);
  assert.equal(register.links.connexion.href, '/connexion#r=' + CLAIM_REF);
  assert.equal(register.rewrites.at(-1), '/inscription');
  const badRegister = await runPageScript('register.js', { hash: '#r=not-a-valid-reference' });
  assert.equal(badRegister.probe('pendingRef'), null);
  assert.equal(badRegister.elements.get('register-pending')?.hidden ?? true, true);
  assert.equal(badRegister.links.connexion.href, '/connexion');

  // tableau: read the fragment into memory, prefill the claim and scrub the URL.
  const tableau = await runPageScript('tableau.js', { hash: '#r=' + CLAIM_REF, signedIn: true });
  assert.equal(tableau.probe('pending'), CLAIM_REF);
  assert.equal(tableau.elements.get('claim-ref').value, CLAIM_REF);
  assert.equal(tableau.rewrites.at(-1), '/tableau');
  const badTableau = await runPageScript('tableau.js', { hash: '#r=not-a-valid-reference', signedIn: true });
  assert.equal(badTableau.probe('pending'), '');
  assert.equal(badTableau.elements.get('claim-ref').value, '');
});

test('unavailable pharmacy configuration keeps the sign-in form closed', async () => {
  const page = await runPageScript('connexion.js', { configAvailable: false });
  assert.equal(page.elements.get('connexion-closed').hidden, false);
  assert.equal(page.elements.get('connexion-form').hidden, true);
});

test('every locale has a full-name label and legacy fullName renders once without duplicating split names', () => {
  const labels = {
    fr: 'Nom complet', en: 'Full name', vi: 'Họ tên', 'zh-Hans': '姓名', 'zh-Hant': '姓名',
    es: 'Nombre completo', el: 'Ονοματεπώνυμο', it: 'Nome completo',
  };
  const node = (tag) => ({ tag, children: [], textContent: '', replaceChildren(...children) { this.children = children; }, append(...children) { this.children.push(...children); } });
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => node(tag) };
  try {
    const legacy = { intent: null, identity: { fullName: 'Camille Legacy', phone: '5145550199' }, answers: { reason: 'Motif' } };
    for (const locale of LOCALES) {
      const definition = standaloneDefinition(locale);
      const host = node('dl');
      renderAnswers(host, legacy, definition);
      const terms = host.children.filter((entry) => entry.tag === 'dt').map((entry) => entry.textContent);
      const values = host.children.filter((entry) => entry.tag === 'dd').map((entry) => entry.textContent);
      assert.equal(terms.filter((text) => text === labels[locale]).length, 1, locale);
      assert.equal(values.filter((text) => text === 'Camille Legacy').length, 1, locale);
    }
    const modern = {
      intent: null,
      identity: { firstName: 'Camille', lastName: 'Moderne', fullName: 'Camille Moderne', phone: '5145550199' },
      answers: { reason: 'Motif' },
    };
    const definition = standaloneDefinition('fr');
    const host = node('dl');
    renderAnswers(host, modern, definition);
    const terms = host.children.filter((entry) => entry.tag === 'dt').map((entry) => entry.textContent);
    const values = host.children.filter((entry) => entry.tag === 'dd').map((entry) => entry.textContent);
    assert.equal(terms.includes('Prénom'), true);
    assert.equal(terms.includes('Nom'), true);
    assert.equal(terms.filter((text) => text === definition.fullNameLabel).length, 0);
    assert.equal(values.filter((text) => text === 'Camille Moderne').length, 0);
  } finally {
    globalThis.document = previous;
  }
});

test('changing intake locale preserves both allergy choices and the detail field', async () => {
  const source = (await fs.readFile(new URL('../site/intake.js', import.meta.url), 'utf8'))
    .replace(/^import .*$/gm, '').replace(/\ninit\(\);\s*$/, '\n');
  let choice;
  const field = { insertBefore(select) { choice = select; } };
  const input = { ...pageElement(), closest: () => field };
  const document = {
    getElementById: () => input,
    createElement: () => ({
      ...pageElement(),
      addEventListener(event, listener) { this[event] = listener; },
    }),
  };
  const context = vm.createContext({ document, setTimeout: () => 0, clearTimeout() {} });
  vm.runInContext(source, context);
  const state = vm.runInContext('state', context);
  const attach = vm.runInContext('attachAllergyChoice', context);
  const copy = vm.runInContext('STATIC', context);
  state.controls['private-allergies'] = {};
  for (const locale of LOCALES) {
    state.locale = locale;
    state.copy = copy[locale];
    attach();
    assert.equal(choice.value, 'none', locale);
    assert.equal(input.hidden, true, locale);
    assert.equal(state.privateAnswers.allergies, copy[locale].allergyNone, locale);
  }
  choice.value = 'yes';
  choice.change();
  assert.equal(input.hidden, false);
  assert.equal(input.value, '');
  assert.equal(state.privateAnswers.allergies, undefined);
  state.privateAnswers.allergies = input.value = 'Synthetic allergy';
  for (const locale of LOCALES) {
    state.locale = locale;
    state.copy = copy[locale];
    attach();
    assert.equal(choice.value, 'yes', locale);
    assert.equal(input.hidden, false, locale);
    assert.equal(input.value, 'Synthetic allergy', locale);
    assert.equal(state.privateAnswers.allergies, input.value, locale);
  }
});

test('Worker places address mode and dashboard overhaul APIs persist encrypted cases, hours, meta and follow-ups in D1', async () => {
  await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures', PLACES_STUB: '1', GOOGLE_PLACES_API_KEY: '' });
  const addrSearch = await send('address-search', { query: '1234 Rue Sainte-Catherine', lang: 'fr' });
  assert.equal(addrSearch.status, 200);
  const { suggestions } = await addrSearch.json();
  assert.equal(suggestions[0]?.placeId, 'stub-addr-1');
  const addrDetail = await send('address-detail', { placeId: 'stub-addr-1' });
  assert.equal(addrDetail.status, 200);
  assert.equal((await addrDetail.json()).address.postalCode, 'H3G 1P1');
  await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures', PLACES_STUB: '', GOOGLE_PLACES_API_KEY: '' });

  // Unauthenticated calls to dashboard overhaul actions fail closed.
  assert.equal((await send('pharmacy-hours', null)).status, 401);
  assert.equal((await send('pharmacy-followups', null)).status, 401);

  // Opening hours GET default + POST update + GET persisted.
  const defaultHoursRes = await send('pharmacy-hours', null, staff);
  assert.equal(defaultHoursRes.status, 200);
  const defaultHours = await defaultHoursRes.json();
  assert.equal(defaultHours.openingHours.slotMinutes, 30);

  const nextHours = {
    slotMinutes: 45,
    days: { ...defaultHours.openingHours.days, sun: { open: false, start: '10:00', end: '17:00' } },
  };
  const savedHoursRes = await send('pharmacy-hours', { openingHours: nextHours }, staff);
  assert.equal(savedHoursRes.status, 200);
  assert.equal((await (await send('pharmacy-hours', null, staff)).json()).openingHours.slotMinutes, 45);
  assert.equal((await (await send('pharmacy-hours', null, staff)).json()).openingHours.days.sun.open, false);

  // Direct counter/phone/assisted case creation with encrypted payload + appointmentAt + meta updates.
  const slotMs = Date.now() + 3_600_000;
  const createdRes = await send('pharmacy-case-create', {
    firstName: 'Fictional',
    lastName: 'Comptoir',
    phone: '5145550188',
    email: 'Fictional@Example.COM',
    ramq: 'COMF90010100',
    sex: 'female',
    dateOfBirth: '1990-01-01',
    address: '100 Rue Exemple',
    postalCode: 'h2x1y4',
    intent: 'symptoms',
    allergies: 'Pénicilline',
    pregnant: 'yes',
    dueDate: '2026-10-15',
    approach: 'assisted',
    urgency: 'urgent',
    reason: 'Renouvellement synthétique au comptoir',
    appointmentAt: slotMs,
    answers: {
      product: 'Ibuprofène',
      productRecommendedBy: 'Médecin',
      smoking: 'no',
      smokingAmount: 'should-be-dropped',
      alcohol: 'yes',
      alcoholPerWeek: '2/sem',
      intensity: 6,
    },
    note: 'Note initiale synthétique',
  }, staff);
  assert.equal(createdRes.status, 201);
  const { id: caseId } = await createdRes.json();

  const detailBefore = await (await send('pharmacy-case', { id: caseId }, staff)).json();
  assert.equal(detailBefore.ok, true);
  assert.equal(detailBefore.approach, 'assisted');
  assert.equal(detailBefore.urgency, 'urgent');
  assert.equal(detailBefore.workflowSteps.patient_form, true);
  assert.equal(detailBefore.workflowSteps.tech_confirmed, true);
  assert.equal(detailBefore.notes[0]?.text, 'Note initiale synthétique');
  assert.equal(detailBefore.form.intent, 'symptoms');
  assert.equal(detailBefore.form.identity.firstName, 'Fictional');
  assert.equal(detailBefore.form.identity.email, 'fictional@example.com');
  assert.equal(detailBefore.form.identity.postalCode, 'H2X 1Y4');
  assert.equal(detailBefore.form.identity.allergies, 'Pénicilline');
  assert.equal(detailBefore.form.identity.dueDate, '2026-10-15');
  assert.equal(detailBefore.form.answers.product, 'Ibuprofène');
  assert.equal(detailBefore.form.answers.alcoholPerWeek, '2/sem');
  assert.equal(detailBefore.form.answers.intensity, 6);
  assert.equal(detailBefore.form.answers.smokingAmount, undefined);

  const metaRes = await send('pharmacy-case-meta', {
    id: caseId,
    urgency: 'semi-urgent',
    step: 'pharmacist_eval',
    done: true,
    note: 'Évaluation effectuée.',
  }, staff);
  assert.equal(metaRes.status, 200);
  const metaBody = await metaRes.json();
  assert.equal(metaBody.urgency, 'semi-urgent');
  assert.equal(metaBody.workflowSteps.pharmacist_eval, true);
  assert.equal(metaBody.notes.length, 2);

  // Standalone follow-ups (multiple occurrences spaced by intervalDays) + status update.
  const fuCreate = await send('pharmacy-followup-create', {
    firstName: 'Fictional',
    lastName: 'Suivi',
    phone: '5145550177',
    rxNumber: 'RX-555',
    rxRef: 'REF-9',
    actType: 'Vaccination',
    firstDueOn: '2026-12-05',
    intervalDays: 10,
    plannedCount: 3,
    urgency: 'urgent',
    initials: 'AB',
    note: 'Suivi synthétique chiffré',
    caseId,
  }, staff);
  assert.equal(fuCreate.status, 201);
  const { followUps: createdFollowUps } = await fuCreate.json();
  assert.equal(createdFollowUps.length, 3);
  assert.deepEqual(createdFollowUps.map((f) => f.dueOn), ['2026-12-05', '2026-12-15', '2026-12-25']);

  const listedBefore = await (await send('pharmacy-followups', null, staff)).json();
  assert.equal(listedBefore.ok, true);
  assert.equal(listedBefore.followUps.length, 3);
  assert.equal(listedBefore.followUps[0].rxNumber, 'RX-555');

  const fuUpdate = await send('pharmacy-followup-update', {
    id: createdFollowUps[0].id,
    status: 'completed',
  }, staff);
  assert.equal(fuUpdate.status, 200);
  const listedAfter = await (await send('pharmacy-followups', null, staff)).json();
  assert.equal(listedAfter.followUps.find((f) => f.id === createdFollowUps[0].id)?.status, 'completed');
});

test('clinical intake extensions, immutable patient_form, 7-step dossier, longitudinal linking, zero-PII AI and email links', async () => {
  // 1. Config exposes 5 simplified patient intents while accepting all 8 legacy PL67 intents.
  const cfg = await (await send('config?lang=fr')).json();
  assert.deepEqual(
    cfg.definition.intent.values.map((v) => v.value),
    ['symptoms', 'renewal', 'chronic-followup', 'prevention', 'other'],
  );
  assert.equal(cfg.definition.intent.allValues.length, 8);

  // Stale detail text is cleared when its conditional toggle is 'no'.
  const richForm = {
    attempt: randomBytes(32).toString('hex'),
    locale: 'fr',
    intent: 'adverse-effect', // legacy PL67 intent remains accepted
    storageConsent: true,
    identity: {
      firstName: 'Camille',
      lastName: 'Clinique',
      phone: '5145550199',
      email: 'camille@example.invalid',
      ramq: 'CLIC85561500',
      sex: 'female',
      dateOfBirth: '1985-06-15',
      heightCm: 165.5,
      weightKg: 71.2,
    },
    answers: {
      reason: 'Renouvellement et suivi TA pour Camille Clinique (CLIC85561500)',
      smoking: 'yes',
      smokingAmount: '5 par jour',
      alcohol: 'no',
      alcoholPerWeek: 'ne doit pas survivre',
      otherPharmacy: 'yes',
      otherPharmacyDetails: 'Pharmacie Coin',
      medsChanged: 'yes',
      medsChangedDetails: 'Nouvel antihypertenseur',
      otcNatural: 'no',
      otcNaturalDetails: 'stale detail',
    },
  };
  const created1 = await send('requests', richForm, owner);
  assert.equal(created1.status, 201);
  const req1 = await created1.json();

  // Claim case 1 (staff from prior test is already verified and accepted terms).
  assert.equal((await send('pharmacy-claim', { ref: req1.ref, confirm: true }, staff)).status, 200);

  // 2. patient_form cannot be reopened once submitted.
  const reopenAttempt = await send('pharmacy-case-meta', { id: req1.caseId, step: 'patient_form', done: false }, staff);
  assert.equal(reopenAttempt.status, 409);
  assert.equal((await reopenAttempt.json()).code, 'patient-form-immutable');

  // 3. pharmacy-case-clinical computes live BMI/ClCr/CKD-EPI/FRS and updates 7-step workflow.
  const techSave = await send('pharmacy-case-clinical', {
    id: req1.caseId,
    techBiometrics: { weightKg: 68.0, heightCm: 165.5 },
    vitals: [{ kind: 'blood-pressure', sbp: 136, dbp: 84, pulse: 72, measuredOn: '2026-12-01' }],
    labs: [{ analyte: 'Créatinine', value: 78, unit: 'µmol/L', collectedOn: '2026-11-30' }],
    confirmTech: true,
    techInitials: 'TP',
  }, staff);
  assert.equal(techSave.status, 200);
  const techBody = await techSave.json();
  assert.equal(techBody.workflowSteps.patient_form, true);
  assert.equal(techBody.workflowSteps.tech_confirmed, true);
  assert.equal(techBody.metrics.bmi.value, 24.8);
  assert.ok(techBody.metrics.clcr.value > 0);
  assert.ok(techBody.metrics.egfrCkdEpi.value > 0);

  // Before intervention.patientSummary exists, owner saved() must NOT claim hasInterventionSummary: true.
  const savedBeforeSummary = await (await send('saved', {}, owner)).json();
  const entryBefore = savedBeforeSummary.requests.find((r) => r.caseId === req1.caseId);
  assert.equal(entryBefore.hasInterventionSummary, false);

  // Add pharmacist eval, intervention (split internal vs patient summary), documentation & noFollowUpRequired.
  // Verify checking HTA traitée only (calcOnly) NEVER completes Validation pharmacien prematurely.
  const htaCalcRes = await send('pharmacy-case-clinical', {
    id: req1.caseId,
    evaluation: { treatedHta: true, frsModelAcknowledged: true },
    calcOnly: true,
  }, staff);
  assert.equal(htaCalcRes.status, 200);
  const htaCalcBody = await htaCalcRes.json();
  assert.equal(htaCalcBody.workflowSteps.pharmacist_eval, false);

  const clinSave = await send('pharmacy-case-clinical', {
    id: req1.caseId,
    evaluation: { assessment: 'Évaluation interne privée pour Camille Clinique', smoker: true, treatedHta: true, pharmInitials: 'PH' },
    pl67: { activityCategory: 'chronic-followup', serviceDate: '2026-12-01', confirmed: true },
    intervention: {
      actType: 'adaptation',
      summary: 'Note interne confidentielle: ajustement dose pour CLIC85561500.',
      patientSummary: 'Poursuivre le nouveau comprimé chaque matin et reprendre la tension dans 2 semaines.',
    },
    documentation: { finalNote: 'Documenté au dossier local.' },
    noFollowUpRequired: true,
  }, staff);
  assert.equal(clinSave.status, 200);
  const clinBody = await clinSave.json();
  assert.equal(clinBody.workflowSteps.pharmacist_eval, true);
  assert.equal(clinBody.workflowSteps.intervention, true);
  assert.equal(clinBody.workflowSteps.documentation, true);
  assert.equal(clinBody.workflowSteps.follow_up, true);

  // 4. Owner followup & saved now expose sanitized patient summary, 7-step progress, caseCode, and stripped conditional fields.
  const fuView = await (await send('followup', { caseId: req1.caseId }, owner)).json();
  assert.match(fuView.caseCode, /^PS-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal(fuView.workflowSteps.intervention, true);
  assert.equal(fuView.interventionSummary.text, 'Poursuivre le nouveau comprimé chaque matin et reprendre la tension dans 2 semaines.');
  assert.equal(fuView.hasEmail, true);
  assert.equal(fuView.form.answers.alcoholPerWeek, undefined);
  assert.equal(fuView.form.answers.otcNaturalDetails, undefined);
  assert.equal(fuView.form.answers.otherPharmacyDetails, 'Pharmacie Coin');
  assert.equal(JSON.stringify(fuView.interventionSummary).includes('ajustement dose'), false);
  assert.equal(JSON.stringify(fuView).includes('Évaluation interne privée'), false);

  const savedAfterSummary = await (await send('saved', {}, owner)).json();
  const entryAfter = savedAfterSummary.requests.find((r) => r.caseId === req1.caseId);
  assert.equal(entryAfter.hasInterventionSummary, true);

  // 5. Email receipt & summary simulation + refusal without email.
  const emailReceipt = await send('email-receipt', { caseId: req1.caseId, origin: 'http://127.0.0.1:8795' }, owner);
  assert.equal(emailReceipt.status, 200);
  assert.equal((await emailReceipt.json()).simulated, true);
  const emailSummary = await send('pharmacy-case-email-summary', { id: req1.caseId, origin: 'http://127.0.0.1:8795' }, staff);
  assert.equal(emailSummary.status, 200);
  assert.equal((await emailSummary.json()).simulated, true);

  const noEmailCase = await (await send('requests', patientForm(), owner)).json();
  const noEmailRes = await send('email-receipt', { caseId: noEmailCase.caseId }, owner);
  assert.equal(noEmailRes.status, 409);
  assert.equal((await noEmailRes.json()).code, 'patient-email-missing');

  // 6. Cross-visit longitudinal patientLinkId via shared RAMQ, split & re-link.
  const visit2Form = {
    ...richForm,
    attempt: randomBytes(32).toString('hex'),
    answers: { reason: 'Deuxième visite de suivi' },
  };
  const visit2 = await (await send('requests', visit2Form, owner)).json();
  assert.equal((await send('pharmacy-claim', { ref: visit2.ref, confirm: true }, staff)).status, 200);
  const detail2 = await (await send('pharmacy-case', { id: visit2.caseId }, staff)).json();
  assert.match(detail2.patientLinkId, /^PAT-[A-Z0-9]{8}$/);
  assert.ok(detail2.patientHistory.some((h) => h.id === req1.caseId && h.caseCode === fuView.caseCode));
  assert.equal(detail2.metrics?.bmi?.value, 26);

  const splitRes = await (await send('pharmacy-case-patient-link', { id: visit2.caseId, split: true }, staff)).json();
  assert.equal(splitRes.ok, true);
  assert.notEqual(splitRes.patientLinkId, detail2.patientLinkId);
  const afterSplit = await (await send('pharmacy-case', { id: visit2.caseId }, staff)).json();
  assert.equal(afterSplit.patientHistory.length, 0);

  const relinkRes = await (await send('pharmacy-case-patient-link', { id: visit2.caseId, targetCaseId: req1.caseId }, staff)).json();
  assert.equal(relinkRes.patientLinkId, detail2.patientLinkId);

  // 7. Zero-PII AI queue & case endpoints (and GET-only queue guard).
  assert.equal((await send('pharmacy-ai-queue', {}, staff)).status, 404);
  const aiQueue = await (await send('pharmacy-ai-queue', null, staff)).json();
  assert.equal(aiQueue.ok, true);
  assert.equal(aiQueue.zeroPii, true);
  const aiQueueRaw = JSON.stringify(aiQueue);
  assert.equal(aiQueueRaw.includes('Camille Clinique'), false);
  assert.equal(aiQueueRaw.includes('CLIC85561500'), false);
  assert.equal(aiQueueRaw.includes('camille@example.invalid'), false);
  // visit2 had no PL-67 confirmation yet; if intervention marked done or closed, it shows in missedPl67Candidates; req1 is confirmed so omitted.
  assert.equal(aiQueue.missedPl67Candidates.some((c) => c.caseCode === fuView.caseCode), false);

  const aiCase = await (await send('pharmacy-case-ai', { caseCode: fuView.caseCode }, staff)).json();
  assert.equal(aiCase.ok, true);
  assert.equal(aiCase.zeroPii, true);
  assert.equal(aiCase.dkgJsonLd['@graph'][0]['pharm:dkgUal'], null);
  assert.equal(aiCase.dkgJsonLd['@graph'][0].publishStatus, 'local_only');
  assert.ok(aiCase.linkedCaseCodes.length >= 1);
  const aiCaseRaw = JSON.stringify(aiCase);
  assert.equal(aiCaseRaw.includes('Camille Clinique'), false);
  assert.equal(aiCaseRaw.includes('CLIC85561500'), false);
  assert.equal(aiCaseRaw.includes('camille@example.invalid'), false);

  // 8. RAMQ + Téléphone only Mode assisté creation + zero-PII pharmacy-ai-assist + zero-PII followup-create-by-case.
  const quickAssistedRes = await send('pharmacy-case-create', {
    ramq: 'ABVD 1234 2345',
    phone: '(514) 555-0199',
    intent: 'cou',
    approach: 'assisted',
    urgency: 'urgent',
    reason: 'Pharyngite aiguë (ABVD 1234 2345)',
    answers: { dynamicQa: [{ id: 'q1', question: 'Fièvre ?', answer: 'Oui', isRedFlag: false }] },
  }, staff);
  assert.equal(quickAssistedRes.status, 201);
  const quickAssisted = await quickAssistedRes.json();
  assert.match(quickAssisted.caseCode, /^PS-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  const assistOut = await (await send('pharmacy-ai-assist', {
    id: quickAssisted.id,
    mode: 'tech-guidance',
  }, staff)).json();
  assert.equal(assistOut.ok, true);
  assert.equal(JSON.stringify(assistOut).includes('ABVD 1234 2345'), false);
  assert.equal(JSON.stringify(assistOut).includes('514-555-0199'), false);

  const fuByCase = await (await send('pharmacy-followup-create-by-case', {
    caseCode: quickAssisted.caseCode,
    firstDueOn: '2026-12-10',
    plannedCount: 2,
    intervalDays: 14,
    actType: 'suivi-clinique',
    urgency: 'urgent',
    note: 'Contrôle à 72h',
  }, staff)).json();
  assert.equal(fuByCase.ok, true);
  assert.equal(fuByCase.followUps.length, 2);
  assert.equal(fuByCase.followUps[0].caseId, quickAssisted.id);
  const fuRaw = JSON.stringify(fuByCase);
  assert.equal(fuRaw.includes('ABVD12342345'), false);
  assert.equal(fuRaw.includes('514-555-0199'), false);
});

test('Google Places autocomplete falls back to searchText for street addresses and verifyPharmacyWithPlaces matches operational QC pharmacies by phone', async () => {
  const fakeEnv = { GOOGLE_PLACES_API_KEY: 'test-key-with-at-least-20-chars', PLACES_STUB: '' };
  const samplePlace = {
    id: 'ChIJRealPharmacy1',
    displayName: { text: 'Pharmaprix Centre' },
    formattedAddress: '390 Rue Sainte-Catherine Ouest, Montréal, QC H3B 1A1, Canada',
    nationalPhoneNumber: '(514) 555-0177',
    primaryType: 'pharmacy',
    types: ['pharmacy', 'health', 'point_of_interest', 'establishment'],
    businessStatus: 'OPERATIONAL',
    googleMapsUri: 'https://maps.google.com/?cid=123',
    addressComponents: [
      { longText: '390', types: ['street_number'] },
      { longText: 'Rue Sainte-Catherine Ouest', types: ['route'] },
      { longText: 'Montréal', types: ['locality'] },
      { shortText: 'QC', types: ['administrative_area_level_1'] },
      { longText: 'H3B 1A1', types: ['postal_code'] },
    ],
  };
  const calls = [];
  const fetchMock = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null });
    if (url.endsWith(':autocomplete')) return Response.json({ suggestions: [] });
    if (url.endsWith(':searchText')) return Response.json({ places: [samplePlace] });
    if (url.includes('/places/ChIJRealPharmacy1')) return Response.json(samplePlace);
    return new Response('not found', { status: 404 });
  };

  // Autocomplete returning [] for a street address falls back to searchText(includedType:'pharmacy').
  const searchRes = await placesSearch(fakeEnv, { query: '390 Rue Sainte-Catherine Montreal' }, fetchMock);
  assert.equal(searchRes.status, 200);
  const searchJson = await searchRes.json();
  assert.equal(searchJson.suggestions[0].placeId, 'ChIJRealPharmacy1');
  assert.match(searchJson.suggestions[0].text, /Pharmaprix Centre/);

  // Place detail returns both structured address and place phone/name metadata.
  const detailRes = await placesDetail(fakeEnv, { placeId: 'ChIJRealPharmacy1' }, fetchMock);
  assert.equal(detailRes.status, 200);
  const detailJson = await detailRes.json();
  assert.equal(detailJson.address.postalCode, 'H3B 1A1');
  assert.equal(detailJson.place.phone, '5145550177');
  assert.equal(detailJson.place.isPharmacy, true);

  // Matching QC operational pharmacy + matching phone verifies deterministically (zero AI).
  const okMatch = await verifyPharmacyWithPlaces(fakeEnv, {
    name: 'Pharmaprix Centre', street: '390 Rue Sainte-Catherine Ouest', city: 'Montréal',
    province: 'QC', postalCode: 'H3B 1A1', phone: '514-555-0177', placeId: 'ChIJRealPharmacy1',
  }, fetchMock);
  assert.equal(okMatch.outcome, 'match');
  assert.equal(okMatch.rule, 'google-places-pharmacy-v1');

  // Wrong phone refuses match -> manual review.
  const wrongPhone = await verifyPharmacyWithPlaces(fakeEnv, {
    name: 'Pharmaprix Centre', street: '390 Rue Sainte-Catherine Ouest', city: 'Montréal',
    province: 'QC', postalCode: 'H3B 1A1', phone: '514-555-9999', placeId: 'ChIJRealPharmacy1',
  }, fetchMock);
  assert.equal(wrongPhone.outcome, 'manual-review');
  assert.equal(wrongPhone.reason, 'google-places-no-phone-match');

  // Non-pharmacy place or permanently closed place refuses match.
  const nonPharmacyFetch = async () => Response.json({ places: [{ ...samplePlace, primaryType: 'restaurant', types: ['restaurant'] }] });
  const badType = await verifyPharmacyWithPlaces(fakeEnv, {
    name: 'Cafe', street: '390 Rue Sainte-Catherine Ouest', city: 'Montréal',
    province: 'QC', postalCode: 'H3B 1A1', phone: '514-555-0177',
  }, nonPharmacyFetch);
  assert.equal(badType.outcome, 'manual-review');

  const closedFetch = async () => Response.json({ places: [{ ...samplePlace, businessStatus: 'CLOSED_PERMANENTLY' }] });
  const closedRes = await verifyPharmacyWithPlaces(fakeEnv, {
    name: 'Pharmaprix Centre', street: '390 Rue Sainte-Catherine Ouest', city: 'Montréal',
    province: 'QC', postalCode: 'H3B 1A1', phone: '514-555-0177',
  }, closedFetch);
  assert.equal(closedRes.outcome, 'manual-review');
});

test('password reset sends from contact@pharmasoins.ca, enforces single-use reset, and hides 514-111-1111 test hint', async () => {
  // 1. UI copy no longer leaks 514-111-1111 hint or "Inscrivez de nouveau votre pharmacie".
  const [connHtml, langJs] = await Promise.all([
    fs.readFile(new URL('../site/connexion.html', import.meta.url), 'utf8'),
    fs.readFile(new URL('../site/site-lang.js', import.meta.url), 'utf8'),
  ]);
  assert.doesNotMatch(connHtml, /514-111-1111|Inscrivez de nouveau votre pharmacie/);
  assert.doesNotMatch(langJs, /514-111-1111|Register your pharmacy again/);
  assert.match(connHtml, /contact@pharmasoins\.ca/);
  assert.match(connHtml, /id="forgot-password-toggle"/);

  // 2. Resend payload uses PharmaSoins <contact@pharmasoins.ca> by default.
  const sentEmails = [];
  const emailRes = await sendPasswordResetEmail(
    { RESEND_API_KEY: 're_test_key_123456' },
    { to: 'shared-address@example.invalid', url: 'https://pharmasoins.ca/connexion#reset=' + 'a'.repeat(64), pharmacyName: 'Pharmacie Fictive Voix', locale: 'fr' },
    async (url, init) => {
      sentEmails.push({ url, body: JSON.parse(init.body) });
      return Response.json({ id: 'email_1' });
    },
  );
  assert.equal(emailRes.ok, true);
  assert.equal(sentEmails[0].body.from, 'PharmaSoins <contact@pharmasoins.ca>');
  assert.deepEqual(sentEmails[0].body.to, ['shared-address@example.invalid']);

  // 3. Unknown identifier still answers 200 without minting any token (anti-enumeration).
  const unknownRes = await send('pharmacy-password-reset-request', { identifier: 'nobody@example.invalid', origin });
  assert.equal(unknownRes.status, 200);
  const resetCount = await runner.db.prepare('SELECT count(*) AS n FROM consultation_password_resets').first();
  assert.equal(resetCount.n, 0);

  // 4. Known verified pharmacy account receives reset link from contact@pharmasoins.ca and resets password once.
  await clearChallenge('5145550109');
  const smsSignup = await signup({
    phone: '5145550109',
    email: 'reset-sms@example.invalid',
    branch: { name: 'Pharmacie Fictive SMS', street: '375 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A4' },
  });
  assert.equal((await verify(smsSignup.challenge)).status, 200);

  const deliveries = [];
  const reqRes = await requestPasswordReset(
    { RESEND_API_KEY: 're_test_key_123456' },
    runner.db,
    { identifier: 'reset-sms@example.invalid', origin, locale: 'fr' },
    Date.now(),
    async (_url, init) => {
      deliveries.push(JSON.parse(init.body));
      return Response.json({ id: 'email_2' });
    },
  );
  assert.equal(reqRes.status, 200);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].from, 'PharmaSoins <contact@pharmasoins.ca>');
  assert.deepEqual(deliveries[0].to, ['reset-sms@example.invalid']);
  const match = /#reset=([a-f0-9]{64})/.exec(deliveries[0].text);
  assert.ok(match, 'reset link token embedded in email');
  const token = match[1];

  // Confirm reset sets the new password and invalidates prior sessions.
  const confirmRes = await send('pharmacy-password-reset-confirm', { token, password: 'fictional-secret-phrase-2026' });
  assert.equal(confirmRes.status, 200);

  // Old password is refused, new password succeeds, and replaying the reset token fails closed.
  const oldSignin = await send('pharmacy-signin', { phone: '5145550109', password: 'fictional-pass-2026' });
  assert.equal(oldSignin.status, 401);
  const newSignin = await send('pharmacy-signin', { phone: 'reset-sms@example.invalid', password: 'fictional-secret-phrase-2026' });
  assert.equal(newSignin.status, 200);
  const replay = await confirmPasswordReset({}, runner.db, { token, password: 'another-secret-phrase-2026' }, Date.now());
  assert.equal(replay.status, 403);
  assert.equal((await replay.json()).code, 'reset-invalid');
});

test('unclaimed preview returns non-PII clinical apercu, pharmacy-profile updates editable fields, and RAMQ-only follow-ups work', async () => {
  // 1. Create a fresh patient consultation and inspect public read-only preview.
  const form = patientForm();
  form.answers.reason = 'Toux sèche depuis 3 jours';
  const created = await (await send('requests', form, owner)).json();
  assert.equal(created.ok, true);

  const previewRes = await send('preview', { ref: created.ref });
  assert.equal(previewRes.status, 200);
  const previewBody = await previewRes.json();
  assert.equal(previewBody.ok, true);
  assert.equal(previewBody.preview.intent, 'prevention');
  assert.equal(previewBody.preview.answers.intensity, 7);
  assert.equal(previewBody.preview.identity, undefined);
  const rawPreview = JSON.stringify(previewBody.preview);
  assert.equal(rawPreview.includes('5145550199'), false);
  assert.equal(rawPreview.includes('ABCD95031500'), false);
  assert.equal(rawPreview.includes('identity'), false);

  // Claiming locks preview out with 409 already-claimed.
  const claimRes = await send('pharmacy-claim', { ref: created.ref, confirm: true }, staff);
  assert.equal(claimRes.status, 200);
  const claimedPreview = await send('preview', { ref: created.ref });
  assert.equal(claimedPreview.status, 409);
  assert.equal((await claimedPreview.json()).code, 'already-claimed');

  // Revoked request refuses preview with 410.
  const revokedReq = await (await send('requests', patientForm(), owner)).json();
  assert.equal((await send('revoke', { ref: revokedReq.ref }, owner)).status, 200);
  const revokedPreview = await send('preview', { ref: revokedReq.ref });
  assert.equal(revokedPreview.status, 410);

  // 2. pharmacy-self & pharmacy-profile read/update all editable fields and reflect in receivedPharmacy.
  const getProfileRes = await send('pharmacy-profile', null, staff);
  assert.equal(getProfileRes.status, 200);
  const currentProf = (await getProfileRes.json()).pharmacy;
  assert.ok(currentProf.name);
  assert.ok(currentProf.postalCode);

  const badPostalRes = await send('pharmacy-profile', { ...currentProf, postalCode: 'INVALID' }, staff);
  assert.equal(badPostalRes.status, 400);

  const dupEmailRes = await send('pharmacy-profile', { ...currentProf, email: 'reset-sms@example.invalid' }, staff);
  assert.equal(dupEmailRes.status, 409);

  const updatedRes = await send('pharmacy-profile', {
    ...currentProf,
    name: 'Pharmacie Éditée Sud',
    street: '450 Rue Éditée',
    city: 'Québec',
    postalCode: 'g1r 2b3',
    fax: '4185550199',
    applicantName: 'Dre Sophie Éditée',
  }, staff);
  assert.equal(updatedRes.status, 200);
  const updatedBody = await updatedRes.json();
  assert.equal(updatedBody.pharmacy.name, 'Pharmacie Éditée Sud');
  assert.equal(updatedBody.pharmacy.postalCode, 'G1R 2B3');
  assert.equal(updatedBody.pharmacy.fax, '4185550199');
  assert.equal(updatedBody.pharmacy.applicantName, 'Dre Sophie Éditée');

  const selfRes = await (await send('pharmacy-self', null, staff)).json();
  assert.equal(selfRes.pharmacy.name, 'Pharmacie Éditée Sud');

  const ownerCheck = await (await send('followup', { caseId: created.caseId }, owner)).json();
  assert.equal(ownerCheck.pharmacy.name, 'Pharmacie Éditée Sud');
  assert.match(ownerCheck.pharmacy.address, /450 Rue Éditée, Québec, QC G1R 2B3/);

  // 3. RAMQ-only follow-up creation succeeds without firstName/lastName/phone, and legacy name+phone still works.
  const ramqOnly = await send('pharmacy-followup-create', {
    ramq: 'TEST80010101',
    firstName: '',
    lastName: '',
    phone: '',
    rxNumber: 'RX-700',
    urgency: 'urgent',
    actType: 'suivi-clinique',
    firstDueOn: '2026-12-10',
    plannedCount: 1,
  }, staff);
  assert.equal(ramqOnly.status, 201);
  const ramqJson = await ramqOnly.json();
  assert.equal(ramqJson.followUps[0].patientRamq, 'TEST80010101');
  assert.equal(ramqJson.followUps[0].rxRef, null);

  const missingBoth = await send('pharmacy-followup-create', {
    ramq: 'AB',
    firstName: '',
    lastName: '',
    phone: '',
    firstDueOn: '2026-12-10',
    plannedCount: 1,
  }, staff);
  assert.equal(missingBoth.status, 400);
});

test('Worker vaccination endpoints persist encrypted records, enforce concurrency, Shingrix 2nd dose, waitlist, and backup/restore', async () => {
  const statusRes = await (await send('pharmacy-vaccination-backup-status', null, staff)).json();
  assert.equal(statusRes.ok, true);
  assert.equal(statusRes.configured, true);

  const manifest1 = await (await send('pharmacy-vaccination-manifest', null, staff)).json();
  const manifest2 = await (await send('pharmacy-vaccination-manifest', null, staff)).json();
  assert.equal(manifest1.updatedAt, manifest2.updatedAt);

  const boot1 = await (await send('pharmacy-vaccination-bootstrap', null, staff)).json();
  assert.equal(boot1.ok, true);
  assert.deepEqual(boot1.appointments, []);

  // Save pharmacist settings + active vaccine lot, and reject stale baseUpdatedAt with 409.
  const saveSettings = await send('pharmacy-vaccination-settings', {
    settings: {
      pharmacistName: 'Dre Claire Vaccin',
      licenseNumber: '98765',
      vaccineLots: [{ id: 'lot-fluviral', vaccine: 'grippe', product: 'regulier', lot: 'FLUV-2026', current: true, active: true }],
    },
    baseUpdatedAt: boot1.settingsUpdatedAt,
  }, staff);
  assert.equal(saveSettings.status, 200);
  const settingsJson = await saveSettings.json();
  assert.equal(settingsJson.settings.pharmacistName, 'Dre Claire Vaccin');
  assert.equal(settingsJson.settings.vaccineLots.length, 1);

  const staleSettings = await send('pharmacy-vaccination-settings', {
    settings: { pharmacistName: 'Stale', licenseNumber: '111' },
    baseUpdatedAt: boot1.settingsUpdatedAt,
  }, staff);
  assert.equal(staleSettings.status, 409);

  // Create Shingrix dose 1 appointment & check D1 ciphertext-at-rest (zero plaintext PII).
  const apptId = 'appt-' + randomBytes(6).toString('hex');
  const saveAppt = await send('pharmacy-vaccination-appointment-save', {
    id: apptId,
    baseRevision: 0,
    appointment: {
      id: apptId,
      date: '2026-12-12',
      time: '10:00',
      name: 'Fictional Vacc Patient',
      phone: '514-555-0188',
      ramq: 'VACP60050101',
      birthDate: '1960-05-01',
      vaccines: { grippe: true, zona: true },
      vaccineDetails: { grippeProduct: 'regulier', shingrixDose: '1' },
      status: 'planifie',
      notes: 'Note sensible confid',
    },
  }, staff);
  assert.equal(saveAppt.status, 200);
  const savedAppt = (await saveAppt.json()).appointment;
  assert.equal(savedAppt.revision, 1);

  const d1Row = await runner.db.prepare('SELECT ciphertext FROM consultation_vaccination_appointments WHERE appointment_id = ?').bind(apptId).first();
  assert.ok(d1Row.ciphertext.length > 20);
  assert.equal(d1Row.ciphertext.includes('Fictional Vacc Patient'), false);
  assert.equal(d1Row.ciphertext.includes('VACP60050101'), false);

  // Stale revision update fails with 409 conflict.
  const staleAppt = await send('pharmacy-vaccination-appointment-save', {
    id: apptId,
    baseRevision: 0,
    appointment: { ...savedAppt, status: 'present' },
  }, staff);
  assert.equal(staleAppt.status, 409);

  // Schedule Shingrix 2nd dose.
  const secondDose = await send('pharmacy-vaccination-shingrix-second', {
    id: apptId,
    baseRevision: 1,
  }, staff);
  assert.equal(secondDose.status, 200);
  const secondJson = await secondDose.json();
  assert.equal(secondJson.appointment.vaccineDetails.shingrixDose, '2');

  // Create interest, link/schedule to an appointment, then return to interest.
  const intId = 'int-' + randomBytes(6).toString('hex');
  const saveInt = await send('pharmacy-vaccination-interest-save', {
    id: intId,
    baseRevision: 0,
    interest: {
      id: intId,
      name: 'Liste Attente Patient',
      phone: '514-555-0177',
      ramq: 'LIST75010101',
      birthDate: '1975-01-01',
      vaccines: { covid: true },
      status: 'a_appeler',
    },
  }, staff);
  assert.equal(saveInt.status, 200);

  const scheduledId = 'appt-' + randomBytes(6).toString('hex');
  const scheduleFromInt = await send('pharmacy-vaccination-appointment-save', {
    id: scheduledId,
    baseRevision: 0,
    interestId: intId,
    interestRevision: 1,
    appointment: {
      id: scheduledId,
      date: '2026-12-14',
      time: '11:00',
      name: 'Liste Attente Patient',
      phone: '514-555-0177',
      ramq: 'LIST75010101',
      birthDate: '1975-01-01',
      vaccines: { covid: true },
      status: 'planifie',
    },
  }, staff);
  assert.equal(scheduleFromInt.status, 200);

  const returned = await send('pharmacy-vaccination-return-interest', {
    id: scheduledId,
    baseRevision: 1,
    interestId: intId,
    interestRevision: 2,
    appointment: (await scheduleFromInt.json()).appointment,
  }, staff);
  assert.equal(returned.status, 200);
  assert.equal((await returned.json()).interest.status, 'a_appeler');

  // Bulk pre-immunization review & encrypted backup export/restore.
  const bulk = await send('pharmacy-vaccination-bulk-review', {
    pharmacistName: 'Dre Claire Vaccin',
    licenseNumber: '98765',
  }, staff);
  assert.equal(bulk.status, 200);
  assert.ok((await bulk.json()).appointments >= 2);

  const exported = await (await send('pharmacy-vaccination-backup-export', {}, staff)).json();
  assert.equal(exported.ok, true);
  assert.equal(exported.envelope.format, 'pharmasoins-vaccination-encrypted');

  // Delete one appointment then preview & confirm replace-restore to bring everything back.
  assert.equal((await send('pharmacy-vaccination-appointment-delete', {
    id: secondJson.appointment.id,
    baseRevision: secondJson.appointment.revision + 1,
  }, staff)).status, 200);

  const previewRestore = await send('pharmacy-vaccination-backup-restore', {
    envelope: exported.envelope,
    preview: true,
    replace: true,
  }, staff);
  assert.equal(previewRestore.status, 200);
  assert.ok((await previewRestore.json()).appointments >= 2);

  const confirmRestore = await send('pharmacy-vaccination-backup-restore', {
    envelope: exported.envelope,
    confirm: true,
    replace: true,
  }, staff);
  assert.equal(confirmRestore.status, 200);

  const bootAfter = await (await send('pharmacy-vaccination-bootstrap', null, staff)).json();
  assert.ok(bootAfter.appointments.some((a) => a.id === secondJson.appointment.id));
});
