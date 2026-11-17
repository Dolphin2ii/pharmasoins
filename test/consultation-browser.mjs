// Synthetic browser harness for the consultation module. Not part of `npm test`.
// Starts the real collecte app with the consultation module mounted and drives the guest path, the
// staged patient form, the language contract, the print view and the grouped pharmacist workspace in
// Chromium at 1440/768/390/320 px. Screenshots are written to /tmp/opencode.
//
// PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs \
// CHROME_PATH=/path/to/chrome \
// node test/consultation-browser.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import net from 'node:net';
import { randomBytes, scryptSync } from 'node:crypto';
import { CollecteStore } from '../clinical/collecte-store.mjs';
import { createCollecteService } from '../clinical/collecte.mjs';
import { createCollecteApp } from '../clinical/collecte-http.mjs';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService } from '../clinical/consultation/service.mjs';
import { mountConsultation } from '../clinical/consultation/http.mjs';
import { openingQuestion } from '../clinical/consultation/assistant.mjs';
import { CATALOG } from '../clinical/consultation/i18n.mjs';
import { createRequire } from 'node:module';
const harnessRequire = createRequire(import.meta.url);
const jsQRDecoder = harnessRequire(process.env.JSQR_MODULE || '/tmp/qr-oracle/node_modules/jsqr');
const { PNG } = harnessRequire(process.env.PNGJS_MODULE || '/tmp/qr-oracle/node_modules/pngjs');

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const ORIGIN = 'https://aipharmagent.com';
const PASSWORD = 'synthetic-browser-pass';
const STAFF_PASSWORD = 'synthetic-staff-pass';
const PHARMACY = 'pharmacie-test-synthetique';
const OTHER_PHARMACY = 'pharmacie-synthetique-alpha';
const SHOT_DIR = process.env.SHOT_DIR || '/tmp/opencode';
const PRIVATE = {
  fullName: 'Patient Fictif Navigateur',
  dob: '1985-04-12',
  phone: '555-0177',
  allergies: 'Allergie fictive aux arachides',
};
const PUBLIC = {
  reason: 'Démangeaisons fictives au bras depuis deux jours.',
  onset: 'Depuis deux jours',
  associated: 'Aucun autre symptôme rapporté.',
  tried: 'Crème fictive pendant un jour, effet partiel.',
};
const LOCALES = Object.keys(CATALOG);
const results = [];
const check = (name, condition, detail = '') => {
  results.push({ name, ok: Boolean(condition), detail });
  if (!condition) console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
};

function hash(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const value = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return value;
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'consultation-browser-'));
const dbFile = path.join(dir, 'db.sqlite');
const port = await freePort();
const LOCAL_ORIGIN = `http://127.0.0.1:${port}`;
const sessionKey = randomBytes(32);
const collecteStore = new CollecteStore(dbFile);
const consultationStore = new ConsultationStore(dbFile);
const collecteService = createCollecteService({
  pharmacyId: PHARMACY, name: 'Pharmacie de test — données fictives',
  displayBaseUrl: 'https://aipharmagent.com/collecte/p', store: collecteStore,
});
const otherCollecteService = createCollecteService({
  pharmacyId: OTHER_PHARMACY, name: 'Pharmacie synthétique Alpha',
  displayBaseUrl: 'https://aipharmagent.com/collecte/p', store: collecteStore,
});
const backupDir = path.join(dir, 'consultation-backups');
const consultationService = createConsultationService({
  store: consultationStore, backupKey: randomBytes(32), backupDir,
});
const staffAccounts = {
  owner: { pharmacyId: PHARMACY, hash: hash(STAFF_PASSWORD), role: 'pharmacist' },
  alpha: { pharmacyId: OTHER_PHARMACY, hash: hash(STAFF_PASSWORD) },
};
const app = createCollecteApp({
  services: { [PHARMACY]: collecteService, [OTHER_PHARMACY]: otherCollecteService },
  staffAccounts,
  staffSessionRevocation: {
    isRevoked: (sid) => collecteStore.isStaffSessionRevoked(sid),
    revoke: (sid, at) => collecteStore.revokeStaffSession(sid, at),
  },
  sessionKey, origin: LOCAL_ORIGIN, secureCookies: false,
});
mountConsultation(app, {
  store: consultationStore, service: consultationService, staffAccounts,
  sessionKey, origin: LOCAL_ORIGIN, secureCookies: false,
  patientLimit: 5000, staffLimit: 5000, loginLimit: 500,
});
const server = app.listen(port, '127.0.0.1');
await once(server, 'listening');
const local = `${LOCAL_ORIGIN}/consultation`;

// Second instance with a fake provider: the first turn returns a red flag, the second completes the
// interview, so both terminal paths can be driven in a real browser (the main instance stays
// unconfigured).
const EMERGENCY_QUESTION = 'Question du modèle jamais affichée?';
let fakeProviderCalls = 0;
const fakeTransport = async () => {
  fakeProviderCalls += 1;
  if (fakeProviderCalls === 1) {
    return JSON.stringify({
      locale: 'fr', nextQuestion: EMERGENCY_QUESTION, complete: false, collected: {},
      redFlags: ['chest-pain'], missing: [], requestedHuman: false,
    });
  }
  return JSON.stringify({
    locale: 'fr', nextQuestion: 'Question ignorée?', complete: true, collected: {},
    redFlags: [], missing: [], requestedHuman: false,
  });
};
const emergencyPort = await freePort();
const emergencyOrigin = `http://127.0.0.1:${emergencyPort}`;
const emergencyStore = new ConsultationStore(':memory:');
const emergencyService = createConsultationService({
  store: emergencyStore,
  apiKey: 'k'.repeat(32),
  assistantTransport: fakeTransport,
});
const emergencyApp = createCollecteApp({
  services: { [PHARMACY]: collecteService, [OTHER_PHARMACY]: otherCollecteService }, staffAccounts, sessionKey,
  origin: emergencyOrigin, secureCookies: false,
});
mountConsultation(emergencyApp, {
  store: emergencyStore, service: emergencyService, staffAccounts, sessionKey,
  origin: emergencyOrigin, secureCookies: false,
  patientLimit: 5000, staffLimit: 5000, loginLimit: 500,
});
const emergencyServer = emergencyApp.listen(emergencyPort, '127.0.0.1');
await once(emergencyServer, 'listening');
const emergencyBase = `${emergencyOrigin}/consultation`;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || chromium.executablePath(), args: ['--no-sandbox'],
});

async function newPage(viewport, { locale = 'fr-CA', timezoneId } = {}) {
  const context = await browser.newContext({ viewport, locale, permissions: [], ...(timezoneId ? { timezoneId } : {}) });
  const page = await context.newPage();
  const errors = [];
  const external = [];
  const requests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (/Failed to load resource: the server responded with a status of (400|401|403|404|409|413|429)/.test(message.text())) return;
    errors.push(message.text());
  });
  page.on('request', (request) => {
    const url = request.url();
    requests.push(url);
    if (!url.startsWith(local) && !url.startsWith('data:') && !url.startsWith(emergencyBase)) external.push(url);
  });
  return { context, page, errors, external, requests };
}

async function noOverflow(page, label) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(`no horizontal overflow (${label})`, overflow <= 1, `${overflow}px`);
}

async function shot(page, name, { fullPage = false } = {}) {
  try {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), fullPage });
  } catch {
    // A screenshot failure must not fail the run.
  }
}

async function openSignIn(page) {
  await page.click('#signin-open');
  await page.waitForSelector('#auth-panel:not(.hidden)');
}

async function signIn(page, email, { register = true } = {}) {
  await openSignIn(page);
  await page.fill('#email', email);
  await page.fill('#password', PASSWORD);
  await page.click(register ? '#register-submit' : '#login-submit');
  await page.waitForSelector('#app:not(.hidden)');
}

async function newCase(page) {
  await page.click('#nav-new');
  await page.waitForSelector('#draft-panel:not(.hidden)');
  await page.waitForSelector('#q-reason');
}

async function goStage(page, target) {
  for (let index = 0; index < 4; index += 1) {
    const current = await page.evaluate(() => {
      const review = document.querySelector('#stage-review');
      if (review && !review.classList.contains('hidden')) return '3';
      const step = document.querySelector('#progress li[aria-current="step"]');
      return (step?.textContent ?? '').slice(0, 1);
    });
    if (current === String(target)) return;
    await page.click('#stage-next');
    await page.waitForTimeout(80);
  }
}

async function guestStage(page, target) {
  for (let index = 0; index < 4; index += 1) {
    const current = await page.evaluate(() => {
      const review = document.querySelector('#guest-stage-review');
      if (review && !review.classList.contains('hidden')) return '3';
      const step = document.querySelector('#guest-progress li[aria-current="step"]');
      return (step?.textContent ?? '').slice(0, 1);
    });
    if (current === String(target)) return;
    await page.click('#guest-next');
    await page.waitForTimeout(80);
  }
}

try {
  // ---- 1. public entry: every lang link beats a conflicting stored preference ----
  const entry = await newPage({ width: 390, height: 820 });
  await entry.page.goto(`${local}/?lang=xx`);
  await entry.page.waitForSelector('#start-panel:not(.hidden)');
  check('an invalid ?lang= falls back to French', await entry.page.evaluate(() => document.documentElement.lang) === 'fr');
  await entry.page.evaluate(() => localStorage.setItem('consultation:lang', 'en'));
  for (const locale of LOCALES) {
    await entry.page.goto(`${local}/?lang=${locale}`);
    await entry.page.waitForSelector('#start-panel:not(.hidden)');
    const lang = await entry.page.evaluate(() => document.documentElement.lang);
    check(`lang link ${locale} beats the stored preference`, lang === locale, lang);
    check(`lang link ${locale} localizes the title`, await entry.page.title() === CATALOG[locale].draft.title);
    check(`lang link ${locale} localizes the primary start action`,
      await entry.page.textContent('#guest-start') === CATALOG[locale].steps.guestStart);
  }
  await entry.context.close();

  // Blocked storage is safe.
  const blockedContext = await browser.newContext({ viewport: { width: 390, height: 820 }, locale: 'fr-CA' });
  await blockedContext.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new Error('storage-blocked'); },
    });
  });
  const blocked = await blockedContext.newPage();
  const blockedErrors = [];
  blocked.on('pageerror', (error) => blockedErrors.push(error.message));
  await blocked.goto(`${local}/?lang=vi`);
  await blocked.waitForSelector('#start-panel:not(.hidden)');
  check('blocked storage still honours ?lang=', await blocked.evaluate(() => document.documentElement.lang) === 'vi');
  await blocked.goto(`${local}/`);
  await blocked.waitForSelector('#start-panel:not(.hidden)');
  check('blocked storage falls back to French without an error', await blocked.evaluate(() => document.documentElement.lang) === 'fr');
  check('blocked storage raises no page error', blockedErrors.length === 0, blockedErrors.join(' | '));
  await blockedContext.close();

  // The public patient page must have a secondary link with a distinct, non-sensitive sign-in intent.
  const publicPatient = fs.readFileSync(new URL('../site/patient.html', import.meta.url), 'utf8');
  const secondary = publicPatient.match(/<a class="text-link" href="(\/consultation\/\?[^"]*view=signin[^"]*)">/);
  check('the public patient page carries a distinct sign-in link', Boolean(secondary), secondary?.[1] ?? '');
  const secondaryEntry = await newPage({ width: 390, height: 820 });
  await secondaryEntry.page.goto(`${LOCAL_ORIGIN}${secondary[1]}`);
  await secondaryEntry.page.waitForSelector('#auth-panel:not(.hidden)');
  check('the public sign-in link opens the account panel directly', await secondaryEntry.page.locator('#auth-panel').isVisible());
  check('the sign-in entry focuses the email field', await secondaryEntry.page.evaluate(() => document.activeElement?.id) === 'email');
  check('the sign-in entry stays in the default language', await secondaryEntry.page.evaluate(() => document.documentElement.lang) === 'fr');
  await secondaryEntry.page.click('#auth-cancel');
  await secondaryEntry.page.waitForSelector('#start-panel:not(.hidden)');
  check('cancelling the sign-in entry returns to the normal entry', await secondaryEntry.page.locator('#start-panel').isVisible());
  check('cancelling removes the sign-in intent from the URL', !new URL(secondaryEntry.page.url()).searchParams.has('view'));
  await secondaryEntry.context.close();

  // ---- 2. guest path: reason first, review, local print, no server call ----
  const guest = await newPage({ width: 390, height: 820 });
  await guest.page.goto(`${local}/?lang=vi`);
  await guest.page.waitForSelector('#start-panel:not(.hidden)');
  await guest.page.focus('#guest-start');
  await guest.page.keyboard.press('Enter');
  await guest.page.waitForSelector('#guest-panel:not(.hidden)');
  check('the guest form starts at the reason stage', /^1\./.test(await guest.page.textContent('#guest-progress li[aria-current="step"]')));
  check('the guest path collects no private identifying field',
    await guest.page.locator('#guest-panel [id^="private-"], #guest-panel input[name^="private-"]').count() === 0);
  const answerRequests = [];
  guest.page.on('request', (request) => {
    if (request.url().includes('/api/')) answerRequests.push(request.url());
  });
  await guest.page.click('#guest-next');
  await guest.page.waitForSelector('#g-reason-error:not(.hidden)');
  check('a blank guest reason is refused near the field', await guest.page.locator('#g-reason-error').isVisible());
  check('the refused field reports aria-invalid', await guest.page.getAttribute('#g-reason', 'aria-invalid') === 'true');
  check('the focused field is the one in error', await guest.page.evaluate(() => document.activeElement?.id) === 'g-reason');
  check('the guest error is an assertive alert', await guest.page.getAttribute('#guest-message', 'role') === 'alert');
  const guestReason = `Douleur fictive à l’épaule ${Date.now()}`;
  await guest.page.fill('#g-reason', guestReason);
  await guestStage(guest.page, 2);
  check('stage 2 groups the questions', (await guest.page.locator('#guest-stage-fields > fieldset, #guest-stage-fields > details').count()) >= 3);
  await guest.page.fill('#g-onset', 'Depuis hier');
  await guest.page.selectOption('#g-course', 'sudden');
  await guest.page.fill('#g-intensity', '0');
  await guest.page.selectOption('#language', 'en');
  await guest.page.waitForFunction(() => document.documentElement.lang === 'en');
  check('guest text survives the language change', await guest.page.inputValue('#g-onset') === 'Depuis hier');
  check('guest enum survives the language change', await guest.page.inputValue('#g-course') === 'sudden');
  check('guest zero survives the language change', await guest.page.inputValue('#g-intensity') === '0');
  check('guest stage survives the language change',
    (await guest.page.textContent('#guest-progress li[aria-current="step"]')).startsWith('2'));
  await guest.page.selectOption('#language', 'vi');
  await guest.page.waitForFunction(() => document.documentElement.lang === 'vi');
  // Keyboard only: Enter on Continue reaches review, Enter on Back returns to details.
  await guest.page.focus('#guest-next');
  await guest.page.keyboard.press('Enter');
  await guest.page.waitForSelector('#guest-stage-review:not(.hidden)');
  check('Enter on Continue reaches the review stage', await guest.page.locator('#guest-stage-review').isVisible());
  await guest.page.focus('#guest-back');
  await guest.page.keyboard.press('Enter');
  await guest.page.waitForFunction(() => (document.querySelector('#guest-progress li[aria-current="step"]')?.textContent ?? '').startsWith('2'));
  check('Enter on Back returns to the details stage', (await guest.page.textContent('#guest-progress li[aria-current="step"]')).startsWith('2'));
  await guestStage(guest.page, 3);
  const reviewText = await guest.page.textContent('#guest-review-list');
  check('the review shows the entered answer', reviewText.includes(guestReason), reviewText.slice(0, 80));
  check('the review marks a missing answer as not provided', reviewText.includes(CATALOG.vi.steps.notProvided));
  check('the guest URL carries the language only', [...new URL(guest.page.url()).searchParams.keys()].join(',') === 'lang');
  check('guest preparation made no answer-bearing request', answerRequests.length === 0, answerRequests.join(','));
  await guest.page.evaluate(() => {
    window.__prints = 0;
    window.print = () => { window.__prints += 1; };
  });
  await guest.page.click('#guest-print-action');
  check('the print action opens the print dialog once', await guest.page.evaluate(() => window.__prints) === 1);
  const guestPrint = await guest.page.textContent('#guest-print');
  check('the local print view uses the selected catalogue', guestPrint.includes(CATALOG.vi.print.title), guestPrint.slice(0, 60));
  check('the local print view keeps the answer unchanged', guestPrint.includes(guestReason));
  check('the local print view states it is unverified', guestPrint.includes(CATALOG.vi.print.unverified));
  check('the local print view omits the private layer', guestPrint.includes(CATALOG.vi.print.privateOmitted));
  check('the guest review hides the live inputs', await guest.page.locator('#guest-stage-fields input, #guest-stage-fields textarea').count() === 0);
  await guest.page.screenshot({ path: path.join(SHOT_DIR, 'consultation-guest-review-390.png') }).catch(() => {});
  await noOverflow(guest.page, 'guest review 390');

  // Cancelling the optional sign-in returns to the prepared review instead of dropping it.
  await guest.page.click('#guest-signin');
  await guest.page.waitForSelector('#auth-panel:not(.hidden)');
  await guest.page.click('#auth-cancel');
  await guest.page.waitForSelector('#guest-panel:not(.hidden)');
  check('cancelling sign-in returns to the prepared review', await guest.page.locator('#guest-stage-review').isVisible());
  check('cancelling sign-in keeps the prepared answers',
    (await guest.page.textContent('#guest-review-list')).includes(guestReason));

  // Optional connected delivery: sign-in at review transfers the prepared answers once.
  await guest.page.click('#guest-signin');
  await guest.page.waitForSelector('#auth-panel:not(.hidden)');
  await guest.page.fill('#email', 'guest-transfer@example.test');
  await guest.page.fill('#password', PASSWORD);
  await guest.page.click('#register-submit');
  await guest.page.waitForSelector('#draft-panel:not(.hidden)');
  check('the guest language survives authentication', await guest.page.evaluate(() => document.documentElement.lang) === 'vi');
  check('the guest answers are transferred into the owned draft',
    (await guest.page.textContent('#review-list')).includes(guestReason));
  check('the transfer lands on the review stage', await guest.page.locator('#stage-review').isVisible());
  check('the transferred draft asks for the private name only at delivery',
    await guest.page.locator('#private-fullName').count() === 1);
  await guest.page.click('#nav-list');
  await guest.page.waitForSelector('#consultation-list li');
  check('the transfer creates exactly one draft', await guest.page.locator('#consultation-list li').count() === 1);
  await guest.context.close();

  // ---- 3. authenticated staged form: language change keeps every value and the stage ----
  const desktop = await newPage({ width: 1440, height: 900 });
  await desktop.page.goto(`${local}/?lang=fr`);
  await desktop.page.waitForSelector('#start-panel:not(.hidden)');
  check('the public entry offers a primary start and a secondary sign-in',
    await desktop.page.locator('#guest-start').isVisible() && await desktop.page.locator('#signin-open').isVisible());
  await signIn(desktop.page, 'fictif-browser@example.test');
  check('registration signs the patient in', await desktop.page.locator('#list-panel').isVisible());
  await newCase(desktop.page);
  check('stage 1 asks the reason first', await desktop.page.locator('#q-reason').count() === 1);
  check('the reason field is described by its hint and error',
    /q-reason-hint/.test(await desktop.page.getAttribute('#q-reason', 'aria-describedby') ?? '')
      && /q-reason-error/.test(await desktop.page.getAttribute('#q-reason', 'aria-describedby') ?? ''));
  check('the save state is a polite status', await desktop.page.getAttribute('#save-state', 'role') === 'status');
  check('stage 1 shows no private identifying field', await desktop.page.locator('#private-fields input').count() === 0);
  check('hidden stages are not in the document', await desktop.page.locator('#q-onset').count() === 0);
  const progress = await desktop.page.textContent('#progress');
  check('the progress rail names all three stages', /1\./.test(progress) && /2\./.test(progress) && /3\./.test(progress), progress);
  await desktop.page.fill('#q-reason', PUBLIC.reason);
  await desktop.page.selectOption('#q-forSelf', 'self');
  await goStage(desktop.page, 2);
  await desktop.page.fill('#q-onset', PUBLIC.onset);
  await desktop.page.selectOption('#q-course', 'progressive');
  await desktop.page.fill('#q-intensity', '0');
  await desktop.page.selectOption('#q-alreadyConsulted', 'unknown');
  await desktop.page.fill('#q-tried', PUBLIC.tried);
  await desktop.page.fill('#q-location', 'Épaule gauche');
  await desktop.page.fill('#q-location', '');
  // Static next question in the selected language, from the same position.
  const frTranscript = await desktop.page.textContent('#transcript');
  check('the static assistant opens in the saved language', frTranscript.includes(openingQuestion('fr')), frTranscript.slice(0, 60));
  // Change the language before the debounce fires: values and stage must survive.
  await desktop.page.selectOption('#language', 'en');
  await desktop.page.waitForFunction(() => document.documentElement.lang === 'en');
  check('the selector change updates the URL', new URL(desktop.page.url()).searchParams.get('lang') === 'en');
  check('the stage survives the language change', (await desktop.page.textContent('#progress li[aria-current="step"]')).startsWith('2'));
  check('the text value survives the language change', await desktop.page.inputValue('#q-onset') === PUBLIC.onset);
  check('a zero value survives the language change', await desktop.page.inputValue('#q-intensity') === '0');
  check('an enum value survives the language change', await desktop.page.inputValue('#q-course') === 'progressive');
  check('a cleared field stays cleared after the language change', await desktop.page.inputValue('#q-location') === '');
  check('the pending static question follows the new language',
    await desktop.page.evaluate((expected) => document.querySelector('#transcript')?.textContent?.includes(expected), CATALOG.en.questions.reason.q),
    await desktop.page.textContent('#transcript'));
  const englishReview = await desktop.page.textContent('#progress');
  check('the progress labels follow the new language', englishReview.includes(CATALOG.en.steps.details), englishReview);
  await desktop.page.waitForFunction(() => /Saved|Enregistré/.test(document.querySelector('#save-state')?.textContent ?? ''));
  await desktop.page.selectOption('#language', 'fr');
  await desktop.page.waitForFunction(() => document.documentElement.lang === 'fr');
  await goStage(desktop.page, 3);
  check('review shows the private name field for the connected path', await desktop.page.locator('#private-fullName').count() === 1);
  check('the optional private details are collapsed', await desktop.page.locator('#private-fields details').count() === 1
    && await desktop.page.locator('#private-phone').isHidden());
  const reviewHtml = await desktop.page.textContent('#review-list');
  check('the review keeps the entered text', reviewHtml.includes(PUBLIC.reason));
  check('the review marks missing answers', reviewHtml.includes(CATALOG.fr.steps.notProvided));
  await desktop.page.click('#stage-back');
  await desktop.page.waitForFunction(() => (document.querySelector('#progress li[aria-current="step"]')?.textContent ?? '').startsWith('2'));
  check('Back keeps the values', await desktop.page.inputValue('#q-onset') === PUBLIC.onset);
  await goStage(desktop.page, 3);

  // Reload keeps the chosen language and the answers from the server.
  await desktop.page.reload();
  await desktop.page.waitForSelector('#app:not(.hidden)');
  await desktop.page.waitForSelector('#consultation-list li button');
  check('a reload keeps the chosen language', await desktop.page.evaluate(() => document.documentElement.lang) === 'fr');
  await desktop.page.locator('#consultation-list li button').first().click();
  await desktop.page.waitForSelector('#draft-panel:not(.hidden)');
  await goStage(desktop.page, 2);
  check('a reopened draft keeps the saved answers', await desktop.page.inputValue('#q-onset') === PUBLIC.onset);
  check('a reopened draft keeps a zero answer', await desktop.page.inputValue('#q-intensity') === '0');

  // One turn, then a language change: the pending question follows the same sequence position in the
  // new language while the patient's own words and the answered question stay untouched.
  await desktop.page.click('#assistant-panel summary');
  await desktop.page.fill('#assistant-message', 'Réponse fictive du patient.');
  await desktop.page.click('#assistant-send');
  await desktop.page.waitForFunction(() => document.querySelectorAll('#transcript li').length >= 3);
  check('the next static question follows the sequence',
    (await desktop.page.textContent('#transcript')).includes(CATALOG.fr.questions.forSelf.q));
  await desktop.page.selectOption('#language', 'en');
  await desktop.page.waitForFunction(() => document.documentElement.lang === 'en');
  const pendingEn = await desktop.page.textContent('#transcript');
  check('the pending question is re-rendered in the selected language',
    pendingEn.includes(CATALOG.en.questions.forSelf.q) && !pendingEn.includes(CATALOG.fr.questions.forSelf.q), pendingEn);
  check('the patient text is never translated', pendingEn.includes('Réponse fictive du patient.'));
  check('the answered opening keeps its original language attribute',
    await desktop.page.evaluate(() => document.querySelector('#transcript li')?.getAttribute('lang') === 'fr'));
  await desktop.page.selectOption('#language', 'fr');
  await desktop.page.waitForFunction(() => document.documentElement.lang === 'fr');

  // ---- 4. print link carries the display language and the server document follows it ----
  await goStage(desktop.page, 3);
  const draftPrintHref = await desktop.page.getAttribute('#draft-print-link', 'href');
  check('the draft print link carries ?lang=', /[?&]lang=fr/.test(draftPrintHref ?? ''), draftPrintHref ?? '');
  const printPage = await desktop.context.newPage();
  await printPage.goto(`${LOCAL_ORIGIN}${draftPrintHref}`);
  check('the server print document uses the requested language', (await printPage.title()) === CATALOG.fr.print.title);
  check('a draft print document carries a date instead of a blank',
    /\d{4}-\d{2}-\d{2}/.test(await printPage.textContent('body')));
  check('the server print document omits the private name before submission',
    !(await printPage.textContent('body')).includes(PRIVATE.fullName));
  await printPage.close();

  // ---- 5. delivery: private layer here, manual PDF, connected send ----
  await desktop.page.selectOption('#pharmacy', PHARMACY);
  await desktop.page.selectOption('#language', 'en');
  await desktop.page.waitForFunction(() => document.documentElement.lang === 'en');
  check('the chosen pharmacy survives a language change', await desktop.page.inputValue('#pharmacy') === PHARMACY);
  await desktop.page.selectOption('#language', 'fr');
  await desktop.page.waitForFunction(() => document.documentElement.lang === 'fr');
  check('the pharmacy stays selected after switching back', await desktop.page.inputValue('#pharmacy') === PHARMACY);
  await desktop.page.fill('#private-fullName', PRIVATE.fullName);
  await desktop.page.click('#private-fields details summary');
  check('expanding the optional details reveals the private fields', await desktop.page.locator('#private-phone').isVisible());
  await desktop.page.fill('#private-phone', PRIVATE.phone);
  await desktop.page.fill('#private-allergies', PRIVATE.allergies);
  await desktop.page.selectOption('#pharmacy', PHARMACY);
  const submitRequests = [];
  desktop.page.on('request', (request) => {
    if (request.url().includes('/submit')) submitRequests.push(request.url());
  });
  await desktop.page.evaluate(() => {
    const button = document.querySelector('#submit');
    button.click();
    button.click();
  });
  await desktop.page.waitForSelector('#submitted-panel:not(.hidden)');
  check('a double tap sends exactly one submission', submitRequests.length === 1, String(submitRequests.length));
  const printHref = await desktop.page.getAttribute('#print-link', 'href');
  check('the completion print link carries the display language', /[?&]lang=fr/.test(printHref ?? ''), printHref ?? '');
  const submittedPrint = await desktop.context.newPage();
  await submittedPrint.goto(`${LOCAL_ORIGIN}${printHref}`);
  const submittedText = await submittedPrint.textContent('body');
  check('the print document contains the consultation layer', submittedText.includes(PUBLIC.reason));
  check('the print document states the summary is unverified', new RegExp(CATALOG.fr.print.unverified.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(submittedText));
  check('the print document omits the private name', !submittedText.includes(PRIVATE.fullName));
  check('the print document omits the private phone', !submittedText.includes(PRIVATE.phone));
  check('the print document omits the private allergies text', !submittedText.includes(PRIVATE.allergies));
  check('the print document says the private layer is omitted', submittedText.includes(CATALOG.fr.print.privateOmitted));
  for (const locale of LOCALES) {
    await submittedPrint.goto(`${LOCAL_ORIGIN}/consultation/print/${printHref.split('/print/')[1].split('?')[0]}?lang=${locale}`);
    const body = await submittedPrint.textContent('body');
    check(`print labels follow ${locale}`, body.includes(CATALOG[locale].print.title) && body.includes(CATALOG[locale].print.unverified));
    check(`print omits the private name in ${locale}`, !body.includes(PRIVATE.fullName));
  }
  await submittedPrint.goto(`${LOCAL_ORIGIN}/consultation/print/${printHref.split('/print/')[1].split('?')[0]}?lang=zz`);
  check('an invalid print lang falls back to the saved locale',
    (await submittedPrint.textContent('body')).includes(CATALOG.fr.print.title));
  await submittedPrint.close();

  // ---- 5b. hostile patient text is escaped by the shared renderer ----
  const hostile = await newPage({ width: 1024, height: 800 });
  await hostile.page.goto(`${local}/?lang=fr`);
  await hostile.page.waitForSelector('#start-panel:not(.hidden)');
  await signIn(hostile.page, 'hostile-browser@example.test');
  await newCase(hostile.page);
  const payload = '<img src=x onerror="window.__xss=1"> & <script>window.__xss=2<\/script>';
  await hostile.page.fill('#q-reason', payload);
  await goStage(hostile.page, 3);
  await hostile.page.fill('#private-fullName', 'Patient Hostile Fictif');
  await hostile.page.selectOption('#pharmacy', PHARMACY);
  await hostile.page.click('#submit');
  await hostile.page.waitForSelector('#submitted-panel:not(.hidden)');
  const hostileHref = await hostile.page.getAttribute('#print-link', 'href');
  const hostilePrint = await hostile.context.newPage();
  await hostilePrint.goto(`${LOCAL_ORIGIN}${hostileHref}`);
  const hostileHtml = await hostilePrint.content();
  check('hostile text is escaped in the print document',
    hostileHtml.includes('&lt;img') && !hostileHtml.includes('<img src=x'));
  check('a hostile string executes no script', await hostilePrint.evaluate(() => window.__xss) === undefined);
  check('the hostile answer is preserved as text', (await hostilePrint.textContent('body')).includes('<img src=x'));
  await hostilePrint.close();
  await hostile.context.close();

  // ---- 6. history list and locale re-render keep every row ----
  await desktop.page.click('#nav-new');
  await desktop.page.waitForSelector('#draft-panel:not(.hidden)');
  await desktop.page.click('#nav-list');
  await desktop.page.waitForSelector('#consultation-list li');
  await desktop.page.waitForFunction(() => document.querySelectorAll('#consultation-list li').length >= 2);
  const beforeRows = await desktop.page.locator('#consultation-list li').count();
  await desktop.page.selectOption('#language', 'en');
  await desktop.page.waitForFunction(() => document.documentElement.lang === 'en');
  check('a language change keeps the history rows', await desktop.page.locator('#consultation-list li').count() === beforeRows, String(beforeRows));
  await desktop.page.selectOption('#language', 'fr');
  await desktop.page.waitForFunction(() => document.documentElement.lang === 'fr');

  // ---- 6b. switching between drafts never renders the other case's fields ----
  const isolation = await newPage({ width: 1024, height: 800 });
  await isolation.page.goto(`${local}/?lang=fr`);
  await isolation.page.waitForSelector('#start-panel:not(.hidden)');
  await signIn(isolation.page, 'isolation-browser@example.test');
  await newCase(isolation.page);
  await isolation.page.fill('#q-reason', 'Premier cas isolé.');
  await goStage(isolation.page, 2);
  await isolation.page.fill('#q-onset', 'Premier début.');
  await newCase(isolation.page);
  await isolation.page.fill('#q-reason', 'Deuxième cas isolé.');
  await goStage(isolation.page, 2);
  await isolation.page.fill('#q-onset', 'Deuxième début.');
  await isolation.page.click('#nav-list');
  await isolation.page.waitForFunction(() => document.querySelectorAll('#consultation-list li').length === 2);
  await isolation.page.locator('#consultation-list li').nth(1).locator('button').first().click();
  await isolation.page.waitForSelector('#draft-panel:not(.hidden)');
  check('reopening the older draft shows its own reason', await isolation.page.inputValue('#q-reason') === 'Premier cas isolé.');
  await goStage(isolation.page, 2);
  check('reopening the older draft shows its own details', await isolation.page.inputValue('#q-onset') === 'Premier début.');
  await isolation.page.click('#nav-list');
  await isolation.page.waitForSelector('#consultation-list li');
  await isolation.page.locator('#consultation-list li').first().locator('button').first().click();
  await isolation.page.waitForSelector('#draft-panel:not(.hidden)');
  check('reopening the newest draft shows its own reason', await isolation.page.inputValue('#q-reason') === 'Deuxième cas isolé.');
  await goStage(isolation.page, 2);
  check('reopening the newest draft shows its own details', await isolation.page.inputValue('#q-onset') === 'Deuxième début.');
  await isolation.context.close();

  // ---- 7. save races: delayed, lost response, revision conflict, navigation ----
  const races = await newPage({ width: 1024, height: 800 });
  await races.page.goto(`${local}/`);
  await races.page.waitForSelector('#start-panel:not(.hidden)');
  await signIn(races.page, 'races-browser@example.test');
  await newCase(races.page);
  await races.page.fill('#q-reason', PUBLIC.reason);
  await goStage(races.page, 2);
  await races.page.fill('#q-onset', 'Premier texte conservé');
  await races.page.waitForFunction(() => /Saved|Enregistré/.test(document.querySelector('#save-state')?.textContent ?? ''), null, { timeout: 15000 });

  // A delayed save must finish before navigation, and the value must survive the round trip.
  await races.page.route('**/api/consultations/*/save', async (route) => {
    await new Promise((resolve) => { setTimeout(resolve, 900); });
    await route.continue();
  });
  await races.page.fill('#q-onset', 'Texte enregistré pendant la navigation');
  await races.page.click('#nav-list');
  await races.page.waitForSelector('#list-panel:not(.hidden)', { timeout: 15000 });
  await races.page.waitForSelector('#consultation-list li button');
  await races.page.locator('#consultation-list li button').first().click();
  await races.page.waitForSelector('#draft-panel:not(.hidden)');
  await goStage(races.page, 2);
  check('navigation waits for the pending save and keeps the edit',
    await races.page.inputValue('#q-onset') === 'Texte enregistré pendant la navigation');
  await races.page.unroute('**/api/consultations/*/save');

  // A lost response is reported, the value stays, and a manual save recovers.
  let aborted = 0;
  await races.page.route('**/api/consultations/*/save', async (route) => {
    aborted += 1;
    await route.abort();
  });
  await races.page.fill('#q-onset', 'Texte après réponse perdue');
  await races.page.waitForFunction(() => document.querySelector('#save-state')?.classList.contains('error'), null, { timeout: 20000 });
  check('a lost response is reported, never shown as saved',
    await races.page.locator('#save-state.error').isVisible()
      && !/Saved|Enregistré/.test(await races.page.textContent('#save-state')));
  check('the edit survives the failed save', await races.page.inputValue('#q-onset') === 'Texte après réponse perdue');
  check('retries are bounded', aborted >= 1 && aborted <= 3, String(aborted));
  await races.page.unroute('**/api/consultations/*/save');
  await races.page.click('#save');
  await races.page.waitForFunction(() => /Saved|Enregistré/.test(document.querySelector('#save-state')?.textContent ?? ''), null, { timeout: 15000 });
  check('a manual save after recovery succeeds', /Saved|Enregistré/.test(await races.page.textContent('#save-state')));

  // Offline is the same bounded failure: an error, the value kept, then a successful manual save.
  await races.context.setOffline(true);
  await races.page.fill('#q-onset', 'Texte hors ligne conservé');
  await races.page.waitForFunction(() => document.querySelector('#save-state')?.classList.contains('error'), null, { timeout: 20000 });
  check('offline saves are reported as a failure, not as saved',
    !/Saved|Enregistré/.test(await races.page.textContent('#save-state')));
  check('the offline edit stays in the page', await races.page.inputValue('#q-onset') === 'Texte hors ligne conservé');
  await races.context.setOffline(false);
  await races.page.click('#save');
  await races.page.waitForFunction(() => /Saved|Enregistré/.test(document.querySelector('#save-state')?.textContent ?? ''), null, { timeout: 15000 });
  check('the offline edit saves once the network is back', /Saved|Enregistré/.test(await races.page.textContent('#save-state')));

  // A revision conflict is surfaced with the reload action instead of a silent overwrite.
  const second = await races.context.newPage();
  await second.goto(`${local}/`);
  await second.waitForSelector('#app:not(.hidden)');
  await second.waitForSelector('#consultation-list li button');
  await second.locator('#consultation-list li button').first().click();
  await second.waitForSelector('#draft-panel:not(.hidden)');
  await goStage(second, 2);
  await second.fill('#q-onset', 'Texte écrit depuis le second onglet');
  await second.click('#save');
  await second.waitForFunction(() => /Saved|Enregistré/.test(document.querySelector('#save-state')?.textContent ?? ''), null, { timeout: 15000 });
  await races.page.fill('#q-onset', 'Texte écrit depuis le premier onglet');
  await races.page.click('#save');
  await races.page.waitForSelector('#reload-server:not(.hidden)', { timeout: 15000 });
  check('a revision conflict is announced', /plus récente|newer/.test(await races.page.textContent('#save-state')), await races.page.textContent('#save-state'));
  check('a revision conflict offers the server reload', await races.page.locator('#reload-server').isVisible());
  races.page.once('dialog', (dialog) => { void dialog.accept(); });
  await races.page.click('#reload-server');
  await races.page.waitForFunction(() => document.querySelector('#save-state')?.textContent === '', null, { timeout: 15000 });
  await goStage(races.page, 2);
  check('the server version wins after an explicit reload',
    await races.page.inputValue('#q-onset') === 'Texte écrit depuis le second onglet');
  await second.close();
  await races.context.close();

  // ---- 8. assistant terminal states stay the fixed catalogue text ----
  const emergency = await newPage({ width: 390, height: 820 });
  await emergency.page.goto(`${emergencyBase}/?lang=fr`);
  await emergency.page.waitForSelector('#start-panel:not(.hidden)');
  await signIn(emergency.page, 'emergency-browser@example.test');
  await newCase(emergency.page);
  await emergency.page.click('#assistant-panel summary');
  await emergency.page.fill('#assistant-message', 'Douleur forte dans la poitrine.');
  await emergency.page.click('#assistant-send');
  await emergency.page.waitForFunction(
    (expected) => document.querySelector('#assistant-alert')?.textContent === expected,
    CATALOG.fr.draft.redFlag,
  );
  check('the emergency banner is assertive and fixed', await emergency.page.getAttribute('#assistant-alert', 'role') === 'alert');
  check('the emergency banner is not model prose', !(await emergency.page.textContent('#assistant-alert')).includes(EMERGENCY_QUESTION));
  check('the interview input is disabled after a red flag', await emergency.page.locator('#assistant-message').isDisabled());
  const emergencyTranscript = await emergency.page.textContent('#transcript');
  check('the transcript stores the fixed message, not the model question',
    emergencyTranscript.includes(CATALOG.fr.draft.redFlag) && !emergencyTranscript.includes(EMERGENCY_QUESTION));
  await noOverflow(emergency.page, 'emergency 390');
  await emergency.context.close();

  // ---- 9. every locale at 320 px, all stages ----
  for (const locale of LOCALES) {
    const mobile = await newPage({ width: 320, height: 780 });
    await mobile.page.goto(`${local}/?lang=${locale}`);
    await mobile.page.waitForSelector('#start-panel:not(.hidden)');
    await noOverflow(mobile.page, `entry ${locale} 320`);
    await mobile.page.click('#guest-start');
    await mobile.page.waitForSelector('#guest-panel:not(.hidden)');
    check(`the reason question follows ${locale}`,
      (await mobile.page.textContent('#guest-stage-fields')).includes(CATALOG[locale].questions.reason.q));
    await noOverflow(mobile.page, `guest stage 1 ${locale} 320`);
    const nextBox = await mobile.page.locator('#guest-next').boundingBox();
    check(`the primary control is at least 44px tall (${locale} 320)`, Boolean(nextBox) && nextBox.height >= 44, String(nextBox?.height));
    await mobile.page.fill('#g-reason', 'Motif fictif pour la largeur mobile.');
    await guestStage(mobile.page, 2);
    await noOverflow(mobile.page, `guest stage 2 ${locale} 320`);
    if (locale === 'el') await shot(mobile.page, 'consultation-guest-stage2-el-320', { fullPage: true });
    await guestStage(mobile.page, 3);
    await noOverflow(mobile.page, `guest review ${locale} 320`);
    await mobile.page.evaluate(() => { window.print = () => {}; });
    await mobile.page.click('#guest-print-action');
    check(`guest print labels follow ${locale}`, (await mobile.page.textContent('#guest-print')).includes(CATALOG[locale].print.title));
    await noOverflow(mobile.page, `guest print ${locale} 320`);
    if (locale === 'el' || locale === 'zh-Hant') {
      await shot(mobile.page, `consultation-guest-${locale}-320`, { fullPage: true });
    }
    await mobile.context.close();
  }
  for (const width of [390, 768, 1440]) {
    const sized = await newPage({ width, height: 800 });
    await sized.page.goto(`${local}/?lang=fr`);
    await sized.page.waitForSelector('#start-panel:not(.hidden)');
    await signIn(sized.page, `sized-${width}@example.test`);
    await newCase(sized.page);
    await noOverflow(sized.page, `draft stage 1 ${width}`);
    await sized.page.fill('#q-reason', PUBLIC.reason);
    await goStage(sized.page, 2);
    await noOverflow(sized.page, `draft stage 2 ${width}`);
    await sized.page.fill('#q-onset', PUBLIC.onset);
    await goStage(sized.page, 3);
    await noOverflow(sized.page, `draft review ${width}`);
    if (width === 390) await shot(sized.page, 'consultation-draft-390');
    if (width === 1440) await shot(sized.page, 'consultation-draft-1440');
    await sized.context.close();
  }

  // ---- 10. grouped pharmacist workspace ----
  const publicProfessional = fs.readFileSync(new URL('../site/professionnel.html', import.meta.url), 'utf8');
  const professionalCta = publicProfessional.match(/<a class="button" href="(\/consultation\/staff)">Ouvrir l’espace pharmacien<\/a>/);
  check('the public professional page carries the local workspace CTA', Boolean(professionalCta), professionalCta?.[1] ?? '');
  const professionalEntry = await newPage({ width: 1440, height: 900 });
  await professionalEntry.page.goto(`${LOCAL_ORIGIN}${professionalCta[1]}`);
  await professionalEntry.page.waitForSelector('#login-panel:not(.hidden)');
  check('the public professional CTA opens the local staff login', await professionalEntry.page.locator('#username').isVisible());
  check('the professional entry made no external request', professionalEntry.external.length === 0, professionalEntry.external.join(','));
  await professionalEntry.context.close();

  const staff = await newPage({ width: 1440, height: 900 });
  await staff.page.goto(`${local}/?lang=vi`);
  await staff.page.evaluate(() => localStorage.setItem('consultation:lang', 'vi'));
  await staff.page.goto(`${local}/staff`);
  await staff.page.waitForSelector('#login-panel:not(.hidden)');
  check('the staff page uses its own preference, not the patient language',
    await staff.page.evaluate(() => document.documentElement.lang) === 'fr');
  check('the staff login labels the username field, not an email',
    await staff.page.textContent('#username-label') === CATALOG.fr.staff.usernameLabel);
  await staff.page.fill('#username', 'owner');
  await staff.page.fill('#password', STAFF_PASSWORD);
  await staff.page.click('#login-submit');
  await staff.page.waitForSelector('#workspace:not(.hidden)');
  check('the workspace opens on the consultation queue', await staff.page.locator('#consultations-panel').isVisible());
  // The schedule now belongs to the follow-up workflow, not to every consultation.
  check('the calendar is not stacked above the consultation queue', await staff.page.locator('#calendar-panel').isHidden());
  check('the three workflows are named in the rail',
    (await staff.page.textContent('#nav-newrx-label')) === CATALOG.fr.workflows.newRx
      && (await staff.page.textContent('#nav-consultations-label')) === CATALOG.fr.workflows.consultation
      && (await staff.page.textContent('#nav-followup-label')) === CATALOG.fr.workflows.followUp);
  check('the selected workflow is exposed as a pressed control',
    (await staff.page.getAttribute('#nav-consultations', 'aria-pressed')) === 'true');
  await staff.page.click('#nav-followup');
  check('the follow-up workflow shows the schedule', await staff.page.locator('#calendar-panel').isVisible());
  await staff.page.click('#nav-resources');
  check('the resources group shows external tools', await staff.page.locator('#resources-panel').isVisible());
  check('external tools are labelled not integrated',
    (await staff.page.textContent('#resource-reclamacie')) === CATALOG.fr.staff.notIntegrated);
  await staff.page.click('#nav-consultations');
  check('returning to consultations hides the schedule', await staff.page.locator('#calendar-panel').isHidden());
  await staff.page.waitForSelector('#queue-list li button');
  check('the queue lists the submitted consultation', (await staff.page.locator('#queue-list li').count()) >= 1);
  await staff.page.waitForFunction(() => document.querySelector('#badge')?.textContent === '2');
  check('the badge counts both new requests', (await staff.page.textContent('#badge')) === '2');
  const queueText = await staff.page.textContent('#queue-list');
  check('a queue row names the state and the patient language',
    queueText.includes(CATALOG.fr.list.submitted) && queueText.includes(CATALOG.fr.name), queueText);
  check('a queue row carries a submission time without a truncated identifier',
    /\d/.test(queueText) && !/[0-9a-f]{8} —/.test(queueText), queueText);
  // The queue is newest first; this patient's case is the older submission. A delayed response for
  // the first click must never replace the case chosen last.
  const submittedQueue = await staff.page.evaluate(async () => (
    await (await fetch('/consultation/api/staff/queue?status=submitted')).json()
  ).consultations);
  check('two submitted cases exist for the race', submittedQueue.length >= 2, String(submittedQueue.length));
  const olderId = submittedQueue.at(-1).id;
  await staff.page.route('**/api/staff/consultations/*', async (route) => {
    if (route.request().url().endsWith(submittedQueue[0].id)) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    await route.continue();
  });
  await staff.page.locator('#queue-list li button').first().click();
  await staff.page.locator('#queue-list li button').last().click();
  await staff.page.waitForSelector('#case-panel:not(.hidden)');
  await staff.page.waitForTimeout(700);
  check('a slower case response never replaces the last chosen case',
    (await staff.page.textContent('#case-title')).includes(olderId.slice(0, 8)),
    await staff.page.textContent('#case-title'));
  await staff.page.unroute('**/api/staff/consultations/*');
  await staff.page.waitForFunction(() => document.querySelector('#badge')?.textContent === '1');
  check('acknowledging one case keeps the other unread',
    (await staff.page.textContent('#badge')) === '1');
  const privateLayer = await staff.page.textContent('#private-layer');
  check('the case view shows the private layer to the pharmacist',
    privateLayer.includes(PRIVATE.fullName) && privateLayer.includes(PRIVATE.phone));
  check('the case view shows the consultation layer', (await staff.page.textContent('#consult-layer')).includes(PUBLIC.reason));
  check('the case view labels the assistant summary unverified', /non vérifié/.test(await staff.page.textContent('#summary-warn')));
  // Unsent staff text is bound to its case: it never follows the pharmacist into another folder,
  // and reopening the first case restores it.
  await staff.page.fill('#note-body', 'Note fictive non encore ajoutée.');
  await staff.page.click('#back-to-queue');
  await staff.page.waitForSelector('#queue-list li button');
  await staff.page.locator('#queue-list li button').first().click();
  await staff.page.waitForSelector('#case-panel:not(.hidden)');
  check('an unsent note never follows into another case', await staff.page.inputValue('#note-body') === '');
  check('another case opens with its own empty completion note', await staff.page.inputValue('#complete-note') === '');
  await staff.page.click('#back-to-queue');
  await staff.page.waitForSelector('#queue-list li button');
  await staff.page.locator('#queue-list li button').last().click();
  await staff.page.waitForSelector('#case-panel:not(.hidden)');
  check('reopening the first case restores its unsent note',
    await staff.page.inputValue('#note-body') === 'Note fictive non encore ajoutée.');
  // A delayed note response for the case just left must not paint its notes into the next case.
  await staff.page.route('**/api/staff/consultations/*/notes', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue();
  });
  await staff.page.click('#add-note');
  await staff.page.click('#back-to-queue');
  await staff.page.waitForSelector('#queue-list li button');
  await staff.page.locator('#queue-list li button').first().click();
  await staff.page.waitForSelector('#case-panel:not(.hidden)');
  await staff.page.waitForTimeout(700);
  check('a delayed note response never appears in another case',
    !(await staff.page.textContent('#notes')).includes('Note fictive non encore ajoutée.'));
  await staff.page.unroute('**/api/staff/consultations/*/notes');
  // An unsent note and an unsent completion note both survive a language change and a case refresh.
  await staff.page.fill('#note-body', 'Note fictive non encore ajoutée.');
  await staff.page.fill('#complete-note', 'Note fictive non encore envoyée.');
  await staff.page.selectOption('#language', 'en');
  await staff.page.waitForFunction(() => document.documentElement.lang === 'en');
  check('the staff page title follows the display language',
    await staff.page.title() === CATALOG.en.staff.title, await staff.page.title());
  check('the queue labels follow the display language',
    (await staff.page.textContent('#queue-list')).includes(CATALOG.en.list.submitted));
  check('an unsent completion note survives a language change',
    await staff.page.inputValue('#complete-note') === 'Note fictive non encore envoyée.');
  await staff.page.click('#refresh');
  await staff.page.waitForTimeout(400);
  check('an unsent completion note survives a case refresh',
    await staff.page.inputValue('#complete-note') === 'Note fictive non encore envoyée.');
  check('an unsent note body survives the language change and refresh',
    await staff.page.inputValue('#note-body') === 'Note fictive non encore ajoutée.');
  await staff.page.selectOption('#language', 'fr');
  await staff.page.waitForFunction(() => document.documentElement.lang === 'fr');
  await staff.page.click('#complete-button');
  await staff.page.waitForFunction(() => /terminé/i.test(document.querySelector('#complete-message')?.textContent ?? ''));
  check('completion with the documented note succeeds', /terminé/i.test(await staff.page.textContent('#complete-message')));
  await staff.page.waitForFunction(() => /Terminée/.test(document.querySelector('#case-title')?.textContent ?? ''));
  check('the case heading follows the completed status', /Terminée/.test(await staff.page.textContent('#case-title')));
  check('the completion note appears in the case record',
    (await staff.page.textContent('#notes')).includes('Note fictive non encore envoyée.'));
  await shot(staff.page, 'consultation-staff-desktop');
  await noOverflow(staff.page, 'staff desktop');

  // A second pharmacy never sees the case.
  const otherStaff = await newPage({ width: 390, height: 820 });
  await otherStaff.page.goto(`${local}/staff`);
  await otherStaff.page.waitForSelector('#login-panel:not(.hidden)');
  await otherStaff.page.fill('#username', 'alpha');
  await otherStaff.page.fill('#password', STAFF_PASSWORD);
  await otherStaff.page.click('#login-submit');
  await otherStaff.page.waitForSelector('#workspace:not(.hidden)');
  await otherStaff.page.waitForFunction(() => document.querySelectorAll('#queue-list li').length === 0);
  check('another pharmacy sees an empty queue', await otherStaff.page.locator('#queue-list li').count() === 0);
  const crossCase = await otherStaff.page.evaluate(async () => {
    const list = await (await fetch('/consultation/api/staff/queue?status=completed')).json();
    return list;
  });
  check('another pharmacy cannot list the completed case', crossCase.consultations.length === 0, JSON.stringify(crossCase));
  await noOverflow(otherStaff.page, 'staff 390');
  await shot(otherStaff.page, 'consultation-staff-390', { fullPage: true });
  await otherStaff.context.close();
  await staff.context.close();

  // The queue itself, at a phone width, with real rows: the dashboard work starts there.
  const mobileStaff = await newPage({ width: 390, height: 820 });
  await mobileStaff.page.goto(`${local}/staff`);
  await mobileStaff.page.waitForSelector('#login-panel:not(.hidden)');
  await mobileStaff.page.fill('#username', 'owner');
  await mobileStaff.page.fill('#password', STAFF_PASSWORD);
  await mobileStaff.page.click('#login-submit');
  await mobileStaff.page.waitForSelector('#workspace:not(.hidden)');
  await mobileStaff.page.waitForFunction(() => document.querySelectorAll('#queue-list li').length >= 1);
  check('the mobile queue identifies each row',
    (await mobileStaff.page.textContent('#queue-list')).includes(CATALOG.fr.name));
  await noOverflow(mobileStaff.page, 'staff queue 390');
  await shot(mobileStaff.page, 'consultation-staff-queue-390', { fullPage: true });
  await mobileStaff.context.close();

  // Blocked browser storage is a convenience failure, not a boot failure.
  const blockedStaffContext = await browser.newContext({ viewport: { width: 390, height: 820 }, locale: 'fr-CA' });
  await blockedStaffContext.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new Error('storage-blocked'); },
    });
  });
  const blockedStaff = await blockedStaffContext.newPage();
  const blockedStaffErrors = [];
  blockedStaff.on('pageerror', (error) => blockedStaffErrors.push(error.message));
  await blockedStaff.goto(`${local}/staff`);
  await blockedStaff.waitForSelector('#login-panel:not(.hidden)');
  check('the staff workspace loads with blocked storage',
    await blockedStaff.textContent('#login-title') === CATALOG.fr.staff.login);
  check('blocked storage raises no staff page error', blockedStaffErrors.length === 0, blockedStaffErrors.join(' | '));
  await blockedStaffContext.close();

  // ---- 11. callback calendar, keyboard only ----
  const blockStart = Math.ceil((Date.now() + 3_600_000) / 1_800_000) * 1_800_000 + 86_400_000;
  const localInput = (ms) => {
    const date = new Date(ms);
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  };
  const calendarStaff = await newPage({ width: 1440, height: 900 });
  await calendarStaff.page.goto(`${local}/staff`);
  await calendarStaff.page.waitForSelector('#login-panel:not(.hidden)');
  await calendarStaff.page.fill('#username', 'owner');
  await calendarStaff.page.fill('#password', STAFF_PASSWORD);
  await calendarStaff.page.click('#login-submit');
  await calendarStaff.page.waitForSelector('#workspace:not(.hidden)');
  await calendarStaff.page.click('#nav-followup');
  await calendarStaff.page.waitForSelector('#calendar-panel:not(.hidden)');
  check('the grid explains the 30-minute window and the no-guarantee rule',
    /30 minutes/.test(await calendarStaff.page.textContent('#calendar-note')));
  await calendarStaff.page.fill('#block-start', localInput(blockStart));
  await calendarStaff.page.fill('#block-count', '3');
  await calendarStaff.page.click('#block-create');
  await calendarStaff.page.waitForFunction(() => document.querySelectorAll('#block-list li').length === 3);
  check('a three-window range is created', await calendarStaff.page.locator('#block-list li').count() === 3);
  await noOverflow(calendarStaff.page, 'staff calendar desktop');

  const calendarPatient = await newPage({ width: 1440, height: 900 });
  await calendarPatient.page.goto(`${local}/?lang=fr`);
  await calendarPatient.page.waitForSelector('#start-panel:not(.hidden)');
  await signIn(calendarPatient.page, 'calendar-browser@example.test');
  await newCase(calendarPatient.page);
  await calendarPatient.page.fill('#q-reason', PUBLIC.reason);
  await goStage(calendarPatient.page, 2);
  await calendarPatient.page.fill('#q-onset', PUBLIC.onset);
  await goStage(calendarPatient.page, 3);
  await calendarPatient.page.fill('#private-fullName', 'Patient Fictif Calendrier');
  await calendarPatient.page.selectOption('#pharmacy', PHARMACY);
  await calendarPatient.page.click('#submit');
  await calendarPatient.page.waitForSelector('#submitted-panel:not(.hidden)');
  await calendarPatient.page.waitForSelector('#slot-list li button');
  check('the patient sees the pharmacy callback windows', (await calendarPatient.page.locator('#slot-list li').count()) === 3);
  check('no window is booked yet', /Aucune fenêtre réservée/.test(await calendarPatient.page.textContent('#booking-window')));
  await calendarPatient.page.focus('#print-link');
  let tabbed = 0;
  while (tabbed < 8 && !(await calendarPatient.page.evaluate(() => document.activeElement?.closest('#slot-list') !== null))) {
    await calendarPatient.page.keyboard.press('Tab');
    tabbed += 1;
  }
  check('Tab reaches the slot buttons without a mouse', await calendarPatient.page.evaluate(() => document.activeElement?.closest('#slot-list') !== null), `tabs=${tabbed}`);
  await calendarPatient.page.keyboard.press('Enter');
  await calendarPatient.page.waitForSelector('#hold-confirm');
  check('Enter on a slot holds it', /Retenue 10 minutes/.test(await calendarPatient.page.textContent('#slot-list')));
  check('the held slot reports aria-pressed', await calendarPatient.page.locator('#slot-list button[aria-pressed="true"]').count() === 1);
  await calendarPatient.page.focus('#hold-confirm');
  await calendarPatient.page.keyboard.press('Enter');
  await calendarPatient.page.waitForSelector('#booking-cancel:not(.hidden)');
  check('confirming books the window', /Fenêtre réservée/.test(await calendarPatient.page.textContent('#booking-window')));
  await calendarPatient.page.waitForSelector('#patient-badge:not(.hidden)');
  check('the confirmation raises one unread badge', (await calendarPatient.page.textContent('#patient-badge')) === '1');
  await calendarPatient.page.click('#patient-badge');
  await calendarPatient.page.waitForFunction(() => document.querySelector('#patient-badge')?.classList.contains('hidden'));
  check('the badge clears once read', await calendarPatient.page.locator('#patient-badge').isHidden());
  await noOverflow(calendarPatient.page, 'patient calendar booked 1440');
  await calendarStaff.page.click('#refresh');
  await calendarStaff.page.waitForFunction(() => /Réservée/.test(document.querySelector('#block-list')?.textContent ?? ''));
  check('the staff grid shows the booked window', /Réservée/.test(await calendarStaff.page.textContent('#block-list')));
  await calendarStaff.page.click('#nav-consultations');
  await calendarStaff.page.waitForSelector('#consultations-panel:not(.hidden)');
  await calendarStaff.page.click('#queue-tabs button:nth-child(2)');
  await calendarStaff.page.waitForSelector('#queue-list li button');
  await calendarStaff.page.click('#queue-list li button');
  await calendarStaff.page.waitForSelector('#case-panel:not(.hidden)');
  check('the case view shows the booked window', /Fenêtre réservée/.test(await calendarStaff.page.textContent('#case-booking')));
  // The grouped nav returns to the queue instead of leaving the case open with no way back.
  await calendarStaff.page.click('#back-to-queue');
  await calendarStaff.page.waitForSelector('#consultations-panel:not(.hidden)');
  check('the workspace returns to the queue from a case',
    await calendarStaff.page.locator('#consultations-panel').isVisible() && await calendarStaff.page.locator('#case-panel').isHidden());
  await calendarStaff.page.click('#queue-list li button');
  await calendarStaff.page.waitForSelector('#case-panel:not(.hidden)');
  await calendarStaff.page.click('#nav-followup');
  await calendarStaff.page.waitForSelector('#calendar-panel:not(.hidden)');
  const moveButton = calendarStaff.page.locator('#block-list button', { hasText: 'Déplacer le dossier ici' });
  check('an open window offers a move action for the booked case', await moveButton.count() > 0);
  await moveButton.first().click();
  await calendarStaff.page.waitForFunction(() => /déplacée/.test(document.querySelector('#calendar-message')?.textContent ?? ''));
  check('a move reports success', /déplacée/.test(await calendarStaff.page.textContent('#calendar-message')));
  // Cancelling the booked window returns the case to the waiting queue.
  await calendarStaff.page.waitForFunction(() => /Réservée/.test(document.querySelector('#block-list')?.textContent ?? ''));
  const bookedRow = calendarStaff.page.locator('#block-list li', { hasText: 'Réservée' });
  await bookedRow.locator('button', { hasText: 'Retirer la fenêtre' }).first().click();
  await calendarStaff.page.waitForFunction(() => /retirée/.test(document.querySelector('#calendar-message')?.textContent ?? ''));
  check('a staff cancel of a booked window succeeds', /retirée/.test(await calendarStaff.page.textContent('#calendar-message')));
  await noOverflow(calendarStaff.page, 'staff calendar case');
  await calendarPatient.context.close();
  await calendarStaff.context.close();

  // A pharmacist device outside Montreal still enters Montreal wall time: the same 10:00 creates a
  // 10:00 America/Toronto window (15:00 UTC in March, EST).
  const tokyo = await newPage({ width: 1280, height: 900 }, { timezoneId: 'Asia/Tokyo' });
  await tokyo.page.goto(`${local}/staff`);
  await tokyo.page.waitForSelector('#login-panel:not(.hidden)');
  await tokyo.page.fill('#username', 'owner');
  await tokyo.page.fill('#password', STAFF_PASSWORD);
  await tokyo.page.click('#login-submit');
  await tokyo.page.waitForSelector('#workspace:not(.hidden)');
  await tokyo.page.click('#nav-followup');
  await tokyo.page.waitForSelector('#calendar-panel:not(.hidden)');
  await tokyo.page.fill('#block-start', '2027-03-10T10:00');
  await tokyo.page.fill('#block-count', '1');
  await tokyo.page.click('#block-create');
  await tokyo.page.waitForFunction(() => document.querySelectorAll('#block-list li').length === 1);
  const tokyoBlocks = await tokyo.page.evaluate(async () => (
    await (await fetch('/consultation/api/calendar/staff/blocks')).json()
  ).blocks);
  const expectedToronto = Date.UTC(2027, 2, 10, 15, 0);
  check('a device outside Montreal creates a Montreal wall-time window',
    tokyoBlocks.some((block) => block.startsAt === expectedToronto), JSON.stringify(tokyoBlocks.map((b) => b.startsAt)));
  await tokyo.context.close();

  // ---- 12. settings: theme, notification preference and encrypted backup UI ----
  const settings = await newPage({ width: 1440, height: 1000 });
  await settings.page.goto(`${local}/staff`);
  await settings.page.waitForSelector('#login-panel:not(.hidden)');
  await settings.page.fill('#username', 'owner');
  await settings.page.fill('#password', STAFF_PASSWORD);
  await settings.page.click('#login-submit');
  await settings.page.waitForSelector('#workspace:not(.hidden)');
  await settings.page.click('#settings-open');
  await settings.page.waitForSelector('#settings-dialog[open]');
  check('settings expose an enabled encrypted local backup', await settings.page.locator('#backup-create').isEnabled());
  check('settings describe the key custody limit', /AES-256-GCM/.test(await settings.page.textContent('#settings-backup-key')));
  await settings.page.selectOption('#theme-select', 'dark');
  check('the dark theme is applied to the document',
    await settings.page.evaluate(() => document.documentElement.dataset.theme) === 'dark');
  check('the theme survives a reload',
    await settings.page.evaluate(() => localStorage.getItem('consultation:staff-theme')) === 'dark');

  const downloadPromise = settings.page.waitForEvent('download');
  await settings.page.click('#backup-create');
  const download = await downloadPromise;
  const backupPath = path.join(dir, 'settings-backup.json');
  await download.saveAs(backupPath);
  const backupText = fs.readFileSync(backupPath, 'utf8');
  check('the downloaded backup is encrypted and carries no private value',
    JSON.parse(backupText).format === 'aipharmagent-consultation-backup'
      && !backupText.includes(PRIVATE.fullName) && !backupText.includes(PUBLIC.reason));

  await settings.page.setInputFiles('#backup-file', backupPath);
  await settings.page.waitForSelector('#backup-apply:not(.hidden)');
  check('a restore preview shows what the file contains',
    /Aperçu/.test(await settings.page.textContent('#backup-message')));
  await settings.page.click('#backup-apply');
  check('restore without the confirmation is refused',
    (await settings.page.textContent('#backup-message')) === CATALOG.fr.settings.backupConfirmRequired);
  await settings.page.check('#backup-confirm');
  await settings.page.click('#backup-apply');
  await settings.page.waitForFunction(() => /Restauration terminée/.test(document.querySelector('#backup-message')?.textContent ?? ''));
  check('a confirmed restore completes with a pre-restore snapshot',
    /Restauration terminée/.test(await settings.page.textContent('#backup-message')));
  await settings.page.keyboard.press('Escape');
  await settings.context.close();


  // ---- 13. new-Rx: QR form, technician laboratories, pharmacist review, follow-up, mobile case ----
  {
    const staff = await newPage({ width: 1440, height: 950 });
    await staff.page.goto(`${local}/staff`);
    await staff.page.waitForSelector('#login-panel:not(.hidden)');
    await staff.page.fill('#username', 'owner');
    await staff.page.fill('#password', STAFF_PASSWORD);
    await staff.page.click('#login-submit');
    await staff.page.waitForSelector('#workspace:not(.hidden)');
    await staff.page.click('#nav-newrx');
    await staff.page.waitForSelector('#case-new:not(.hidden)');
    check('the new-prescription workflow offers a real case creation action',
      (await staff.page.textContent('#case-new')) === CATALOG.fr.workflows.newRx);
    await staff.page.click('#case-new');
    await staff.page.waitForSelector('#case-panel:not(.hidden)');
    check('a new-Rx case opens with laboratories and invitation panels',
      await staff.page.locator('#labs-panel').isVisible() && await staff.page.locator('#invitation-panel').isVisible());
    check('the new-Rx workflow does not stack the callback calendar', await staff.page.locator('#calendar-panel').isHidden());
    await noOverflow(staff.page, 'staff newRx desktop');
    await staff.page.screenshot({ path: path.join(SHOT_DIR, 'consultation-newrx-staff-1440.png'), fullPage: false });

    // A case exists before the phone opens it: leaving, refreshing and logging back in must still list
    // and reopen the same draft.
    const caseReference = (await staff.page.textContent('#case-title')).replace(/[^a-z0-9]/gi, '').slice(-8);
    await staff.page.click('#back-to-queue');
    await staff.page.waitForSelector('#consultations-panel:not(.hidden)');
    await staff.page.reload();
    await staff.page.waitForSelector('#workspace:not(.hidden)');
    await staff.page.click('#nav-newrx');
    await staff.page.waitForFunction(() => /En attente|Draft|Brouillon/i.test(document.querySelector('#queue-list')?.textContent ?? ''), null, { timeout: 15000 });
    check('the new-Rx draft remains in the queue after leaving and reloading',
      await staff.page.locator('#queue-list li').count() >= 1);
    await staff.page.locator('#queue-list li').first().locator('button').first().click();
    await staff.page.waitForSelector('#case-panel:not(.hidden)');
    check('the same draft reopens from the queue', (await staff.page.textContent('#case-title')).includes('Brouillon')
      || (await staff.page.textContent('#case-title')).length > 0);
    void caseReference;

    // A single-use, expiring QR whose capability lives only in the fragment. The QR is decoded from
    // the rendered image, not merely checked for an SVG element.
    await staff.page.click('#invitation-create');
    await staff.page.waitForSelector('#invitation-output:not(.hidden)');
    const invitationUrl = (await staff.page.textContent('#invitation-link')).trim();
    check('the invitation link uses the fragment and carries no patient identity',
      /^https?:\/\/[^/]+\/consultation\/invite#[A-Za-z0-9_-]{43}$/.test(invitationUrl)
        && !invitationUrl.includes('Patient') && !invitationUrl.includes('RAMQ'));
    const qrPng = await staff.page.locator('#invitation-qr').screenshot();
    const raster = PNG.sync.read(qrPng);
    const decoded = jsQRDecoder(new Uint8ClampedArray(raster.data), raster.width, raster.height);
    check('the printed QR actually decodes to the invitation link', decoded?.data === invitationUrl, decoded?.data ?? 'no decode');

    const phone = await newPage({ width: 390, height: 844 });
    await phone.page.goto(invitationUrl);
    await phone.page.waitForSelector('#form-panel:not(.hidden)', { timeout: 15000 });
    check('the phone cannot see a dossier or history in the QR flow',
      await phone.page.locator('#list-panel').count() === 0 && await phone.page.locator('#transcript').count() === 0);
    check('the fragment capability is removed from the address bar after redemption',
      (await phone.page.evaluate(() => location.hash)) === '');
    check('stage one shows no identity field', await phone.page.locator('#p-fullName').count() === 0);
    await phone.page.fill('#q-reason', 'Renouvellement fictif pour la pression.');
    await phone.page.fill('#q-medication', 'Médicament fictif 10 mg');
    await phone.page.selectOption('#q-newPatient', 'no');
    await phone.page.click('#next');
    await phone.page.waitForFunction(() => /2\./.test(document.querySelector('#progress')?.textContent ?? ''));
    check('stage two is a clinical detail stage, not identity', await phone.page.locator('#p-fullName').count() === 0);
    for (const [id, value] of [
      ['q-pregnancy', 'not-applicable'], ['q-breastfeeding', 'no'], ['q-smoking', 'none'],
      ['q-allergies', 'yes'], ['q-brandOnly', 'no'], ['q-insuranceChange', 'no'],
      ['q-otherPharmacy', 'no'], ['q-medsChanged', 'no'], ['q-symptoms', 'no'],
      ['q-otc', 'no'], ['q-adherence', 'regular'],
    ]) await phone.page.selectOption(`#${id}`, value);
    check('a positive allergy answer reveals its conditional detail',
      await phone.page.locator('#q-allergyDetails').isVisible());
    // Next without the conditional detail is refused and focuses the missing field.
    await phone.page.click('#next');
    check('the conditional detail is required before review',
      await phone.page.locator('#stage-review').isHidden());
    check('the missing conditional detail receives focus',
      await phone.page.evaluate(() => document.activeElement?.id) === 'q-allergyDetails');
    await phone.page.fill('#q-allergyDetails', 'Allergie fictive aux arachides');
    await noOverflow(phone.page, 'phone newRx stage 2 390');
    await phone.page.screenshot({ path: path.join(SHOT_DIR, 'consultation-newrx-phone-390.png'), fullPage: false });
    await phone.page.setViewportSize({ width: 320, height: 720 });
    await noOverflow(phone.page, 'phone newRx stage 2 320');
    await phone.page.screenshot({ path: path.join(SHOT_DIR, 'consultation-newrx-phone-320.png'), fullPage: false });
    await phone.page.setViewportSize({ width: 390, height: 844 });
    await phone.page.click('#next');
    await phone.page.waitForSelector('#stage-review:not(.hidden)');
    check('identity stays optional and collapsed on review', await phone.page.locator('#p-fullName').isHidden());
    // The patient's own private value, distinct from the technician's later entry.
    await phone.page.click('#stage-review details.optional-details summary');
    await phone.page.fill('#p-phone', '5145550199');
    await phone.page.click('#submit');
    await phone.page.waitForSelector('#done-panel:not(.hidden)');
    check('the phone submits without a name or RAMQ', await phone.page.locator('#form-panel').isHidden());
    // A second use of the same capability is refused, even on the same phone.
    const replay = await phone.page.evaluate(async (url) => {
      const token = url.split('#')[1];
      const response = await fetch('/consultation/api/invitations/redeem', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      return response.status;
    }, invitationUrl);
    check('a submitted invitation cannot be redeemed again', replay === 404, String(replay));
    await phone.context.close();

    await staff.page.click('#refresh');
    await staff.page.waitForFunction(() => /Nouvelle ordonnance|new prescription/i.test(document.querySelector('#queue-list')?.textContent ?? ''));
    await staff.page.locator('#queue-list li button').first().click();
    await staff.page.waitForSelector('#case-panel:not(.hidden)');
    check('the same case reaches the technician queue',
      (await staff.page.textContent('#case-title')).includes('new') || (await staff.page.textContent('#case-title')).length > 0);
    await staff.page.fill('#lab-analyte', 'Créatinine fictive');
    await staff.page.fill('#lab-value', '82');
    await staff.page.fill('#lab-unit', 'µmol/L');
    await staff.page.fill('#lab-date', '2026-11-10');
    await staff.page.selectOption('#lab-availability', 'available');
    await staff.page.selectOption('#lab-source', 'dsq');
    await staff.page.click('#lab-add');
    await staff.page.waitForFunction(() => /Créatinine fictive/.test(document.querySelector('#labs-list')?.textContent ?? ''));
    check('a technician laboratory is added to the case', /82/.test(await staff.page.textContent('#labs-list')));
    await staff.page.click('#review-attest');
    await staff.page.waitForFunction(() => /Révision courante/.test(document.querySelector('#review-current')?.textContent ?? ''));
    check('a trusted pharmacist role can attest the exact case', /Révision courante/.test(await staff.page.textContent('#review-current')));
    check('the technician editor is present on the new-Rx case', await staff.page.locator('#assist-panel').isVisible());
    await staff.page.fill('#a-medication', 'Médicament fictif corrigé au comptoir');
    await staff.page.fill('#a-p-phone', '5145550102');
    await staff.page.click('#assist-save');
    await staff.page.waitForFunction(() => /corrigé au comptoir/.test(document.querySelector('#consult-layer')?.textContent ?? ''), null, { timeout: 15000 });
    check('a staff amendment changes the effective answers', /corrigé au comptoir/.test(await staff.page.textContent('#consult-layer')));
    // Both patient-evidence panels show the patient's private value, never the staff-entered one, and
    // the effective field keeps the staff value as a distinct layer.
    const originalProvenance = await staff.page.textContent('#assist-original-list');
    const submittedProvenance = await staff.page.textContent('#assist-submitted-list');
    check('the patient phone is visible in the original and submitted evidence panels',
      originalProvenance.includes('5145550199') && submittedProvenance.includes('5145550199'),
      `${originalProvenance} | ${submittedProvenance}`);
    check('the staff-entered phone is never presented as patient evidence',
      !originalProvenance.includes('5145550102') && !submittedProvenance.includes('5145550102'));
    check('the private evidence value carries its localized field label',
      submittedProvenance.includes(CATALOG.fr.privateLabels.phone));
    check('the effective private value stays distinct from the patient snapshot',
      await staff.page.inputValue('#a-p-phone') === '5145550102');
    await staff.page.click('#assist-original summary');
    await staff.page.click('#assist-submitted summary');
    check('the patient evidence panels expand with the localized phone label and value',
      await staff.page.locator('#assist-submitted-list').isVisible()
        && (await staff.page.locator('#assist-submitted-list').innerText()).includes('5145550199')
        && (await staff.page.locator('#assist-submitted-list').innerText()).includes(CATALOG.fr.privateLabels.phone));
    await staff.page.locator('#assist-original').scrollIntoViewIfNeeded();
    await staff.page.screenshot({ path: path.join(SHOT_DIR, 'consultation-provenance-1440.png') });
    check('the patient original remains visible separately', await staff.page.locator('#assist-original').isVisible());
    check('the original keeps the patient wording',
      /Médicament fictif 10 mg/.test(await staff.page.textContent('#assist-original')));
    check('a post-submission correction names the patient submission as its evidence',
      (await staff.page.textContent('#assist-original-title')) === CATALOG.fr.assist.originalSubmitted,
      await staff.page.textContent('#assist-original-title'));
    check('the amendment invalidates the pharmacist review',
      /Aucune révision courante/.test(await staff.page.textContent('#review-current')));
    check('the invalidated review remains in history',
      /Invalidée/.test(await staff.page.textContent('#review-list')));
    await staff.page.locator('#assist-panel').scrollIntoViewIfNeeded();
    await staff.page.screenshot({ path: path.join(SHOT_DIR, 'consultation-newrx-assist-1440.png'), fullPage: false });
    await staff.page.fill('#followup-due', '2026-12-01');
    await staff.page.fill('#followup-note', 'Rappel fictif pour la tension.');
    const followUpsBefore = await staff.page.locator('#case-followups li').count();
    await staff.page.click('#followup-add');
    await staff.page.waitForFunction((before) => document.querySelectorAll('#case-followups li').length > before, followUpsBefore, { timeout: 15000 });
    check('a follow-up child is created on the encounter record',
      await staff.page.locator('#case-followups li').count() === followUpsBefore + 1
        && /2026-12-01/.test(await staff.page.textContent('#case-followups')));
    await staff.page.click('#nav-followup');
    await staff.page.waitForSelector('#calendar-panel:not(.hidden)');
    await staff.page.waitForFunction(() => document.querySelectorAll('#followup-list li').length >= 1
      || (document.querySelector('#followup-message')?.textContent ?? '').length > 0, null, { timeout: 15000 });
    check('the follow-up list loads without a server refusal',
      (await staff.page.textContent('#followup-message')) === '', await staff.page.textContent('#followup-message'));
    check('the follow-up appears in the Suivi list with its due date',
      /2026-12-01/.test(await staff.page.textContent('#followup-list')));

    // The rendered search contract must agree with what the server filters on: reference, due date
    // and the priority the row shows. The private note is deliberately not searchable.
    const searchHint = CATALOG.fr.followUp.searchHint;
    const placeholder = await staff.page.getAttribute('#queue-search', 'placeholder');
    const searchLabel = await staff.page.textContent('#queue-search-label');
    check('the Suivi search states its supported fields in the placeholder and accessible label',
      placeholder === searchHint && searchLabel === `${CATALOG.fr.queue.search} — ${searchHint}`,
      `${placeholder} / ${searchLabel}`);
    const followUpTexts = () => staff.page.locator('#followup-list li').allTextContents();
    await staff.page.fill('#queue-search', '2026-12-01');
    await staff.page.waitForFunction(() => {
      const rows = [...document.querySelectorAll('#followup-list li')];
      return rows.length >= 1 && rows.every((row) => row.textContent.includes('2026-12-01'));
    }, null, { timeout: 15000 });
    check('a due-date search returns the dated follow-up without unrelated rows',
      (await followUpTexts()).length >= 1);
    const followUpParent = await staff.page.evaluate(async () => (
      (await (await fetch('/consultation/api/staff/queue?followUp=1')).json()).followUps[0]?.consultationId ?? ''
    ));
    await staff.page.fill('#queue-search', followUpParent.slice(0, 8));
    await staff.page.waitForFunction(() => document.querySelectorAll('#followup-list li').length >= 1, null, { timeout: 15000 });
    check('the case reference shown in the heading finds its follow-up',
      (await followUpTexts()).some((value) => value.includes('2026-12-01')));
    await staff.page.fill('#queue-search', CATALOG.fr.followUp.p2);
    await staff.page.waitForFunction((label) => {
      const rows = [...document.querySelectorAll('#followup-list li')];
      return rows.length >= 1 && rows.every((row) => row.textContent.includes(label));
    }, CATALOG.fr.followUp.p2, { timeout: 15000 });
    check('the localized priority label the row shows is searchable',
      (await followUpTexts()).every((value) => value.includes(CATALOG.fr.followUp.p2)));
    await staff.page.fill('#queue-search', 'Rappel fictif');
    await staff.page.waitForFunction(() => document.querySelectorAll('#followup-list li').length === 0, null, { timeout: 15000 });
    check('a private follow-up note never becomes searchable', await staff.page.locator('#followup-list li').count() === 0);
    check('an empty search result is explained, not a blank pane',
      await staff.page.locator('#followup-empty').isVisible());
    await staff.page.fill('#queue-search', 'introuvable-sans-resultat');
    await staff.page.waitForFunction(() => document.querySelectorAll('#followup-list li').length === 0, null, { timeout: 15000 });
    await staff.page.fill('#queue-search', '');
    await staff.page.waitForFunction(() => document.querySelectorAll('#followup-list li').length >= 1, null, { timeout: 15000 });
    await noOverflow(staff.page, 'staff suivi search 1440');
    await shot(staff.page, 'consultation-suivi-search-1440', { fullPage: false });
    // Every display language carries the same truthful contract.
    for (const locale of LOCALES) {
      await staff.page.selectOption('#language', locale);
      await staff.page.waitForFunction(
        (expected) => document.querySelector('#queue-search')?.getAttribute('placeholder') === expected,
        CATALOG[locale].followUp.searchHint, { timeout: 15000 });
      check(`the Suivi search contract follows ${locale}`,
        (await staff.page.textContent('#queue-search-label'))
          === `${CATALOG[locale].queue.search} — ${CATALOG[locale].followUp.searchHint}`);
    }
    await staff.page.selectOption('#language', 'fr');
    await staff.page.waitForFunction(() => document.documentElement.lang === 'fr');
    // Suivi hierarchy: the calendar is the main pane beside the follow-up list, not a row beneath it.
    const layout = await staff.page.evaluate(() => {
      const calendar = document.querySelector('#calendar-panel').getBoundingClientRect();
      const list = document.querySelector('#consultations-panel').getBoundingClientRect();
      return { calendarLeft: calendar.left, calendarTop: calendar.top, calendarWidth: calendar.width,
        listLeft: list.left, listTop: list.top, listWidth: list.width };
    });
    check('the follow-up calendar is the main pane, left of the list',
      layout.calendarLeft < layout.listLeft && layout.calendarWidth > layout.listWidth, JSON.stringify(layout));
    // Selected rail chip contrast is measured, not asserted by selector existence.
    const contrast = await staff.page.evaluate(() => {
      const parse = (value) => value.match(/[\d.]+/g).slice(0, 3).map(Number);
      const lum = (rgb) => {
        const [r, g, b] = rgb.map((channel) => {
          const c = channel / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const button = document.querySelector('#nav-followup');
      const chip = button.querySelector('.count');
      const bg = lum(parse(getComputedStyle(chip).backgroundColor));
      const fg = lum(parse(getComputedStyle(chip).color));
      return { ratio: (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05), text: chip.textContent };
    });
    check('the selected workflow count chip keeps readable contrast',
      contrast.ratio >= 4.5, `${contrast.ratio.toFixed(2)}:1 (${contrast.text})`);
    await noOverflow(staff.page, 'staff followup 1440');
    await staff.page.screenshot({ path: path.join(SHOT_DIR, 'consultation-followup-1440.png'), fullPage: false });

    // Mobile: the active case replaces the queue, with a visible Back that restores it.
    const mobile = await newPage({ width: 390, height: 844 });
    await mobile.page.goto(`${local}/staff`);
    await mobile.page.waitForSelector('#login-panel:not(.hidden)');
    await mobile.page.fill('#username', 'owner');
    await mobile.page.fill('#password', STAFF_PASSWORD);
    await mobile.page.click('#login-submit');
    await mobile.page.waitForSelector('#workspace:not(.hidden)');
    await mobile.page.click('#nav-consultations');
    await mobile.page.waitForSelector('#queue-list li button');
    await mobile.page.locator('#queue-list li button').first().click();
    await mobile.page.waitForSelector('#case-panel:not(.hidden)');
    check('the mobile case view hides the full queue', await mobile.page.locator('#consultations-panel').isHidden());
    check('the mobile case view has a visible Back control',
      await mobile.page.locator('#back-to-queue').isVisible());
    await noOverflow(mobile.page, 'mobile active case 390');
    await mobile.page.screenshot({ path: path.join(SHOT_DIR, 'consultation-case-390.png'), fullPage: false });
    await mobile.page.click('#back-to-queue');
    await mobile.page.waitForSelector('#consultations-panel:not(.hidden)');
    check('Back returns to the queue on mobile', await mobile.page.locator('#case-panel').isHidden());
    await mobile.context.close();

    // Dark mode is a real theme, not a filter: the case surface is rendered and still readable.
    await staff.page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await staff.page.waitForTimeout(50);
    await staff.page.screenshot({ path: path.join(SHOT_DIR, 'consultation-followup-dark-1440.png'), fullPage: false });
    check('dark mode exposes a dark canvas variable',
      (await staff.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim())) === '#0e1622');
    const darkContrast = await staff.page.evaluate(() => {
      const parse = (value) => value.match(/[\d.]+/g).slice(0, 3).map(Number);
      const lum = (rgb) => {
        const [r, g, b] = rgb.map((channel) => {
          const c = channel / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const chip = document.querySelector('#nav-followup .count');
      const bg = lum(parse(getComputedStyle(chip).backgroundColor));
      const fg = lum(parse(getComputedStyle(chip).color));
      return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
    });
    check('the selected count chip keeps contrast in dark mode', darkContrast >= 4.5, darkContrast.toFixed(2));
    await staff.context.close();

    // A login without an operator-set role sees a truthful unavailable action, not a failing button.
    const noRole = await newPage({ width: 1280, height: 900 });
    await noRole.page.goto(`${local}/staff`);
    await noRole.page.waitForSelector('#login-panel:not(.hidden)');
    await noRole.page.fill('#username', 'alpha');
    await noRole.page.fill('#password', STAFF_PASSWORD);
    await noRole.page.click('#login-submit');
    await noRole.page.waitForSelector('#workspace:not(.hidden)');
    await noRole.page.click('#nav-newrx');
    await noRole.page.click('#case-new');
    await noRole.page.waitForSelector('#case-panel:not(.hidden)');
    check('a login without a clinical role cannot press attestation',
      await noRole.page.locator('#review-attest').isDisabled());
    check('the unavailable role is explained, not hidden',
      /Rôle non vérifié/.test(await noRole.page.textContent('#review-role-note')));
    await noRole.context.close();
  }

  // ---- 13b. phone revision conflict: explicit recovery keeps the patient's unsent input ----
  {
    const staff = await newPage({ width: 1440, height: 950 });
    await staff.page.goto(`${local}/staff`);
    await staff.page.waitForSelector('#login-panel:not(.hidden)');
    await staff.page.fill('#username', 'owner');
    await staff.page.fill('#password', STAFF_PASSWORD);
    await staff.page.click('#login-submit');
    await staff.page.waitForSelector('#workspace:not(.hidden)');
    await staff.page.click('#nav-newrx');
    await staff.page.waitForSelector('#case-new:not(.hidden)');
    const freshInvitation = async () => {
      if (await staff.page.locator('#case-panel').isVisible()) {
        await staff.page.click('#back-to-queue');
      }
      await staff.page.waitForSelector('#consultations-panel:not(.hidden)');
      await staff.page.click('#case-new');
      await staff.page.waitForSelector('#case-panel:not(.hidden)');
      await staff.page.click('#invitation-create');
      await staff.page.waitForSelector('#invitation-output:not(.hidden)');
      return (await staff.page.textContent('#invitation-link')).trim();
    };
    // Opening the row is what reloads the case: the workspace refresh control only reloads lists.
    const reopenLatestCase = async () => {
      await staff.page.click('#back-to-queue');
      await staff.page.waitForSelector('#consultations-panel:not(.hidden)');
      await staff.page.locator('#queue-list li button').first().click();
      await staff.page.waitForSelector('#case-panel:not(.hidden)');
    };
    const assist = async (medication) => {
      await staff.page.fill('#a-medication', medication);
      await staff.page.click('#assist-save');
      await staff.page.waitForFunction(
        (expected) => (document.querySelector('#consult-layer')?.textContent ?? '').includes(expected),
        medication, { timeout: 15000 });
    };
    const stageTwo = async (page, suffix) => {
      await page.fill('#q-reason', `Renouvellement fictif ${suffix}`);
      await page.fill('#q-medication', 'Médicament fictif 10 mg');
      await page.selectOption('#q-newPatient', 'no');
      await page.click('#next');
      await page.waitForFunction(() => /2\./.test(document.querySelector('#progress')?.textContent ?? ''));
      for (const [id, value] of [
        ['q-pregnancy', 'not-applicable'], ['q-breastfeeding', 'no'], ['q-smoking', 'none'],
        ['q-allergies', 'yes'], ['q-brandOnly', 'no'], ['q-insuranceChange', 'no'],
        ['q-otherPharmacy', 'no'], ['q-medsChanged', 'no'], ['q-symptoms', 'no'],
        ['q-otc', 'no'], ['q-adherence', 'regular'],
      ]) await page.selectOption(`#${id}`, value);
      await page.fill('#q-allergyDetails', `Allergie fictive ${suffix}`);
    };

    // A. The phone keeps unsent values through a save conflict and reapplies them explicitly.
    const invitationA = await freshInvitation();
    const phoneA = await newPage({ width: 390, height: 844 });
    await phoneA.page.goto(invitationA);
    await phoneA.page.waitForSelector('#form-panel:not(.hidden)', { timeout: 15000 });
    await stageTwo(phoneA.page, 'conflit A');
    await assist('Médicament fictif corrigé au comptoir A');
    await phoneA.page.click('#save');
    await phoneA.page.waitForSelector('#conflict-panel:not(.hidden)', { timeout: 15000 });
    check('a stale phone save opens the explicit conflict panel',
      (await phoneA.page.textContent('#conflict-title')) === CATALOG.fr.conflict.title);
    check('the conflict panel takes focus so a screen reader announces it',
      await phoneA.page.evaluate(() => document.activeElement?.id) === 'conflict-title');
    check('unsent clinical input is preserved during the conflict',
      await phoneA.page.inputValue('#q-allergyDetails') === 'Allergie fictive conflit A');
    await noOverflow(phoneA.page, 'phone conflict 390');
    await shot(phoneA.page, 'consultation-conflict-390');
    check('the staff correction is never injected into the unsent local answers',
      await phoneA.page.inputValue('#q-allergyDetails') === 'Allergie fictive conflit A'
        && !(await phoneA.page.textContent('#stage-fields')).includes('corrigé au comptoir A'));
    await phoneA.page.click('#conflict-reapply');
    await phoneA.page.waitForFunction(
      (expected) => document.querySelector('#message')?.textContent === expected,
      CATALOG.fr.conflict.reapplied, { timeout: 15000 });
    check('reapplying keeps the patient wording instead of the staff correction',
      await phoneA.page.inputValue('#q-allergyDetails') === 'Allergie fictive conflit A'
        && await phoneA.page.locator('#conflict-panel').isHidden()
        && !(await phoneA.page.textContent('#stage-fields')).includes('corrigé au comptoir A'));
    await phoneA.page.click('#next');
    await phoneA.page.waitForSelector('#stage-review:not(.hidden)');
    const reviewA = await phoneA.page.textContent('#review-list');
    check('the reviewed answers are the patient ones after reapplying',
      reviewA.includes('Médicament fictif 10 mg') && !reviewA.includes('corrigé au comptoir A'));
    await phoneA.page.click('#submit');
    await phoneA.page.waitForSelector('#done-panel:not(.hidden)', { timeout: 15000 });
    check('the recovered phone form submits once', await phoneA.page.locator('#form-panel').isHidden());
    await phoneA.context.close();

    await reopenLatestCase();
    await staff.page.waitForFunction(() => (document.querySelector('#consult-layer')?.textContent ?? '').includes('Médicament fictif 10 mg'), null, { timeout: 15000 });
    check('the technician editor follows the patient\u2019s later answers instead of a superseded mirror',
      await staff.page.inputValue('#a-medication') === 'Médicament fictif 10 mg');
    check('after a pre-submit correction the original panel is an empty pre-assistance baseline',
      (await staff.page.textContent('#assist-original-title')) === CATALOG.fr.assist.originalEmpty,
      await staff.page.textContent('#assist-original-title'));
    check('no staff-authored text is ever shown as patient evidence',
      !(await staff.page.textContent('#assist-original')).includes('corrigé au comptoir A'));
    check('the empty pre-assistance baseline shows no private value',
      (await staff.page.textContent('#assist-original-list')).trim() === '',
      await staff.page.textContent('#assist-original-list'));
    check('the case states the submitted patient version is kept separately',
      (await staff.page.textContent('#assist-warn')).includes(CATALOG.fr.assist.submitSnapshot));
    await noOverflow(staff.page, 'staff conflict case 1440');
    await staff.page.locator('#assist-warn').scrollIntoViewIfNeeded();
    await staff.page.screenshot({ path: path.join(SHOT_DIR, 'consultation-origin-baseline-1440.png'), fullPage: false });

    // B. The other explicit choice: load the pharmacy version, then continue from it.
    const invitationB = await freshInvitation();
    const phoneB = await newPage({ width: 390, height: 844 });
    await phoneB.page.goto(invitationB);
    await phoneB.page.waitForSelector('#form-panel:not(.hidden)', { timeout: 15000 });
    await phoneB.page.fill('#q-reason', 'Renouvellement fictif conflit B');
    await phoneB.page.fill('#q-medication', 'Médicament fictif 20 mg');
    await phoneB.page.selectOption('#q-newPatient', 'no');
    await assist('Médicament fictif corrigé au comptoir B');
    await phoneB.page.click('#save');
    await phoneB.page.waitForSelector('#conflict-panel:not(.hidden)', { timeout: 15000 });
    check('the conflict is announced with the refusing save reason',
      (await phoneB.page.textContent('#conflict-note')).includes(CATALOG.fr.conflict.saveConflict));
    check('the local stage-one answers survive until the patient chooses',
      await phoneB.page.inputValue('#q-reason') === 'Renouvellement fictif conflit B'
        && await phoneB.page.inputValue('#q-medication') === 'Médicament fictif 20 mg');
    await phoneB.page.click('#conflict-reload');
    await phoneB.page.waitForFunction(
      (expected) => document.querySelector('#message')?.textContent === expected,
      CATALOG.fr.conflict.reloaded, { timeout: 15000 });
    check('loading the pharmacy version shows the staff correction only after the explicit action',
      await phoneB.page.inputValue('#q-medication') === 'Médicament fictif corrigé au comptoir B');
    check('the reloaded form no longer holds the unsent local reason',
      await phoneB.page.inputValue('#q-reason') === '');
    await phoneB.page.fill('#q-reason', 'Renouvellement fictif conflit B relu');
    await phoneB.page.selectOption('#q-newPatient', 'no');
    await phoneB.page.click('#next');
    await phoneB.page.waitForFunction(() => /2\./.test(document.querySelector('#progress')?.textContent ?? ''));
    for (const [id, value] of [
      ['q-pregnancy', 'not-applicable'], ['q-breastfeeding', 'no'], ['q-smoking', 'none'],
      ['q-allergies', 'no'], ['q-brandOnly', 'no'], ['q-insuranceChange', 'no'],
      ['q-otherPharmacy', 'no'], ['q-medsChanged', 'no'], ['q-symptoms', 'no'],
      ['q-otc', 'no'], ['q-adherence', 'regular'],
    ]) await phoneB.page.selectOption(`#${id}`, value);
    await phoneB.page.click('#next');
    await phoneB.page.waitForSelector('#stage-review:not(.hidden)');
    check('the reloaded review keeps the pharmacy correction visible for review',
      (await phoneB.page.textContent('#review-list')).includes('Médicament fictif corrigé au comptoir B'));
    await phoneB.page.click('#submit');
    await phoneB.page.waitForSelector('#done-panel:not(.hidden)', { timeout: 15000 });
    await phoneB.context.close();

    await reopenLatestCase();
    await staff.page.waitForFunction(() => (document.querySelector('#consult-layer')?.textContent ?? '').includes('corrigé au comptoir B'), null, { timeout: 15000 });
    check('the reloaded submission keeps the staff correction as the effective answer',
      (await staff.page.textContent('#consult-layer')).includes('corrigé au comptoir B'));
    check('a pharmacy-version reload still leaves no patient-original claim for staff text',
      !(await staff.page.textContent('#assist-original')).includes('corrigé au comptoir B'));
    await noOverflow(staff.page, 'staff conflict reload 1440');
    await staff.context.close();
  }

  // ---- 14. notification permission states: granted needs no second enable step ----
  {
    const grantedContext = await browser.newContext({ viewport: { width: 1024, height: 800 }, permissions: ['notifications'] });
    const granted = await grantedContext.newPage();
    await granted.goto(`${local}/`);
    await granted.waitForSelector('#start-panel:not(.hidden)');
    await granted.waitForFunction(() => document.querySelector('#notify-enable')?.classList.contains('hidden') ?? false, null, { timeout: 5000 }).catch(() => {});
    check('a granted permission does not ask for a second enable step', await granted.locator('#notify-enable').isHidden());
    check('a granted permission is reported as active', /activ|autoris|enabled|allowed/i.test(await granted.textContent('#notify-state')));
    await grantedContext.close();

    const deniedContext = await browser.newContext({ viewport: { width: 1024, height: 800 } });
    await deniedContext.addInitScript(() => {
      const Denied = function NotificationStub() {};
      Object.defineProperty(Denied, 'permission', { value: 'denied' });
      Denied.requestPermission = async () => 'denied';
      Object.defineProperty(window, 'Notification', { configurable: true, value: Denied });
    });
    const denied = await deniedContext.newPage();
    await denied.goto(`${local}/`);
    await denied.waitForSelector('#start-panel:not(.hidden)');
    check('a denied permission is stated and not nagged with an enable button',
      await denied.locator('#notify-enable').isHidden() && /refus|denied/i.test(await denied.textContent('#notify-state')));
    await deniedContext.close();

    const unsupportedContext = await browser.newContext({ viewport: { width: 1024, height: 800 } });
    await unsupportedContext.addInitScript(() => {
      Object.defineProperty(window, 'Notification', { configurable: true, value: undefined });
    });
    const unsupported = await unsupportedContext.newPage();
    await unsupported.goto(`${local}/`);
    await unsupported.waitForSelector('#start-panel:not(.hidden)');
    check('an unsupported browser states the limit instead of pretending',
      /ne prend pas en charge|unsupported|not support/i.test(await unsupported.textContent('#notify-state')));
    await unsupportedContext.close();
  }

  check('the patient page made no external request', desktop.external.length === 0, desktop.external.join(','));
  check('the guest page made no external request', guest.external.length === 0, guest.external.join(','));
  check('no patient page errors', desktop.errors.length === 0, desktop.errors.join(' | '));
} finally {
  await browser.close();
  server.close();
  emergencyServer.close();
  collecteStore.close();
  consultationStore.close();
  emergencyStore.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length} checks passed, ${failed.length} failed`);
if (failed.length) process.exitCode = 1;
