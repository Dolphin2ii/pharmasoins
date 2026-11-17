// Synthetic browser harness for the accountless public intake. Not part of `npm test`.
// PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs CHROME_PATH=/path/to/chrome \
// node test/relay-intake-browser.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || '/tmp/opencode/pw/node_modules/playwright-core/index.mjs');
const CHROME = process.env.CHROME_PATH || '/root/.cache/ms-playwright/chromium-1228/chrome-linux64/chrome';
const SHOT_DIR = process.env.SHOT_DIR || '/tmp/opencode';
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

const server = spawn(process.execPath, [new URL('./helpers/relay-browser-server.mjs', import.meta.url).pathname], {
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

const { origin, phone, password, connectorOrigin, pharmacies } = ready;
const second = pharmacies[1];
fs.mkdirSync(SHOT_DIR, { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });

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
  eq(await page.locator('#lookup-title').textContent(), 'Demander une consultation', 'French title');
  check(await page.locator('#search').isVisible(), 'pharmacy search is visible');
  check((await page.locator('#lang option').count()) === 8, 'eight language options');
  await noOverflow(page, 'lookup 1440');
  await page.screenshot({ path: path.join(SHOT_DIR, 'intake-lookup-1440.png'), fullPage: true });

  // Eight locales render before any pharmacy is chosen, at a narrow width.
  for (const locale of LOCALES) {
    await page.selectOption('#lang', locale);
    eq(await page.getAttribute('html', 'lang'), locale, `${locale}: html lang`);
    check((await page.locator('#lookup-title').textContent()).length > 3, `${locale}: title rendered`);
    await page.setViewportSize({ width: 320, height: 900 });
    await noOverflow(page, `lookup 320 ${locale}`);
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
  await page.selectOption('#lang', 'fr');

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
  check((await page.locator('#fingerprint').textContent()).includes('Appelez la pharmacie'), 'out-of-band verification is explained');
  // Fail closed: continuing without verification creates no form and states why.
  await page.click('#confirm-submit');
  await page.waitForFunction(() => document.querySelector('#key-error').textContent.length > 0, null, { timeout: 10_000 });
  check(await page.locator('#view-form').evaluate((node) => node.hidden), 'no form without key verification');
  check(await page.locator('#key-synthetic').count() === 0, 'synthetic unverified mode is absent on a normal relay');
  await page.screenshot({ path: path.join(SHOT_DIR, 'intake-key-gate-1440.png'), fullPage: true });
  const primaryStatus = await (await fetch(`${connectorOrigin}/connector/status`)).json();
  // A wrong code is compared locally: no verification payload leaves the browser.
  await page.fill('#key-code', '0'.repeat(32));
  await page.click('#key-verify');
  await page.waitForFunction(() => document.querySelector('#key-error').textContent.length > 0, null, { timeout: 10_000 });
  check((await page.locator('#key-error').textContent()).includes('ne correspond pas'), 'public wrong code is refused with the mismatch message');
  check(!pageOps.includes('intake.verifyKey'), 'no verification payload is sent for a wrong public code');
  await page.fill('#key-code', primaryStatus.identity.keyCode);
  await page.click('#key-verify');
  await page.waitForSelector('#view-prior:not([hidden])', { timeout: 20_000 });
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
  check((await page.locator('#review-summary').textContent()).includes('Motif fictif de test navigateur'), 'review shows the answers');
  check((await page.locator('#form-progress li').count()) === 5, 'staged progress is shown');
  await page.check('#consent');

  await page.click('#submit');
  await page.waitForSelector('#view-receipt:not([hidden])', { timeout: 20_000 });
  check((await page.locator('#receipt-title').textContent()).includes('Demande envoyée'), 'receipt is shown');
  const trackingHref = await page.getAttribute('#tracking-link', 'href');
  check(/\/intake\.html#t=pharmacie-fictive:/.test(trackingHref), 'tracking link carries a separate capability in the fragment');
  check((await page.locator('#view-receipt').textContent()).includes('911'), 'safety text is visible on the receipt');
  await page.screenshot({ path: path.join(SHOT_DIR, 'intake-receipt-1440.png'), fullPage: true });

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

  // Mobile form layout and dark mode.
  const mobile = await newPage(390, 844, { colorScheme: 'dark' });
  await mobile.page.goto(`${origin}/intake.html?lang=fr`, { waitUntil: 'networkidle' });
  await noOverflow(mobile.page, 'lookup 390 dark');
  await mobile.page.screenshot({ path: path.join(SHOT_DIR, 'intake-lookup-390-dark.png'), fullPage: true });
  await mobile.context.close();

  // Central staff workspace: pharmacy gate, local-connector key code, login and queue identity.
  const staffPage = await context.newPage();
  staffPage.on('pageerror', (error) => failures.push(`staff pageerror: ${error.message}`));
  const staffOps = recordOperations(staffPage);
  await staffPage.goto(`${origin}/staff.html`, { waitUntil: 'domcontentloaded' });
  await staffPage.waitForSelector('#central-gate:not(.hidden)');
  await staffPage.fill('#gate-phone', '5145550100');
  await staffPage.click('#gate-lookup');
  await staffPage.waitForSelector('#gate-pharmacies li button');
  await staffPage.click('#gate-pharmacies li button');
  await staffPage.waitForSelector('#gate-verify:not(.hidden)');
  // A wrong code must block before any credential is entered.
  await staffPage.fill('#gate-code', '0000-0000-0000-0000-0000-0000-0000-0000');
  await staffPage.click('#gate-verify-button');
  await staffPage.waitForFunction(() => document.querySelector('#gate-message').textContent.length > 10, null, { timeout: 15_000 });
  check((await staffPage.locator('#gate-message').textContent()).includes('ne correspond pas'), 'staff wrong key code is refused with the mismatch message');
  check(!staffOps.includes('intake.verifyKey'), 'no verification payload is sent for a wrong staff code');
  check(await staffPage.locator('#login-panel').evaluate((node) => node.classList.contains('hidden')), 'login stays hidden before key verification');
  const statusInfo = await (await fetch(`${connectorOrigin}/connector/status`)).json();
  check(/^[A-F0-9]{4}(-[A-F0-9]{4}){7}$/.test(statusInfo.identity?.keyCode ?? ''), 'local connector exposes the full 32-hex code');
  await staffPage.fill('#gate-code', statusInfo.identity.keyCode);
  await staffPage.click('#gate-verify-button');
  await staffPage.waitForSelector('#login-panel:not(.hidden)', { timeout: 20_000 });
  await staffPage.fill('#username', 'tech');
  await staffPage.fill('#password', password);
  await staffPage.click('#login-submit');
  await staffPage.waitForSelector('#workspace:not(.hidden)', { timeout: 30_000 });
  await staffPage.waitForSelector('#queue-list li', { timeout: 20_000 });
  check((await staffPage.locator('#nav-resources').count()) === 0, 'resources group is removed from the authenticated dashboard');
  await staffPage.click('#settings-open');
  await staffPage.waitForSelector('#settings-dialog[open]');
  check((await staffPage.locator('#language option').count()) === 2, 'staff language selector is fr/en only');
  check(await staffPage.locator('#settings-language').isVisible(), 'language selector lives inside settings');
  await staffPage.click('#settings-close');
  const queueText = await staffPage.locator('#queue-list').textContent();
  check(queueText.includes('Patient Fictif Navigateur'), 'central queue shows the patient name');
  check(queueText.includes('Motif fictif de test navigateur'), 'central queue shows the short description');
  check(!queueText.includes('5145550199'), 'central queue does not expose the callback number');
  await staffPage.screenshot({ path: path.join(SHOT_DIR, 'staff-central-1440.png'), fullPage: true });
  await staffPage.setViewportSize({ width: 390, height: 844 });
  await noOverflow(staffPage, 'staff central 390');
  // Central QR: staff create a new-Rx case, issue a link bound to the pharmacy key, and the phone form
  // opens over the relay. A tampered key id is refused before the form is shown.
  await staffPage.click('#nav-newrx');
  await staffPage.waitForSelector('#case-new:not(.hidden)');
  await staffPage.click('#case-new');
  await staffPage.waitForSelector('#case-panel:not(.hidden)', { timeout: 20_000 });
  await staffPage.click('#invitation-create');
  await staffPage.waitForSelector('#invitation-output:not(.hidden)', { timeout: 20_000 });
  const inviteUrl = (await staffPage.locator('#invitation-link').textContent()).trim();
  check(/\/invite\.html#t=pharmacie-fictive:[a-f0-9]{32}:[A-Za-z0-9_-]{40,128}$/.test(inviteUrl), 'QR link carries pharmacy, key and token');
  const qrPage = await context.newPage();
  qrPage.on('pageerror', (error) => failures.push(`qr pageerror: ${error.message}`));
  await qrPage.goto(inviteUrl, { waitUntil: 'domcontentloaded' });
  await qrPage.waitForSelector('#form-panel:not(.hidden)', { timeout: 20_000 });
  check((await qrPage.locator('#form-pharmacy').textContent()).includes('Pharmacie fictive du test'), 'QR form is bound to the pharmacy');
  check(!qrPage.url().includes('pharmacie-fictive'), 'pharmacy/key are stripped from the address bar after binding');
  const tampered = inviteUrl.replace(/:[a-f0-9]{32}:/, `:${'0'.repeat(32)}:`);
  const badPage = await context.newPage();
  await badPage.goto(tampered, { waitUntil: 'domcontentloaded' });
  await badPage.waitForSelector('#status-note');
  await badPage.waitForFunction(() => document.querySelector('#status-note').textContent.length > 10, null, { timeout: 10_000 });
  check(await badPage.locator('#form-panel').evaluate((node) => node.classList.contains('hidden')), 'tampered key id never shows the QR form');
  check((await badPage.locator('#status-note').textContent()).includes('empreinte du lien'), 'tampered QR key is reported as a fingerprint mismatch');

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
  await staffPage.waitForFunction(() => document.querySelector('#profile-message').textContent.includes('enregistré'), null, { timeout: 15_000 });
  await staffPage.click('#report-refresh');
  await staffPage.waitForFunction(() => document.querySelector('#report-body').children.length > 0, null, { timeout: 15_000 });
  check((await staffPage.locator('#report-body').textContent()).includes('Demandes reçues'), 'local report shows workflow counters');
  await staffPage.click('#report-export');
  await staffPage.waitForFunction(() => document.querySelector('#report-message').textContent.includes('non autorisé'), null, { timeout: 15_000 });
  check((await staffPage.locator('#report-message').textContent()).includes('non autorisé'), 'unauthorized aggregate export is stated');
  await staffPage.screenshot({ path: path.join(SHOT_DIR, 'staff-central-settings-1440.png'), fullPage: true });
  await staffPage.click('#settings-close');

  // A verified pin and the session token survive a reload without re-asking for the key code.
  await staffPage.reload({ waitUntil: 'domcontentloaded' });
  await staffPage.waitForSelector('#workspace:not(.hidden)', { timeout: 30_000 });
  check(!(await staffPage.locator('#central-gate').isVisible()), 'verified key is remembered for the browser');

  // Two-pharmacy isolation in the browser: a staff credential of pharmacy A cannot sign in at B, and
  // B's queue never shows A's case. The key-code gate rejects A's code for B first.
  const isolated = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-CA' });
  const pageB = await isolated.newPage();
  pageB.on('pageerror', (error) => failures.push(`pharmacy B pageerror: ${error.message}`));
  await pageB.goto(`${origin}/staff.html`, { waitUntil: 'domcontentloaded' });
  await pageB.fill('#gate-phone', second.phone);
  await pageB.click('#gate-lookup');
  await pageB.waitForSelector('#gate-pharmacies li button');
  await pageB.click('#gate-pharmacies li button');
  await pageB.waitForSelector('#gate-verify:not(.hidden)');
  await pageB.fill('#gate-code', statusInfo.identity.keyCode);
  await pageB.click('#gate-verify-button');
  check(await pageB.locator('#login-panel').evaluate((node) => node.classList.contains('hidden')), 'pharmacy A key code is refused for pharmacy B');
  const statusB = await (await fetch(`${second.connectorOrigin}/connector/status`)).json();
  await pageB.fill('#gate-code', statusB.identity.keyCode);
  await pageB.click('#gate-verify-button');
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
  check(login.status === 200, 'staff login works');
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
  const genuineCode = primaryStatus.identity.keyCode;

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

  // Staff: attacker JWK under the genuine label.
  {
    const { forged, forgedPage: gate, ops } = await forgedPage({ ...attacker.key, keyId: genuine.key.keyId });
    await gate.goto(`${origin}/staff.html`, { waitUntil: 'domcontentloaded' });
    await gate.fill('#gate-phone', genuine.phone);
    await gate.click('#gate-lookup');
    await gate.waitForSelector('#gate-pharmacies li button');
    await gate.click('#gate-pharmacies li button');
    await gate.waitForFunction(() => document.querySelector('#gate-message').textContent.length > 10, null, { timeout: 10_000 });
    check((await gate.locator('#gate-message').textContent()).includes('empreinte réelle'), 'staff: substituted JWK under the genuine label is refused locally');
    check(await gate.locator('#gate-verify').evaluate((node) => node.classList.contains('hidden')), 'staff: no code entry is offered for a mismatched key');
    check(await gate.locator('#login-panel').evaluate((node) => node.classList.contains('hidden')), 'staff: login stays hidden for a mismatched key');
    check(ops.length === 0, 'staff: nothing was sent to a substituted-JWK relay');
    await forged.close();
  }

  // Staff: coherent attacker key (JWK and label), known good code from the genuine pharmacy.
  {
    const { forged, forgedPage: gate, ops } = await forgedPage(attacker.key);
    await gate.goto(`${origin}/staff.html`, { waitUntil: 'domcontentloaded' });
    await gate.fill('#gate-phone', genuine.phone);
    await gate.click('#gate-lookup');
    await gate.waitForSelector('#gate-pharmacies li button');
    await gate.click('#gate-pharmacies li button');
    await gate.waitForSelector('#gate-verify:not(.hidden)');
    await gate.fill('#gate-code', genuineCode);
    await gate.click('#gate-verify-button');
    await gate.waitForFunction(() => document.querySelector('#gate-message').textContent.includes('ne correspond pas'), null, { timeout: 10_000 });
    check((await gate.locator('#gate-message').textContent()).includes('ne correspond pas'), 'staff: independently supplied code rejects a coherent substituted key');
    check(await gate.locator('#login-panel').evaluate((node) => node.classList.contains('hidden')), 'staff: login stays hidden after a substituted-key rejection');
    check(ops.length === 0, 'staff: forged verifyKey success is unreachable because no request is sent');
    await forged.close();
  }

  // Public: attacker JWK under the genuine label, then a coherent attacker key with the genuine code.
  for (const [label, key, message] of [
    ['swapped-jwk', { ...attacker.key, keyId: genuine.key.keyId }, 'empreinte réelle'],
    ['coherent-attacker', attacker.key, 'ne correspond pas'],
  ]) {
    const { forged, forgedPage: visitor, ops } = await forgedPage(key);
    await visitor.goto(`${origin}/intake.html`, { waitUntil: 'domcontentloaded' });
    await visitor.fill('#search', genuine.phone);
    await visitor.click('#lookup-submit');
    await visitor.waitForSelector('#view-confirm:not([hidden])');
    if (label === 'coherent-attacker') {
      await visitor.waitForSelector('#key-code');
      await visitor.fill('#key-code', genuineCode);
      await visitor.click('#key-verify');
    }
    await visitor.waitForFunction(() => document.querySelector('#key-error').textContent.length > 0, null, { timeout: 10_000 });
    check((await visitor.locator('#key-error').textContent()).includes(message), `public ${label}: key mismatch is named`);
    check(await visitor.locator('#view-form').evaluate((node) => node.hidden), `public ${label}: no form is created`);
    check(ops.length === 0, `public ${label}: nothing was sent`);
    await forged.close();
  }

  await context.close();
} finally {
  await browser.close();
  server.kill('SIGTERM');
}

console.log(`\n${checks} checks, ${failures.length} failed`);
for (const failure of failures) console.log(`FAIL: ${failure}`);
process.exitCode = failures.length ? 1 : 0;
