// Synthetic end-to-end browser harness for the collecte test module. Not part of `npm test`.
// It starts the real HTTP app on a temporary SQLite file, drives the staff/display/patient flow
// in Chromium, decodes the rendered QR locally with jsQR (no external service) and checks the
// fictional-data banner, overflow, keyboard access and absence of patient identity on pad pages.
//
// PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs \
// JSQR_MODULE=/path/to/jsqr \
// CHROME_PATH=/path/to/chrome \
// node test/collecte-browser.mjs
import { createRequire } from 'node:module';
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import net from 'node:net';
import { CollecteStore } from '../clinical/collecte-store.mjs';
import { createCollecteService } from '../clinical/collecte.mjs';
import { createCollecteApp } from '../clinical/collecte-http.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const jsQR = createRequire(import.meta.url)(process.env.JSQR_MODULE || 'jsqr');
const ORIGIN = 'https://aipharmagent.com';
const PASSWORD = 'synthetic-browser-pass';
const results = [];
const check = (name, condition, detail = '') => {
  results.push({ name, ok: Boolean(condition), detail });
  if (!condition) console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
};

function hash(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collecte-browser-'));
const dbFile = path.join(dir, 'db.sqlite');
const store = new CollecteStore(dbFile);
const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const LOCAL_ORIGIN = `http://127.0.0.1:${port}`;
const service = createCollecteService({
  pharmacyId: 'pharmacie-test-synthetique', name: 'Pharmacie de test — données fictives',
  displayBaseUrl: 'https://aipharmagent.com/collecte/p', store,
});
const app = createCollecteApp({
  services: { 'pharmacie-test-synthetique': service },
  staffAccounts: { owner: { pharmacyId: 'pharmacie-test-synthetique', hash: hash(PASSWORD) } },
  staffSessionRevocation: {
    isRevoked: (sid) => store.isStaffSessionRevoked(sid),
    revoke: (sid, at) => store.revokeStaffSession(sid, at),
  },
  sessionKey: randomBytes(32), origin: LOCAL_ORIGIN, secureCookies: false,
});
const server = app.listen(port, '127.0.0.1');
await once(server, 'listening');
const local = `${LOCAL_ORIGIN}/collecte`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || chromium.executablePath(), args: ['--no-sandbox'] });

const PATIENT = { name: 'Patient Fictif Navigateur', ramq: 'ABCD 8504 1234', dob: '1985-04-12' };
const FORBIDDEN = ['Patient Fictif Navigateur', 'ABCD85041234', 'ABCD 8504', '1985-04-12', '1985'];

async function newPage(viewport, options = {}) {
  const context = await browser.newContext({ viewport, locale: 'fr-CA', permissions: [], ...options });
  const page = await context.newPage();
  const errors = [];
  const external = [];
  const network = { ignore: 0 };
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    // Expected refusals (401 before login, 409 identity confirmation, 404 replay) are not script errors.
    if (/Failed to load resource: the server responded with a status of (401|403|404|409|429|413)/.test(message.text())) return;
    if (network.ignore > 0 && /net::ERR_FAILED/.test(message.text())) { network.ignore -= 1; return; }
    errors.push(message.text());
  });
  page.on('request', (request) => {
    const url = request.url();
    if (!url.startsWith(local) && !url.startsWith('data:')) external.push(url);
  });
  return { context, page, errors, external, network };
}

async function noHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(`no horizontal overflow (${label})`, overflow <= 1, `${overflow}px`);
}

function decodeMatrix(cells, size) {
  const scale = 8;
  const margin = 4;
  const dim = (size + margin * 2) * scale;
  const data = new Uint8ClampedArray(dim * dim * 4).fill(255);
  for (const { x, y } of cells) {
    for (let dy = 0; dy < scale; dy++) {
      for (let dx = 0; dx < scale; dx++) {
        const px = (margin + x) * scale + dx;
        const py = (margin + y) * scale + dy;
        const index = (py * dim + px) * 4;
        data[index] = 0; data[index + 1] = 0; data[index + 2] = 0; data[index + 3] = 255;
      }
    }
  }
  return jsQR(data, dim, dim);
}

async function staffLogin(page) {
  await page.goto(`${local}/`);
  check('login form is reachable by keyboard', await page.locator('.skip').count() === 1);
  await page.focus('#username');
  await page.keyboard.press('Tab');
  check('Tab moves from username to password', await page.evaluate(() => document.activeElement?.id) === 'password');
  await page.fill('#username', 'owner');
  await page.fill('#password', PASSWORD);
  await page.click('#login-submit');
  await page.waitForSelector('#workspace:not(.hidden)');
}

function seed(name, dob, onset = 'days') {
  const created = service.resolvePatient({ name, dateOfBirth: dob, createConfirmed: true });
  const issued = service.issueInvitation({ patientId: created.patient.id });
  const redeemed = service.redeem({ token: issued.token });
  service.save({
    sessionToken: redeemed.sessionToken, revision: 0,
    answers: { onset }, narrative: `Récit ${name}`,
  });
  return { patient: created.patient, session: redeemed.session, sessionToken: redeemed.sessionToken };
}

async function selectProfile(page, name, dob) {
  await page.fill('#ramq', '');
  await page.fill('#fullname', name);
  await page.fill('#dob', dob);
  await page.click('#search-patient');
  await page.waitForFunction(() => !document.querySelector('#patient-selected')?.classList.contains('hidden')
    || !document.querySelector('#confirm-patient')?.classList.contains('hidden'), null, { timeout: 8000 });
  if (await page.locator('#confirm-patient').isVisible()) await page.click('#confirm-patient');
  await page.waitForFunction((expected) => {
    const selected = document.querySelector('#patient-selected');
    return selected && !selected.classList.contains('hidden') && selected.textContent.includes(expected);
  }, name, { timeout: 8000 });
}

async function nodeStaffApi() {
  const response = await fetch(`${local}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: LOCAL_ORIGIN },
    body: JSON.stringify({ username: 'owner', password: PASSWORD }),
  });
  const data = await response.json();
  const cookie = (response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie')).split(';')[0];
  return { cookie, csrf: data.csrf };
}

try {
  const staff = await newPage({ width: 1440, height: 900 });
  await staffLogin(staff.page);
  check('staff page no longer repeats a fictional-data banner', (await staff.page.textContent('#banner')).trim() === '');
  check('staff page states the presentation environment and clinical readiness is false', /Environnement de présentation AI PharmAgent/.test(await staff.page.textContent('#test-mode')) && /Prêt pour des données cliniques réelles : non/.test(await staff.page.textContent('#test-mode')));
  check('staff page has one h1', await staff.page.locator('h1').count() === 1);
  await noHorizontalOverflow(staff.page, 'staff 1440');

  await staff.page.fill('#ramq', PATIENT.ramq);
  await staff.page.fill('#fullname', PATIENT.name);
  await staff.page.fill('#dob', PATIENT.dob);
  await staff.page.click('#search-patient');
  await staff.page.waitForFunction(() => /Aucun profil correspondant/.test(document.querySelector('#patient-message')?.textContent ?? ''));
  await staff.page.click('#create-patient');
  await staff.page.waitForSelector('#patient-selected:not(.hidden)');
  const selectedText = await staff.page.textContent('#patient-selected');
  check('staff selection shows the synthetic profile', selectedText.includes(PATIENT.name));
  check('staff page flags individual identity as unverified', selectedText.includes('technician-no-ramq') || selectedText.includes('ramq-exact'));
  check('staff page has no fabricated clinical-ready claim', !/clinicalReady[^:]*true/.test(await staff.page.content()));

  await staff.page.click('#create-invitation');
  await staff.page.waitForSelector('#open-display:not(.hidden)');
  const displayHref = await staff.page.getAttribute('#open-display', 'href');
  check('display link is same-origin and carries only an opaque invitation id', displayHref.startsWith('/collecte/display?invitation='));
  const invitationId = new URL(`http://x${displayHref}`).searchParams.get('invitation');

  // The pad/display page: QR, manual fallback, no patient identity.
  await staff.page.click('#open-display');
  await staff.page.waitForSelector('#qr svg rect');
  const displayText = await staff.page.textContent('body');
  check('display no longer repeats a fictional-data banner', (await staff.page.textContent('#banner')).trim() === '');
  check('display shows the presentation pharmacy name', /Environnement de présentation|Pharmacie de test/.test(displayText));
  check('display keeps one personal-data notice', /renseignements personnels/i.test(displayText));
  for (const value of FORBIDDEN) check(`display does not show ${JSON.stringify(value)}`, !displayText.includes(value));
  check('display has no session or invitation token in its URL', !staff.page.url().includes('#'));
  const manualLink = (await staff.page.textContent('#manual-link')).trim();
  check('display exposes an accessible manual link', /^https:\/\/aipharmagent\.com\/collecte\/p#[A-Za-z0-9_-]{43}$/.test(manualLink));
  const token = manualLink.split('#')[1];

  const cells = await staff.page.evaluate(() => [...document.querySelectorAll('#qr svg rect')]
    .filter((rect) => rect.getAttribute('width') === '1')
    .map((rect) => ({ x: Number(rect.getAttribute('x')), y: Number(rect.getAttribute('y')) })));
  const size = Math.max(...cells.map((cell) => Math.max(cell.x, cell.y))) + 1;
  const decoded = decodeMatrix(cells, size);
  check('rendered QR decodes locally', Boolean(decoded), decoded?.data ?? 'no decode');
  check('decoded QR carries exactly the opaque invitation URL', decoded?.data === `https://aipharmagent.com/collecte/p#${token}`, decoded?.data ?? '');
  if (decoded?.data) {
    const decodedToken = decoded.data.split('#')[1];
    check('decoded QR token matches the staff-issued token', decodedToken === token);
  }

  for (const width of [390, 320]) {
    await staff.page.setViewportSize({ width, height: 844 });
    await noHorizontalOverflow(staff.page, `display ${width}`);
  }
  await staff.page.setViewportSize({ width: 1440, height: 900 });
  await staff.page.focus('#copy');
  check('manual-link copy control is keyboard focusable', await staff.page.evaluate(() => document.activeElement?.id) === 'copy');

  // A scanner GET on the patient URL must not consume the invitation.
  const scanner = await staff.context.request.get(`${local}/p`);
  check('plain scanner GET returns the patient shell', scanner.status() === 200);

  // Phone flow: redeem once, save, language switch, refresh, submit.
  const phone = await newPage({ width: 390, height: 844 });
  await phone.page.goto(`${local}/p#${token}`);
  await phone.page.waitForSelector('#patient-form:not(.hidden)');
  check('patient page no longer repeats a fictional-data banner', (await phone.page.textContent('#banner')).trim() === '');
  const patientText = await phone.page.textContent('body');
  check('patient page keeps one concise personal-data notice', /renseignements personnels/i.test(await phone.page.textContent('#notice')));
  for (const value of FORBIDDEN) check(`patient page does not show ${JSON.stringify(value)}`, !patientText.includes(value));
  check('patient form also uses the safe native POST fallback', await phone.page.evaluate(() => {
    const form = document.querySelector('#patient-form');
    return form && form.method === 'post' && form.getAttribute('action') === '/collecte/native-refusal';
  }));
  check('patient URL keeps the opaque token only in the fragment', phone.page.url().endsWith('/collecte/p') || phone.page.url().includes('#') === false);

  await phone.page.focus('#q-onset-days');
  await phone.page.keyboard.press('Space');
  check('radio answer can be selected with the keyboard', await phone.page.isChecked('#q-onset-days'));
  await phone.page.check('#q-severity-mild');
  await phone.page.check('#q-symptoms-itch');
  await phone.page.check('#q-treatments-change');
  await phone.page.waitForSelector('#field-change:not(.hidden)');
  await phone.page.check('#q-change-demo-change');
  await phone.page.check('#q-allergies-refused');
  await phone.page.check('#q-expectations-unknown');
  await phone.page.fill('#narrative', 'Récit fictif saisi dans le navigateur.');
  await phone.page.waitForFunction(() => /Enregistré|Saved/.test(document.querySelector('#save-state')?.textContent ?? ''), null, { timeout: 8000 });

  await phone.page.selectOption('#language', 'zh-Hans');
  check('language switch keeps the stable answer selected', await phone.page.isChecked('#q-onset-days'));
  check('language switch changes the visible question text', !/Quand la situation/.test(await phone.page.textContent('#questions')));
  await phone.page.selectOption('#language', 'es');
  check('draft translations are labelled unreviewed', (await phone.page.textContent('#translation-note')).trim().length > 0);
  check('document language follows the switch', (await phone.page.getAttribute('html', 'lang')) === 'es');
  await phone.page.selectOption('#language', 'fr');
  check('returning to French keeps the same answer', await phone.page.isChecked('#q-onset-days'));
  await noHorizontalOverflow(phone.page, 'patient 390');
  await phone.page.setViewportSize({ width: 320, height: 700 });
  await noHorizontalOverflow(phone.page, 'patient 320');
  await phone.page.setViewportSize({ width: 390, height: 844 });

  await phone.page.reload();
  await phone.page.waitForSelector('#patient-form:not(.hidden)');
  check('refresh resumes the same session', await phone.page.isChecked('#q-onset-days'));
  check('refresh keeps the narrative', (await phone.page.inputValue('#narrative')) === 'Récit fictif saisi dans le navigateur.');

  await phone.page.click('#submit');
  await phone.page.waitForSelector('#done:not(.hidden)');
  check('submit shows the fictional completion state', /Formulaire envoyé/.test(await phone.page.textContent('#done')));
  check('submitted page has no prescription claim', !/ordonnance est|prescription is issued/i.test(await phone.page.textContent('#done')));

  // A second device cannot redeem the same invitation again.
  const second = await newPage({ width: 390, height: 844 });
  await second.page.goto(`${local}/p#${token}`);
  await second.page.waitForFunction(() => !document.querySelector('#error')?.classList.contains('hidden'));
  check('a second redemption is refused', /Lien non valide ou expiré/.test(await second.page.textContent('#error')));
  check('the second device sees no form', await second.page.locator('#patient-form').isHidden());

  // Staff polls the same session, sees the submitted answers and adds a separate annotation.
  await staff.page.goto(`${local}/`);
  await staff.page.waitForSelector('#workspace:not(.hidden)');
  await staff.page.waitForSelector('#session-list li button');
  await staff.page.click('#session-list li button');
  await staff.page.waitForSelector('#session-detail:not(.hidden)');
  await staff.page.waitForFunction(() => /Envoyé|Submitted/.test(document.querySelector('#session-status')?.textContent ?? ''), null, { timeout: 8000 });
  const detailText = await staff.page.textContent('#session-detail');
  check('staff sees the submitted status', /Envoyé|Submitted/.test(detailText));
  check('staff sees the original stable answer', /Depuis quelques jours/.test(detailText));
  check('staff sees the distinct refused state', /Préfère ne pas répondre/.test(detailText));
  check('staff sees the distinct unknown state', /Ne sait pas/.test(detailText));
  check('staff sees the original narrative', detailText.includes('Récit fictif saisi dans le navigateur.'));
  check('staff assessment does not claim human verification', !/human verified|vérifié par un pharmacien/i.test(detailText));

  await staff.page.fill('#annotation-note', 'Annotation du personnel pour le test.');
  await staff.page.click('#annotation-submit');
  await staff.page.waitForFunction(() => /Annotation ajoutée/.test(document.querySelector('#annotation-message')?.textContent ?? ''));
  const afterAnnotation = await staff.page.textContent('#session-detail');
  check('staff annotation is stored separately from patient answers', afterAnnotation.includes('Annotation du personnel pour le test.') && afterAnnotation.includes('Récit fictif saisi dans le navigateur.'));

  // Revocation clears the pad display.
  await staff.page.click('#create-invitation');
  await staff.page.waitForSelector('#open-display:not(.hidden)');
  const secondHref = await staff.page.getAttribute('#open-display', 'href');
  const secondId = new URL(`http://x${secondHref}`).searchParams.get('invitation');
  await staff.page.click('#open-display');
  await staff.page.waitForSelector('#qr svg rect');
  const api = await nodeStaffApi();
  const revoked = await fetch(`${local}/api/invitations/revoke`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: LOCAL_ORIGIN, cookie: api.cookie, 'x-collecte-csrf': api.csrf },
    body: JSON.stringify({ invitationId: secondId }),
  });
  check('staff can revoke the pending invitation', revoked.status === 200);
  await staff.page.waitForFunction(() => /révoquée|revoked/i.test(document.querySelector('#state-message')?.textContent ?? ''), null, { timeout: 8000 });
  check('revoked invitation clears the QR from the pad', await staff.page.locator('#qr-frame').isHidden());
  check('revoked invitation hides the manual link', await staff.page.locator('#manual-wrap').isHidden());

  // ---- auth serialization: delayed boot session and overlapping login/logout ----
  const boot = await newPage({ width: 390, height: 844 });
  let releaseBoot;
  const bootGate = new Promise((resolve) => { releaseBoot = resolve; });
  await boot.page.route('**/collecte/api/session', async (route) => { await bootGate; await route.continue(); });
  await boot.page.goto(`${local}/`);
  await boot.page.waitForTimeout(150);
  check('boot session delay keeps the login locked and workspace hidden',
    await boot.page.isDisabled('#login-submit') && await boot.page.locator('#workspace').isHidden());
  releaseBoot();
  await boot.page.waitForSelector('#login-panel:not(.hidden)');
  check('boot session completion unlocks login', !(await boot.page.isDisabled('#login-submit')));
  await boot.context.close();

  const overlap = await newPage({ width: 390, height: 844 });
  let firstLogin = true;
  let loginRequests = 0;
  let releaseLogin;
  let loginHandled;
  const loginGate = new Promise((resolve) => { releaseLogin = resolve; });
  const loginDone = new Promise((resolve) => { loginHandled = resolve; });
  await overlap.page.route('**/collecte/api/login', async (route) => {
    loginRequests += 1;
    if (!firstLogin) { await route.continue(); return; }
    firstLogin = false;
    const response = await route.fetch();
    await loginGate;
    await route.fulfill({ response });
    loginHandled();
  });
  await overlap.page.goto(`${local}/`);
  await overlap.page.waitForSelector('#login-panel:not(.hidden)');
  await overlap.page.fill('#username', 'owner');
  await overlap.page.fill('#password', PASSWORD);
  await overlap.page.click('#login-submit');
  check('login controls are locked while the response is pending', await overlap.page.isDisabled('#login-submit'));
  await overlap.page.evaluate(() => document.querySelector('#login-form').requestSubmit());
  await overlap.page.evaluate(() => document.getElementById('logout').click());
  await overlap.page.waitForTimeout(250);
  check('overlapping login and logout attempts cannot issue a second auth request', loginRequests === 1);
  releaseLogin();
  await loginDone;
  await overlap.page.waitForSelector('#workspace:not(.hidden)');
  check('only the first login response can establish the workspace', loginRequests === 1 && await overlap.page.locator('#workspace').isVisible());
  await overlap.page.click('#logout');
  await overlap.page.waitForSelector('#login-panel:not(.hidden)');
  check('serialized auth still allows an acknowledged logout', await overlap.page.locator('#workspace').isHidden());
  await overlap.context.close();

  // ---- no-JS / module-load failure: native forms must never put credentials in the URL ----
  const formAttrs = await staff.page.evaluate(() => [...document.querySelectorAll('form')].map((form) => ({ method: form.method, action: form.getAttribute('action') })));
  check('every form uses the safe POST fallback action', formAttrs.every((form) => form.method === 'post' && form.action === '/collecte/native-refusal'), JSON.stringify(formAttrs));

  const nojs = await newPage({ width: 390, height: 844 }, { javaScriptEnabled: false });
  await nojs.page.goto(`${local}/`);
  await nojs.page.fill('#username', 'owner');
  await nojs.page.fill('#password', PASSWORD);
  await Promise.all([nojs.page.waitForNavigation(), nojs.page.click('#login-submit')]);
  check('no-JS login uses a POST fallback URL without query data', nojs.page.url().endsWith('/collecte/native-refusal') && !nojs.page.url().includes('?'));
  check('no-JS login does not leak the password into URL or page', !nojs.page.url().includes(PASSWORD) && !(await nojs.page.content()).includes(PASSWORD));
  check('no-JS fallback states that nothing was stored', /JavaScript requis/.test(await nojs.page.textContent('body')));
  check('no-JS page keeps one concise personal-data notice', /renseignements personnels/i.test(await nojs.page.textContent('body')));

  const broken = await newPage({ width: 390, height: 844 });
  await broken.context.route('**/collecte/staff.js', (route) => route.abort());
  await broken.page.goto(`${local}/`);
  await broken.page.fill('#username', 'owner');
  await broken.page.fill('#password', PASSWORD);
  await Promise.all([broken.page.waitForNavigation(), broken.page.click('#login-submit')]);
  check('module-load failure uses the POST fallback without query data', broken.page.url().endsWith('/collecte/native-refusal') && !broken.page.url().includes('?'));
  check('module-load failure does not leak the password into URL or page', !broken.page.url().includes(PASSWORD) && !(await broken.page.content()).includes(PASSWORD));

  // ---- profile switching and late responses ----
  const alpha = seed('Profil Alpha Navigateur', '1985-04-12', 'days');
  const beta = seed('Profil Beta Navigateur', '1990-05-13', 'longer');
  await staff.page.goto(`${local}/`);
  await staff.page.waitForSelector('#workspace:not(.hidden)');
  await selectProfile(staff.page, 'Profil Alpha Navigateur', '1985-04-12');
  await staff.page.waitForSelector('#session-list li button');
  await staff.page.click('#session-list li button');
  await staff.page.waitForSelector('#session-detail:not(.hidden)');

  let releaseLookup;
  const lookupGate = new Promise((resolve) => { releaseLookup = resolve; });
  await staff.page.route('**/collecte/api/patients/resolve', async (route) => { await lookupGate; await route.continue(); });
  await staff.page.fill('#ramq', '');
  await staff.page.fill('#fullname', 'Profil Beta Navigateur');
  await staff.page.fill('#dob', '1990-05-13');
  await staff.page.click('#search-patient');
  await staff.page.waitForFunction(() => document.querySelector('#patient-selected')?.classList.contains('hidden'));
  check('profile switch clears the previous session detail before the response', await staff.page.locator('#session-detail').isHidden());
  check('profile switch clears the previous display link', await staff.page.locator('#open-display').isHidden());
  releaseLookup();
  await staff.page.waitForFunction(() => !document.querySelector('#patient-selected')?.classList.contains('hidden')
    || !document.querySelector('#confirm-patient')?.classList.contains('hidden'), null, { timeout: 8000 });
  if (await staff.page.locator('#confirm-patient').isVisible()) await staff.page.click('#confirm-patient');
  await staff.page.waitForFunction(() => !document.querySelector('#patient-selected')?.classList.contains('hidden'));
  await staff.page.unroute('**/collecte/api/patients/resolve');
  check('late lookup resolves only to the new profile', /Profil Beta Navigateur/.test(await staff.page.textContent('#patient-selected')));
  check('new profile does not inherit the old session detail', await staff.page.locator('#session-detail').isHidden());

  await staff.page.fill('#ramq', '');
  await staff.page.fill('#fullname', 'Profil Inexistant Navigateur');
  await staff.page.fill('#dob', '1970-01-01');
  await staff.page.click('#search-patient');
  await staff.page.waitForFunction(() => /Aucun profil correspondant/.test(document.querySelector('#patient-message')?.textContent ?? ''));
  check('failed lookup clears the selected profile and issue controls',
    await staff.page.locator('#patient-selected').isHidden()
    && await staff.page.locator('#invitation-panel').isHidden()
    && await staff.page.locator('#open-display').isHidden());

  await selectProfile(staff.page, 'Profil Alpha Navigateur', '1985-04-12');
  await staff.page.waitForSelector('#session-list li button');
  let releaseSession;
  const sessionGate = new Promise((resolve) => { releaseSession = resolve; });
  await staff.page.route('**/collecte/api/sessions/*', async (route) => { await sessionGate; await route.continue(); });
  await staff.page.click('#session-list li button');
  await selectProfile(staff.page, 'Profil Beta Navigateur', '1990-05-13');
  releaseSession();
  await staff.page.waitForTimeout(600);
  await staff.page.unroute('**/collecte/api/sessions/*');
  check('late session detail is ignored after a profile switch', await staff.page.locator('#session-detail').isHidden());

  await selectProfile(staff.page, 'Profil Alpha Navigateur', '1985-04-12');
  await staff.page.waitForSelector('#session-list li button');
  await staff.page.click('#session-list li button');
  await staff.page.waitForSelector('#session-detail:not(.hidden)');
  await staff.page.fill('#annotation-note', 'Annotation ciblée Alpha');
  let annotationStarted;
  const annotationGate = new Promise((resolve) => { annotationStarted = resolve; });
  let releaseAnnotation;
  const annotationRelease = new Promise((resolve) => { releaseAnnotation = resolve; });
  await staff.page.route('**/collecte/api/sessions/*/annotations', async (route) => {
    annotationStarted();
    await annotationRelease;
    await route.continue();
  });
  await staff.page.click('#annotation-submit');
  await annotationGate;
  await selectProfile(staff.page, 'Profil Beta Navigateur', '1990-05-13');
  releaseAnnotation();
  await staff.page.waitForTimeout(600);
  await staff.page.unroute('**/collecte/api/sessions/*/annotations');
  check('late annotation response never renders under the new profile', await staff.page.locator('#annotation-message').isHidden());
  const alphaDetail = service.staffSession({ sessionId: alpha.session.id });
  const betaDetail = service.staffSession({ sessionId: beta.session.id });
  check('annotation was applied to the originally targeted session', alphaDetail.annotations.some((item) => item.note === 'Annotation ciblée Alpha'));
  check('the other profile has no mixed annotation', betaDetail.annotations.length === 0);

  await selectProfile(staff.page, 'Profil Alpha Navigateur', '1985-04-12');
  await staff.page.waitForSelector('#session-list li button');
  await staff.page.click('#session-list li button');
  await staff.page.waitForSelector('#session-detail:not(.hidden)');
  let releaseEnd;
  const endGate = new Promise((resolve) => { releaseEnd = resolve; });
  await staff.page.route('**/collecte/api/sessions/*/end', async (route) => { await endGate; await route.continue(); });
  await staff.page.click('#end-session');
  await selectProfile(staff.page, 'Profil Beta Navigateur', '1990-05-13');
  releaseEnd();
  await staff.page.waitForTimeout(600);
  await staff.page.unroute('**/collecte/api/sessions/*/end');
  check('late end-session response is ignored after a profile switch', await staff.page.locator('#session-detail').isHidden());
  check('end-session targeted the session visible when clicked', service.staffSession({ sessionId: alpha.session.id }).session.state === 'ended');
  check('the other profile session stays open', service.staffSession({ sessionId: beta.session.id }).session.state === 'open');

  // Same profile, two sessions: a delayed second read must not leave the first detail actionable.
  const dual = service.resolvePatient({ name: 'Profil Deux Sessions', dateOfBirth: '1975-07-08', createConfirmed: true }).patient;
  const addSession = (onset, narrative) => {
    const issued = service.issueInvitation({ patientId: dual.id });
    const redeemed = service.redeem({ token: issued.token });
    service.save({ sessionToken: redeemed.sessionToken, revision: 0, answers: { onset }, narrative });
    return redeemed.session;
  };
  const dualA = addSession('days', 'Session A originale');
  const dualB = addSession('longer', 'Session B originale');
  await selectProfile(staff.page, 'Profil Deux Sessions', '1975-07-08');
  await staff.page.waitForSelector(`[data-session-id="${dualA.id}"]`);
  await staff.page.click(`[data-session-id="${dualA.id}"]`);
  await staff.page.waitForSelector('#session-detail:not(.hidden)');
  check('first session detail is loaded', /Session A originale/.test(await staff.page.textContent('#narrative-text')));

  let releaseDual;
  let dualHandled;
  const dualGate = new Promise((resolve) => { releaseDual = resolve; });
  const dualDone = new Promise((resolve) => { dualHandled = resolve; });
  const dualPattern = `**/collecte/api/sessions/${dualB.id}`;
  await staff.page.route(dualPattern, async (route) => { await dualGate; await route.continue(); dualHandled(); });
  await staff.page.click(`[data-session-id="${dualB.id}"]`);
  await staff.page.waitForFunction(() => document.querySelector('#session-detail')?.classList.contains('hidden'));
  check('second session load clears the first detail immediately', await staff.page.locator('#session-detail').isHidden());
  check('session actions are disabled until the loaded detail matches', await staff.page.isDisabled('#annotation-submit') && await staff.page.isDisabled('#end-session'));
  await staff.page.evaluate(() => document.querySelector('#annotation-submit')?.click());
  await staff.page.waitForTimeout(300);
  check('a forced click on the loading detail cannot annotate the previous session', service.staffSession({ sessionId: dualA.id }).annotations.length === 0);
  releaseDual();
  await dualDone;
  await staff.page.unroute(dualPattern);
  await staff.page.waitForSelector('#session-detail:not(.hidden)');
  check('loaded detail is the selected second session', /Session B originale/.test(await staff.page.textContent('#narrative-text')));
  check('session actions re-enable only for the loaded selected session', !(await staff.page.isDisabled('#annotation-submit')));

  await staff.page.fill('#annotation-note', 'Annotation session B');
  await staff.page.click('#annotation-submit');
  await staff.page.waitForFunction(() => /Annotation ajoutée/.test(document.querySelector('#annotation-message')?.textContent ?? ''));
  check('annotation targets only the loaded selected session', service.staffSession({ sessionId: dualB.id }).annotations.some((item) => item.note === 'Annotation session B'));
  check('the other same-profile session is untouched', service.staffSession({ sessionId: dualA.id }).annotations.length === 0);

  // Annotation drafts are bound to the visible session and delayed acks cannot clear newer drafts.
  await staff.page.click(`[data-session-id="${dualA.id}"]`);
  await staff.page.waitForSelector('#session-detail:not(.hidden)');
  check('switching sessions clears the previous annotation draft', (await staff.page.inputValue('#annotation-note')) === '');
  await staff.page.fill('#annotation-note', 'Brouillon A à ne pas reporter');
  await staff.page.click(`[data-session-id="${dualB.id}"]`);
  await staff.page.waitForSelector('#session-detail:not(.hidden)');
  check('new session does not receive the previous draft', (await staff.page.inputValue('#annotation-note')) === '');

  await staff.page.fill('#annotation-note', 'Brouillon B soumis');
  let releaseDraftAck;
  let draftAckStarted;
  const draftGate = new Promise((resolve) => { releaseDraftAck = resolve; });
  const draftStarted = new Promise((resolve) => { draftAckStarted = resolve; });
  await staff.page.route('**/collecte/api/sessions/*/annotations', async (route) => {
    draftAckStarted();
    await draftGate;
    await route.continue();
  });
  await staff.page.click('#annotation-submit');
  await draftStarted;
  await staff.page.fill('#annotation-note', 'Brouillon B plus récent');
  releaseDraftAck();
  await staff.page.waitForFunction(() => /Annotation ajoutée/.test(document.querySelector('#annotation-message')?.textContent ?? ''));
  check('delayed annotation ack does not clear a newer draft', (await staff.page.inputValue('#annotation-note')) === 'Brouillon B plus récent');
  check('the submitted snapshot, not the newer draft, reached the server', service.staffSession({ sessionId: dualB.id }).annotations.some((item) => item.note === 'Brouillon B soumis'));
  await staff.page.unroute('**/collecte/api/sessions/*/annotations');

  await staff.page.click(`[data-session-id="${dualA.id}"]`);
  await staff.page.waitForSelector('#session-detail:not(.hidden)');
  check('returning to another session still clears the draft', (await staff.page.inputValue('#annotation-note')) === '');
  await staff.page.fill('#annotation-note', 'Annotation A retardée');
  let releaseLateAck;
  let lateAckStarted;
  const lateGate = new Promise((resolve) => { releaseLateAck = resolve; });
  const lateStarted = new Promise((resolve) => { lateAckStarted = resolve; });
  await staff.page.route('**/collecte/api/sessions/*/annotations', async (route) => {
    lateAckStarted();
    await lateGate;
    await route.continue();
  });
  await staff.page.click('#annotation-submit');
  await lateStarted;
  await staff.page.click(`[data-session-id="${dualB.id}"]`);
  await staff.page.waitForSelector('#session-detail:not(.hidden)');
  await staff.page.fill('#annotation-note', 'Brouillon B conservé');
  releaseLateAck();
  await staff.page.waitForTimeout(500);
  await staff.page.unroute('**/collecte/api/sessions/*/annotations');
  check('late ack from another session cannot clear the current draft', (await staff.page.inputValue('#annotation-note')) === 'Brouillon B conservé');
  check('late annotation targeted the session that was submitted', service.staffSession({ sessionId: dualA.id }).annotations.some((item) => item.note === 'Annotation A retardée'));
  check('late annotation did not leak into the newly visible session', !service.staffSession({ sessionId: dualB.id }).annotations.some((item) => item.note === 'Annotation A retardée'));

  await selectProfile(staff.page, 'Profil Alpha Navigateur', '1985-04-12');
  await staff.page.click('#create-invitation');
  await staff.page.waitForSelector('#open-display:not(.hidden)');
  const alphaDisplay = await staff.page.getAttribute('#open-display', 'href');
  await selectProfile(staff.page, 'Profil Beta Navigateur', '1990-05-13');
  check('profile switch clears the old QR display link',
    await staff.page.locator('#open-display').isHidden()
    && (await staff.page.getAttribute('#open-display', 'href')) === '/collecte/display');
  await staff.page.click('#create-invitation');
  await staff.page.waitForSelector('#open-display:not(.hidden)');
  const betaDisplay = await staff.page.getAttribute('#open-display', 'href');
  check('new profile gets its own QR display link', betaDisplay !== alphaDisplay && betaDisplay.includes('invitation='));

  // ---- patient conflict / lost response ----
  const conflictSeed = seed('Profil Conflit Navigateur', '1978-08-09', 'days');
  const conflictPhone = await newPage({ width: 390, height: 844 });
  await conflictPhone.page.goto(`${local}/p#s=${conflictSeed.sessionToken}`);
  await conflictPhone.page.waitForSelector('#patient-form:not(.hidden)');
  const serverBefore = service.form({ sessionToken: conflictSeed.sessionToken }).form;
  service.save({ sessionToken: conflictSeed.sessionToken, revision: serverBefore.revision, answers: { onset: 'longer' }, narrative: 'Version serveur explicite' });
  await conflictPhone.page.check('#q-onset-days');
  await conflictPhone.page.fill('#narrative', 'Édition locale plus récente');
  await conflictPhone.page.waitForFunction(() => !document.querySelector('#conflict')?.classList.contains('hidden'), null, { timeout: 8000 });
  check('conflict keeps the local narrative instead of auto-reloading the server version',
    (await conflictPhone.page.inputValue('#narrative')) === 'Édition locale plus récente'
    && !/Version serveur explicite/.test(await conflictPhone.page.textContent('#conflict')));
  check('submit is blocked until the conflict is reconciled', await conflictPhone.page.isDisabled('#submit'));
  await conflictPhone.page.click('#conflict-keep');
  await conflictPhone.page.waitForFunction(() => document.querySelector('#conflict')?.classList.contains('hidden')
    && /Enregistré|Saved/.test(document.querySelector('#save-state')?.textContent ?? ''), null, { timeout: 8000 });
  const merged = service.form({ sessionToken: conflictSeed.sessionToken }).form;
  check('explicit keep-mine saves the local edit on the server revision', merged.narrative === 'Édition locale plus récente');
  await conflictPhone.page.reload();
  await conflictPhone.page.waitForSelector('#patient-form:not(.hidden)');
  check('reload shows the saved local edit without loss', (await conflictPhone.page.inputValue('#narrative')) === 'Édition locale plus récente');

  const lostSeed = seed('Profil Perdu Navigateur', '1982-09-10', 'days');
  const lostPhone = await newPage({ width: 390, height: 844 });
  await lostPhone.page.goto(`${local}/p#s=${lostSeed.sessionToken}`);
  await lostPhone.page.waitForSelector('#patient-form:not(.hidden)');
  let firstSave = true;
  await lostPhone.page.route('**/collecte/api/pad/save', async (route) => {
    if (firstSave) {
      firstSave = false;
      await route.fetch();
      await route.abort('failed');
    } else {
      await route.continue();
    }
  });
  await lostPhone.page.check('#q-severity-mild');
  await lostPhone.page.fill('#narrative', 'Réponse perdue mais commitée');
  await lostPhone.page.waitForTimeout(1800);
  check('lost save response keeps the local text', (await lostPhone.page.inputValue('#narrative')) === 'Réponse perdue mais commitée');
  await lostPhone.page.fill('#narrative', 'Édition après réponse perdue');
  let afterLost = service.form({ sessionToken: lostSeed.sessionToken }).form;
  for (let attempt = 0; attempt < 30 && afterLost.narrative !== 'Édition après réponse perdue'; attempt++) {
    await lostPhone.page.waitForTimeout(200);
    afterLost = service.form({ sessionToken: lostSeed.sessionToken }).form;
  }
  check('newer local edit survives a lost response and is saved', afterLost.narrative === 'Édition après réponse perdue', afterLost.narrative);
  await lostPhone.page.unroute('**/collecte/api/pad/save');

  const retrySeed = seed('Profil Reprise Navigateur', '1984-11-12', 'days');
  const retryPhone = await newPage({ width: 390, height: 844 });
  await retryPhone.page.goto(`${local}/p#s=${retrySeed.sessionToken}`);
  await retryPhone.page.waitForSelector('#patient-form:not(.hidden)');
  let firstRetrySave = true;
  await retryPhone.page.route('**/collecte/api/pad/save', async (route) => {
    if (firstRetrySave) {
      firstRetrySave = false;
      await route.abort('failed');
    } else {
      await route.continue();
    }
  });
  await retryPhone.page.check('#q-severity-mild');
  await retryPhone.page.fill('#narrative', 'Sauvegarde avant livraison interrompue');
  let retried = service.form({ sessionToken: retrySeed.sessionToken }).form;
  for (let attempt = 0; attempt < 40 && retried.narrative !== 'Sauvegarde avant livraison interrompue'; attempt++) {
    await retryPhone.page.waitForTimeout(200);
    retried = service.form({ sessionToken: retrySeed.sessionToken }).form;
  }
  check('pre-delivery save failure retries the exact operation without editing', retried.narrative === 'Sauvegarde avant livraison interrompue');
  check('retry did not create a false conflict', await retryPhone.page.locator('#conflict').isHidden());
  await retryPhone.page.unroute('**/collecte/api/pad/save');

  const oldSnapshotSeed = seed('Profil Instantané Navigateur', '1981-12-13', 'days');
  const oldSnapshotPhone = await newPage({ width: 390, height: 844 });
  await oldSnapshotPhone.page.goto(`${local}/p#s=${oldSnapshotSeed.sessionToken}`);
  await oldSnapshotPhone.page.waitForSelector('#patient-form:not(.hidden)');
  let releaseOldSnapshot;
  let oldSnapshotHandled;
  const oldSnapshotGate = new Promise((resolve) => { releaseOldSnapshot = resolve; });
  const oldSnapshotDone = new Promise((resolve) => { oldSnapshotHandled = resolve; });
  let firstOldSave = true;
  await oldSnapshotPhone.page.route('**/collecte/api/pad/save', async (route) => {
    if (!firstOldSave) { await route.continue(); return; }
    firstOldSave = false;
    const response = await route.fetch();
    await oldSnapshotGate;
    await route.fulfill({ response });
    oldSnapshotHandled();
  });
  await oldSnapshotPhone.page.check('#q-severity-mild');
  await oldSnapshotPhone.page.fill('#narrative', 'Ancien instantané');
  await oldSnapshotPhone.page.waitForTimeout(900);
  await oldSnapshotPhone.page.fill('#narrative', 'Nouvelle édition pendant la réponse');
  releaseOldSnapshot();
  await oldSnapshotDone;
  let oldSnapshotForm = service.form({ sessionToken: oldSnapshotSeed.sessionToken }).form;
  for (let attempt = 0; attempt < 30 && oldSnapshotForm.narrative !== 'Nouvelle édition pendant la réponse'; attempt++) {
    await oldSnapshotPhone.page.waitForTimeout(200);
    oldSnapshotForm = service.form({ sessionToken: oldSnapshotSeed.sessionToken }).form;
  }
  check('delayed old save snapshot cannot regress a newer edit', oldSnapshotForm.narrative === 'Nouvelle édition pendant la réponse', oldSnapshotForm.narrative);
  check('revision remains monotonic after the delayed response', oldSnapshotForm.revision >= 2);
  check('delayed old snapshot did not create a false conflict', await oldSnapshotPhone.page.locator('#conflict').isHidden());
  await oldSnapshotPhone.page.unroute('**/collecte/api/pad/save');

  const freezeSeed = seed('Profil Gel Navigateur', '1980-01-14', 'days');
  const freezePhone = await newPage({ width: 390, height: 844 });
  await freezePhone.page.goto(`${local}/p#s=${freezeSeed.sessionToken}`);
  await freezePhone.page.waitForSelector('#patient-form:not(.hidden)');
  let releaseSubmit;
  let submitStarted;
  const submitGate = new Promise((resolve) => { releaseSubmit = resolve; });
  const submitStartedGate = new Promise((resolve) => { submitStarted = resolve; });
  await freezePhone.page.route('**/collecte/api/pad/submit', async (route) => {
    submitStarted();
    await submitGate;
    await route.continue();
  });
  await freezePhone.page.fill('#narrative', 'Instantané soumis');
  await freezePhone.page.waitForTimeout(900);
  await freezePhone.page.click('#submit');
  await submitStartedGate;
  check('submit freezes every editable control', await freezePhone.page.isDisabled('#q-onset-days')
    && await freezePhone.page.isDisabled('#narrative')
    && await freezePhone.page.isDisabled('#language')
    && await freezePhone.page.isDisabled('#end-session')
    && await freezePhone.page.isDisabled('#mismatch-note')
    && await freezePhone.page.isDisabled('#submit'));
  check('frozen form is marked busy and submit is disabled', await freezePhone.page.getAttribute('#patient-form', 'aria-busy') === 'true');
  await freezePhone.page.evaluate(() => {
    const narrative = document.querySelector('#narrative');
    narrative.value = 'Tentative pendant envoi';
    narrative.dispatchEvent(new Event('input', { bubbles: true }));
  });
  releaseSubmit();
  await freezePhone.page.waitForSelector('#done:not(.hidden)');
  const submittedFreeze = service.form({ sessionToken: freezeSeed.sessionToken }).form;
  check('submitted snapshot ignores edits attempted during the pending submit', submittedFreeze.status === 'submitted' && submittedFreeze.narrative === 'Instantané soumis', JSON.stringify(submittedFreeze.narrative));
  await freezePhone.page.unroute('**/collecte/api/pad/submit');

  const submitFailSeed = seed('Profil Échec Envoi', '1979-02-15', 'days');
  const submitFailPhone = await newPage({ width: 390, height: 844 });
  await submitFailPhone.page.goto(`${local}/p#s=${submitFailSeed.sessionToken}`);
  await submitFailPhone.page.waitForSelector('#patient-form:not(.hidden)');
  await submitFailPhone.page.fill('#narrative', 'À réessayer');
  await submitFailPhone.page.waitForTimeout(900);
  let firstSubmit = true;
  await submitFailPhone.page.route('**/collecte/api/pad/submit', async (route) => {
    if (firstSubmit) { firstSubmit = false; await route.abort('failed'); return; }
    await route.continue();
  });
  submitFailPhone.network.ignore += 1;
  await submitFailPhone.page.click('#submit');
  await submitFailPhone.page.waitForFunction(() => !document.querySelector('#error')?.classList.contains('hidden'));
  check('submit network failure restores all editable controls', !(await submitFailPhone.page.isDisabled('#narrative'))
    && !(await submitFailPhone.page.isDisabled('#q-onset-days'))
    && !(await submitFailPhone.page.isDisabled('#language'))
    && !(await submitFailPhone.page.isDisabled('#submit')));
  check('submit network failure preserves the draft', (await submitFailPhone.page.inputValue('#narrative')) === 'À réessayer');
  await submitFailPhone.page.click('#submit');
  await submitFailPhone.page.waitForSelector('#done:not(.hidden)');
  check('submit can be retried after a network failure', (await service.form({ sessionToken: submitFailSeed.sessionToken }).form).status === 'submitted');
  await submitFailPhone.page.unroute('**/collecte/api/pad/submit');

  // A submit that the server committed but whose response was lost must not unlock the form.
  const lostAckSeed = seed('Profil Accusé Perdu', '1982-03-16', 'days');
  const lostAckPhone = await newPage({ width: 390, height: 844 });
  await lostAckPhone.page.goto(`${local}/p#s=${lostAckSeed.sessionToken}`);
  await lostAckPhone.page.waitForSelector('#patient-form:not(.hidden)');
  await lostAckPhone.page.fill('#narrative', 'Instantané commité sans accusé');
  await lostAckPhone.page.waitForTimeout(900);
  let lostCommitSeen = false;
  let releaseReconcile;
  let reconcileStarted;
  const reconcileGate = new Promise((resolve) => { releaseReconcile = resolve; });
  const reconcileStartedGate = new Promise((resolve) => { reconcileStarted = resolve; });
  await lostAckPhone.page.route('**/collecte/api/pad/submit', async (route) => {
    await route.fetch(); // the server commits; the browser never sees the response
    lostCommitSeen = true;
    await route.abort('failed');
  });
  await lostAckPhone.page.route('**/collecte/api/pad/form', async (route) => {
    if (!lostCommitSeen) { await route.continue(); return; }
    reconcileStarted();
    await reconcileGate;
    await route.continue();
  });
  lostAckPhone.network.ignore += 1;
  await lostAckPhone.page.click('#submit');
  await reconcileStartedGate;
  check('a committed submit with a lost ack keeps every control locked', await lostAckPhone.page.isDisabled('#narrative')
    && await lostAckPhone.page.isDisabled('#q-onset-days')
    && await lostAckPhone.page.isDisabled('#language')
    && await lostAckPhone.page.getAttribute('#patient-form', 'aria-busy') === 'true');
  check('the ambiguous submit shows an explicit pending state instead of success', await lostAckPhone.page.locator('#submit-pending').isVisible()
    && await lostAckPhone.page.locator('#done').isHidden());
  await lostAckPhone.page.evaluate(() => {
    const narrative = document.querySelector('#narrative');
    narrative.value = 'Édition tentée pendant la réconciliation';
    narrative.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const lostAckStored = service.form({ sessionToken: lostAckSeed.sessionToken }).form;
  check('the committed immutable snapshot is what the server holds', lostAckStored.status === 'submitted'
    && lostAckStored.narrative === 'Instantané commité sans accusé', JSON.stringify(lostAckStored.status));
  releaseReconcile();
  await lostAckPhone.page.waitForSelector('#done:not(.hidden)');
  const lostSummary = await lostAckPhone.page.textContent('#submitted-summary');
  check('reconciliation shows the stored server snapshot', /Instantané commité sans accusé/.test(lostSummary ?? ''), lostSummary ?? '');
  check('the pending panel disappears once the outcome is known', await lostAckPhone.page.locator('#submit-pending').isHidden());
  const lostLocal = await lostAckPhone.page.textContent('#submitted-local');
  check('an edit made during the unknown window is shown, not silently discarded', /Édition tentée pendant la réconciliation/.test(lostLocal ?? ''), lostLocal ?? '');
  check('that edit never replaced the immutable submission', service.form({ sessionToken: lostAckSeed.sessionToken }).form.narrative === 'Instantané commité sans accusé');
  await lostAckPhone.page.unroute('**/collecte/api/pad/submit');
  await lostAckPhone.page.unroute('**/collecte/api/pad/form');

  const lostRefreshSeed = seed('Profil Recharge Envoi', '1984-06-18', 'days');
  const lostRefreshPhone = await newPage({ width: 390, height: 844 });
  await lostRefreshPhone.page.goto(`${local}/p#s=${lostRefreshSeed.sessionToken}`);
  await lostRefreshPhone.page.waitForSelector('#patient-form:not(.hidden)');
  await lostRefreshPhone.page.fill('#narrative', 'Instantané après recharge');
  await lostRefreshPhone.page.waitForTimeout(900);
  let refreshCommitSeen = false;
  await lostRefreshPhone.page.route('**/collecte/api/pad/submit', async (route) => {
    await route.fetch();
    refreshCommitSeen = true;
    await route.abort('failed');
  });
  await lostRefreshPhone.page.route('**/collecte/api/pad/form', async (route) => {
    if (!refreshCommitSeen) { await route.continue(); return; }
    await route.abort('failed');
  });
  lostRefreshPhone.network.ignore += 2;
  await lostRefreshPhone.page.click('#submit');
  await lostRefreshPhone.page.waitForSelector('#submit-pending:not(.hidden)');
  check('a failed reconciliation stays read-only with retry and reconcile offered', await lostRefreshPhone.page.isDisabled('#narrative')
    && !(await lostRefreshPhone.page.isDisabled('#submit-retry'))
    && !(await lostRefreshPhone.page.isDisabled('#submit-reconcile')));
  await lostRefreshPhone.page.unroute('**/collecte/api/pad/submit');
  await lostRefreshPhone.page.unroute('**/collecte/api/pad/form');
  await lostRefreshPhone.page.reload();
  await lostRefreshPhone.page.waitForSelector('#done:not(.hidden)');
  const refreshSummary = await lostRefreshPhone.page.textContent('#submitted-summary');
  check('a reload after a lost ack resolves to the committed server snapshot', /Instantané après recharge/.test(refreshSummary ?? ''), refreshSummary ?? '');
  check('a resolved reload hides the pending panel', await lostRefreshPhone.page.locator('#submit-pending').isHidden());

  const retryUnknownSeed = seed('Profil Réessai Inconnu', '1987-07-19', 'days');
  const retryUnknownPhone = await newPage({ width: 390, height: 844 });
  await retryUnknownPhone.page.goto(`${local}/p#s=${retryUnknownSeed.sessionToken}`);
  await retryUnknownPhone.page.waitForSelector('#patient-form:not(.hidden)');
  await retryUnknownPhone.page.fill('#narrative', 'Envoi réessayé');
  await retryUnknownPhone.page.waitForTimeout(900);
  let unknownSubmitAttempts = 0;
  await retryUnknownPhone.page.route('**/collecte/api/pad/submit', async (route) => {
    unknownSubmitAttempts += 1;
    await route.abort('failed');
  });
  await retryUnknownPhone.page.route('**/collecte/api/pad/form', async (route) => {
    if (unknownSubmitAttempts === 1) { await route.abort('failed'); return; }
    await route.continue();
  });
  retryUnknownPhone.network.ignore += 3;
  await retryUnknownPhone.page.click('#submit');
  await retryUnknownPhone.page.waitForSelector('#submit-pending:not(.hidden)');
  check('an unknown outcome after a never-delivered submit stays locked', await retryUnknownPhone.page.isDisabled('#narrative')
    && await retryUnknownPhone.page.locator('#done').isHidden());
  await retryUnknownPhone.page.unroute('**/collecte/api/pad/submit');
  await retryUnknownPhone.page.unroute('**/collecte/api/pad/form');
  await retryUnknownPhone.page.click('#submit-retry');
  await retryUnknownPhone.page.waitForSelector('#done:not(.hidden)');
  check('retrying the frozen submission commits exactly the captured snapshot', (await service.form({ sessionToken: retryUnknownSeed.sessionToken }).form).narrative === 'Envoi réessayé');

  const staleSeed = seed('Profil Autre Appareil', '1983-05-17', 'days');
  const stalePhone = await newPage({ width: 390, height: 844 });
  await stalePhone.page.goto(`${local}/p#s=${staleSeed.sessionToken}`);
  await stalePhone.page.waitForSelector('#patient-form:not(.hidden)');
  const sealed = service.form({ sessionToken: staleSeed.sessionToken }).form;
  service.submit({
    sessionToken: staleSeed.sessionToken, revision: sealed.revision,
    answers: sealed.answers, narrative: 'Version du premier appareil', submissionId: randomUUID(),
  });
  await stalePhone.page.fill('#narrative', 'Texte local plus récent');
  await stalePhone.page.waitForSelector('#done:not(.hidden)');
  const staleSummary = await stalePhone.page.textContent('#submitted-summary');
  check('a save refused as already-submitted shows the immutable server snapshot', /Version du premier appareil/.test(staleSummary ?? ''), staleSummary ?? '');
  const staleLocal = await stalePhone.page.textContent('#submitted-local');
  check('the refused local edit stays visible with the server-snapshot note', /Texte local plus récent/.test(staleLocal ?? ''), staleLocal ?? '');
  check('the refused local edit did not replace the submission', service.form({ sessionToken: staleSeed.sessionToken }).form.narrative === 'Version du premier appareil');

  // Cross-patient guard: an unresolved pending payload must never follow a new session token.
  const alphaSeed = seed('Profil Alpha Fuite', '1970-01-02', 'days');
  const betaSeed = seed('Profil Beta Cible', '1971-02-03', 'days');
  const leakPhone = await newPage({ width: 390, height: 844 });
  await leakPhone.page.goto(`${local}/p#s=${alphaSeed.sessionToken}`);
  await leakPhone.page.waitForSelector('#patient-form:not(.hidden)');
  let leakSubmit = 0;
  await leakPhone.page.route('**/collecte/api/pad/submit', async (route) => {
    leakSubmit += 1;
    await route.abort('failed');
  });
  await leakPhone.page.route('**/collecte/api/pad/form', async (route) => {
    if (leakSubmit === 0) { await route.continue(); return; }
    await route.abort('failed');
  });
  leakPhone.network.ignore += 2;
  await leakPhone.page.fill('#narrative', 'Données Alpha non enregistrées');
  await leakPhone.page.click('#submit');
  await leakPhone.page.waitForSelector('#submit-pending:not(.hidden)');
  const alphaPending = await leakPhone.page.evaluate(() => sessionStorage.getItem('collecte:pending-submit'));
  check('the unresolved submit keeps a snapshot bound to its session', Boolean(alphaPending)
    && JSON.parse(alphaPending).sessionToken === alphaSeed.sessionToken, alphaPending ?? 'none');
  check('the aborted submit never reached the server', service.form({ sessionToken: alphaSeed.sessionToken }).form.narrative !== 'Données Alpha non enregistrées');
  await leakPhone.page.unroute('**/collecte/api/pad/submit');
  await leakPhone.page.unroute('**/collecte/api/pad/form');
  // A new document with a different session token is the same-tab navigation that must not leak.
  await leakPhone.page.goto(`${local}/p#s=${betaSeed.sessionToken}`);
  await leakPhone.page.reload();
  await leakPhone.page.waitForSelector('#patient-form:not(.hidden)');
  check('switching sessions discards the other session pending payload', await leakPhone.page.evaluate(() => sessionStorage.getItem('collecte:pending-submit')) === null);
  check('the new session shows only its own draft', (await leakPhone.page.inputValue('#narrative')) === 'Récit Profil Beta Cible', await leakPhone.page.inputValue('#narrative'));
  check('the pending panel and retry are not offered in the new session', await leakPhone.page.locator('#submit-pending').isHidden()
    && await leakPhone.page.locator('#submit-retry').isHidden());
  const betaAfter = service.form({ sessionToken: betaSeed.sessionToken }).form;
  check('the other patient payload never reaches the new session', betaAfter.narrative === 'Récit Profil Beta Cible' && betaAfter.status === 'draft', JSON.stringify(betaAfter.narrative));

  // Emulated copied tab: sessionStorage carries Alpha's pending into Beta's tab.
  const copiedPhone = await newPage({ width: 390, height: 844 });
  await copiedPhone.page.goto(`${local}/p#s=${betaSeed.sessionToken}`);
  await copiedPhone.page.waitForSelector('#patient-form:not(.hidden)');
  await copiedPhone.page.evaluate((value) => sessionStorage.setItem('collecte:pending-submit', value), alphaPending);
  await copiedPhone.page.reload();
  await copiedPhone.page.waitForSelector('#patient-form:not(.hidden)');
  check('a copied tab cannot replay another session pending payload', await copiedPhone.page.evaluate(() => sessionStorage.getItem('collecte:pending-submit')) === null);
  check('the copied tab keeps the current session draft', (await copiedPhone.page.inputValue('#narrative')) === 'Récit Profil Beta Cible');
  check('the copied pending payload is never committed to the current session', service.form({ sessionToken: betaSeed.sessionToken }).form.narrative === 'Récit Profil Beta Cible');
  await copiedPhone.page.goto(`${local}/p#s=${alphaSeed.sessionToken}`);
  await copiedPhone.page.waitForSelector('#patient-form:not(.hidden)');
  check('returning to the originating session shows its own saved draft only', service.form({ sessionToken: alphaSeed.sessionToken }).form.narrative === 'Récit Profil Alpha Fuite');

  // A reload after a never-delivered submit restores the text typed before autosave.
  const reloadSeed = seed('Profil Recharge Brouillon', '1972-03-04', 'days');
  const reloadPhone = await newPage({ width: 390, height: 844 });
  await reloadPhone.page.goto(`${local}/p#s=${reloadSeed.sessionToken}`);
  await reloadPhone.page.waitForSelector('#patient-form:not(.hidden)');
  let reloadAttempts = 0;
  await reloadPhone.page.route('**/collecte/api/pad/submit', async (route) => {
    reloadAttempts += 1;
    await route.abort('failed');
  });
  await reloadPhone.page.route('**/collecte/api/pad/form', async (route) => {
    if (reloadAttempts === 0) { await route.continue(); return; }
    await route.abort('failed');
  });
  reloadPhone.network.ignore += 2;
  await reloadPhone.page.fill('#narrative', 'Texte tapé avant sauvegarde');
  check('the pre-submit text is not saved yet', service.form({ sessionToken: reloadSeed.sessionToken }).form.narrative !== 'Texte tapé avant sauvegarde');
  await reloadPhone.page.click('#submit');
  await reloadPhone.page.waitForSelector('#submit-pending:not(.hidden)');
  await reloadPhone.page.unroute('**/collecte/api/pad/submit');
  await reloadPhone.page.unroute('**/collecte/api/pad/form');
  await reloadPhone.page.reload();
  await reloadPhone.page.waitForSelector('#patient-form:not(.hidden)');
  check('a reload restores the bound local text instead of the older server draft', (await reloadPhone.page.inputValue('#narrative')) === 'Texte tapé avant sauvegarde', await reloadPhone.page.inputValue('#narrative'));
  check('the retained snapshot stays bound to the session after reload', await reloadPhone.page.evaluate(() => {
    const pending = JSON.parse(sessionStorage.getItem('collecte:pending-submit') || 'null');
    return Boolean(pending) && pending.narrative === 'Texte tapé avant sauvegarde';
  }));
  await reloadPhone.page.click('#submit');
  await reloadPhone.page.waitForSelector('#done:not(.hidden)');
  check('retrying after the reload persists the restored text', service.form({ sessionToken: reloadSeed.sessionToken }).form.narrative === 'Texte tapé avant sauvegarde');
  check('the resolved snapshot is cleared once the submission is confirmed', await reloadPhone.page.evaluate(() => sessionStorage.getItem('collecte:pending-submit')) === null);

  // A boot /form failure must not delete a recoverable pending snapshot.
  const bootFailSeed = seed('Profil Démarrage Hors Ligne', '1973-04-05', 'days');
  const bootFailPhone = await newPage({ width: 390, height: 844 });
  await bootFailPhone.page.goto(`${local}/p#s=${bootFailSeed.sessionToken}`);
  await bootFailPhone.page.waitForSelector('#patient-form:not(.hidden)');
  let bootFailSubmits = 0;
  await bootFailPhone.page.route('**/collecte/api/pad/submit', async (route) => {
    bootFailSubmits += 1;
    await route.abort('failed');
  });
  await bootFailPhone.page.route('**/collecte/api/pad/form', async (route) => {
    if (bootFailSubmits === 0) { await route.continue(); return; }
    await route.abort('failed');
  });
  bootFailPhone.network.ignore += 2;
  await bootFailPhone.page.fill('#narrative', 'Texte conservé hors ligne');
  await bootFailPhone.page.click('#submit');
  await bootFailPhone.page.waitForSelector('#submit-pending:not(.hidden)');
  const bootFailPending = await bootFailPhone.page.evaluate(() => JSON.parse(sessionStorage.getItem('collecte:pending-submit')));
  await bootFailPhone.page.unroute('**/collecte/api/pad/submit');
  await bootFailPhone.page.unroute('**/collecte/api/pad/form');
  await bootFailPhone.page.route('**/collecte/api/pad/form', (route) => route.abort('failed'));
  bootFailPhone.network.ignore += 1;
  await bootFailPhone.page.reload();
  await bootFailPhone.page.waitForSelector('#submit-pending:not(.hidden)');
  check('a failed boot keeps the bound pending snapshot', await bootFailPhone.page.evaluate(() => sessionStorage.getItem('collecte:pending-submit')) !== null);
  check('a failed boot re-displays the typed text read-only', (await bootFailPhone.page.inputValue('#narrative')) === 'Texte conservé hors ligne'
    && await bootFailPhone.page.isDisabled('#narrative'), await bootFailPhone.page.inputValue('#narrative'));
  check('a failed boot keeps retry and check available', !(await bootFailPhone.page.isDisabled('#submit-retry'))
    && !(await bootFailPhone.page.isDisabled('#submit-reconcile')));
  check('a failed boot does not claim the session expired', await bootFailPhone.page.locator('#error').isHidden());
  await bootFailPhone.page.unroute('**/collecte/api/pad/form');
  await bootFailPhone.page.reload();
  await bootFailPhone.page.waitForSelector('#patient-form:not(.hidden)');
  check('an online reload restores the bound text for editing', (await bootFailPhone.page.inputValue('#narrative')) === 'Texte conservé hors ligne');
  check('the pending snapshot identity survives the failed boot', (await bootFailPhone.page.evaluate(() => JSON.parse(sessionStorage.getItem('collecte:pending-submit') || 'null')?.id)) === bootFailPending.id);
  await bootFailPhone.page.click('#submit');
  await bootFailPhone.page.waitForSelector('#done:not(.hidden)');
  const bootFailStored = service.form({ sessionToken: bootFailSeed.sessionToken }).form;
  check('the retried submission stores the retained text', bootFailStored.narrative === 'Texte conservé hors ligne');
  check('the completion summary equals the stored snapshot', (await bootFailPhone.page.textContent('#submitted-summary')).includes('Texte conservé hors ligne'));

  // A confirmed session-unavailable response still clears the snapshot.
  const expirySeed = seed('Profil Session Expirée', '1976-07-08', 'days');
  const expiryPhone = await newPage({ width: 390, height: 844 });
  await expiryPhone.page.goto(`${local}/p#s=${expirySeed.sessionToken}`);
  await expiryPhone.page.waitForSelector('#patient-form:not(.hidden)');
  let expirySubmits = 0;
  await expiryPhone.page.route('**/collecte/api/pad/submit', async (route) => {
    expirySubmits += 1;
    await route.abort('failed');
  });
  await expiryPhone.page.route('**/collecte/api/pad/form', async (route) => {
    if (expirySubmits === 0) { await route.continue(); return; }
    await route.abort('failed');
  });
  expiryPhone.network.ignore += 2;
  await expiryPhone.page.fill('#narrative', 'Session terminée ailleurs');
  await expiryPhone.page.click('#submit');
  await expiryPhone.page.waitForSelector('#submit-pending:not(.hidden)');
  service.endSession({ sessionToken: expirySeed.sessionToken });
  await expiryPhone.page.unroute('**/collecte/api/pad/submit');
  await expiryPhone.page.unroute('**/collecte/api/pad/form');
  await expiryPhone.page.reload();
  await expiryPhone.page.waitForFunction(() => !document.querySelector('#error')?.classList.contains('hidden'));
  check('a confirmed session-unavailable clears the pending snapshot', await expiryPhone.page.evaluate(() => sessionStorage.getItem('collecte:pending-submit')) === null);
  check('a confirmed session-unavailable hides the retry affordances', await expiryPhone.page.locator('#submit-pending').isHidden());

  // A delayed check must not undo a successful retry.
  const raceSeed = seed('Profil Course Contrôle', '1974-05-06', 'days');
  const racePhone = await newPage({ width: 390, height: 844 });
  await racePhone.page.goto(`${local}/p#s=${raceSeed.sessionToken}`);
  await racePhone.page.waitForSelector('#patient-form:not(.hidden)');
  let raceSubmits = 0;
  await racePhone.page.route('**/collecte/api/pad/submit', async (route) => {
    raceSubmits += 1;
    await route.abort('failed');
  });
  await racePhone.page.route('**/collecte/api/pad/form', async (route) => {
    if (raceSubmits === 0) { await route.continue(); return; }
    await route.abort('failed');
  });
  racePhone.network.ignore += 3;
  await racePhone.page.fill('#narrative', 'Envoi course contrôle');
  await racePhone.page.click('#submit');
  await racePhone.page.waitForSelector('#submit-pending:not(.hidden)');
  await racePhone.page.unroute('**/collecte/api/pad/form');
  await racePhone.page.unroute('**/collecte/api/pad/submit');
  let holdNextForm = false;
  let releaseHeldCheck;
  let heldCheckStarted;
  const heldCheckGate = new Promise((resolve) => { releaseHeldCheck = resolve; });
  const heldCheckStartedGate = new Promise((resolve) => { heldCheckStarted = resolve; });
  await racePhone.page.route('**/collecte/api/pad/form', async (route) => {
    if (!holdNextForm) { await route.continue(); return; }
    holdNextForm = false;
    heldCheckStarted();
    await heldCheckGate;
    // The delayed check fails after the retry already succeeded: it must not resurrect anything.
    await route.abort('failed');
  });
  holdNextForm = true;
  await racePhone.page.click('#submit-reconcile');
  await heldCheckStartedGate;
  await racePhone.page.click('#submit-retry');
  await racePhone.page.waitForSelector('#done:not(.hidden)');
  check('retry completes while a check is still in flight', await racePhone.page.locator('#done').isVisible());
  releaseHeldCheck();
  await racePhone.page.waitForTimeout(600);
  check('a delayed check cannot reopen the pending panel after success', await racePhone.page.locator('#submit-pending').isHidden());
  check('a delayed check cannot resurrect the pending snapshot', await racePhone.page.evaluate(() => sessionStorage.getItem('collecte:pending-submit')) === null);
  check('a delayed check leaves exactly the completion panel', await racePhone.page.locator('#done').isVisible()
    && await racePhone.page.locator('#patient-form').isHidden());
  const raceStored = service.form({ sessionToken: raceSeed.sessionToken }).form;
  check('the delayed check created no second submission state', raceStored.status === 'submitted' && raceStored.narrative === 'Envoi course contrôle');
  check('the delayed check left the stored submission id intact', typeof raceStored.submissionId === 'string' && raceStored.submissionId.length > 0);
  await racePhone.page.unroute('**/collecte/api/pad/form');

  // Double-clicking retry must not produce a second panel or a second submission id.
  const doubleSeed = seed('Profil Double Clic', '1977-08-09', 'days');
  const doublePhone = await newPage({ width: 390, height: 844 });
  await doublePhone.page.goto(`${local}/p#s=${doubleSeed.sessionToken}`);
  await doublePhone.page.waitForSelector('#patient-form:not(.hidden)');
  let doubleSubmits = 0;
  await doublePhone.page.route('**/collecte/api/pad/submit', async (route) => {
    doubleSubmits += 1;
    await route.abort('failed');
  });
  await doublePhone.page.route('**/collecte/api/pad/form', async (route) => {
    if (doubleSubmits === 0) { await route.continue(); return; }
    await route.abort('failed');
  });
  doublePhone.network.ignore += 2;
  await doublePhone.page.fill('#narrative', 'Double clic maîtrisé');
  await doublePhone.page.click('#submit');
  await doublePhone.page.waitForSelector('#submit-pending:not(.hidden)');
  const doublePendingId = await doublePhone.page.evaluate(() => JSON.parse(sessionStorage.getItem('collecte:pending-submit')).id);
  await doublePhone.page.unroute('**/collecte/api/pad/form');
  await doublePhone.page.unroute('**/collecte/api/pad/submit');
  let doubleRequests = 0;
  await doublePhone.page.route('**/collecte/api/pad/submit', async (route) => {
    doubleRequests += 1;
    await route.continue();
  });
  await doublePhone.page.evaluate(() => {
    const button = document.querySelector('#submit-retry');
    button.click();
    button.click();
  });
  await doublePhone.page.waitForSelector('#done:not(.hidden)');
  await doublePhone.page.waitForTimeout(400);
  check('double-clicking retry submits once', doubleRequests === 1, String(doubleRequests));
  check('double-clicking retry leaves exactly one panel', await doublePhone.page.locator('#done').isVisible()
    && await doublePhone.page.locator('#submit-pending').isHidden());
  const doubleStored = service.form({ sessionToken: doubleSeed.sessionToken }).form;
  check('double-clicking retry keeps the captured submission id', doubleStored.submissionId === doublePendingId);
  check('double-clicking retry stores the captured text once', doubleStored.narrative === 'Double clic maîtrisé');
  await doublePhone.page.unroute('**/collecte/api/pad/submit');

  // A retried submission id with edited local text must show the stored snapshot, not the edit.
  const editedSeed = seed('Profil Rejeu Modifié', '1975-06-07', 'days');
  const editedPhone = await newPage({ width: 390, height: 844 });
  await editedPhone.page.goto(`${local}/p#s=${editedSeed.sessionToken}`);
  await editedPhone.page.waitForSelector('#patient-form:not(.hidden)');
  await editedPhone.page.fill('#narrative', 'Version stockée par le serveur');
  await editedPhone.page.waitForTimeout(900);
  let editedCommitSeen = false;
  let editedFormCalls = 0;
  await editedPhone.page.route('**/collecte/api/pad/submit', async (route) => {
    await route.fetch();
    editedCommitSeen = true;
    await route.abort('failed');
  });
  await editedPhone.page.route('**/collecte/api/pad/form', async (route) => {
    editedFormCalls += 1;
    if (editedCommitSeen) { await route.abort('failed'); return; }
    await route.continue();
  });
  editedPhone.network.ignore += 2;
  await editedPhone.page.click('#submit');
  await editedPhone.page.waitForSelector('#submit-pending:not(.hidden)');
  await editedPhone.page.evaluate(() => {
    const pending = JSON.parse(sessionStorage.getItem('collecte:pending-submit'));
    pending.narrative = 'Texte substitué dans le stockage';
    sessionStorage.setItem('collecte:pending-submit', JSON.stringify(pending));
  });
  await editedPhone.page.unroute('**/collecte/api/pad/submit');
  await editedPhone.page.unroute('**/collecte/api/pad/form');
  await editedPhone.page.click('#submit-retry');
  await editedPhone.page.waitForSelector('#done:not(.hidden)');
  const editedStored = service.form({ sessionToken: editedSeed.sessionToken }).form;
  check('an edited pending replay is refused by the payload binding', editedStored.narrative === 'Version stockée par le serveur', JSON.stringify(editedStored.narrative));
  const editedSummary = await editedPhone.page.textContent('#submitted-summary');
  check('the summary shows the stored snapshot, not the request payload', /Version stockée par le serveur/.test(editedSummary ?? '') && !/Texte substitué dans le stockage/.test(editedSummary ?? ''), editedSummary ?? '');
  check('the refused replay leaves one completion panel', await editedPhone.page.locator('#done').isVisible()
    && await editedPhone.page.locator('#submit-pending').isHidden());
  check('the refused replay clears the tampered pending record', await editedPhone.page.evaluate(() => sessionStorage.getItem('collecte:pending-submit')) === null);

  // Recovery through Check state must rebuild the questionnaire the failed boot never loaded.
  const checkRecoverySeed = seed('Profil Reprise Contrôle', '1978-09-10', 'days');
  const checkRecoveryPhone = await newPage({ width: 390, height: 844 });
  await checkRecoveryPhone.page.goto(`${local}/p#s=${checkRecoverySeed.sessionToken}`);
  await checkRecoveryPhone.page.waitForSelector('#patient-form:not(.hidden)');
  await checkRecoveryPhone.page.check('#q-symptoms-itch');
  await checkRecoveryPhone.page.fill('#narrative', 'Reprise par vérification');
  let checkRecoverySubmits = 0;
  await checkRecoveryPhone.page.route('**/collecte/api/pad/submit', async (route) => {
    checkRecoverySubmits += 1;
    await route.abort('failed');
  });
  await checkRecoveryPhone.page.route('**/collecte/api/pad/form', async (route) => {
    if (checkRecoverySubmits === 0) { await route.continue(); return; }
    await route.abort('failed');
  });
  checkRecoveryPhone.network.ignore += 3;
  await checkRecoveryPhone.page.click('#submit');
  await checkRecoveryPhone.page.waitForSelector('#submit-pending:not(.hidden)');
  await checkRecoveryPhone.page.unroute('**/collecte/api/pad/submit');
  await checkRecoveryPhone.page.unroute('**/collecte/api/pad/form');
  await checkRecoveryPhone.page.route('**/collecte/api/pad/form', (route) => route.abort('failed'));
  await checkRecoveryPhone.page.reload();
  await checkRecoveryPhone.page.waitForSelector('#submit-pending:not(.hidden)');
  check('a failed boot renders no questionnaire controls', await checkRecoveryPhone.page.locator('#questions fieldset').count() === 0);
  await checkRecoveryPhone.page.unroute('**/collecte/api/pad/form');
  await checkRecoveryPhone.page.click('#submit-reconcile');
  await checkRecoveryPhone.page.waitForSelector('#questions fieldset');
  check('recovery through check rebuilds the questionnaire', await checkRecoveryPhone.page.locator('#questions fieldset').count() > 0);
  check('recovery preserves the bound answers in the rebuilt controls', await checkRecoveryPhone.page.isChecked('#q-symptoms-itch')
    && await checkRecoveryPhone.page.isChecked('#q-onset-days'));
  check('recovery preserves the typed narrative', (await checkRecoveryPhone.page.inputValue('#narrative')) === 'Reprise par vérification');
  check('recovery unlocks the draft for editing', !(await checkRecoveryPhone.page.isDisabled('#submit'))
    && !(await checkRecoveryPhone.page.isDisabled('#narrative'))
    && await checkRecoveryPhone.page.locator('#submit-pending').isHidden());

  // Recovery through Retry must install the definition before rendering the completion summary.
  const retryRecoverySeed = seed('Profil Reprise Envoi', '1979-10-11', 'days');
  const retryRecoveryPhone = await newPage({ width: 390, height: 844 });
  await retryRecoveryPhone.page.goto(`${local}/p#s=${retryRecoverySeed.sessionToken}`);
  await retryRecoveryPhone.page.waitForSelector('#patient-form:not(.hidden)');
  await retryRecoveryPhone.page.check('#q-symptoms-itch');
  await retryRecoveryPhone.page.fill('#narrative', 'Reprise par envoi');
  let retryRecoverySubmits = 0;
  await retryRecoveryPhone.page.route('**/collecte/api/pad/submit', async (route) => {
    retryRecoverySubmits += 1;
    await route.abort('failed');
  });
  await retryRecoveryPhone.page.route('**/collecte/api/pad/form', async (route) => {
    if (retryRecoverySubmits === 0) { await route.continue(); return; }
    await route.abort('failed');
  });
  retryRecoveryPhone.network.ignore += 3;
  await retryRecoveryPhone.page.click('#submit');
  await retryRecoveryPhone.page.waitForSelector('#submit-pending:not(.hidden)');
  await retryRecoveryPhone.page.unroute('**/collecte/api/pad/submit');
  await retryRecoveryPhone.page.unroute('**/collecte/api/pad/form');
  await retryRecoveryPhone.page.route('**/collecte/api/pad/form', (route) => route.abort('failed'));
  await retryRecoveryPhone.page.reload();
  await retryRecoveryPhone.page.waitForSelector('#submit-pending:not(.hidden)');
  check('the retry recovery starts from the missing-definition state', await retryRecoveryPhone.page.locator('#questions fieldset').count() === 0);
  await retryRecoveryPhone.page.unroute('**/collecte/api/pad/form');
  await retryRecoveryPhone.page.click('#submit-retry');
  await retryRecoveryPhone.page.waitForSelector('#done:not(.hidden)');
  const retryRecoverySummary = await retryRecoveryPhone.page.textContent('#submitted-summary');
  check('retry recovery renders the narrative in the summary', /Reprise par envoi/.test(retryRecoverySummary ?? ''), retryRecoverySummary ?? '');
  check('retry recovery renders question answers in the summary', /Démangeaisons localisées/.test(retryRecoverySummary ?? ''), retryRecoverySummary ?? '');
  const retryRecoveryStored = service.form({ sessionToken: retryRecoverySeed.sessionToken }).form;
  check('retry recovery stored the preserved answers', retryRecoveryStored.answers.symptoms === 'itch' && retryRecoveryStored.narrative === 'Reprise par envoi');

  const slowSeed = seed('Profil Lent Navigateur', '1986-10-11', 'days');
  const slowPhone = await newPage({ width: 390, height: 844 });
  await slowPhone.page.goto(`${local}/p#s=${slowSeed.sessionToken}`);
  await slowPhone.page.waitForSelector('#patient-form:not(.hidden)');
  await slowPhone.page.route('**/collecte/api/pad/save', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.continue();
  });
  await slowPhone.page.check('#q-severity-mild');
  await slowPhone.page.waitForTimeout(800);
  check('submit is disabled while a save is in flight', await slowPhone.page.isDisabled('#submit'));
  check('no false submitted state during the save', await slowPhone.page.locator('#done').isHidden());
  await slowPhone.page.waitForFunction(() => /Enregistré|Saved/.test(document.querySelector('#save-state')?.textContent ?? ''), null, { timeout: 8000 });
  await slowPhone.page.click('#submit');
  await slowPhone.page.waitForSelector('#done:not(.hidden)');
  check('submit works after the in-flight save completes', /Formulaire envoyé/.test(await slowPhone.page.textContent('#done')));

  // ---- logout acknowledgement ----
  let logoutMode = 'abort';
  let releaseLogout;
  let logoutHandled;
  const logoutGate = new Promise((resolve) => { releaseLogout = resolve; });
  const logoutDone = new Promise((resolve) => { logoutHandled = resolve; });
  await staff.page.route('**/collecte/api/logout', async (route) => {
    if (logoutMode === 'abort') {
      logoutMode = 'delay';
      await route.abort('failed');
      return;
    }
    if (logoutMode === 'delay') {
      logoutMode = 'pass';
      await logoutGate;
      await route.continue();
      logoutHandled();
      return;
    }
    await route.continue();
  });
  staff.network.ignore += 1;
  await staff.page.click('#logout');
  await staff.page.waitForFunction(() => /non confirmée|not confirmed/i.test(document.querySelector('#logout-message')?.textContent ?? ''), null, { timeout: 8000 });
  check('failed logout keeps the authenticated workspace visible', await staff.page.locator('#workspace').isVisible() && await staff.page.locator('#login-panel').isHidden());
  check('failed logout reports that the session is still open', /non confirmée|not confirmed/i.test(await staff.page.textContent('#logout-message')));
  const stillSignedIn = await staff.context.request.get(`${local}/api/session`);
  check('failed logout leaves the session cookie valid', stillSignedIn.status() === 200);
  await staff.page.reload();
  await staff.page.waitForSelector('#workspace:not(.hidden)');
  check('reload after failed logout still shows the signed-in workspace', await staff.page.locator('#login-panel').isHidden());

  let releaseLateSession;
  let lateSessionHandled;
  const lateSessionGate = new Promise((resolve) => { releaseLateSession = resolve; });
  const lateSessionDone = new Promise((resolve) => { lateSessionHandled = resolve; });
  await staff.page.route('**/collecte/api/sessions/*', async (route) => {
    await lateSessionGate;
    await route.continue();
    lateSessionHandled();
  });
  await staff.page.waitForSelector('#session-list li button');
  await staff.page.click('#session-list li button');

  await staff.page.evaluate(() => sessionStorage.setItem('collecte:pending-submit', JSON.stringify({ id: 'logout-pending' })));
  await staff.page.click('#logout');
  check('logout hides the workspace only after the server acknowledges', await staff.page.locator('#workspace').isVisible());
  releaseLogout();
  await logoutDone;
  await staff.page.waitForSelector('#login-panel:not(.hidden)');
  check('acknowledged logout hides the workspace', await staff.page.locator('#workspace').isHidden());
  releaseLateSession();
  await lateSessionDone;
  await staff.page.waitForTimeout(300);
  check('an outstanding session response after logout cannot repaint detail', await staff.page.locator('#session-detail').isHidden());
  await staff.page.unroute('**/collecte/api/sessions/*');
  const signedOut = await staff.context.request.get(`${local}/api/session`);
  check('acknowledged logout invalidates the session cookie', signedOut.status() === 401);
  check('acknowledged logout clears invitation tokens from sessionStorage', await staff.page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith('collecte:token:')).length === 0));
  check('acknowledged logout clears a pending patient submission', await staff.page.evaluate(() => sessionStorage.getItem('collecte:pending-submit')) === null);
  await staff.page.unroute('**/collecte/api/logout');

  await Promise.all([nojs.context.close(), broken.context.close(), conflictPhone.context.close(), lostPhone.context.close(), retryPhone.context.close(), oldSnapshotPhone.context.close(), freezePhone.context.close(), submitFailPhone.context.close(), lostAckPhone.context.close(), lostRefreshPhone.context.close(), retryUnknownPhone.context.close(), stalePhone.context.close(), leakPhone.context.close(), copiedPhone.context.close(), reloadPhone.context.close(), bootFailPhone.context.close(), expiryPhone.context.close(), racePhone.context.close(), doublePhone.context.close(), editedPhone.context.close(), checkRecoveryPhone.context.close(), retryRecoveryPhone.context.close(), slowPhone.context.close()]);

  check('staff page made no external request', staff.external.length === 0, staff.external.join(','));
  check('patient page made no external request', phone.external.length === 0, phone.external.join(','));
  check('no page errors', staff.errors.length === 0 && phone.errors.length === 0 && second.errors.length === 0,
    [...staff.errors, ...phone.errors, ...second.errors].join(' | '));

  await Promise.all([staff.context.close(), phone.context.close(), second.context.close()]);
} finally {
  await browser.close();
  server.close();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length} checks passed, ${failed.length} failed`);
if (failed.length) process.exitCode = 1;
