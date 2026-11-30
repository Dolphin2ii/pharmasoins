import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { buildPages, CSP } from '../scripts/build-pages.mjs';
import { consultationWorker, fixtureOtp, origin, prefix } from './helpers/consultation-handoff.mjs';

const runner = await consultationWorker();
await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures', LOCAL_PREVIEW_DEMO_PHONES: '5145550199' });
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
    if (url.pathname.startsWith('/relay/v1/handoff/') || url.pathname === '/relay/v1/preview' || url.pathname === '/relay/v1/client-config') {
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

const api = (action, body, cookie) => runner.proxy(new Request(origin + prefix + action, {
  method: body ? 'POST' : 'GET',
  headers: { ...(body && { origin, 'content-type': 'application/json' }), ...(cookie && { cookie }) },
  body: body ? JSON.stringify(body) : undefined,
}));
const cookieFrom = (response) => response.headers.get('set-cookie').split(';')[0];
const valueOf = (cookie) => cookie.split('=')[1];
const hex = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) => n.toString(16).padStart(2, '0')).join('');

function form() {
  return {
    attempt: hex(), locale: 'fr', intent: 'prevention', storageConsent: true, shareConsent: true,
    identity: { fullName: 'Fictional Secret Name', phone: '5145550199', ramq: 'ABCD95031500', dateOfBirth: '1995-03-15' },
    answers: { reason: 'Fictional secret reason', course: 'sudden', intensity: 7 },
  };
}

try {
  const owner = cookieFrom(await api('session', {}));
  const created = await (await api('requests', form(), owner)).json();
  assert.equal(created.ok, true);

  const ownerContext = await context({ width: 390, height: 844 });
  await ownerContext.addCookies([{ name: '__Host-ps_consultation_owner', value: valueOf(owner), domain: 'pharmasoins.ca', path: '/', secure: true, httpOnly: true, sameSite: 'Strict' }]);
  const page = await ownerContext.newPage();
  await page.goto(origin + '/remise?lang=fr#r=' + created.ref);
  await page.locator('#choices').waitFor();
  assert.equal(await page.locator('#preview').isVisible(), true);
  assert.equal(await page.locator('#professional').isVisible(), true);
  assert.equal(await page.locator('#patient').isVisible(), true);
  await page.locator('#preview').click();
  await page.waitForFunction(() => document.querySelector('#message').textContent.includes('pas disponible'));

  await page.locator('#patient').click();
  await page.locator('#patient-details').waitFor();
  await page.locator('#preview-owner').waitFor();
  await page.locator('#preview-owner-consent').check();
  await page.locator('#preview-owner-enable').click();
  await page.locator('#preview-owner-result').waitFor();
  const previewUrl = await page.locator('#preview-owner-link').getAttribute('href');
  assert.match(previewUrl, /#r=[a-f0-9]{64}&p=[a-f0-9]{64}$/);
  await ownerContext.close();

  const guestContext = await context({ width: 1440, height: 900 });
  const guest = await guestContext.newPage();
  await guest.goto(previewUrl);
  await guest.locator('#choices').waitFor();
  await guest.locator('#preview').click();
  await guest.locator('#preview-panel').waitFor();
  assert.match(await guest.locator('#preview-banner').innerText(), /Aperçu partiel/);
  assert.match(await guest.locator('#preview-fields').innerText(), /Prévention/);
  assert.doesNotMatch(await guest.locator('#preview-fields').innerText(), /Fictional Secret Name|ABCD95031500|secret reason/);
  assert.equal(await guest.locator('#preview-register').isVisible(), true);
  await guestContext.close();

  const registerContext = await context({ width: 390, height: 844 });
  const register = await registerContext.newPage();
  await register.goto(origin + '/register');
  await register.locator('#register-form').waitFor();
  await register.locator('#r-name').fill('Pharmacie Fictive Nord');
  await register.locator('#r-street').fill('100 Rue Fictive');
  await register.locator('#r-city').fill('Montréal');
  await register.locator('#r-postal').fill('H2X 1A1');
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
  assert.match(await register.locator('#verify-sent').innerText(), /appel vocal/);
  assert.match(await register.locator('#verify-local').innerText(), /simulé/);
  await register.locator('#verify-code').fill(fixtureOtp(lastChallenge));
  await register.locator('#verify-confirm').click();
  await register.locator('#register-success').waitFor();
  await registerContext.close();

  const signinContext = await context({ width: 1440, height: 900 });
  const signin = await signinContext.newPage();
  await signin.goto(origin + '/connexion');
  await signin.locator('#connexion-form').waitFor();
  await signin.locator('#login-phone').fill('5145550100');
  await signin.locator('#login-password').fill('fictional-pass-2026');
  await signin.locator('#login-submit').click();
  await signin.waitForURL((url) => url.pathname === '/tableau');
  await signin.locator('#dashboard').waitFor();
  await signin.evaluate((ref) => sessionStorage.setItem('ps_pending_claim_ref', ref), created.ref);
  await signin.reload();
  await signin.locator('#claim-ref').waitFor();
  assert.equal(await signin.locator('#claim-ref').inputValue(), created.ref);
  assert.equal(await signin.locator('#claim-panel').isVisible(), true);
  await signinContext.close();

  assert.deepEqual(errors, []);
  console.log('PASS S5A landing, preview projection, registration/OTP, sign-in and pending claim');
} finally {
  await browser.close();
  await runner.mf.dispose();
  await fs.rm(dir, { recursive: true, force: true });
}
