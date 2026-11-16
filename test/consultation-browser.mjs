// Synthetic browser harness for the consultation module. Not part of `npm test`.
// Starts the real collecte app with the consultation module mounted, drives patient and pharmacist
// flows in Chromium at 1440/390/320 px, and checks keyboard access, overflow, errors and that no
// private value reaches the print/PDF document or the assistant panel.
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

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const ORIGIN = 'https://aipharmagent.com';
const PASSWORD = 'synthetic-browser-pass';
const STAFF_PASSWORD = 'synthetic-staff-pass';
const PHARMACY = 'pharmacie-test-synthetique';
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
const consultationService = createConsultationService({ store: consultationStore });
const staffAccounts = {
  owner: { pharmacyId: PHARMACY, hash: hash(STAFF_PASSWORD) },
};
const app = createCollecteApp({
  services: { [PHARMACY]: collecteService },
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
  services: { [PHARMACY]: collecteService }, staffAccounts, sessionKey,
  origin: emergencyOrigin, secureCookies: false,
});
mountConsultation(emergencyApp, {
  store: emergencyStore, service: emergencyService, staffAccounts, sessionKey,
  origin: emergencyOrigin, secureCookies: false,
});
const emergencyServer = emergencyApp.listen(emergencyPort, '127.0.0.1');
await once(emergencyServer, 'listening');
const emergencyBase = `${emergencyOrigin}/consultation`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || chromium.executablePath(), args: ['--no-sandbox'] });

async function newPage(viewport) {
  const context = await browser.newContext({ viewport, locale: 'fr-CA', permissions: [] });
  const page = await context.newPage();
  const errors = [];
  const external = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (/Failed to load resource: the server responded with a status of (400|401|403|404|409|413|429)/.test(message.text())) return;
    errors.push(message.text());
  });
  page.on('request', (request) => {
    const url = request.url();
    if (!url.startsWith(local) && !url.startsWith('data:')) external.push(url);
  });
  return { context, page, errors, external };
}

async function noOverflow(page, label) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(`no horizontal overflow (${label})`, overflow <= 1, `${overflow}px`);
}

try {
  // ---- desktop: register, draft, assistant, submit ----
  const desktop = await newPage({ width: 1440, height: 900 });
  await desktop.page.goto(`${local}/patient`);
  await desktop.page.waitForSelector('#auth-panel:not(.hidden)');
  check('patient page shows the fictional-data banner', /DONNÉES FICTIVES/.test(await desktop.page.textContent('#banner')));
  check('language switch offers eight locales', (await desktop.page.locator('#language option').count()) === 8);
  await desktop.page.fill('#email', 'fictif-browser@example.test');
  await desktop.page.fill('#password', PASSWORD);
  await desktop.page.focus('#email');
  await desktop.page.keyboard.press('Tab');
  check('keyboard moves from email to password', await desktop.page.evaluate(() => document.activeElement?.id) === 'password');
  await desktop.page.click('#register-submit');
  await desktop.page.waitForSelector('#app:not(.hidden)');
  check('registration signs the patient in', await desktop.page.locator('#list-panel').isVisible());

  await desktop.page.click('#nav-new');
  await desktop.page.waitForSelector('#draft-panel:not(.hidden)');
  check('the private layer explains its boundary', /visibles par le pharmacien/.test(await desktop.page.textContent('#private-note'))
    && /jamais transmis à l’assistant/.test(await desktop.page.textContent('#private-note')));
  check('the private name field exists', await desktop.page.locator('#private-fullName').count() === 1);
  const assistantText = await desktop.page.textContent('#transcript');
  check('the static assistant opens with the instruction question', assistantText.includes(openingQuestion('fr')), assistantText.slice(0, 80));

  await desktop.page.fill('#private-fullName', PRIVATE.fullName);
  await desktop.page.fill('#private-dateOfBirth', PRIVATE.dob);
  await desktop.page.fill('#private-phone', PRIVATE.phone);
  await desktop.page.fill('#private-allergies', PRIVATE.allergies);
  await desktop.page.fill('#q-reason', PUBLIC.reason);
  await desktop.page.fill('#q-onset', PUBLIC.onset);
  await desktop.page.selectOption('#q-course', 'progressive');
  await desktop.page.fill('#q-associated', PUBLIC.associated);
  await desktop.page.fill('#q-tried', PUBLIC.tried);
  await desktop.page.click('#save');
  await desktop.page.waitForFunction(() => /Enregistré/.test(document.querySelector('#save-state')?.textContent ?? ''));
  check('draft save reports success', /Enregistré/.test(await desktop.page.textContent('#save-state')));

  await desktop.page.evaluate(() => { document.querySelector('#save-state').textContent = ''; });
  await desktop.page.fill('#q-onset', 'Depuis trois jours');
  await desktop.page.waitForFunction(() => /Enregistré/.test(document.querySelector('#save-state')?.textContent ?? ''));
  check('editing a field autosaves without pressing the button', /Enregistré/.test(await desktop.page.textContent('#save-state')));

  await desktop.page.fill('#assistant-message', 'Démangeaisons au bras depuis deux jours.');
  await desktop.page.click('#assistant-send');
  await desktop.page.waitForFunction(() => document.querySelectorAll('#transcript li').length >= 3);
  check('the assistant replies with the next static question', (await desktop.page.locator('#transcript li').count()) === 3);

  await desktop.page.selectOption('#pharmacy', PHARMACY);
  await desktop.page.click('#submit');
  await desktop.page.waitForSelector('#submitted-panel:not(.hidden)');
  check('submission shows the completion panel', await desktop.page.locator('#draft-panel').isHidden());
  const printHref = await desktop.page.getAttribute('#print-link', 'href');
  check('completion offers a print/PDF link', /\/consultation\/print\//.test(printHref ?? ''), printHref ?? '');
  await noOverflow(desktop.page, 'desktop submitted');

  const printPage = await desktop.context.newPage();
  await printPage.goto(`${LOCAL_ORIGIN}${printHref}`);
  const printText = await printPage.textContent('body');
  check('the print document contains the consultation layer', printText.includes(PUBLIC.reason));
  check('the print document states the summary is unverified', /non vérifié par une personne/.test(printText));
  check('the print document omits the private name', !printText.includes(PRIVATE.fullName));
  check('the print document omits the private phone', !printText.includes(PRIVATE.phone));
  check('the print document omits the private allergies', !printText.includes(PRIVATE.allergies));
  check('the print document says the private layer is omitted', /renseignements personnels ne figurent pas/.test(printText));
  check('the print document offers a save-as-PDF action', /Imprimer ou enregistrer en PDF/.test(await printPage.textContent('.no-print')));
  await noOverflow(printPage, 'print');
  await printPage.close();

  // ---- emergency red flag: fixed banner, interview closed ----
  const emergency = await newPage({ width: 390, height: 820 });
  await emergency.page.goto(`${emergencyBase}/patient`);
  await emergency.page.waitForSelector('#auth-panel:not(.hidden)');
  await emergency.page.fill('#email', 'emergency-browser@example.test');
  await emergency.page.fill('#password', PASSWORD);
  await emergency.page.click('#register-submit');
  await emergency.page.waitForSelector('#app:not(.hidden)');
  await emergency.page.click('#nav-new');
  await emergency.page.waitForSelector('#draft-panel:not(.hidden)');
  await emergency.page.fill('#assistant-message', 'Douleur forte dans la poitrine.');
  await emergency.page.click('#assistant-send');
  await emergency.page.waitForFunction(
    (expected) => document.querySelector('#assistant-state')?.textContent === expected,
    CATALOG.fr.draft.redFlag,
  );
  check('the emergency banner shows the fixed catalog text', (await emergency.page.textContent('#assistant-state')) === CATALOG.fr.draft.redFlag);
  check('the emergency banner is an alert region', await emergency.page.getAttribute('#assistant-state', 'role') === 'alert');
  check('the emergency banner is not model prose', !(await emergency.page.textContent('#assistant-state')).includes(EMERGENCY_QUESTION));
  check('the interview input is disabled after a red flag', await emergency.page.locator('#assistant-message').isDisabled());
  check('the interview send button is disabled after a red flag', await emergency.page.locator('#assistant-send').isDisabled());
  const emergencyTranscript = await emergency.page.textContent('#transcript');
  check('the transcript stores the fixed message, not the model question', emergencyTranscript.includes(CATALOG.fr.draft.redFlag) && !emergencyTranscript.includes(EMERGENCY_QUESTION), emergencyTranscript.slice(-120));
  check('the red-flag banner is visible', await emergency.page.locator('#assistant-state.error').isVisible());
  await noOverflow(emergency.page, 'emergency 390');
  await emergency.context.close();

  // ---- a completed (non-emergency) interview: reload stays closed ----
  const finished = await newPage({ width: 390, height: 820 });
  await finished.page.goto(`${emergencyBase}/patient`);
  await finished.page.waitForSelector('#auth-panel:not(.hidden)');
  await finished.page.fill('#email', 'finished-browser@example.test');
  await finished.page.fill('#password', PASSWORD);
  await finished.page.click('#register-submit');
  await finished.page.waitForSelector('#app:not(.hidden)');
  await finished.page.click('#nav-new');
  await finished.page.waitForSelector('#draft-panel:not(.hidden)');
  await finished.page.fill('#assistant-message', 'Démangeaisons au bras.');
  await finished.page.click('#assistant-send');
  await finished.page.waitForFunction(
    (expected) => document.querySelector('#assistant-state')?.textContent === expected,
    CATALOG.fr.draft.complete,
  );
  check('a completed interview shows the finished notice', (await finished.page.textContent('#assistant-state')) === CATALOG.fr.draft.complete);
  check('a completed interview disables the input', await finished.page.locator('#assistant-message').isDisabled());
  await finished.page.reload();
  await finished.page.waitForSelector('#app:not(.hidden)');
  await finished.page.click('#list-panel button');
  await finished.page.waitForSelector('#draft-panel:not(.hidden)');
  await finished.page.waitForFunction(
    (expected) => document.querySelector('#assistant-state')?.textContent === expected,
    CATALOG.fr.draft.complete,
  );
  check('reloading a completed interview keeps the finished notice', (await finished.page.textContent('#assistant-state')) === CATALOG.fr.draft.complete);
  check('reloading a completed interview keeps the input disabled', await finished.page.locator('#assistant-message').isDisabled());
  check('reloading a completed interview keeps the send button disabled', await finished.page.locator('#assistant-send').isDisabled());
  await noOverflow(finished.page, 'finished 390');
  await finished.context.close();

  // ---- mobile widths ----
  for (const width of [390, 320]) {
    const mobile = await newPage({ width, height: 780 });
    await mobile.page.goto(`${local}/patient`);
    await mobile.page.waitForSelector('#auth-panel:not(.hidden)');
    await noOverflow(mobile.page, `patient auth ${width}`);
    await mobile.page.fill('#email', 'fictif-browser@example.test');
    await mobile.page.fill('#password', PASSWORD);
    await mobile.page.click('#login-submit');
    await mobile.page.waitForSelector('#app:not(.hidden)');
    await noOverflow(mobile.page, `patient list ${width}`);
    await mobile.page.click('#list-panel button');
    await mobile.page.waitForSelector('#submitted-panel:not(.hidden)');
    check(`mobile ${width}: submitted consultation is read-only`, await mobile.page.locator('#draft-panel').isHidden());
    await noOverflow(mobile.page, `patient submitted ${width}`);
    await mobile.context.close();
  }

  // ---- login error, forgot-password mail refusal, locale switch ----
  const errorsPage = await newPage({ width: 390, height: 800 });
  await errorsPage.page.goto(`${local}/patient`);
  await errorsPage.page.waitForSelector('#auth-panel:not(.hidden)');
  await errorsPage.page.fill('#email', 'fictif-browser@example.test');
  await errorsPage.page.fill('#password', 'wrong-password-1');
  await errorsPage.page.click('#login-submit');
  await errorsPage.page.waitForSelector('#auth-message.error');
  check('a wrong password shows a typed error', /refusé/.test(await errorsPage.page.textContent('#auth-message')));
  await errorsPage.page.click('#forgot-submit');
  await errorsPage.page.waitForFunction(() => /courriel non disponible/i.test(document.querySelector('#auth-message')?.textContent ?? ''));
  check('forgot-password states that mail is unavailable', /courriel non disponible/i.test(await errorsPage.page.textContent('#auth-message')));
  check('no reset token is displayed', !/[A-Za-z0-9_-]{43}/.test(await errorsPage.page.textContent('#auth-message')));
  await errorsPage.page.selectOption('#language', 'en');
  await errorsPage.page.waitForFunction(() => document.querySelector('#login-submit')?.textContent === 'Sign in');
  check('language switch re-renders the labels', (await errorsPage.page.textContent('#login-submit')) === 'Sign in');
  await noOverflow(errorsPage.page, 'auth 390');
  await errorsPage.context.close();

  // ---- pharmacist dashboard ----
  const staff = await newPage({ width: 1440, height: 900 });
  await staff.page.goto(`${local}/staff`);
  await staff.page.waitForSelector('#login-panel:not(.hidden)');
  await staff.page.fill('#username', 'owner');
  await staff.page.fill('#password', STAFF_PASSWORD);
  await staff.page.click('#login-submit');
  await staff.page.waitForSelector('#workspace:not(.hidden)');
  check('the pharmacist badge exposes the new consultation', await staff.page.locator('#badge').isVisible());
  await staff.page.waitForFunction(() => /^[1-9]/.test(document.querySelector('#badge')?.textContent ?? ''));
  await staff.page.waitForSelector('#queue-list li button');
  check('the queue lists the submitted consultation', (await staff.page.locator('#queue-list li').count()) === 1);
  await staff.page.click('#queue-list li button');
  await staff.page.waitForSelector('#case-panel:not(.hidden)');
  const privateLayer = await staff.page.textContent('#private-layer');
  check('the case view shows the private layer to the pharmacist', privateLayer.includes(PRIVATE.fullName) && privateLayer.includes(PRIVATE.allergies));
  const consultLayer = await staff.page.textContent('#consult-layer');
  check('the case view shows the consultation layer', consultLayer.includes(PUBLIC.reason));
  check('the case view labels the assistant summary unverified', /non vérifié/.test(await staff.page.textContent('#summary-warn')));
  check('the transcript is shown', (await staff.page.locator('#transcript li').count()) >= 2);
  await noOverflow(staff.page, 'staff case desktop');

  await staff.page.click('#complete-button');
  await staff.page.waitForSelector('#complete-message.error');
  check('completion without a note is refused', /note documentée/.test(await staff.page.textContent('#complete-message')));
  await staff.page.fill('#complete-note', 'Intervention fictive documentée au comptoir.');
  await staff.page.check('#follow-up');
  await staff.page.click('#complete-button');
  await staff.page.waitForFunction(() => /terminé/i.test(document.querySelector('#complete-message')?.textContent ?? ''));
  check('completion with a documented note succeeds', /terminé/i.test(await staff.page.textContent('#complete-message')));

  const mobileStaff = await newPage({ width: 390, height: 820 });
  await mobileStaff.page.goto(`${local}/staff`);
  await mobileStaff.page.waitForSelector('#login-panel:not(.hidden)');
  await mobileStaff.page.fill('#username', 'owner');
  await mobileStaff.page.fill('#password', STAFF_PASSWORD);
  await mobileStaff.page.click('#login-submit');
  await mobileStaff.page.waitForSelector('#workspace:not(.hidden)');
  await mobileStaff.page.waitForSelector('#queue-tabs button');
  await mobileStaff.page.click('#queue-tabs button:nth-child(3)');
  await mobileStaff.page.waitForSelector('#queue-list li button');
  await mobileStaff.page.click('#queue-list li button');
  await mobileStaff.page.waitForSelector('#case-panel:not(.hidden)');
  await noOverflow(mobileStaff.page, 'staff case 390');
  await mobileStaff.context.close();

  // ---- P4 calendar: staff opens windows, the patient books with the keyboard only ----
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
  await calendarStaff.page.waitForSelector('#calendar-panel:not(.hidden)');
  check('the staff workspace shows the availability grid', await calendarStaff.page.locator('#calendar-panel').isVisible());
  check('the grid explains the 30-minute window and the no-guarantee rule', /30 minutes/.test(await calendarStaff.page.textContent('#calendar-note'))
    && /heure exacte n’est pas garantie/.test(await calendarStaff.page.textContent('#calendar-note')));
  await calendarStaff.page.fill('#block-start', localInput(blockStart));
  await calendarStaff.page.fill('#block-count', '3');
  await calendarStaff.page.click('#block-create');
  await calendarStaff.page.waitForFunction(() => document.querySelectorAll('#block-list li').length === 3);
  check('a three-window range is created', (await calendarStaff.page.locator('#block-list li').count()) === 3);
  check('every grid row states its window and state', /Libre/.test(await calendarStaff.page.textContent('#block-list')));
  await noOverflow(calendarStaff.page, 'staff calendar desktop');
  // A misaligned start is refused with the explanation, not a silent failure.
  const misaligned = blockStart + 15 * 60_000;
  await calendarStaff.page.evaluate((value) => { document.querySelector('#block-start').value = value; }, localInput(misaligned));
  await calendarStaff.page.click('#block-create');
  await calendarStaff.page.waitForFunction(() => document.querySelector('#calendar-message')?.classList.contains('error'));
  check('a :15 start is refused with the alignment reason', /:00 ou :30/.test(await calendarStaff.page.textContent('#calendar-message')));
  await calendarStaff.page.fill('#block-start', localInput(blockStart));
  await calendarStaff.page.fill('#block-count', '1');

  const calendarPatient = await newPage({ width: 1440, height: 900 });
  await calendarPatient.page.goto(`${local}/patient`);
  await calendarPatient.page.waitForSelector('#auth-panel:not(.hidden)');
  await calendarPatient.page.fill('#email', 'calendar-browser@example.test');
  await calendarPatient.page.fill('#password', PASSWORD);
  await calendarPatient.page.click('#register-submit');
  await calendarPatient.page.waitForSelector('#app:not(.hidden)');
  await calendarPatient.page.click('#nav-new');
  await calendarPatient.page.waitForSelector('#draft-panel:not(.hidden)');
  await calendarPatient.page.fill('#private-fullName', 'Patient Fictif Calendrier');
  await calendarPatient.page.fill('#q-reason', PUBLIC.reason);
  await calendarPatient.page.selectOption('#pharmacy', PHARMACY);
  await calendarPatient.page.click('#submit');
  await calendarPatient.page.waitForSelector('#submitted-panel:not(.hidden)');
  await calendarPatient.page.waitForSelector('#slot-list li button');
  check('the patient sees the pharmacy callback windows', (await calendarPatient.page.locator('#slot-list li').count()) === 3);
  check('the patient copy states the window and the missing exact time', /30 minutes/.test(await calendarPatient.page.textContent('#calendar-note'))
    && /heure exacte n’est pas garantie/.test(await calendarPatient.page.textContent('#calendar-note')));
  check('no window is booked yet', /Aucune fenêtre réservée/.test(await calendarPatient.page.textContent('#booking-window')));
  await noOverflow(calendarPatient.page, 'patient calendar 1440');

  // Keyboard only: Tab from the print link into the slot list, then Enter to hold.
  await calendarPatient.page.focus('#print-link');
  let tabbed = 0;
  while (tabbed < 6 && !(await calendarPatient.page.evaluate(() => document.activeElement?.closest('#slot-list') !== null))) {
    await calendarPatient.page.keyboard.press('Tab');
    tabbed += 1;
  }
  check('Tab reaches the slot buttons without a mouse', await calendarPatient.page.evaluate(() => document.activeElement?.closest('#slot-list') !== null), `tabs=${tabbed}`);
  await calendarPatient.page.keyboard.press('Enter');
  await calendarPatient.page.waitForSelector('#hold-confirm');
  check('Enter on a slot holds it', /Retenue 10 minutes/.test(await calendarPatient.page.textContent('#slot-list')));
  check('the held slot reports aria-pressed', await calendarPatient.page.locator('#slot-list button[aria-pressed="true"]').count() === 1);
  check('the hold shows a countdown', /Temps restant/.test(await calendarPatient.page.textContent('#hold-countdown')));

  await calendarStaff.page.click('#refresh');
  await calendarStaff.page.waitForFunction(() => /Retenue/.test(document.querySelector('#block-list')?.textContent ?? ''));
  check('the staff grid shows the held window', /Retenue/.test(await calendarStaff.page.textContent('#block-list')));

  // Keyboard only again: Tab to the confirm button and press Enter.
  await calendarPatient.page.focus('#hold-confirm');
  await calendarPatient.page.keyboard.press('Enter');
  await calendarPatient.page.waitForSelector('#booking-cancel:not(.hidden)');
  check('confirming books the window', /Fenêtre réservée/.test(await calendarPatient.page.textContent('#booking-window')));
  check('the confirmation message states the callback promise', /Le pharmacien vous appelle pendant la fenêtre/.test(await calendarPatient.page.textContent('#calendar-message')));
  await calendarPatient.page.waitForSelector('#patient-badge:not(.hidden)');
  check('the unread badge appears after a confirmation', await calendarPatient.page.locator('#patient-badge').isVisible());
  check('the slot list is no longer bookable once booked', await calendarPatient.page.locator('#slot-list li button:not([disabled])').count() === 0);
  const disabledSlots = await calendarPatient.page.$$eval('#slot-list li button', (nodes) => nodes.map((node) => ({ text: node.textContent, disabled: node.disabled })));
  check('every disabled slot states why it cannot be picked', disabledSlots.length > 0 && disabledSlots.every((slot) => slot.disabled && /Réservée|Retenue/.test(slot.text)), JSON.stringify(disabledSlots));
  await noOverflow(calendarPatient.page, 'patient calendar booked 1440');

  await calendarStaff.page.click('#refresh');
  await calendarStaff.page.waitForFunction(() => /Réservée/.test(document.querySelector('#block-list')?.textContent ?? ''));
  check('the staff grid shows the booked window', /Réservée/.test(await calendarStaff.page.textContent('#block-list')));
  await calendarStaff.page.click('#queue-tabs button:nth-child(2)');
  await calendarStaff.page.waitForSelector('#queue-list li button');
  await calendarStaff.page.click('#queue-list li button');
  await calendarStaff.page.waitForSelector('#case-panel:not(.hidden)');
  check('the case view shows the booked window', /Fenêtre réservée/.test(await calendarStaff.page.textContent('#case-booking')));
  const moveButton = calendarStaff.page.locator('#block-list button', { hasText: 'Déplacer le dossier ici' });
  check('an open window offers a move action for the booked case', await moveButton.count() > 0);
  await moveButton.first().click();
  await calendarStaff.page.waitForFunction(() => /déplacée/.test(document.querySelector('#calendar-message')?.textContent ?? ''));
  check('a move reports success and notifies the patient', /déplacée/.test(await calendarStaff.page.textContent('#calendar-message')));
  await noOverflow(calendarStaff.page, 'staff calendar case');

  await calendarPatient.page.click('#calendar-refresh');
  await calendarPatient.page.waitForFunction(() => document.querySelector('#patient-badge')?.textContent === '1');
  check('the patient sees the moved window and one unread notification', /Fenêtre réservée/.test(await calendarPatient.page.textContent('#booking-window'))
    && (await calendarPatient.page.textContent('#patient-badge')) === '1');
  await calendarPatient.page.click('#patient-badge');
  await calendarPatient.page.waitForFunction(() => document.querySelector('#patient-badge')?.classList.contains('hidden'));
  check('the badge clears once read', await calendarPatient.page.locator('#patient-badge').isHidden());

  // The native notification path works while the tab is open, and a refusal never throws.
  const notifyContext = await browser.newContext({ viewport: { width: 390, height: 820 }, locale: 'fr-CA' });
  await notifyContext.addInitScript(() => {
    window.__notifications = [];
    const Stub = function (title, options) { window.__notifications.push({ title, body: options?.body }); };
    Stub.permission = 'granted';
    Stub.requestPermission = async () => 'granted';
    window.Notification = Stub;
  });
  const notifyPage = await notifyContext.newPage();
  const notifyErrors = [];
  notifyPage.on('pageerror', (error) => notifyErrors.push(error.message));
  await notifyPage.goto(`${local}/patient`);
  await notifyPage.waitForSelector('#auth-panel:not(.hidden)');
  await notifyPage.fill('#email', 'calendar-browser@example.test');
  await notifyPage.fill('#password', PASSWORD);
  await notifyPage.click('#login-submit');
  await notifyPage.waitForSelector('#app:not(.hidden)');
  await notifyPage.click('#consultation-list li button');
  await notifyPage.waitForSelector('#submitted-panel:not(.hidden)');
  await notifyPage.click('#notify-enable');
  await notifyPage.waitForFunction(() => /activées/.test(document.querySelector('#notify-state')?.textContent ?? ''));
  check('the notification button reports the granted state', /activées/.test(await notifyPage.textContent('#notify-state')));
  check('the copy says the alert only fires while the page is open', /page reste ouverte/.test(await notifyPage.textContent('#notify-state')));
  // A new row while the page is open raises exactly one browser notification.
  await calendarStaff.page.locator('#block-list button', { hasText: 'Déplacer le dossier ici' }).first().click();
  await calendarStaff.page.waitForFunction(() => /déplacée/.test(document.querySelector('#calendar-message')?.textContent ?? ''));
  await notifyPage.click('#calendar-refresh');
  await notifyPage.waitForFunction(() => window.__notifications.length > 0);
  const fired = await notifyPage.evaluate(() => window.__notifications);
  check('a new row raises one native notification while the tab is open', fired.length === 1, JSON.stringify(fired));
  check('the native notification carries the new window', /Fenêtre réservée|déplacée/.test(fired[0]?.body ?? ''), fired[0]?.body ?? '');
  check('the notification path raised no page error', notifyErrors.length === 0, notifyErrors.join(' | '));
  await noOverflow(notifyPage, 'patient calendar 390');
  await notifyContext.close();

  // A denied permission falls back to the badge silently.
  const denied = await newPage({ width: 320, height: 780 });
  await denied.page.goto(`${local}/patient`);
  await denied.page.waitForSelector('#auth-panel:not(.hidden)');
  await denied.page.fill('#email', 'calendar-browser@example.test');
  await denied.page.fill('#password', PASSWORD);
  await denied.page.click('#login-submit');
  await denied.page.waitForSelector('#app:not(.hidden)');
  await denied.page.click('#consultation-list li button');
  await denied.page.waitForSelector('#submitted-panel:not(.hidden)');
  await denied.page.click('#notify-enable');
  await denied.page.waitForFunction(() => (document.querySelector('#notify-state')?.textContent ?? '').length > 0);
  check('a refused notification permission shows the fallback text', /compteur reste affiché|page reste ouverte/.test(await denied.page.textContent('#notify-state')));
  check('a refused notification permission raises no page error', denied.errors.length === 0, denied.errors.join(' | '));
  await noOverflow(denied.page, 'patient calendar denied 320');
  await denied.context.close();
  await calendarPatient.context.close();
  await calendarStaff.context.close();

  check('the patient page made no external request', desktop.external.length === 0, desktop.external.join(','));
  check('the staff page made no external request', staff.external.length === 0, staff.external.join(','));
  check('no patient page errors', desktop.errors.length === 0, desktop.errors.join(' | '));
  check('no staff page errors', staff.errors.length === 0, staff.errors.join(' | '));

  await Promise.all([desktop.context.close(), staff.context.close()]);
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
