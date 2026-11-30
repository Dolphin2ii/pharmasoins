// Synthetic browser harness for the accountless public intake. Not part of `npm test`.
// PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs CHROME_PATH=/path/to/chrome \
// node test/relay-intake-browser.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditRenderedContrast, focusRingContrast } from './theme-contrast.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const CHROME = process.env.CHROME_PATH || chromium.executablePath();
const SHOT_DIR = process.env.SHOT_DIR || path.join(process.env.TEMP || '/tmp', 'opencode');
const LOCALES = ['fr', 'en', 'vi', 'zh-Hans', 'zh-Hant', 'es', 'el', 'it'];

let checks = 0;
const failures = [];
function check(condition, message) {
  checks += 1;
  if (!condition) failures.push(message);
}
function eq(actual, expected, message) {
  check(actual === expected, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

const server = spawn(process.execPath, [fileURLToPath(new URL('./helpers/relay-browser-server.mjs', import.meta.url))], {
  stdio: ['ignore', 'pipe', 'pipe'],
});
const ready = await new Promise((resolve, reject) => {
  let buffer = '';
  const timer = setTimeout(() => reject(new Error(`server timeout: ${buffer}`)), 30_000);
  server.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    for (const line of buffer.split('\n')) {
      if (!line.startsWith('{')) continue;
      clearTimeout(timer);
      resolve(JSON.parse(line));
      return;
    }
  });
  server.stderr.on('data', (chunk) => { buffer += chunk.toString(); });
  server.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}: ${buffer}`)); });
});

const { origin, phone, password, connectorOrigin, controlOrigin, pharmacies } = ready;
const second = pharmacies[1];
fs.mkdirSync(SHOT_DIR, { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });


// Drives the public flow to the final review without submitting, for the pending-recovery checks.
async function openPublicForm(page, pharmacyPhone) {
  await page.evaluate(() => sessionStorage.removeItem('aipharmagent.tracking.active')).catch(() => {});
  await page.goto(`${origin}/intake.html?lang=fr`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#view-lookup:not([hidden])');
  await page.fill('#search', pharmacyPhone);
  await page.click('#lookup-submit');
  await page.waitForSelector('#view-prior:not([hidden])', { timeout: 20_000 });
  await page.check('input[name="prior-file"][value="yes"]');
  await page.click('#prior-continue');
  await page.waitForSelector('#view-form:not([hidden])', { timeout: 20_000 });
  await page.fill('#private-fullName', 'Patient Fictif Pending');
  await page.fill('#private-phone', '5145550199');
  await page.click('#stage-next');
  await page.fill('#public-reason', 'Motif expiré navigateur');
  await page.click('#stage-next');
  await page.click('#stage-next');
  await page.click('#stage-next');
  await page.waitForSelector('#stage-review:not([hidden])');
  await page.check('#consent');
}

// Same flow, but the reviewed answers are saved before the final review, so a later Send performs no
// autosave first. Used for the "form expires after review, press Send" regression.
async function openSavedPublicForm(page, pharmacyPhone) {
  await page.evaluate(() => sessionStorage.removeItem('aipharmagent.tracking.active')).catch(() => {});
  await page.goto(`${origin}/intake.html?lang=fr`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#view-lookup:not([hidden])');
  await page.fill('#search', pharmacyPhone);
  await page.click('#lookup-submit');
  await page.waitForSelector('#view-prior:not([hidden])', { timeout: 20_000 });
  await page.check('input[name="prior-file"][value="yes"]');
  await page.click('#prior-continue');
  await page.waitForSelector('#view-form:not([hidden])', { timeout: 20_000 });
  await page.fill('#private-fullName', 'Patient Fictif Expiré');
  await page.fill('#private-phone', '5145550199');
  await page.click('#stage-next');
  await page.fill('#public-reason', 'Motif expiré navigateur');
  await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#live').textContent.includes('Brouillon enregistré'), null, { timeout: 15_000 });
  await page.click('#stage-next');
  await page.click('#stage-next');
  await page.click('#stage-next');
  await page.waitForSelector('#stage-review:not([hidden])');
  await page.check('#consent');
}

async function newPage(width = 1440, height = 1000, extra = {}) {
  const context = await browser.newContext({
    viewport: { width, height }, locale: 'fr-CA', timezoneId: 'America/Toronto', ...extra,
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => failures.push(`pageerror: ${error.message}`));
  return { context, page };
}

// Relay operations a page actually submitted, parsed from the sealed header. Used to prove that a
// refused key never receives a verification code, credential or patient field.
function recordOperations(page) {
  const operations = [];
  page.on('request', (request) => {
    if (!request.url().includes('/relay/v1/requests')) return;
    try { operations.push(JSON.parse(request.postData() || '{}').header?.operation ?? null); } catch { operations.push(null); }
  });
  return operations;
}

// Same-origin staff API for the flows the Wave 2 dashboard deliberately has no control for (the
// new-Rx technician case is no longer a primary tab); it drives the real server with the real session.
async function staffApi(page, apiPath, { method = 'GET', body } = {}) {
  return page.evaluate(async ({ apiPath, method, body }) => {
    const session = await (await fetch('/consultation/api/staff/session', { cache: 'no-store' })).json();
    const response = await fetch(`/consultation${apiPath}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-consultation-csrf': session.csrf },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, ...(await response.json().catch(() => ({}))) };
  }, { apiPath, method, body });
}

function noOverflow(page, label) {
  return page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  })).then(({ scroll, client }) => check(scroll <= client + 1, `${label}: horizontal overflow (${scroll} > ${client})`));
}

try {
  const { context, page } = await newPage(1440, 1000);
  const pageOps = recordOperations(page);
  await page.goto(`${origin}/intake.html?lang=fr`, { waitUntil: 'networkidle' });
  eq(await page.locator('#lookup-title').textContent(), 'Formulaire', 'French title');
  check(await page.locator('#search').isVisible(), 'pharmacy search is visible');
  check(await page.locator('#search-hint').isVisible(), 'search hint is visible');
  check((await page.locator('#lang option').count()) === 8, 'eight language options');
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await noOverflow(page, `lookup ${width} fr`);
    const layout = await page.evaluate(() => ({
      safeTop: document.getElementById('non-urgent-notice')?.getBoundingClientRect().top ?? 9999,
      formTop: document.getElementById('lookup-form')?.getBoundingClientRect().top ?? -1,
      has911: Boolean(document.querySelector('#non-urgent-notice a[href="tel:911"]')),
      has811: Boolean(document.querySelector('#non-urgent-notice a[href="tel:811"]')),
    }));
    check(layout.safeTop < layout.formTop && layout.has911 && layout.has811,
      `intake ${width}px safety line and callable 911/811 above lookup form`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: path.join(SHOT_DIR, 'intake-lookup-1440.png'), fullPage: true });

  // Eight locales render before any pharmacy is chosen, at a narrow width.
  await page.waitForSelector('#lang option', { state: 'attached' });
  for (const locale of LOCALES) {
    await page.selectOption('#lang', locale);
    eq(await page.getAttribute('html', 'lang'), locale, `${locale}: html lang`);
    check((await page.locator('#lookup-title').textContent()).length > 3, `${locale}: title rendered`);
    check(await page.locator('#non-urgent-notice a[href="tel:911"]').count() === 1, `${locale}: tel:911 link`);
    check(await page.locator('#non-urgent-notice a[href="tel:811"]').count() === 1, `${locale}: tel:811 link`);
    await page.setViewportSize({ width: 320, height: 900 });
    await noOverflow(page, `lookup 320 ${locale}`);
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
  await page.selectOption('#lang', 'fr');

  // Empty directory, no-match search, and temporary failure show distinct messages with phone fallback.
  {
    const stateCheck = await newPage(390, 900);
    let mode = 'empty';
    await stateCheck.context.route('**/relay/v1/directory**', (route) => {
      if (mode === 'abort') return route.abort().catch(() => {});
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, pharmacies: [], hasMore: false }),
      });
    });
    await stateCheck.page.goto(`${origin}/intake.html?lang=fr`, { waitUntil: 'domcontentloaded' });
    await stateCheck.page.fill('#search', '');
    await stateCheck.page.click('#lookup-submit');
    await stateCheck.page.waitForSelector('#lookup-error:not([hidden])');
    const emptyText = (await stateCheck.page.locator('#lookup-error').textContent()).trim();
    mode = 'nomatch';
    await stateCheck.page.fill('#search', 'zzz-no-such-pharmacy');
    await stateCheck.page.click('#lookup-submit');
    await stateCheck.page.waitForFunction((prev) => {
      const node = document.querySelector('#lookup-error');
      return Boolean(node && !node.hidden && node.textContent.trim().length > 0 && node.textContent.trim() !== prev);
    }, emptyText);
    const noMatchText = (await stateCheck.page.locator('#lookup-error').textContent()).trim();
    mode = 'abort';
    await stateCheck.page.fill('#search', '');
    await stateCheck.page.click('#lookup-submit');
    await stateCheck.page.waitForFunction((prev) => {
      const node = document.querySelector('#lookup-error');
      return Boolean(node && !node.hidden && node.textContent.trim().length > 0 && node.textContent.trim() !== prev);
    }, noMatchText);
    const errorText = (await stateCheck.page.locator('#lookup-error').textContent()).trim();
    check(emptyText.includes('Aucune pharmacie n’est affichée pour le moment') && emptyText.toLowerCase().endsWith('appelez votre pharmacie à son numéro habituel.'), `empty state: ${emptyText}`);
    check(noMatchText.includes('Aucune pharmacie trouvée') && noMatchText.toLowerCase().endsWith('appelez votre pharmacie à son numéro habituel.'), `no-match state: ${noMatchText}`);
    check(errorText.includes('La recherche est temporairement indisponible') && errorText.toLowerCase().endsWith('appelez votre pharmacie à son numéro habituel.'), `error state: ${errorText}`);
    check(emptyText !== noMatchText && noMatchText !== errorText && emptyText !== errorText, 'the three lookup states are distinct');
    await stateCheck.context.close();
  }

  // A nonmatching query returns no pharmacy and no clinical claim.
  await page.fill('#search', 'zzz-no-such-pharmacy');
  await page.click('#lookup-submit');
  await page.waitForSelector('#lookup-error:not([hidden])');
  check((await page.locator('#lookup-error').textContent()).length > 10, 'no-match query is stated');

  // Keyboard submission of the pharmacy search (phone is an optional filter, not a required code).
  await page.fill('#search', phone.replace(/(\d{3})(\d{3})(\d{4})/, '($1) $2-$3'));
  await page.focus('#search');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#view-confirm:not([hidden])');
  check((await page.locator('#pharmacy-list').textContent()).includes('Pharmacie fictive du test'), 'pharmacy is confirmed');
  check((await page.locator('#fingerprint').textContent()).includes('cette plateforme publie'), 'directory key trust is explained without claiming independent verification');
  check(await page.locator('#key-code').count() === 0, 'no manual key code is asked for');
  // Owner-approved self-start: the page obtains the connector token from the published directory key
  // and reaches the prior-file gate without a call, a code or an extra continue.
  await page.waitForSelector('#view-prior:not([hidden])', { timeout: 20_000 });
  check(pageOps.includes('intake.verifyKey'), 'the connector token is requested automatically from the directory key');
  check(await page.locator('#key-synthetic').count() === 0, 'synthetic unverified mode is absent on a normal relay');
  await page.screenshot({ path: path.join(SHOT_DIR, 'intake-key-gate-1440.png'), fullPage: true });
  const primaryStatus = await (await fetch(`${connectorOrigin}/connector/status`)).json();
  await page.check('input[name="prior-file"][value="yes"]');
  await page.click('#prior-continue');
  await page.waitForSelector('#view-form:not([hidden])', { timeout: 20_000 });
  check((await page.locator('#form-pharmacy').textContent()).includes('(514) 555-0100'), 'form is bound to the pharmacy');
  await noOverflow(page, 'form 1440');

  // A staged form keeps all questions, validates the visible stage and reaches a review step.
  await page.click('#stage-next');
  check((await page.locator('#private-fullName-error').textContent()).length > 0, 'required identity is validated on the first stage');
  await page.fill('#private-fullName', 'Patient Fictif Navigateur');
  await page.fill('#private-phone', '5145550199');
  await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#live').textContent.includes('Brouillon enregistré'), null, { timeout: 15_000 });
  await page.click('#stage-next');
  await page.fill('#public-reason', 'Motif fictif de test navigateur');
  await page.click('#stage-next');
  await page.click('#stage-next');
  await page.click('#stage-next');
  await page.waitForSelector('#stage-review:not([hidden])');
  check((await page.locator('#review-recipient').textContent()).includes('Pharmacie fictive du test'), 'final review names the recipient pharmacy');
  check((await page.locator('#review-recipient').textContent()).includes('514'), 'final review shows the recipient phone and address line');
  check((await page.locator('#submit').textContent()).includes('Envoyer à'), 'the send action is labelled with the recipient');
  check((await page.locator('#review-summary').textContent()).includes('Motif fictif de test navigateur'), 'review shows the answers');
  check((await page.locator('#form-progress li').count()) === 5, 'staged progress is shown');
  await page.check('#consent');

  await page.click('#submit');
  await page.waitForSelector('#view-receipt:not([hidden])', { timeout: 20_000 });
  check((await page.locator('#receipt-title').textContent()).includes('Demande envoyée'), 'receipt is shown');
  const trackingHref = await page.getAttribute('#tracking-link', 'href');
  check(/\/intake\.html#t=pharmacie-fictive:[a-f0-9]{32}:[A-Za-z0-9_-]{40,128}$/.test(trackingHref), 'tracking link carries the key id and a separate capability in the fragment');
  check(trackingHref.includes(`#t=pharmacie-fictive:${primaryStatus.identity.keyCode.replace(/-/g, '').toLowerCase()}:`), 'tracking link carries the key the intake session authenticated');
  check((await page.locator('#view-receipt').textContent()).includes('911'), 'safety text is visible on the receipt');
  await page.screenshot({ path: path.join(SHOT_DIR, 'intake-receipt-1440.png'), fullPage: true });
  await page.click('#tracking-link');
  await page.waitForFunction(() => document.querySelector('#tracking-status').textContent.trim() === 'Reçue par la pharmacie');
  check(!page.url().includes('#t='), 'the receipt link opens read-only tracking and removes the fragment');

  // Tracking is read-only and minimal.
  const tracking = await context.newPage();
  tracking.on('pageerror', (error) => failures.push(`tracking pageerror: ${error.message}`));
  await tracking.goto(trackingHref, { waitUntil: 'domcontentloaded' });
  await tracking.waitForSelector('#view-tracking:not([hidden])');
  await tracking.waitForFunction(() => { const text = document.querySelector('#tracking-status').textContent.trim(); return (text && text !== 'Chargement…') || !document.querySelector('#tracking-error').hidden; }, null, { timeout: 20_000 });
  const statusText = (await tracking.locator('#tracking-status').textContent()).trim();
  if (!statusText) console.log('TRACK DEBUG', await tracking.locator('#tracking-error').textContent(), '|', await tracking.locator('#tracking-status').innerText());
  eq(statusText, 'Reçue par la pharmacie', 'tracking status');
  const trackingText = await tracking.locator('#view-tracking').textContent();
  check((await tracking.locator('#tracking-timeline li').count()) >= 3, 'tracking shows a stepped timeline');
  check(!trackingText.includes('lecture seule'), 'verbose read-only paragraph is removed');
  check((await tracking.locator('#tracking-pharmacy a').getAttribute('href')) === 'tel:5145550100', 'tracking offers a pharmacy call action');
  check(!trackingText.includes('Patient Fictif Navigateur'), 'tracking shows no patient name');
  check(!trackingText.includes('Motif fictif'), 'tracking shows no answer');
  check(!tracking.url().includes('#t='), 'the tracking capability is stripped from the address bar');
  await tracking.setViewportSize({ width: 390, height: 844 });
  await noOverflow(tracking, 'tracking 390');
  await tracking.screenshot({ path: path.join(SHOT_DIR, 'intake-tracking-390.png'), fullPage: true });

  // A fresh device with no pin or session still opens tracking because the link itself carries the
  // key the issuing session authenticated.
  {
    const fresh = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-CA' });
    const freshTracking = await fresh.newPage();
    freshTracking.on('pageerror', (error) => failures.push(`fresh tracking pageerror: ${error.message}`));
    await freshTracking.goto(trackingHref, { waitUntil: 'domcontentloaded' });
    await freshTracking.waitForFunction(() => document.querySelector('#tracking-status').textContent.trim() === 'Reçue par la pharmacie', null, { timeout: 20_000 });
    check(!(await freshTracking.locator('#tracking-error').isVisible()), 'fresh device with a key-bound link opens tracking');
    await fresh.close();
  }
  {
    const samePage = await context.newPage();
    samePage.on('pageerror', (error) => failures.push(`fragment tracking pageerror: ${error.message}`));
    await samePage.goto(trackingHref.split('#')[0]);
    await samePage.waitForSelector('#view-lookup:not([hidden])');
    await samePage.evaluate((hash) => { location.hash = hash; }, new URL(trackingHref).hash);
    await samePage.waitForFunction(() => document.querySelector('#tracking-status').textContent.trim() === 'Reçue par la pharmacie');
    check(!samePage.url().includes('#t='), 'setting a tracking fragment in the current tab opens tracking and removes the fragment');
    await samePage.close();
  }

  // Mobile form layout and dark mode.
  const mobile = await newPage(390, 844, { colorScheme: 'dark' });
  await mobile.page.goto(`${origin}/intake.html?lang=fr`, { waitUntil: 'networkidle' });
  await noOverflow(mobile.page, 'lookup 390 dark');
  await mobile.page.screenshot({ path: path.join(SHOT_DIR, 'intake-lookup-390-dark.png'), fullPage: true });
  await mobile.context.close();

  // Central discovery page: it publishes the pharmacy's own origin and holds no credential field.
  const discovery = await context.newPage();
  await discovery.goto(`${origin}/staff.html`, { waitUntil: 'domcontentloaded' });
  await discovery.waitForSelector('#staff-origins a', { timeout: 15_000 });
  check((await discovery.locator('input[type="password"]').count()) === 0, 'central staff discovery has no password field');
  check((await discovery.locator('#staff-origins a').first().getAttribute('href')) === `${connectorOrigin}/consultation/staff`, 'central staff discovery links to the pharmacy origin');
  await discovery.close();

  // Staff authentication is the pharmacy's own application reached at its own origin; the central
  // site only publishes a discovery link, so this browser never touches a relay staff envelope.
  const staffPage = await context.newPage();
  staffPage.on('pageerror', (error) => failures.push(`staff pageerror: ${error.message}`));
  await staffPage.goto(`${connectorOrigin}/consultation/staff`, { waitUntil: 'domcontentloaded' });
  await staffPage.waitForSelector('#login-panel:not(.hidden)', { timeout: 20_000 });
  const registerHref = await staffPage.getAttribute('#register-link', 'href');
  // The CTA must name the central directory origin (configured relay), never a relative path that
  // 404s on a pharmacy-local host; without a relay it falls back to the page's own origin.
  eq(registerHref, `${origin}/register.html`, 'local staff sign-in exposes the registration CTA on the central directory');
  check((await staffPage.locator('#central-gate').count()) === 0, 'the local staff page has no central gate');
  check((await staffPage.locator('#reset-toggle').count()) === 1, 'the local page offers the forgotten-password path');
  check((await staffPage.locator('#reset-note').count()) === 1, 'the reset path states the local procedure');
  const statusInfo = await (await fetch(`${connectorOrigin}/connector/status`)).json();
  check(/^[A-F0-9]{4}(-[A-F0-9]{4}){7}$/.test(statusInfo.identity?.keyCode ?? ''), 'local connector still exposes its full fingerprint to the pharmacy');
  check(statusInfo.staffApp?.authAuthority === 'local', 'connector status reports the local authentication authority');
  check(statusInfo.readiness?.volumeEncryption && statusInfo.readiness.clinicalReady === false, 'deployment gates stay explicitly unverified');
  await staffPage.fill('#username', 'tech');
  await staffPage.fill('#password', 'definitely-wrong-password');
  await staffPage.click('#login-submit');
  await staffPage.waitForFunction(() => document.querySelector('#login-message').textContent.length > 0, null, { timeout: 20_000 });
  check(await staffPage.locator('#workspace').evaluate((node) => node.classList.contains('hidden')), 'a wrong password does not open the workspace');
  await staffPage.fill('#password', password);
  await staffPage.click('#login-submit');
  await staffPage.waitForSelector('#workspace:not(.hidden)', { timeout: 30_000 });
  await staffPage.waitForSelector('#queue-list li', { state: 'attached', timeout: 20_000 });
  check((await staffPage.locator('#nav-resources').count()) === 0, 'resources group is removed from the authenticated dashboard');
  await staffPage.click('#settings-open');
  await staffPage.waitForSelector('#settings-dialog[open]');
  check((await staffPage.locator('#language option').count()) === 2, 'staff language selector is fr/en only');
  check(await staffPage.locator('#settings-language').isVisible(), 'language selector lives inside settings');
  await staffPage.waitForSelector('#accounts-list li', { timeout: 15_000 });
  check((await staffPage.locator('#accounts-list').textContent()).includes('tech'), 'the pharmacist sees the local staff accounts');
  await staffPage.click('#settings-close');
  const queueText = await staffPage.locator('#queue-list').textContent();
  check(queueText.includes('Patient Fictif Navigateur'), 'local queue shows the patient name');
  check(queueText.includes('Motif fictif de test navigateur'), 'local queue shows the short description');
  check(!queueText.includes('5145550199'), 'local queue does not expose the callback number');
  await staffPage.screenshot({ path: path.join(SHOT_DIR, 'staff-local-1440.png'), fullPage: true });
  await staffPage.setViewportSize({ width: 390, height: 844 });
  await noOverflow(staffPage, 'staff local 390');
  // In-pharmacy QR: staff create a new-Rx case, issue a link bound to the pharmacy key, and the phone
  // form opens through the relay. A tampered key id is refused before the form is shown.
  const rxCase = await staffApi(staffPage, '/api/staff/cases', {
    method: 'POST', body: { locale: 'fr', kind: 'new-rx', channel: 'counter' },
  });
  check(rxCase.consultation?.kind === 'new-rx', 'staff can still open a new-prescription case');
  const rxInvitation = await staffApi(staffPage, `/api/staff/consultations/${rxCase.consultation.id}/invitations`, {
    method: 'POST', body: {},
  });
  const inviteUrl = String(rxInvitation.url ?? '');
  check(new RegExp(`^${connectorOrigin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/consultation/invite#[A-Za-z0-9_-]{40,128}$`).test(inviteUrl), 'QR link is case-bound on the pharmacy-local origin');
  const qrPage = await context.newPage();
  qrPage.on('pageerror', (error) => failures.push(`qr pageerror: ${error.message}`));
  await qrPage.goto(inviteUrl, { waitUntil: 'domcontentloaded' });
  await qrPage.waitForSelector('#form-panel:not(.hidden)', { timeout: 20_000 });
  check((await qrPage.locator('#form-pharmacy').textContent()).includes('Pharmacie fictive du test'), 'QR form is bound to the pharmacy');
  check(!qrPage.url().includes('#'), 'the invitation capability is stripped from the address bar after binding');
  // The exported banner is the last resolution step: prove the rendered QR banner carries the
  // nonclinical warning in every locale, not only an earlier source string.
  const bannerWarning = {
    fr: 'aucun renseignement de santé réel', en: 'do not enter any real health information',
    vi: 'không nhập bất kỳ thông tin sức khỏe thật nào', es: 'no introduzca información de salud real',
    el: 'μην εισάγετε πραγματικές πληροφορίες υγείας', it: 'non inserire informazioni sanitarie reali',
    'zh-Hans': '请勿输入任何真实健康信息', 'zh-Hant': '請勿輸入任何真實健康資訊',
  };
  const bannerExclusive = [
    'accès réservé', 'only the chosen pharmacy has access', 'solo la farmacia elegida accede',
    'πρόσβαση μόνο στο επιλεγμένο', 'accesso solo alla farmacia scelta',
    '仅所选药房可访问', '僅所選藥局可存取',
  ];
  for (const locale of LOCALES) {
    await qrPage.selectOption('#language', locale);
    await qrPage.waitForFunction((expected) => document.documentElement.lang === expected, locale);
    const banner = (await qrPage.textContent('#banner')).trim();
    check(banner.includes(bannerWarning[locale]) && !bannerExclusive.some((phrase) => banner.includes(phrase)),
      `visible QR banner warns truthfully in ${locale}: ${banner}`);
  }
  await qrPage.selectOption('#language', 'fr');
  // The central QR page consumes the relay-served catalog; assert its final exported bytes too.
  const centralCatalog = await (await fetch(`${origin}/relay/v1/central/i18n.js`)).text();
  for (const locale of LOCALES) {
    check(centralCatalog.includes(bannerWarning[locale])
      && !bannerExclusive.some((phrase) => centralCatalog.includes(phrase)),
    `central QR catalog warns in ${locale}`);
  }
  // And render that central page through a real invitation: same catalog, same visible warning.
  const centralCase = await staffApi(staffPage, '/api/staff/cases', {
    method: 'POST', body: { locale: 'fr', kind: 'new-rx', channel: 'counter' },
  });
  const centralInvitation = await staffApi(staffPage, `/api/staff/consultations/${centralCase.consultation.id}/invitations`, {
    method: 'POST', body: {},
  });
  const directory = await (await fetch(`${origin}/relay/v1/directory/pharmacie-fictive`)).json();
  const centralUrl = `${origin}/invite.html#t=pharmacie-fictive:${directory.pharmacy.key.keyId}:${centralInvitation.token}`;
  const centralPage = await context.newPage();
  centralPage.on('pageerror', (error) => failures.push(`central qr pageerror: ${error.message}`));
  await centralPage.goto(centralUrl, { waitUntil: 'domcontentloaded' });
  await centralPage.waitForSelector('#form-panel:not(.hidden)', { timeout: 30_000 });
  for (const locale of LOCALES) {
    await centralPage.selectOption('#language', locale);
    await centralPage.waitForFunction((expected) => document.documentElement.lang === expected, locale);
    const banner = (await centralPage.textContent('#banner')).trim();
    check(banner.includes(bannerWarning[locale]) && !bannerExclusive.some((phrase) => banner.includes(phrase)),
      `visible central QR banner warns truthfully in ${locale}: ${banner}`);
  }
  const tampered = inviteUrl.replace(/#.*$/, `#${'0'.repeat(43)}`);
  const badPage = await context.newPage();
  await badPage.goto(tampered, { waitUntil: 'domcontentloaded' });
  await badPage.waitForSelector('#status-note');
  await badPage.waitForFunction(() => document.querySelector('#status-note').textContent.length > 10, null, { timeout: 10_000 });
  check(await badPage.locator('#form-panel').evaluate((node) => node.classList.contains('hidden')), 'an invalid invitation token never shows the QR form');
  check((await badPage.locator('#status-note').textContent()).length > 10, 'an invalid invitation token is refused with guidance');

  // ---- capability-scoped open windows and atomic booking ----
  await staffPage.setViewportSize({ width: 1440, height: 1000 });
  const tomorrow = new Date(Date.now() + 86_400_000);
  const pad = (value) => String(value).padStart(2, '0');
  const blockValue = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}T10:00`;
  await staffPage.click('#blocks-open');
  await staffPage.waitForSelector('#open-form[open]');
  await staffPage.fill('#block-start', blockValue);
  await staffPage.fill('#block-count', '1');
  await staffPage.click('#block-create');
  await staffPage.waitForFunction(() => document.querySelectorAll('#block-list li').length >= 1, null, { timeout: 20_000 });

  const slotPage = await context.newPage();
  slotPage.on('pageerror', (error) => failures.push(`slot pageerror: ${error.message}`));
  const slotOps = recordOperations(slotPage);
  await openPublicForm(slotPage, phone);
  await slotPage.waitForSelector('#slot-options input', { timeout: 20_000 });
  check(await slotPage.locator('#slot-picker').isVisible(), 'the review stage offers the open windows');
  check((await slotPage.locator('#slot-waitlist').isChecked()) === true, 'the waiting list stays the default choice');
  check(/\d/.test(await slotPage.locator('#slot-options label').first().textContent()), 'an open window is labelled with its date and time');
  // A radio is a control, not a text field: the generic 100% field rule must never stretch it, which
  // previously pushed the waiting-list text off-screen at 390 px.
  const radioBox = await slotPage.locator('#slot-waitlist').boundingBox();
  check(radioBox.width <= 24 && radioBox.height <= 24, 'a slot radio keeps its native size', JSON.stringify(radioBox));
  await slotPage.setViewportSize({ width: 390, height: 844 });
  await noOverflow(slotPage, 'slot picker 390');
  await slotPage.locator('#slot-options input').first().check();
  await slotPage.check('#consent');
  await slotPage.click('#submit');
  await slotPage.waitForSelector('#view-receipt:not([hidden])', { timeout: 20_000 });
  check(slotOps.includes('intake.slots'), 'the windows were read through the relay capability');
  const bookingText = await slotPage.locator('#receipt-booking').textContent();
  check(/Plage confirmée/.test(bookingText), `receipt states the confirmed window (${bookingText})`);
  check(await slotPage.locator('#receipt-booking').isVisible(), 'the confirmed window is visible on the receipt');
  await slotPage.setViewportSize({ width: 390, height: 844 });
  await noOverflow(slotPage, 'slot receipt 390');
  await slotPage.screenshot({ path: path.join(SHOT_DIR, 'intake-slot-receipt-390.png'), fullPage: true });
  await slotPage.close();

  const blocks = await staffPage.evaluate(async () => (
    (await (await fetch('/consultation/api/calendar/staff/blocks')).json()).blocks ?? []
  ));
  check(blocks.some((block) => block.state === 'booked'), 'the chosen window is booked', JSON.stringify(blocks.map((block) => block.state)));
  await staffPage.click('#nav-horaire');
  await staffPage.waitForFunction(() => /Planifiée/.test(document.querySelector('#schedule-list')?.textContent ?? ''), null, { timeout: 20_000 });
  check(/Planifiée/.test(await staffPage.textContent('#schedule-list')), 'the staff schedule shows the booked consultation');

  // Settings: editable profile for a pharmacist and local reports; aggregate export is refused when
  // the deployment has no authorization.
  await staffPage.click('#settings-open');
  await staffPage.waitForSelector('#settings-dialog[open]');
  await staffPage.waitForSelector('#profile-fields input#profile-name');
  check(await staffPage.locator('#profile-name').isEditable(), 'pharmacist can edit the profile');
  await staffPage.fill('#profile-name', 'Pharmacie fictive renommée');
  await staffPage.fill('#profile-phone', '(514) 555-0190');
  await staffPage.fill('#profile-fax', '514 555 0191');
  await staffPage.click('#profile-save');
  await staffPage.waitForFunction(() => document.querySelector('#profile-message').textContent.includes('vérification'), null, { timeout: 15_000 });
  check((await staffPage.locator('#profile-name').inputValue()) === 'Pharmacie fictive renommée', 'the refused identity draft is preserved');
  await staffPage.fill('#profile-name', 'Pharmacie fictive du test');
  await staffPage.fill('#profile-phone', '(514) 555-0100');
  await staffPage.click('#profile-save');
  await staffPage.waitForFunction(() => document.querySelector('#profile-message').textContent.includes('enregistré'), null, { timeout: 15_000 });
  await staffPage.click('#report-refresh');
  await staffPage.waitForFunction(() => document.querySelector('#report-body').children.length > 0, null, { timeout: 15_000 });
  check((await staffPage.locator('#report-body').textContent()).includes('Demandes reçues'), 'local report shows workflow counters');
  await staffPage.click('#report-export');
  await staffPage.waitForFunction(() => document.querySelector('#report-message').textContent.includes('non autorisé'), null, { timeout: 15_000 });
  check((await staffPage.locator('#report-message').textContent()).includes('non autorisé'), 'unauthorized aggregate export is stated');
  await staffPage.screenshot({ path: path.join(SHOT_DIR, 'staff-local-settings-1440.png'), fullPage: true });
  await staffPage.click('#settings-close');

  // A local session cookie survives a reload; no central key pin is involved any more.
  await staffPage.reload({ waitUntil: 'domcontentloaded' });
  await staffPage.waitForSelector('#workspace:not(.hidden)', { timeout: 30_000 });

  // Forgotten password: the pharmacist issues a one-time code for another account, the recipient
  // chooses a new password, and the old session is invalidated. The primary password is untouched.
  {
    await staffPage.click('#settings-open');
    await staffPage.waitForSelector('#accounts-list button');
    const target = staffPage.locator('#accounts-list li').filter({ hasText: 'tech-aide' }).first();
    await target.locator('button', { hasText: /Générer/ }).click();
    await staffPage.waitForSelector('#accounts-code:not(.hidden)', { timeout: 15_000 });
    const codeText = await staffPage.locator('#accounts-code').textContent();
    const code = codeText.split('tech-aide:')[1]?.split(' · ')[0]?.trim();
    check(Boolean(code && code.length >= 40), 'a reset code is displayed once for the chosen account');
    await staffPage.click('#settings-close');
    await staffPage.click('#logout');
    await staffPage.waitForSelector('#login-panel:not(.hidden)', { timeout: 20_000 });
    await staffPage.click('#reset-toggle');
    await staffPage.fill('#reset-token', code);
    await staffPage.fill('#reset-password', 'browser-reset-pass-123');
    await staffPage.click('#reset-submit');
    await staffPage.waitForFunction(() => document.querySelector('#login-message').textContent.includes('changé'), null, { timeout: 15_000 });
    await staffPage.fill('#username', 'tech-aide');
    await staffPage.fill('#password', 'browser-reset-pass-123');
    await staffPage.click('#login-submit');
    await staffPage.waitForSelector('#workspace:not(.hidden)', { timeout: 30_000 });
    // The same code cannot be replayed and self-service reset is not offered without a code.
    await staffPage.click('#logout');
    await staffPage.waitForSelector('#login-panel:not(.hidden)', { timeout: 20_000 });
    await staffPage.click('#reset-toggle');
    await staffPage.fill('#reset-token', code);
    await staffPage.fill('#reset-password', 'another-reset-pass-123');
    await staffPage.click('#reset-submit');
    await staffPage.waitForFunction(() => document.querySelector('#reset-message').textContent.length > 0, null, { timeout: 15_000 });
    check((await staffPage.locator('#reset-message').textContent()).includes('invalide'), 'a used reset code is refused');
    await staffPage.click('#reset-cancel');
    await staffPage.fill('#username', 'tech');
    await staffPage.fill('#password', password);
    await staffPage.click('#login-submit');
    await staffPage.waitForSelector('#workspace:not(.hidden)', { timeout: 30_000 });
  }

  // Two-pharmacy isolation at the pharmacy-local origins: A's credential is refused at B's origin.
  const isolated = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-CA' });
  const pageB = await isolated.newPage();
  pageB.on('pageerror', (error) => failures.push(`pharmacy B pageerror: ${error.message}`));
  await pageB.goto(`${second.connectorOrigin}/consultation/staff`, { waitUntil: 'domcontentloaded' });
  await pageB.waitForSelector('#login-panel:not(.hidden)', { timeout: 20_000 });
  await pageB.fill('#username', 'tech');
  await pageB.fill('#password', password);
  await pageB.click('#login-submit');
  await pageB.waitForFunction(() => document.querySelector('#login-message').textContent.length > 0, null, { timeout: 15_000 });
  check((await pageB.locator('#login-message').textContent()).length > 0, 'pharmacy A staff credentials are refused at pharmacy B');
  await pageB.fill('#username', second.username);
  await pageB.fill('#password', password);
  await pageB.click('#login-submit');
  await pageB.waitForSelector('#workspace:not(.hidden)', { timeout: 20_000 });
  const queueB = await pageB.locator('#queue-list').textContent();
  check(!queueB.includes('Patient Fictif Navigateur'), 'pharmacy B queue does not contain pharmacy A case');
  await isolated.close();

  // Staff API sanity from the same synthetic pharmacy (independent of the patient session).
  const login = await fetch(`${connectorOrigin}/consultation/api/staff/login`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: connectorOrigin },
    body: JSON.stringify({ username: 'tech', password }),
  });
  check(login.status === 200, 'staff login works with the pharmacy-local password');
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const queue = await (await fetch(`${connectorOrigin}/consultation/api/staff/queue?status=submitted`, {
    headers: { cookie, origin: connectorOrigin },
  })).json();
  check(queue.ok === true, 'staff queue responds');
  eq(queue.consultations?.[0]?.patientName, 'Patient Fictif Navigateur', 'staff queue shows the patient name');
  eq(queue.consultations?.[0]?.patientDescription, 'Motif fictif de test navigateur', 'staff queue shows the short description');

  // ---- adversarial directory substitution ----
  // A relay that swaps the JWK (with or without its label) must not receive a verification code,
  // credential or patient field. The client derives the fingerprint from the actual JWK and compares
  // it with the independently supplied value before anything is sent.
  const genuine = (await (await fetch(`${origin}/relay/v1/directory/${pharmacies[0].id}`)).json()).pharmacy;
  const attacker = (await (await fetch(`${origin}/relay/v1/directory/${second.id}`)).json()).pharmacy;

  async function forgedPage(key) {
    const forged = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-CA' });
    await forged.route('**/relay/v1/directory**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/relay/v1/directory') {
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, pharmacies: [{ ...genuine, key }] }),
        });
      }
      return route.continue();
    });
    const forgedPage = await forged.newPage();
    forgedPage.on('pageerror', (error) => failures.push(`forged pageerror: ${error.message}`));
    return { forged, forgedPage, ops: recordOperations(forgedPage) };
  }

  // Public: a borrowed genuine label on an attacker JWK is refused before any request. A coherent
  // attacker key is accepted by the owner-approved directory-trust model (that substitution is the
  // documented limitation of public self-start), so the page proceeds to request the token instead of
  // pretending to reject it. Staff and invitation flows above/below keep the independent rejection.
  {
    const { forged, forgedPage: visitor, ops } = await forgedPage({ ...attacker.key, keyId: genuine.key.keyId });
    await visitor.goto(`${origin}/intake.html`, { waitUntil: 'domcontentloaded' });
    await visitor.fill('#search', genuine.phone);
    await visitor.click('#lookup-submit');
    await visitor.waitForSelector('#view-confirm:not([hidden])');
    await visitor.waitForFunction(() => document.querySelector('#key-error').textContent.length > 0, null, { timeout: 10_000 });
    check((await visitor.locator('#key-error').textContent()).includes('empreinte réelle'), 'public borrowed-label: incoherent directory entry is named');
    check(await visitor.locator('#view-form').evaluate((node) => node.hidden), 'public borrowed-label: no form is created');
    check(ops.length === 0, 'public borrowed-label: nothing was sent');
    await forged.close();
  }
  {
    const { forged, forgedPage: visitor, ops } = await forgedPage(attacker.key);
    await visitor.goto(`${origin}/intake.html`, { waitUntil: 'domcontentloaded' });
    await visitor.fill('#search', genuine.phone);
    await visitor.click('#lookup-submit');
    await visitor.waitForSelector('#view-confirm:not([hidden])');
    await visitor.waitForTimeout(1500);
    check(ops.includes('intake.verifyKey'), 'public coherent key: the directory association is used (approved trust limitation)');
    check(await visitor.locator('#key-code').count() === 0, 'public coherent key: still no manual code');
    await forged.close();
  }

  // Pharmacy registration is a claim for manual review: no activation and no challenge delivery.
  {
    const register = await context.newPage();
    register.on('pageerror', (error) => failures.push(`register pageerror: ${error.message}`));
    await register.goto(new URL(registerHref, origin).href, { waitUntil: 'domcontentloaded' });
    await register.setViewportSize({ width: 390, height: 844 });
    await noOverflow(register, 'registration 390');
    check((await register.locator('.skip').count()) === 1, 'registration page exposes a skip link');
    check((await register.locator('a[href="/"]').count()) >= 1, 'registration page has a home path');
    // The terms controls are part of the current committed page but are absent from the reviewed
    // e6e825c archive. Probe the page instead of assuming either tree.
    const hasTerms = (await register.locator('#r-terms').count()) > 0;
    if (hasTerms) {
      check((await register.locator('a[href="/conditions.html"]').count()) >= 1, 'registration links the conditions');
      for (const id of ['#r-terms', '#r-fallback', '#r-authority']) {
        check(!(await register.isChecked(id)), `${id} is not pre-ticked`);
      }
    }
    await register.fill('#r-name', 'Pharmacie Inscription Test');
    await register.fill('#r-address', '9 rue Fictive');
    await register.fill('#r-city', 'Montréal');
    await register.fill('#r-phone', '5145550177');
    await register.fill('#r-owner', 'Propriétaire Fictif');
    await register.fill('#r-representative', 'Représentante Fictive');
    await register.fill('#r-role', 'Propriétaire');
    await register.check('#r-consent');
    if (hasTerms) {
      await register.check('#r-terms');
      await register.check('#r-fallback');
      await register.check('#r-authority');
    }
    await register.click('#register-submit');
    await register.waitForSelector('#register-result:not([hidden])', { timeout: 15_000 });
    check((await register.locator('#register-reference').textContent()).startsWith('reg_'), 'registration returns a reference');
    check((await register.locator('#register-result').textContent()).includes('en attente'), 'registration is stated as pending manual review');
    check(!(await register.locator('#register-result').textContent()).includes('activée'), 'registration is not presented as activation');
    await register.close();
  }


  // Storage durability: a final submission is never transmitted unless the exact pending record was
  // stored and read back. Only that one key is blocked; ordinary storage keeps working.
  {
    const count = async () => (await (await fetch(`${controlOrigin}/consultations?pharmacy=pharmacie-fictive`)).json()).count;
    const ops = recordOperations(page);
    const before = await count();
    await page.addInitScript(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(key, value) {
        if (window.__blockPendingWrite && key === 'aipharmagent.pending-submit') {
          throw new DOMException('quota', 'QuotaExceededError');
        }
        return original.call(this, key, value);
      };
    });
    await openPublicForm(page, phone);
    await page.evaluate(() => { window.__blockPendingWrite = true; });
    await page.click('#submit');
    await page.waitForFunction(() => document.querySelector('#form-error').textContent.trim().length > 10, null, { timeout: 20_000 });
    check((await page.locator('#form-error').textContent()).includes('enregistrer'), 'a blocked pending record is stated honestly');
    check(!ops.includes('intake.submit'), 'no submission envelope without a durable pending record');
    check(await page.locator('#view-receipt').isHidden(), 'no false receipt is shown');
    eq(await count(), before, 'no clinical record is created');
    await page.evaluate(() => { window.__blockPendingWrite = false; });
    await page.click('#submit');
    await page.waitForSelector('#view-receipt:not([hidden])', { timeout: 25_000 });
    eq(await count(), before + 1, 'storage recovery submits exactly once');
  }

  // Post-commit / pre-receipt failure: the clinical case exists but the receipt write throws. The page
  // must keep the exact operation, a reload must reconcile it, and exactly one consultation may exist.
  {
    const count = async () => (await (await fetch(`${controlOrigin}/consultations?pharmacy=pharmacie-fictive`)).json()).count;
    const before = await count();
    await openPublicForm(page, phone);
    const armed = await fetch(`${controlOrigin}/inject-receipt-failure`, { method: 'POST' });
    eq(armed.status, 200, 'fault injection armed');
    await page.click('#submit');
    await page.waitForSelector('#view-pending:not([hidden])', { timeout: 25_000 });
    check((await page.locator('#pending-message').textContent()).length > 10, 'the unconfirmed receipt is stated');
    check(!(await page.locator('#pending-retry').isHidden()), 'a retry is offered');
    eq(await count(), before + 1, 'the clinical commit already happened once');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#view-receipt:not([hidden])', { timeout: 30_000 });
    eq(await count(), before + 1, 'reconciliation reuses the same submission, never a duplicate');
    check(/\/intake\.html#t=pharmacie-fictive:[a-f0-9]{32}:[A-Za-z0-9_-]{40,128}$/.test(await page.getAttribute('#tracking-link', 'href')), 'the reconciled receipt carries an exact tracking link');
  }

  // Expired form reached from the final review without a refresh: the connector proves nothing was
  // accepted, the page offers answer-preserving recovery, requires a fresh review + explicit send, and
  // creates exactly one consultation.
  {
    const count = async () => (await (await fetch(`${controlOrigin}/consultations?pharmacy=pharmacie-fictive`)).json()).count;
    const before = await count();
    // The reviewed answers are already saved, so Send does not perform an autosave first: this is the
    // exact "review, form expires, press Send" sequence without a patient refresh.
    await openSavedPublicForm(page, phone);
    const expired = await fetch(`${controlOrigin}/expire-form?pharmacy=pharmacie-fictive`, { method: 'POST' });
    eq(expired.status, 200, 'the test clock moves the reviewed form past its expiry');
    await page.click('#submit');
    await page.waitForSelector('#view-pending:not([hidden])', { timeout: 25_000 });
    check(!(await page.locator('#pending-restart').isHidden()), 'an authoritative unsent offers answer-preserving recovery');
    check((await page.locator('#pending-message').textContent()).includes('pas reçu'), 'the page states that the send was not received');
    eq(await count(), before, 'no clinical record from the expired send');
    // A replacement outage keeps the reviewed answers and leaves a retryable action.
    await page.route('**/relay/v1/requests', (route) => {
      let operation = null;
      try { operation = JSON.parse(route.request().postData() || '{}').header?.operation ?? null; } catch { operation = null; }
      if (operation === 'intake.create') return route.abort();
      return route.continue();
    });
    await page.click('#pending-restart');
    await page.waitForFunction(() => document.querySelector('#live').textContent.trim().length > 0, null, { timeout: 15_000 });
    check(await page.locator('#view-pending').isVisible(), 'a failed replacement keeps the recovery screen');
    check(!(await page.locator('#pending-restart').isHidden()), 'a failed replacement leaves a retryable action');
    eq(await count(), before, 'a failed replacement creates no clinical record');
    await page.unroute('**/relay/v1/requests');
    await page.click('#pending-restart');
    await page.waitForSelector('#stage-review:not([hidden])', { timeout: 30_000 });
    check((await page.locator('#review-summary').textContent()).includes('Motif expiré navigateur'), 'the reviewed answers survive the replacement');
    check((await page.locator('#review-recipient').textContent()).includes('Pharmacie fictive du test'), 'the recipient is unchanged and shown again');
    check(await page.locator('#view-receipt').isHidden(), 'no receipt and no automatic send before the final review');
    eq(await count(), before, 'the replacement is not transmitted automatically');
    await page.check('#consent');
    await page.click('#submit');
    await page.waitForSelector('#view-receipt:not([hidden])', { timeout: 30_000 });
    eq(await count(), before + 1, 'the explicit send creates exactly one consultation');
  }

  await context.close();

  // Tracking: a coherent attacker key must not receive the bearer token held by a genuine link, and a
  // legacy link without a key id must not be sent to a directory-discovered key.
  {
    const forged = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-CA' });
    await forged.route('**/relay/v1/directory/*', (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, pharmacy: { ...genuine, key: attacker.key } }),
    }));
    const visitor = await forged.newPage();
    const ops = recordOperations(visitor);
    visitor.on('pageerror', (error) => failures.push(`tracking forged pageerror: ${error.message}`));
    await visitor.goto(trackingHref, { waitUntil: 'domcontentloaded' });
    await visitor.waitForFunction(() => document.querySelector('#tracking-error').textContent.trim().length > 0, null, { timeout: 10_000 });
    check((await visitor.locator('#tracking-error').textContent()).includes('ne correspond pas'), 'tracking: a coherent substituted key is refused');
    check(ops.length === 0, 'tracking: no envelope is sent to a substituted key');
    check((await visitor.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('aipharmagent.key.')))).length === 0, 'tracking: no pin is written from directory discovery');
    await forged.close();
  }
  {
    const legacy = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-CA' });
    const visitor = await legacy.newPage();
    const ops = recordOperations(visitor);
    visitor.on('pageerror', (error) => failures.push(`legacy tracking pageerror: ${error.message}`));
    const legacyHref = trackingHref.replace(/#t=([^:]+):[a-f0-9]{32}:/, '#t=$1:');
    await visitor.goto(legacyHref, { waitUntil: 'domcontentloaded' });
    await visitor.waitForFunction(() => document.querySelector('#tracking-error').textContent.trim().length > 0, null, { timeout: 10_000 });
    check((await visitor.locator('#tracking-error').textContent()).includes('version antérieure'), 'tracking: a legacy link is refused with recovery guidance');
    check(ops.length === 0, 'tracking: a legacy link sends no envelope');
    await legacy.close();
  }
  // W2-01b: the intake surface also carries the public theme choice.
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    const themeRequests = [];
    page.on('request', (request) => themeRequests.push(request.url()));
    await page.goto(`${origin}/intake.html`, { waitUntil: 'domcontentloaded' });
    const themeStart = themeRequests.length;
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
    const noticeAudit = () => page.evaluate(() => {
      const parse = (value) => {
        const match = String(value).match(/rgba?\(([^)]+)\)/);
        if (!match) return null;
        const parts = match[1].split(/[ ,/]+/).filter(Boolean).map(Number);
        return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
      };
      const channel = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
      const lum = (c) => (0.2126 * channel(c.r)) + (0.7152 * channel(c.g)) + (0.0722 * channel(c.b));
      const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const bg = (el) => {
        const layers = [];
        for (let node = el; node; node = node.parentElement) {
          const color = parse(getComputedStyle(node).backgroundColor);
          if (color && color.a > 0) layers.push(color);
        }
        let base = { r: 255, g: 255, b: 255, a: 1 };
        for (let i = layers.length - 1; i >= 0; i -= 1) {
          const top = layers[i];
          base = { r: top.r * top.a + base.r * (1 - top.a), g: top.g * top.a + base.g * (1 - top.a), b: top.b * top.a + base.b * (1 - top.a), a: 1 };
        }
        return base;
      };
      return ['non-urgent-notice'].map((id) => {
        const node = document.getElementById(id);
        if (!node || node.getBoundingClientRect().width < 1) return { id, visible: false, ratio: 0 };
        return { id, visible: true, ratio: Number(ratio(parse(getComputedStyle(node).color), bg(node)).toFixed(2)) };
      });
    });

    await page.selectOption('#theme-select', 'light');
    await page.waitForTimeout(150);
    const light = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      stored: localStorage.getItem('pharmasoins:theme'),
      background: getComputedStyle(document.body).backgroundColor,
      overflow: document.documentElement.scrollWidth - innerWidth,
      label: document.querySelector('label.theme-control .visually-hidden')?.textContent?.trim() ?? '',
    }));
    check(light.theme === 'light' && light.stored === 'light', `intake ${width}px light theme applies ${JSON.stringify(light)}`);
    check(light.overflow <= 1, `intake ${width}px light no overflow (${light.overflow})`);
    const lightNotices = await noticeAudit();
    check(lightNotices.every((entry) => entry.visible && entry.ratio >= 4.5),
      `intake ${width}px light safety notices ${JSON.stringify(lightNotices)}`);
    const lightAudit = await auditRenderedContrast(page);
    check(lightAudit.failures.length === 0, `intake ${width}px light rendered contrast ${JSON.stringify(lightAudit.failures.slice(0, 3))}`);
    const lightRing = await focusRingContrast(page, '#theme-select');
    check(lightRing.ok, `intake ${width}px light theme focus ring ${JSON.stringify(lightRing)}`);
    check(light.label === 'Thème', `intake ${width}px theme control named in French`);

    await page.evaluate(() => document.activeElement?.blur?.());
    for (let step = 0; step < 10; step += 1) {
      if (await page.evaluate(() => document.activeElement?.id) === 'theme-select') break;
      await page.keyboard.press('Tab');
    }
    check(await page.evaluate(() => document.activeElement?.id) === 'theme-select',
      `intake ${width}px theme control is reachable by Tab`);
    await page.keyboard.press('End');
    await page.waitForTimeout(150);
    const dark = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      stored: localStorage.getItem('pharmasoins:theme'),
      background: getComputedStyle(document.body).backgroundColor,
      focus: document.activeElement?.id ?? '',
    }));
    check(dark.theme === 'dark' && dark.stored === 'dark' && dark.focus === 'theme-select',
      `intake ${width}px dark theme applies from the keyboard ${JSON.stringify(dark)}`);
    const darkNotices = await noticeAudit();
    check(darkNotices.every((entry) => entry.visible && entry.ratio >= 4.5),
      `intake ${width}px dark safety notices ${JSON.stringify(darkNotices)}`);
    const darkAudit = await auditRenderedContrast(page);
    check(darkAudit.failures.length === 0, `intake ${width}px dark rendered contrast ${JSON.stringify(darkAudit.failures.slice(0, 3))}`);
    const darkRing = await focusRingContrast(page, '#theme-select');
    check(darkRing.ok, `intake ${width}px dark theme focus ring ${JSON.stringify(darkRing)}`);
    check(themeRequests.slice(themeStart).every((url) => url.startsWith(origin) || url.startsWith('data:')),
      `intake ${width}px theme switch stays same-origin ${themeRequests.filter((url) => !url.startsWith(origin)).join(',')}`);
    check(themeRequests.slice(themeStart).filter((url) => url.includes('/relay/')).length === 0,
      `intake ${width}px theme switch makes no relay request`);
    await page.reload({ waitUntil: 'domcontentloaded' });
    check(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark',
      `intake ${width}px dark theme survives reload`);
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await noOverflow(page, `intake targets ${width}px`);
      const ux = await page.evaluate(() => {
        const targets = ['#lang', '#theme-select', '#lookup-submit', '.home-link']
          .map((sel) => {
            const el = document.querySelector(sel);
            const r = el?.getBoundingClientRect();
            return { sel, w: r?.width ?? 0, h: r?.height ?? 0 };
          });
        const notices = ['#non-urgent-notice']
          .map((sel) => ({ sel, px: parseFloat(getComputedStyle(document.querySelector(sel)).fontSize) }));
        return { targets, notices };
      });
      check(ux.targets.every((t) => t.w >= 44 && t.h >= 44), `intake ${width}px >=44px targets ${JSON.stringify(ux.targets)}`);
      check(ux.notices.every((n) => n.px >= 14), `intake ${width}px >=14px safety notice ${JSON.stringify(ux.notices)}`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ media: 'print', colorScheme: 'dark', reducedMotion: 'reduce' });
    const print = await page.evaluate(() => ({
      ink: getComputedStyle(document.documentElement).getPropertyValue('--ink').trim(),
      background: getComputedStyle(document.documentElement).backgroundColor,
      body: getComputedStyle(document.body).backgroundColor,
      chromeHidden: [...document.querySelectorAll('.theme-control, .lang, nav, button, select, .button')]
        .every((el) => getComputedStyle(el).display === 'none'),
      brandVisible: getComputedStyle(document.querySelector('.brand')).display !== 'none',
      titleVisible: getComputedStyle(document.querySelector('#lookup-title')).display !== 'none',
      top: (() => {
        const node = document.querySelector('.top');
        if (!node) return null;
        const style = getComputedStyle(node);
        return { background: style.backgroundColor, color: style.color };
      })(),
    }));
    check(['#182c46', '#192f40'].includes(print.ink) && /255, 255, 255/.test(print.background)
      && /255, 255, 255/.test(print.body)
      && print.chromeHidden && print.brandVisible && print.titleVisible
      && (!print.top || (/255, 255, 255/.test(print.top.background) && print.top.color === 'rgb(24, 44, 70)')),
      `intake ${width}px print stays light and hides chrome ${JSON.stringify(print)}`);
    await page.emulateMedia({ media: 'screen', colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.selectOption('#theme-select', 'system');
    const resetValue = await page.evaluate(() => document.getElementById('theme-select').value);
    const systemDark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await page.emulateMedia({ media: 'screen', colorScheme: 'light', reducedMotion: 'reduce' });
    await page.waitForTimeout(100);
    const systemLight = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    check(systemDark === 'rgb(11, 20, 27)' && systemLight === 'rgb(246, 248, 251)' && resetValue === 'system',
      `intake ${width}px system palette follows the OS and resets ${JSON.stringify({ systemDark, systemLight, resetValue })}`);
    await context.close();
  }
} finally {
  await browser.close();
  server.kill('SIGTERM');
}

console.log(`\n${checks} checks, ${failures.length} failed`);
for (const failure of failures) console.log(`FAIL: ${failure}`);
process.exitCode = failures.length ? 1 : 0;
