import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { buildPages, CSP } from '../scripts/build-pages.mjs';
import { consultationWorker, fixtureOtp, origin, prefix } from './helpers/consultation-handoff.mjs';

const runner = await consultationWorker();
await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures', LOCAL_PREVIEW_DEMO_PHONES: '5145550199' });
const SECRET = 'a'.repeat(64);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'consultation-s5a-browser-'));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
const out = buildPages({ outDir: path.join(dir, 'dist') });
const errors = [];
let lastChallenge = null;

async function context(viewport = { width: 1440, height: 900 }) {
  const session = await browser.newContext({ viewport });
  session.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
  await session.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) throw new Error('third-party request');
    if (url.pathname.startsWith('/relay/v1/handoff/') || url.pathname === '/relay/v1/client-config') {
      const result = await runner.proxy(new Request(url, {
        method: request.method(), headers: await request.allHeaders(), body: request.postData() || undefined,
      }));
      if (url.pathname.endsWith('/handoff/pharmacy-start')) {
        const body = await result.clone().json().catch(() => null);
        if (body?.challenge) lastChallenge = body.challenge;
      }
      return route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: await result.text() });
    }
    const requested = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = path.join(out, path.extname(requested) ? requested : requested + '.html');
    try {
      const body = await fs.readFile(file);
      const type = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json' }[path.extname(file)] || 'application/octet-stream';
      return route.fulfill({ body, contentType: type + '; charset=utf-8', headers: { 'content-security-policy': CSP } });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return route.fulfill({ status: 404 });
    }
  });
  return session;
}

const api = (action, body, cookie) => runner.proxy(new Request(origin + (action.startsWith('/relay/v1/') ? action : prefix + action), {
  method: body ? 'POST' : 'GET',
  headers: { ...(body && { origin, 'content-type': 'application/json' }), ...(cookie && { cookie }) },
  body: body ? JSON.stringify(body) : undefined,
}));
const cookieFrom = (response) => response.headers.get('set-cookie').split(';')[0];
const valueOf = (cookie) => cookie.split('=')[1];
const hex = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) => n.toString(16).padStart(2, '0')).join('');

function form() {
  return {
    attempt: hex(), locale: 'fr', intent: 'prevention', storageConsent: true,
    identity: { firstName: 'Fictional', lastName: 'Secret', phone: '5145550199', ramq: 'ABCD95031500', sex: 'male', dateOfBirth: '1995-03-15' },
    answers: { reason: 'Fictional secret reason', course: 'sudden', intensity: 7 },
  };
}

try {
  const owner = cookieFrom(await api('session', {}));
  const created = await (await api('requests', form(), owner)).json();
  assert.equal(created.ok, true);

  // 1. The owner case view auto-loads on #case= and shows the active QR with no choice buttons.
  const ownerContext = await context({ width: 390, height: 844 });
  await ownerContext.addCookies([{ name: '__Host-ps_consultation_owner', value: valueOf(owner), domain: 'pharmasoins.ca', path: '/', secure: true, httpOnly: true, sameSite: 'Strict' }]);
  const page = await ownerContext.newPage();
  await page.goto(origin + '/remise?lang=fr#case=' + created.caseId);
  await page.locator('#patient-details').waitFor();
  assert.equal(await page.locator('#choices').count(), 0);
  assert.equal(await page.locator('#preview').count(), 0);
  assert.equal(await page.locator('#replacement').isVisible(), true);
  assert.match(await page.locator('#replacement-link').getAttribute('href'), /#r=[a-f0-9]{64}$/);
  assert.equal(await page.locator('#new-code-share').count(), 0);
  // Replacing keeps the owner on #case= so a refresh cannot fall into the scan-only login route.
  const beforeReplace = await page.locator('#replacement-link').getAttribute('href');
  await page.locator('#replace').click();
  await page.waitForFunction((previous) => document.querySelector('#replacement-link').getAttribute('href') !== previous, beforeReplace);
  assert.match(page.url(), /#case=[a-f0-9]{64}$/);
  await page.reload();
  await page.locator('#patient-details').waitFor();
  await ownerContext.close();

  // 2. A signed-out QR scan displays the read-only non-PII apercu before letting the pharmacy sign in or sign up.
  const guestReq = await (await api('requests', form(), owner)).json();
  assert.equal(guestReq.ok, true);
  const guestContext = await context({ width: 1440, height: 900 });
  const guest = await guestContext.newPage();
  await guest.goto(origin + '/remise?lang=fr#r=' + guestReq.ref);
  await guest.locator('#apercu-panel').waitFor({ state: 'visible' });
  const apercuText = await guest.locator('#apercu-panel').innerText();
  assert.match(apercuText, /Fictional secret reason/);
  assert.match(apercuText, /7 \/ 10/);
  assert.doesNotMatch(apercuText, /5145550199|514-555-0199|ABCD95031500|Fictional Secret\b/);
  assert.equal(await guest.locator('#apercu-signup').isVisible(), true);
  await guest.locator('#apercu-signin').click();
  await guest.waitForURL((url) => url.pathname === '/connexion');
  await guest.locator('#connexion-pending').waitFor({ state: 'visible' });
  await guestContext.close();

  // 3. Simplified email-only registration + confirmation link, plus fixture pharmacy seed for phone sign-in.
  const registerContext = await context({ width: 390, height: 844 });
  const register = await registerContext.newPage();
  await register.goto(origin + '/inscription');
  await register.locator('#register-form').waitFor();
  await register.locator('#r-email').fill('fictional.email@example.invalid');
  await register.locator('#r-password').fill('fictional-pass-2026');
  await register.locator('#r-password-confirm').fill('fictional-pass-2026');
  await register.locator('#r-name').fill('Pharmacie Fictive Email');
  await register.locator('#r-terms').check();
  await register.locator('#register-submit').click();
  await register.locator('#register-email-sent').waitFor({ state: 'visible' });
  assert.match(await register.locator('#email-sent-desc').innerText(), /fictional\.email@example\.invalid/);
  await register.locator('#dev-confirm-link').click();
  await register.waitForURL((url) => url.pathname === '/tableau');
  await register.locator('#dashboard').waitFor();
  await registerContext.close();

  // Seed legacy phone-verified pharmacy fixture for Section 5 & Section 7 phone+password sign-in tests.
  const startRes = await api('pharmacy-start', {
    phone: '5145550100',
    flow: 'signup',
    channel: 'voice',
    branch: { name: 'Pharmacie Fictive Nord', street: '100 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A1' },
    email: 'fictional@example.invalid',
    password: 'fictional-pass-2026',
    applicantName: 'Fictional Applicant',
    authority: true,
    termsVersion: '2026-12-04-v1',
  });
  assert.equal(startRes.status, 200);
  const startJson = await startRes.json();
  const verifyRes = await api('pharmacy-verify', {
    challenge: startJson.challenge,
    code: await fixtureOtp(SECRET, startJson.challenge),
    authorized: true,
  });
  assert.equal(verifyRes.status, 200);

  // 5. Sign-in, unified /tableau overhaul workflow, and a signed-in QR scan land on the tableau claim panel.
  const second = await (await api('requests', form(), owner)).json();
  const signinContext = await context({ width: 1440, height: 900 });
  const signin = await signinContext.newPage();
  await signin.goto(origin + '/connexion');
  await signin.locator('#connexion-form').waitFor();
  await signin.locator('#login-phone').fill('5145550100');
  await signin.locator('#login-password').fill('fictional-pass-2026');
  await signin.locator('#login-submit').click();
  await signin.waitForURL((url) => url.pathname === '/tableau');
  await signin.locator('#dashboard').waitFor();
  assert.equal(await signin.locator('#counter-open').count(), 0);
  assert.equal(await signin.locator('#phone-open').count(), 0);
  assert.equal(await signin.locator('#qr-print-open').isVisible(), true);
  assert.equal(await signin.locator('#assisted-open').isVisible(), true);
  assert.equal(await signin.locator('#quick-panel').isVisible(), true);
  assert.equal(await signin.locator('#quick-panel .eyebrow').count(), 0);
  assert.equal(await signin.locator('#quick-urgent-toggle').evaluate((node) => node.tagName), 'BUTTON');
  assert.equal(await signin.locator('#quick-urgent-toggle').getAttribute('aria-pressed'), 'false');
  assert.equal(await signin.locator('#quick-urgency').inputValue(), 'non-urgent');
  assert.doesNotMatch(await signin.locator('#open-slot-row').innerText(), /selon vos heures/i);
  assert.equal(await signin.locator('#month-calendar').isVisible(), true);

  // Printable Patient QR dialog + 3 format switches (Papier standard, Étiquette pharmacie, Reçu).
  await signin.locator('#qr-print-open').click();
  await signin.locator('#patient-qr-dialog[open]').waitFor();
  await signin.waitForFunction(() => {
    const c = document.getElementById('patient-qr-canvas');
    return Boolean(c && c.width > 0 && c.height > 0);
  });
  assert.equal(await signin.locator('#patient-qr-sheet').getAttribute('data-print-format'), 'letter');
  assert.match(await signin.locator('#patient-qr-link').getAttribute('href'), /\/formulaire/);
  await signin.locator('#qr-format-group button[data-qr-format="label"]').click();
  assert.equal(await signin.locator('#patient-qr-sheet').getAttribute('data-print-format'), 'label');
  await signin.locator('#qr-format-group button[data-qr-format="receipt"]').click();
  assert.equal(await signin.locator('#patient-qr-sheet').getAttribute('data-print-format'), 'receipt');
  const receiptLabel = await signin.locator('#qr-format-group button[data-qr-format="receipt"]').innerText();
  assert.match(receiptLabel, /Reçu Rx/);
  assert.match(receiptLabel, /Zebra ZD421/);
  await signin.locator('#patient-qr-close').click();
  await signin.locator('#patient-qr-dialog[open]').waitFor({ state: 'detached' });

  // Calendar < / > navigation updates and stays on target month.
  const monthBefore = (await signin.locator('#month-title').innerText()).trim();
  await signin.locator('#month-next').click();
  const monthNext = (await signin.locator('#month-title').innerText()).trim();
  assert.notEqual(monthNext, monthBefore);
  await signin.locator('#month-prev').click();
  assert.equal((await signin.locator('#month-title').innerText()).trim(), monthBefore);

  // Mode assisté (RAMQ+phone primary ID, no date/time slot section, red missing validation) -> Consultations.
  await signin.locator('#assisted-open').click();
  await signin.locator('#assisted-dialog[open]').waitFor();
  assert.equal((await signin.locator('#assisted-modal-title').innerText()).trim(), 'Mode assisté');
  assert.equal(await signin.locator('#assisted-date').count(), 0);
  assert.equal(await signin.locator('#assisted-time').count(), 0);
  await signin.locator('#assisted-submit').click();
  await signin.locator('#assisted-missing-alert').waitFor({ state: 'visible' });
  assert.equal(await signin.locator('#assisted-ramq').getAttribute('aria-invalid'), 'true');
  assert.equal(await signin.locator('#assisted-phone').getAttribute('aria-invalid'), 'true');
  assert.equal(await signin.locator('#assisted-reason').getAttribute('aria-invalid'), 'true');
  await signin.locator('#assisted-no-ramq').check();
  await signin.locator('#assisted-first-name').fill('Camille');
  await signin.locator('#assisted-last-name').fill('Tableau');
  await signin.locator('#assisted-phone').fill('5145550144');
  assert.equal(await signin.locator('#assisted-phone').inputValue(), '(514) 555-0144');
  await signin.locator('#assisted-sex').selectOption('female');
  await signin.locator('#assisted-dob').fill('1991-04-10');
  await signin.locator('#assisted-extra-id-details summary').click();
  await signin.locator('#assisted-email').fill('camille@example.com');
  await signin.locator('#assisted-address').fill('100 Rue Exemple');
  await signin.locator('#assisted-postal').fill('h2x1y4');
  await signin.locator('#assisted-intent-pills button[data-assisted-intent="consultation"]').click();
  await signin.locator('#assisted-reason').fill('Collecte tableau unifiée');
  await signin.locator('#assisted-product').fill('Acétaminophène');
  assert.equal(await signin.locator('#assisted-product-rec-wrap').isVisible(), true);
  await signin.locator('#assisted-product-rec').fill('Pharmacien');
  await signin.locator('#assisted-onset').fill('Depuis 2 jours');
  await signin.locator('#assisted-course').selectOption('progressive');
  await signin.locator('#assisted-symptoms-details summary').click();
  assert.equal(await signin.locator('#assisted-symptoms-details').evaluate((el) => el.open), true);
  await signin.locator('#assisted-intensity').fill('6');
  await signin.locator('#assisted-none-all').click();
  assert.equal(
    await signin.locator('#assisted-triage-grid button[data-val="no"][aria-pressed="true"]').count(),
    6,
  );
  await signin.locator('#assisted-triage-grid [data-triage-key="allergies"] button[data-val="yes"]').click();
  await signin.locator('#assisted-allergies-detail').waitFor({ state: 'visible' });
  await signin.locator('#assisted-allergies-detail').fill('Pénicilline');
  await signin.locator('#assisted-lifestyle-grid [data-triage-key="smoking"] button[data-val="yes"]').click();
  await signin.locator('#assisted-smoking-amount').waitFor({ state: 'visible' });
  await signin.locator('#assisted-smoking-amount').fill('5 cig/jour');
  await signin.locator('#assisted-consent').check();
  await signin.locator('#assisted-submit').click();
  await signin.locator('#case-detail').waitFor({ state: 'visible' });
  const summaryText = await signin.locator('#case-answers').innerText();
  assert.match(summaryText, /Consultation/);
  assert.match(summaryText, /camille@example\.com/);
  assert.match(summaryText, /100 Rue Exemple, H2X 1Y4/);
  assert.match(summaryText, /Pénicilline/);
  assert.match(summaryText, /5 cig\/jour/);
  assert.equal(await signin.locator('#workflow-progress-list li').count(), 7);
  assert.equal(await signin.locator('#workflow-progress-list button', { hasText: 'Rouvrir' }).count(), 0);
  const railText = await signin.locator('#workflow-progress-list').innerText();
  assert.match(railText, /Suivi\(s\)/);
  assert.doesNotMatch(railText, /si requis/);
  assert.equal((await signin.locator('label[for="case-group"]').innerText()).trim(), 'Filtrer');
  assert.equal(await signin.locator('#case-sort').inputValue(), 'urgency');

  await signin.locator('#case-urgent-toggle').click();
  await signin.waitForFunction(() => document.getElementById('case-urgent-toggle')?.getAttribute('aria-pressed') === 'true');
  assert.equal((await signin.locator('#case-detail-urgency-badge').innerText()).trim(), 'Urgent');

  assert.equal(await signin.locator('#tech-vitals-details').evaluate((el) => el.open), false);
  await signin.locator('#tech-vitals-summary').click();
  assert.equal(await signin.locator('#tech-vitals-details').evaluate((el) => el.open), true);
  await signin.locator('#vital-date').fill('2026-12-01');
  await signin.locator('#vital-sbp').fill('128');
  await signin.locator('#vital-dbp').fill('82');
  await signin.locator('#vital-add').click();
  await signin.waitForFunction(() => /128\/82/.test(document.getElementById('vitals-list')?.textContent ?? ''));

  await signin.locator('#intervention-patient-summary').fill('Conseil patient lecture seule');
  await signin.locator('#intervention-save-btn').click();
  await signin.waitForFunction(() => document.querySelector('#workflow-progress-list li:nth-child(4)')?.getAttribute('data-state') === 'done');

  // Nouveau suivi (RAMQ live-formatted primary ID, binary Urgent toggle, no Vaccination actType)
  await signin.locator('button[data-panel="schedule"]').click();
  assert.equal(await signin.locator('#quick-rx-ref').count(), 0);
  assert.equal(await signin.locator('#quick-act-type option[value="vaccination"]').count(), 0);
  await signin.locator('#quick-ramq').fill('SUIV90010101');
  assert.equal(await signin.locator('#quick-ramq').inputValue(), 'SUIV 9001 0101');
  await signin.locator('#quick-rx').fill('RX-102');
  await signin.locator('#quick-urgent-toggle').click();
  assert.equal(await signin.locator('#quick-urgent-toggle').getAttribute('aria-pressed'), 'true');
  await signin.locator('#quick-count').fill('2');
  await signin.locator('#quick-save').click();
  await signin.waitForFunction(() => /Suivi\(s\) planifié\(s\)/.test(document.getElementById('quick-message')?.textContent ?? ''));

  await signin.locator('button[data-panel="settings"]').click();
  await signin.locator('#pharmacy-profile-section').waitFor({ state: 'visible' });
  assert.equal(await signin.locator('#profile-name').inputValue(), 'Pharmacie Fictive Nord');
  await signin.locator('#profile-name').fill('Pharmacie Fictive Modifiée');
  await signin.locator('#profile-save').click();
  await signin.waitForFunction(() => /enregistrées/i.test(document.getElementById('profile-message')?.textContent ?? ''));

  await signin.locator('#opening-hours-section').waitFor({ state: 'visible' });
  await signin.locator('#hours-slot-minutes').selectOption('45');
  await signin.locator('#opening-hours-grid .hours-row input[type="checkbox"]').first().uncheck();
  assert.equal(await signin.locator('#opening-hours-grid .hours-row input[type="time"]').first().isDisabled(), true);
  await signin.locator('#hours-save').click();
  await signin.waitForFunction(() => /enregistrées/i.test(document.getElementById('hours-message')?.textContent ?? ''));

  // Switch to Vaccination tab, configure lot/pharmacist, create appointment, test triage/PIQ/Shingrix 2nd dose/waitlist/stats, and reload.
  await signin.locator('button[data-panel="vaccination"]').click();
  await signin.locator('#vaccination-panel').waitFor({ state: 'visible' });
  await signin.waitForFunction(() => document.querySelector('#vacc-syncStatus')?.classList.contains('online'));

  await signin.locator('#vacc-scheduleDate').fill('2026-12-14');
  await signin.locator('#vacc-btnNew').click();

  await signin.locator('#vacc-btnSettings').click();
  await signin.locator('#vacc-settingsDialog[open]').waitFor();
  await signin.locator('#vacc-btnSaveSettings:not([disabled])').waitFor();
  await signin.locator('#vacc-lotVaccine').selectOption('grippe');
  await signin.locator('#vacc-lotNumber').fill('FLUV-QC-26');
  await Promise.all([
    signin.waitForResponse((res) => res.url().endsWith('/handoff/pharmacy-vaccination-settings') && res.request().method() === 'POST'),
    signin.locator('#vacc-btnAddLot').click(),
  ]);
  await signin.waitForFunction(() => /FLUV-QC-26/.test(document.getElementById('vacc-vaccineLots')?.textContent ?? ''));
  await signin.locator('#vacc-pharmacistName').fill('Dre Anne Vaccination');
  await signin.locator('#vacc-licenseNumber').fill('246810');
  await signin.locator('#vacc-btnSaveSettings').click();
  await signin.waitForFunction(() => /Paramètres sauvegardés/i.test(document.getElementById('vacc-toast')?.textContent ?? ''));
  await signin.locator('#vacc-btnCloseSettings').click();

  await signin.locator('#vacc-patientName').fill('Jeanne Shingrix');
  await signin.locator('#vacc-phone').fill('5145550177');
  await signin.locator('#vacc-ramq').fill('SHIJ60510101');
  await signin.locator('#vacc-vaccineGrippe').check();
  await signin.locator('#vacc-grippeProduct').selectOption('regulier');
  await signin.locator('#vacc-vaccineZona').check();
  await signin.locator('#vacc-shingrixDose').selectOption('1');
  await signin.locator('#vacc-btnPreImmunization').click();
  await signin.locator('#vacc-clinicalDialog[open]').waitFor();
  await signin.locator('#vacc-clinicalInformationGiven').check();
  await signin.locator('#vacc-clinicalForm button[type="submit"]').click();
  await signin.locator('#vacc-clinicalDialog[open]').waitFor({ state: 'detached' });
  await signin.locator('#vacc-btnSave').click();
  await signin.waitForFunction(() => /Jeanne Shingrix/.test(document.getElementById('vacc-schedule')?.textContent ?? ''));

  await signin.locator('#vacc-schedule .vacc-quick-vaccine').first().click();
  await signin.waitForFunction(() => document.querySelector('#vacc-schedule .vacc-quick-vaccine.is-active') !== null);
  await signin.locator('#vacc-schedule .vacc-shingrix-second-dose').first().click();
  await signin.waitForFunction(() => /2e dose|Shingrix/i.test(document.getElementById('vacc-toast')?.textContent ?? ''));

  await signin.locator('#vacc-btnOpenInterests').click();
  await signin.locator('#vacc-interestListDialog[open]').waitFor();
  await signin.locator('#vacc-btnNewInterest').click();
  await signin.locator('#vacc-interestDialog[open]').waitFor();
  await signin.locator('#vacc-interestName').fill('Paul Liste');
  await signin.locator('#vacc-interestPhone').fill('5145550166');
  await signin.locator('#vacc-interestRamq').fill('LISP70010101');
  await signin.locator('#vacc-interestVaccineCovid').check();
  await signin.locator('#vacc-btnSaveInterest').click();
  await signin.waitForFunction(() => /Paul Liste/.test(document.getElementById('vacc-interestList')?.textContent ?? ''));
  await signin.locator('#vacc-btnCloseInterestList').click();

  await signin.locator('#vacc-btnStats').click();
  await signin.locator('#vacc-statsDialog[open]').waitFor();
  assert.match(await signin.locator('#vacc-activeTotal').innerText(), /[12]/);
  await signin.locator('#vacc-btnCloseStats').click();

  // Reload and confirm Paramètres & Vaccination both persisted.
  await signin.reload();
  await signin.locator('#dashboard').waitFor({ state: 'visible' });
  await signin.locator('button[data-panel="settings"]').click();
  assert.equal(await signin.locator('#profile-name').inputValue(), 'Pharmacie Fictive Modifiée');
  assert.equal(await signin.locator('#hours-slot-minutes').inputValue(), '45');
  await signin.locator('button[data-panel="vaccination"]').click();
  await signin.waitForFunction(() => /Jeanne Shingrix/.test(document.getElementById('vacc-schedule')?.textContent ?? ''));

  await signin.goto(origin + '/remise?lang=fr#r=' + second.ref);
  await signin.waitForURL((url) => url.pathname === '/tableau');
  await signin.locator('#claim-ref').waitFor();
  assert.equal((await signin.locator('#claim-heading').innerText()).trim(), 'Ajouter une demande de consultation');
  assert.equal(await signin.locator('label:has(#claim-terms) a[href="/conditions"]').count(), 1);
  assert.equal(await signin.locator('#claim-ref').inputValue(), second.ref);
  assert.equal(await signin.locator('#claim-panel').isVisible(), true);
  await signin.locator('#claim-terms').check();
  await signin.locator('#claim-confirm').click();
  await signin.locator('#case-detail').waitFor({ state: 'visible' });
  assert.equal(await signin.locator('#pl67-details').count(), 0);
  assert.equal(await signin.locator('#dkg-preview-details').count(), 0);
  await signin.locator('#intervention-patient-summary').fill('Conseil visible côté patient');
  await signin.locator('#intervention-save-btn').click();
  await signin.waitForFunction(() => /enregistrée/i.test(document.getElementById('intervention-message')?.textContent ?? ''));
  await signinContext.close();

  // Claimed /remise#case= shows 911/811 banner, 7-step tracking, wait position and read-only patient intervention summary.
  const trackedContext = await context({ width: 390, height: 844 });
  await trackedContext.addCookies([{ name: '__Host-ps_consultation_owner', value: valueOf(owner), domain: 'pharmasoins.ca', path: '/', secure: true, httpOnly: true, sameSite: 'Strict' }]);
  const trackedPage = await trackedContext.newPage();
  await trackedPage.goto(origin + '/remise?lang=fr#case=' + second.caseId);
  await trackedPage.locator('#patient-tracking-card').waitFor({ state: 'visible' });
  assert.match(await trackedPage.locator('#patient-emergency').innerText(), /911[\s\S]*811/);
  assert.match((await trackedPage.locator('#patient-case-code').innerText()).trim(), /PS-[A-Z0-9]{4}-[A-Z0-9]{4}/);
  assert.equal(await trackedPage.locator('#patient-progress-list li').count(), 7);
  await trackedPage.locator('#intervention-summary-block').waitFor({ state: 'visible' });
  assert.match(await trackedPage.locator('#intervention-summary-text').innerText(), /Conseil visible côté patient/);
  assert.equal(await trackedPage.locator('#print-patient-summary').isVisible(), true);
  assert.equal(await trackedPage.locator('#patient-notify-box').isVisible(), true);
  assert.equal(await trackedPage.locator('#patient-notify-btn').isVisible(), true);
  await trackedContext.close();

  // 6. The intake receipt offers patient controls in the patient's own browser, suppresses stub address autocomplete, and uses 5 patient intents.
  await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures', LOCAL_PREVIEW_DEMO_PHONES: '5145550199', PLACES_STUB: '1', GOOGLE_PLACES_API_KEY: '' });
  const intakeContext = await context({ width: 390, height: 844 });
  const intake = await intakeContext.newPage();
  await intake.goto(origin + '/formulaire?lang=fr');
  await intake.locator('#public-reason').waitFor();
  assert.equal(await intake.locator('#public-intent option').count(), 6);
  await intake.locator('#public-reason').fill('Fictional receipt reason');
  await intake.locator('#stage-next').click();
  await intake.locator('#stage-1').waitFor();
  await intake.locator('#stage-next').click();
  await intake.locator('#stage-2').waitFor();
  await intake.locator('#private-heightCm').fill("5'10\"");
  assert.match(await intake.locator('#private-heightCm-bio-live').innerText(), /177,8 cm/);
  await intake.locator('#private-weightKg').fill('165 lb');
  assert.match(await intake.locator('#private-weightKg-bio-live').innerText(), /74,8 kg/);
  await intake.locator('#stage-next').click();
  await intake.locator('#stage-3').waitFor();
  await intake.locator('#private-firstName').fill('Fictional');
  await intake.locator('#private-lastName').fill('Preview');
  await intake.locator('#private-phone').fill('5145550199');
  await intake.locator('#private-ramq').fill('ABCD95031500');
  await intake.locator('#private-sex').selectOption('male');
  await intake.locator('#private-address').fill('1234 Rue');
  await intake.waitForTimeout(350);
  assert.equal(await intake.locator('#private-address-suggestions').count(), 0);
  await intake.locator('#stage-next').click();
  await intake.locator('#storage-consent').check();
  const [receipt] = await Promise.all([
    intake.waitForResponse((response) => response.url().endsWith('/handoff/requests')),
    intake.locator('#handoff-submit').click(),
  ]);
  assert.equal(receipt.status(), 201);
  await intake.locator('#handoff-emergency').waitFor({ state: 'visible' });
  assert.match(await intake.locator('#handoff-emergency').innerText(), /911[\s\S]*811/);
  await intake.locator('#receipt-patient-actions').waitFor();
  assert.match(await intake.locator('#receipt-edit').getAttribute('href'), /^\/formulaire\?modifier=[a-f0-9]{64}$/);
  assert.match(await intake.locator('#receipt-view').getAttribute('href'), /^\/remise#case=[a-f0-9]{64}$/);
  assert.match(await intake.locator('#receipt-requests').getAttribute('href'), /^\/demandes/);
  assert.equal(await intake.locator('#receipt-preview').count(), 0);
  await intakeContext.close();
  await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures', LOCAL_PREVIEW_DEMO_PHONES: '5145550199', PLACES_STUB: '', GOOGLE_PLACES_API_KEY: '' });

  // 7. A browser that blocks sessionStorage still carries the scan reference through sign-in.
  const blockedRef = (await (await api('requests', form(), owner)).json()).ref;
  const blockedContext = await context({ width: 1440, height: 900 });
  await blockedContext.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() { throw new DOMException('blocked', 'SecurityError'); },
    });
  });
  const blocked = await blockedContext.newPage();
  await blocked.goto(origin + '/remise?lang=fr#r=' + blockedRef);
  await blocked.locator('#apercu-panel').waitFor({ state: 'visible' });
  assert.equal(await blocked.locator('#apercu-signin').getAttribute('href'), '/connexion#r=' + blockedRef);
  assert.equal(await blocked.locator('#apercu-signup').getAttribute('href'), '/inscription#r=' + blockedRef);
  await blocked.locator('#apercu-signin').click();
  await blocked.waitForURL((url) => url.pathname === '/connexion');
  await blocked.locator('#connexion-form').waitFor();
  await blocked.waitForFunction(() => location.hash === '' && !document.getElementById('connexion-pending').hidden);
  assert.equal(await blocked.locator('#connexion-pending').isVisible(), true);
  assert.equal(await blocked.locator('a[href^="/inscription"]').first().getAttribute('href'), '/inscription#r=' + blockedRef);
  await blocked.locator('#login-phone').fill('5145550100');
  await blocked.locator('#login-password').fill('fictional-pass-2026');
  await blocked.locator('#login-submit').click();
  await blocked.waitForURL((url) => url.pathname === '/tableau');
  await blocked.waitForFunction((ref) => location.hash === ''
    && document.getElementById('claim-ref')?.value === ref, blockedRef);
  await blocked.locator('#claim-panel').waitFor();
  assert.equal(await blocked.locator('#claim-panel').isVisible(), true);
  assert.equal(await blocked.locator('#claim-ref').inputValue(), blockedRef);
  await blocked.goto(origin + '/inscription#r=' + blockedRef);
  await blocked.waitForFunction(() => location.hash === '' && !document.getElementById('register-pending').hidden);
  assert.equal(await blocked.locator('#register-pending').isVisible(), true);
  assert.equal(await blocked.locator('a[href^="/connexion"]').first().getAttribute('href'), '/connexion#r=' + blockedRef);
  await blockedContext.close();

  // 8. A saved-contact value left by the removed opt-in feature is deleted by intake and by demandes.
  const storageContext = await context({ width: 390, height: 844 });
  const storage = await storageContext.newPage();
  await storage.goto(origin + '/');
  await storage.evaluate(() => localStorage.setItem('ps_consultation_contact_v1',
    JSON.stringify({ fullName: 'Stale', phone: '5145550199' })));
  await storage.goto(origin + '/formulaire?lang=fr');
  await storage.waitForFunction(() => document.querySelector('#lang')?.options.length >= 8);
  assert.equal(await storage.evaluate(() => localStorage.getItem('ps_consultation_contact_v1')), null);
  await storage.evaluate(() => localStorage.setItem('ps_consultation_contact_v1',
    JSON.stringify({ fullName: 'Stale', phone: '5145550199' })));
  await storage.goto(origin + '/demandes?lang=fr');
  await storage.waitForFunction(() => document.querySelector('#empty-message')?.textContent?.trim().length > 0);
  assert.equal(await storage.evaluate(() => localStorage.getItem('ps_consultation_contact_v1')), null);
  await storageContext.close();

  // 9. The allergy none/yes choice survives live language switches instead of flipping on a stale word.
  const allergyContext = await context({ width: 390, height: 844 });
  const allergy = await allergyContext.newPage();
  await allergy.goto(origin + '/formulaire?lang=fr');
  await allergy.locator('#public-reason').waitFor();
  await allergy.locator('#public-reason').fill('Test allergies');
  await allergy.locator('#stage-next').click();
  await allergy.locator('#stage-next').click();
  await allergy.locator('#private-allergies-choice').waitFor();
  assert.equal(await allergy.locator('#private-allergies-choice button[data-value="none"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await allergy.locator('#private-allergies').isVisible(), false);
  for (const lang of ['en', 'zh-Hans', 'el', 'fr']) {
    await allergy.locator('#lang').selectOption(lang);
    await allergy.waitForFunction((code) => document.documentElement.lang === code, lang);
    assert.equal(await allergy.locator('#private-allergies-choice button[data-value="none"]').getAttribute('aria-pressed'), 'true', lang);
    assert.equal(await allergy.locator('#private-allergies').isVisible(), false, lang);
  }
  await allergy.locator('#private-allergies-choice button[data-value="yes"]').click();
  await allergy.locator('#private-allergies').fill('Pénicilline');
  assert.equal(await allergy.locator('#private-allergies').isVisible(), true);
  for (const lang of ['en', 'es']) {
    await allergy.locator('#lang').selectOption(lang);
    await allergy.waitForFunction((code) => document.documentElement.lang === code, lang);
    assert.equal(await allergy.locator('#private-allergies-choice button[data-value="yes"]').getAttribute('aria-pressed'), 'true', lang);
    assert.equal(await allergy.locator('#private-allergies').isVisible(), true, lang);
    assert.equal(await allergy.locator('#private-allergies').inputValue(), 'Pénicilline', lang);
  }
  await allergyContext.close();

  assert.deepEqual(errors, []);
  console.log('PASS S5A case view, QR redirects, registration/OTP, sign-in and receipt actions');
} finally {
  await browser.close();
  await runner.mf.dispose();
  await fs.rm(dir, { recursive: true, force: true });
}
