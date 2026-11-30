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
      const type = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' }[path.extname(file)] || 'application/octet-stream';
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
    identity: { firstName: 'Fictional', lastName: 'Secret', phone: '5145550199', ramq: 'ABCD95031500', dateOfBirth: '1995-03-15' },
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

  // 2. A signed-out QR scan goes straight to the pharmacy sign-in with the claim reference pending.
  const guestContext = await context({ width: 1440, height: 900 });
  const guest = await guestContext.newPage();
  await guest.goto(origin + '/remise?lang=fr#r=' + created.ref);
  await guest.waitForURL((url) => url.pathname === '/connexion');
  await guest.locator('#connexion-pending').waitFor();
  assert.equal(await guest.locator('#connexion-pending').isVisible(), true);
  await guestContext.close();

  // 3. Registration, branch rendering and OTP.
  const registerContext = await context({ width: 390, height: 844 });
  const register = await registerContext.newPage();
  await register.goto(origin + '/register');
  await register.locator('#register-form').waitFor();
  await register.locator('#r-name').fill('Pharmacie Fictive Nord');
  await register.locator('#r-street').fill('100 Rue Fictive');
  await register.locator('#r-city').fill('Montréal');
  await register.locator('#r-postal').fill('H2X 1A1');
  await register.locator('#r-phone').fill('51455501999');
  assert.equal(await register.locator('#r-phone').inputValue(), '514-555-01999');
  await register.locator('#r-phone').fill('5145550100');
  await register.locator('#r-email').fill('fictional@example.invalid');
  await register.locator('#r-password').fill('fictional-pass-2026');
  await register.locator('#r-password-confirm').fill('fictional-pass-2026');
  await register.locator('#r-applicant').fill('Fictional Applicant');
  await register.locator('#r-terms').check();
  await register.locator('#r-authority').check();
  await register.locator('#register-submit').click();
  await register.locator('#register-verification').waitFor();
  assert.ok(lastChallenge);
  const verifyBranch = await register.locator('#verify-branch').innerText();
  assert.match(verifyBranch, /100 Rue Fictive, Montréal, QC H2X 1A1/);
  assert.doesNotMatch(verifyBranch, /undefined/);
  assert.match(await register.locator('#verify-local').innerText(), /simulé/);
  await register.locator('#verify-code').fill(await fixtureOtp(SECRET, lastChallenge));
  await register.locator('#verify-confirm').click();
  await register.locator('#register-success').waitFor();
  await registerContext.close();

  // 4. The isolated 514-111-1111 bypass still creates a session without OTP.
  const bypassContext = await context({ width: 390, height: 844 });
  const bypass = await bypassContext.newPage();
  await bypass.goto(origin + '/register');
  await bypass.locator('#register-form').waitFor();
  await bypass.locator('#r-name').fill('Pharmacie Test Local');
  await bypass.locator('#r-street').fill('1 Rue Locale');
  await bypass.locator('#r-city').fill('Montréal');
  await bypass.locator('#r-postal').fill('H2X 1A1');
  await bypass.locator('#r-phone').fill('5141111111');
  await bypass.locator('#r-email').fill('local-test@example.invalid');
  await bypass.locator('#r-password').fill('fictional-pass-2026');
  await bypass.locator('#r-password-confirm').fill('fictional-pass-2026');
  await bypass.locator('#r-applicant').fill('Local Tester');
  await bypass.locator('#r-terms').check();
  await bypass.locator('#r-authority').check();
  await bypass.locator('#register-submit').click();
  await bypass.locator('#register-success').waitFor();
  await bypassContext.close();

  // 5. Sign-in and a signed-in QR scan land directly on the tableau claim panel.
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
  await signin.goto(origin + '/remise?lang=fr#r=' + second.ref);
  await signin.waitForURL((url) => url.pathname === '/tableau');
  await signin.locator('#claim-ref').waitFor();
  assert.equal(await signin.locator('#claim-ref').inputValue(), second.ref);
  assert.equal(await signin.locator('#claim-panel').isVisible(), true);
  await signinContext.close();

  // 6. The intake receipt offers patient controls in the patient's own browser.
  const intakeContext = await context({ width: 390, height: 844 });
  const intake = await intakeContext.newPage();
  await intake.goto(origin + '/intake?lang=fr');
  await intake.locator('#private-firstName').fill('Fictional');
  await intake.locator('#private-lastName').fill('Preview');
  await intake.locator('#private-phone').fill('5145550199');
  await intake.locator('#private-ramq').fill('ABCD95031500');
  await intake.locator('#stage-next').click();
  await intake.locator('#public-reason').fill('Fictional receipt reason');
  for (let stage = 1; stage < 4; stage += 1) await intake.locator('#stage-next').click();
  await intake.locator('#storage-consent').check();
  const [receipt] = await Promise.all([
    intake.waitForResponse((response) => response.url().endsWith('/handoff/requests')),
    intake.locator('#handoff-submit').click(),
  ]);
  assert.equal(receipt.status(), 201);
  await intake.locator('#receipt-patient-actions').waitFor();
  assert.match(await intake.locator('#receipt-edit').getAttribute('href'), /^\/intake\?modifier=[a-f0-9]{64}$/);
  assert.match(await intake.locator('#receipt-view').getAttribute('href'), /^\/remise#case=[a-f0-9]{64}$/);
  assert.match(await intake.locator('#receipt-requests').getAttribute('href'), /^\/demandes/);
  assert.equal(await intake.locator('#receipt-preview').count(), 0);
  await intakeContext.close();

  assert.deepEqual(errors, []);
  console.log('PASS S5A case view, QR redirects, registration/OTP, sign-in and receipt actions');
} finally {
  await browser.close();
  await runner.mf.dispose();
  await fs.rm(dir, { recursive: true, force: true });
}
