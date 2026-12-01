import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { sha256 } from '../cloudflare/worker/util.mjs';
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
    authority: true, termsVersion: '2026-11-20-draft-1', ...overrides,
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
    identity: { firstName: 'Fictional', lastName: 'Secret Name', phone: '5145550199', ramq: 'ABCD95031500', dateOfBirth: '1995-03-15' },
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
  links.register.href = '/register';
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
      if (selector.includes('/register')) return [links.register];
      if (selector.includes('/connexion')) return [links.connexion];
      return [];
    },
  };
  const pathname = { 'remise.js': '/remise', 'connexion.js': '/connexion', 'register.js': '/register', 'tableau.js': '/tableau' }[file];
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
  // remise: the scan redirect target carries the reference itself when it cannot be stored.
  const guestScan = await runPageScript('remise.js', { hash: '#r=' + CLAIM_REF });
  assert.deepEqual(guestScan.replacements, ['/connexion#r=' + CLAIM_REF]);
  const signedInScan = await runPageScript('remise.js', { hash: '#r=' + CLAIM_REF, signedIn: true });
  assert.deepEqual(signedInScan.replacements, ['/tableau#r=' + CLAIM_REF]);
  const rejectedScan = await runPageScript('remise.js', { hash: '#r=not-a-valid-reference' });
  assert.deepEqual(rejectedScan.replacements, []);

  // connexion: keep the reference, reveal the pending banner and offer /register#r= after scrubbing.
  const connexion = await runPageScript('connexion.js', { hash: '#r=' + CLAIM_REF });
  assert.equal(connexion.probe('pendingRef'), CLAIM_REF);
  assert.equal(connexion.elements.get('connexion-pending').hidden, false);
  assert.equal(connexion.links.register.href, '/register#r=' + CLAIM_REF);
  assert.equal(connexion.rewrites.at(-1), '/connexion');
  const badConnexion = await runPageScript('connexion.js', { hash: '#r=not-a-valid-reference' });
  assert.equal(badConnexion.probe('pendingRef'), null);
  assert.equal(badConnexion.elements.get('connexion-pending')?.hidden ?? true, true);
  assert.equal(badConnexion.links.register.href, '/register');

  // register: keep the reference and hand it to sign-in through /connexion#r=.
  const register = await runPageScript('register.js', { hash: '#r=' + CLAIM_REF });
  assert.equal(register.probe('pendingRef'), CLAIM_REF);
  assert.equal(register.elements.get('register-pending').hidden, false);
  assert.equal(register.links.connexion.href, '/connexion#r=' + CLAIM_REF);
  assert.equal(register.rewrites.at(-1), '/register');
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
