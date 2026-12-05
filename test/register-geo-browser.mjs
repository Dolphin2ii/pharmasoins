// Browser check for S5A email-only pharmacy registration (/inscription), confirmation link,
// validation, duplicate-email refusal, resend, optional pharmacy coordinates with a Places stub,
// and outage resilience. Not part of `npm test`.
// PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs CHROME_PATH=/path/to/chrome \
// node test/register-geo-browser.mjs
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { buildPages, CSP } from '../scripts/build-pages.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright');
const CHROME = process.env.CHROME_PATH || undefined;
const STRONG_PASSWORD = 'Fictional-Pass-2026!';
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

function addressStubDetail() {
  return {
    ok: true,
    address: {
      street: '1234 Rue Sainte-Catherine Ouest',
      city: 'Montréal',
      province: 'QC',
      postalCode: 'H3G 1P1',
    },
    // The worker's fixture can return coordinates only; the browser contract also allows the
    // place name and phone so signup can prefill optional fields from one suggestion click.
    place: { name: 'Pharmacie Fictive Stub', formattedPhone: '514 555-0199' },
  };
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
    return json(200, { ok: true, terms: { version: '2026-12-04-v1' } });
  }
  if (req.method === 'GET' && pathname === '/relay/v1/client-config') {
    return json(200, { ok: true, pharmacyIntake: false });
  }
  if (req.method === 'GET' && pathname === '/relay/v1/handoff/pharmacy-config') {
    if (!state.relayOpen) return json(404, { ok: false, code: 'handoff-disabled' });
    return json(200, { ok: true, fixtures: true, places: { enabled: true, stub: true } });
  }
  if (req.method === 'GET' && pathname === '/relay/v1/handoff/pharmacy-self') {
    return json(401, { ok: false, code: 'staff-auth-required' });
  }
  if (req.method === 'POST' && pathname === '/relay/v1/handoff/pharmacy-address-search') {
    const body = await readBody(req);
    const query = String(body.query ?? '').trim();
    return json(200, {
      ok: true,
      suggestions: query.length >= 3
        ? [{ placeId: 'stub-addr-1', text: `${query} — 1234 Rue Sainte-Catherine Ouest, Montréal, QC H3G 1P1` }]
        : [],
    });
  }
  if (req.method === 'POST' && pathname === '/relay/v1/handoff/pharmacy-address-detail') {
    await readBody(req);
    return json(200, addressStubDetail());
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
    return json(200, { ok: true, confirmed: true, pharmacy: { id: 'ph-browser-test', name: 'Pharmacie Fictive Stub', phone: '' } });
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
  // 1. Validation & happy path: email + strong password (+ optional pharmacy coordinates from the
  // Places stub), email-sent UI, #dev-confirm-link -> /tableau.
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
    check('trust banner visible', await page.locator('#register-trust-banner').isVisible());
    check('email label is plain Courriel', (await page.locator('label[for="r-email"]').innerText()).trim() === 'Courriel *');
    check('email label is not professional', !/professionnel/i.test(await page.locator('#register-form').innerText()));
    check('password complexity hint visible', /majuscule/i.test(await page.locator('.register-password .hint').innerText())
      && /symbole/i.test(await page.locator('.register-password .hint').innerText()));
    check('optional name visible', await page.locator('#r-name').isVisible());
    check('optional address visible', await page.locator('#r-address').isVisible());
    check('optional phone visible', await page.locator('#r-phone').isVisible());
    check('optional fax visible', await page.locator('#r-fax').isVisible());

    // A weak password missing uppercase/digit/symbol is rejected client-side with zero network calls.
    await page.fill('#r-email', 'pharmacien@example.invalid');
    await page.fill('#r-password', 'fictional-pass-2026');
    await page.fill('#r-password-confirm', 'fictional-pass-2026');
    await page.check('#r-terms');
    await page.click('#register-submit');
    await page.waitForFunction(() => /majuscule|symbole|8 caractères/i.test(document.querySelector('#register-error')?.textContent ?? ''));
    check('weak lowercase password rejected client-side', /majuscule|symbole|8 caractères/i.test(await page.textContent('#register-error') ?? ''));
    check('weak password sends zero signup calls', state.signupCalls.length === 0);

    // Client-side password mismatch refusal also sends no network request.
    await page.fill('#r-password', STRONG_PASSWORD);
    await page.fill('#r-password-confirm', 'Different-Pass-2026!');
    await page.click('#register-submit');
    await page.waitForFunction(() => /correspondent pas/i.test(document.querySelector('#register-error')?.textContent ?? ''));
    check('mismatched passwords rejected client-side', /correspondent pas/i.test(await page.textContent('#register-error') ?? ''));
    check('client rejection sends zero signup calls', state.signupCalls.length === 0);

    // Valid submit: picking a Places stub suggestion fills address, pharmacy name and phone.
    await page.fill('#r-password-confirm', STRONG_PASSWORD);
    await page.fill('#r-address', '1234 Rue Sainte');
    await page.waitForSelector('#r-address-suggestions li', { timeout: 10_000 });
    check('address suggestions render', await page.locator('#r-address-suggestions li').count() >= 1);
    await page.locator('#r-address-suggestions li').first().click();
    await page.waitForFunction(() => (document.getElementById('r-address')?.value ?? '').includes('1234 Rue Sainte-Catherine Ouest'));
    check('suggestion fills address', (await page.inputValue('#r-address')).includes('1234 Rue Sainte-Catherine Ouest'));
    check('suggestion fills pharmacy name', (await page.inputValue('#r-name')) === 'Pharmacie Fictive Stub');
    check('suggestion fills phone', /514.?555.?0199/.test(await page.inputValue('#r-phone')));
    await page.fill('#r-fax', '5145550198');
    await page.click('#register-submit');
    await page.waitForSelector('#register-email-sent:not([hidden])', { timeout: 10_000 });
    check('signup payload contains email, password, pharmacyName', state.signupCalls.length === 1
      && state.signupCalls[0].email === 'pharmacien@example.invalid'
      && state.signupCalls[0].pharmacyName === 'Pharmacie Fictive Stub');
    check('signup payload contains structured address', state.signupCalls[0].street === '1234 Rue Sainte-Catherine Ouest'
      && state.signupCalls[0].city === 'Montréal'
      && state.signupCalls[0].postalCode === 'H3G 1P1'
      && state.signupCalls[0].placeId === 'stub-addr-1');
    check('signup payload contains optional phone and fax', /514.?555.?0199/.test(state.signupCalls[0].phone ?? '')
      && state.signupCalls[0].fax === '5145550198');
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
    await page.fill('#r-password', STRONG_PASSWORD);
    await page.fill('#r-password-confirm', STRONG_PASSWORD);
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
