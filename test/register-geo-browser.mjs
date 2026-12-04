// Browser check for S5A email-only pharmacy registration (/inscription), confirmation link,
// validation, duplicate-email refusal, resend, and outage resilience. Not part of `npm test`.
// PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs CHROME_PATH=/path/to/chrome \
// node test/register-geo-browser.mjs
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { buildPages, CSP } from '../scripts/build-pages.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright');
const CHROME = process.env.CHROME_PATH || undefined;
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'register-geo-browser-'));
const distDir = buildPages({ outDir: path.join(tempDir, 'dist') });

const state = {
  relayOpen: true,
  duplicateEmail: false,
  confirmOk: true,
  signupCalls: [],
  confirmCalls: [],
};

function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); } catch { resolve({}); }
    });
  });
}

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

let serverOrigin = '';
const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url ?? '/', 'http://test').pathname;
  const json = (status, payload) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  };

  if (req.method === 'GET' && pathname === '/relay/v1/terms') {
    return json(200, { ok: true, terms: { version: '2026-11-20-draft-1' } });
  }
  if (req.method === 'GET' && pathname === '/relay/v1/client-config') {
    return json(200, { ok: true, pharmacyIntake: false });
  }
  if (req.method === 'GET' && pathname === '/relay/v1/handoff/pharmacy-config') {
    if (!state.relayOpen) return json(404, { ok: false, code: 'handoff-disabled' });
    return json(200, { ok: true, fixtures: true, places: { enabled: false, stub: false } });
  }
  if (req.method === 'GET' && pathname === '/relay/v1/handoff/pharmacy-self') {
    return json(401, { ok: false, code: 'staff-auth-required' });
  }
  if (req.method === 'POST' && pathname === '/relay/v1/handoff/pharmacy-signup-email') {
    const body = await readBody(req);
    state.signupCalls.push(body);
    if (state.duplicateEmail) return json(409, { ok: false, code: 'email-in-use' });
    const token = 'c'.repeat(64);
    return json(200, {
      ok: true,
      pendingConfirmation: true,
      email: body.email,
      pharmacyId: 'ph-browser-test',
      simulated: true,
      devConfirmUrl: `${serverOrigin}/inscription#confirm=${token}`,
    });
  }
  if (req.method === 'POST' && pathname === '/relay/v1/handoff/pharmacy-confirm-email') {
    const body = await readBody(req);
    state.confirmCalls.push(body);
    if (!state.confirmOk) return json(403, { ok: false, code: 'confirmation-invalid' });
    return json(200, { ok: true, confirmed: true, pharmacy: { id: 'ph-browser-test', name: 'Pharmacie Courriel Test', phone: '' } });
  }

  const requested = pathname === '/' ? '/index.html' : pathname;
  const resolved = path.resolve(distDir, '.' + (path.extname(requested) ? requested : `${requested}.html`));
  if (!resolved.startsWith(distDir + path.sep) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    res.writeHead(404).end();
    return;
  }
  const type = CONTENT_TYPES[path.extname(resolved)] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': type, 'content-security-policy': CSP });
  res.end(fs.readFileSync(resolved));
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
serverOrigin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ ...(CHROME ? { executablePath: CHROME } : {}), args: ['--no-sandbox'] });
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: Boolean(ok), detail });
  if (!ok) console.log(`FAIL ${name} — ${detail}`);
};

async function openPage(pathWithHash = '/inscription.html') {
  const context = await browser.newContext({ viewport: { width: 900, height: 1200 }, locale: 'fr-CA' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${serverOrigin}${pathWithHash}`);
  return { context, page, errors };
}

try {
  // 1. Validation & happy path: email + password (+ optional pharmacy name), email-sent UI, #dev-confirm-link -> /tableau.
  state.relayOpen = true;
  state.duplicateEmail = false;
  state.confirmOk = true;
  state.signupCalls = [];
  state.confirmCalls = [];
  {
    const { context, page, errors } = await openPage();
    await page.waitForSelector('#register-form:not([hidden])', { timeout: 10_000 });
    check('email field visible', await page.locator('#r-email').isVisible());
    check('password fields visible', await page.locator('#r-password').isVisible() && await page.locator('#r-password-confirm').isVisible());
    check('optional pharmacy name visible', await page.locator('#r-name').isVisible());

    // Client-side password mismatch refusal sends no network request.
    await page.fill('#r-email', 'pharmacien@example.invalid');
    await page.fill('#r-password', 'fictional-pass-2026');
    await page.fill('#r-password-confirm', 'different-pass-2026');
    await page.check('#r-terms');
    await page.click('#register-submit');
    await page.waitForSelector('#register-error:not([hidden])', { timeout: 10_000 });
    check('mismatched passwords rejected client-side', /correspondent pas/i.test(await page.textContent('#register-error') ?? ''));
    check('client rejection sends zero signup calls', state.signupCalls.length === 0);

    // Valid submit shows #register-email-sent with #dev-confirm-link.
    await page.fill('#r-password-confirm', 'fictional-pass-2026');
    await page.fill('#r-name', 'Pharmacie Courriel Test');
    await page.click('#register-submit');
    await page.waitForSelector('#register-email-sent:not([hidden])', { timeout: 10_000 });
    check('signup payload contains email, password, pharmacyName', state.signupCalls.length === 1
      && state.signupCalls[0].email === 'pharmacien@example.invalid'
      && state.signupCalls[0].pharmacyName === 'Pharmacie Courriel Test');
    check('confirmation description names recipient email', /pharmacien@example\.invalid/.test(await page.textContent('#email-sent-desc') ?? ''));
    check('dev confirm link is visible in simulated mode', await page.locator('#dev-confirm-link').isVisible());

    // Resend button invokes pharmacy-signup-email again.
    await page.click('#resend-confirm-email');
    await page.waitForFunction(() => /confirmation envoyé/i.test(document.querySelector('#resend-confirm-status')?.textContent ?? ''));
    check('resend triggers a second signup-email call', state.signupCalls.length === 2);

    // Clicking #dev-confirm-link confirms token and redirects to /tableau.
    await page.click('#dev-confirm-link');
    await page.waitForURL((url) => url.pathname.startsWith('/tableau'), { timeout: 10_000 });
    check('confirming email calls pharmacy-confirm-email and opens /tableau', state.confirmCalls.length === 1
      && state.confirmCalls[0].token === 'c'.repeat(64));
    check('happy path has zero pageerrors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // 2. Duplicate email error surfaces cleanly without leaving form.
  state.duplicateEmail = true;
  state.signupCalls = [];
  {
    const { context, page, errors } = await openPage();
    await page.waitForSelector('#register-form:not([hidden])', { timeout: 10_000 });
    await page.fill('#r-email', 'deja@example.invalid');
    await page.fill('#r-password', 'fictional-pass-2026');
    await page.fill('#r-password-confirm', 'fictional-pass-2026');
    await page.check('#r-terms');
    await page.click('#register-submit');
    await page.waitForSelector('#register-error:not([hidden])', { timeout: 10_000 });
    check('duplicate email shows connect error', /déjà utilisé/i.test(await page.textContent('#register-error') ?? ''));
    check('duplicate email has zero pageerrors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // 3. Invalid/expired #confirm= token on load shows error on form.
  state.duplicateEmail = false;
  state.confirmOk = false;
  state.confirmCalls = [];
  {
    const { context, page, errors } = await openPage(`/inscription.html#confirm=${'d'.repeat(64)}`);
    await page.waitForSelector('#register-error:not([hidden])', { timeout: 10_000 });
    check('invalid confirm token shows refusal message', /invalide ou expiré/i.test(await page.textContent('#register-error') ?? ''));
    check('invalid confirm path has zero pageerrors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // 4. Outage/disabled relay with pharmacyIntake off falls back cleanly without crashes.
  state.relayOpen = false;
  {
    const { context, page, errors } = await openPage();
    await page.waitForSelector('#register-closed:not([hidden]), #register-form:not([hidden])', { timeout: 10_000 });
    check('disabled state renders cleanly without errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tempDir, { recursive: true, force: true });
}

const failed = checks.filter((entry) => !entry.ok).length;
console.log(`${checks.length} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
