// Browser check for S5A pharmacy registration, Places autocomplete, formatting, verification,
// manual-review fallback, and outage resilience. Not part of `npm test`.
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
  placesEnabled: true,
  placesUnavailable: false,
  manualReview: false,
  searchCalls: [],
  detailCalls: [],
  startCalls: [],
  verifyCalls: [],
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

const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url ?? '/', 'http://test').pathname;
  const json = (status, payload) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  };

  if (req.method === 'GET' && pathname === '/relay/v1/terms') {
    return json(200, { ok: true, terms: { version: '2026-11-20-draft-1' } });
  }
  if (req.method === 'GET' && pathname === '/relay/v1/handoff/pharmacy-config') {
    return json(200, { ok: true, fixtures: true, places: { enabled: state.placesEnabled, stub: true } });
  }
  if (req.method === 'POST' && pathname === '/relay/v1/handoff/pharmacy-address-search') {
    const body = await readBody(req);
    state.searchCalls.push(body);
    if (state.placesUnavailable) return json(503, { ok: false, code: 'places-unavailable' });
    return json(200, {
      ok: true,
      suggestions: [{ placeId: 'stub-pharmacie-nord', text: '100 Rue Fictive, Montréal, QC H2X 1A1' }],
    });
  }
  if (req.method === 'POST' && pathname === '/relay/v1/handoff/pharmacy-address-detail') {
    const body = await readBody(req);
    state.detailCalls.push(body);
    return json(200, {
      ok: true,
      address: { street: '100 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A1' },
    });
  }
  if (req.method === 'POST' && pathname === '/relay/v1/handoff/pharmacy-start') {
    const body = await readBody(req);
    state.startCalls.push(body);
    if (state.manualReview) return json(422, { ok: false, code: 'manual-review' });
    const branch = body.branch ?? {};
    return json(200, {
      ok: true,
      challenge: 'a'.repeat(64),
      channel: body.channel === 'sms' ? 'sms' : 'voice',
      expiresAt: Date.now() + 600_000,
      branch: {
        name: branch.name,
        address: `${branch.street}, ${branch.city}, ${branch.province} ${branch.postalCode}`,
      },
    });
  }
  if (req.method === 'POST' && pathname === '/relay/v1/handoff/pharmacy-verify') {
    const body = await readBody(req);
    state.verifyCalls.push(body);
    if (body.code === '123456') return json(200, { ok: true });
    return json(403, { ok: false, code: 'verification-refused' });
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
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ ...(CHROME ? { executablePath: CHROME } : {}), args: ['--no-sandbox'] });
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: Boolean(ok), detail });
  if (!ok) console.log(`FAIL ${name} — ${detail}`);
};

async function openPage() {
  const context = await browser.newContext({ viewport: { width: 900, height: 1200 }, locale: 'fr-CA' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/inscription.html`);
  await page.waitForSelector('#register-form:not([hidden])', { timeout: 10_000 });
  return { context, page, errors };
}

try {
  // 1. Places disabled: #address-search-field remains hidden.
  state.placesEnabled = false;
  state.placesUnavailable = false;
  state.manualReview = false;
  {
    const { context, page, errors } = await openPage();
    check('disabled places keeps search field hidden', !(await page.locator('#address-search-field').isVisible()));
    check('registration form renders with places disabled', await page.locator('#register-form').isVisible());
    check('no pageerror when places disabled', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // 2. Places autocomplete happy path, phone/fax formatting, postal guard, and OTP flow.
  state.placesEnabled = true;
  state.placesUnavailable = false;
  state.manualReview = false;
  state.searchCalls = [];
  state.detailCalls = [];
  state.startCalls = [];
  state.verifyCalls = [];
  {
    const { context, page, errors } = await openPage();
    check('enabled places reveals address search field', await page.locator('#address-search-field').isVisible());
    check('zero address searches before user action', state.searchCalls.length === 0, `calls=${state.searchCalls.length}`);

    await page.fill('#address-search', '100 Rue');
    await page.click('#address-search-button');
    await page.waitForSelector('#address-suggestions button', { timeout: 10_000 });
    check('address search hits pharmacy-address-search', state.searchCalls.length >= 1, `calls=${state.searchCalls.length}`);

    await page.click('#address-suggestions button');
    await page.waitForFunction(() => document.querySelector('#r-street')?.value === '100 Rue Fictive');
    check('detail lookup calls pharmacy-address-detail once', state.detailCalls.length === 1, `calls=${state.detailCalls.length}`);
    check('street filled from detail', (await page.inputValue('#r-street')) === '100 Rue Fictive');
    check('city filled from detail', (await page.inputValue('#r-city')) === 'Montréal');
    check('postal filled from detail', (await page.inputValue('#r-postal')) === 'H2X 1A1');
    check('province filled as QC', (await page.inputValue('#r-province')) === 'QC');
    check('suggestions collapse after selection', !(await page.locator('#address-suggestions').isVisible()));
    check('address status prompts review', /Adresse remplie/.test(await page.textContent('#address-search-status') ?? ''));
    await page.waitForTimeout(450);
    check('suggestions remain collapsed past debounce window', !(await page.locator('#address-suggestions').isVisible()));
    check('address status survives debounce window', /Adresse remplie/.test(await page.textContent('#address-search-status') ?? ''));

    await page.fill('#r-phone', '5145550100');
    await page.fill('#r-fax', '5145550199');
    check('phone formats live to XXX-XXX-XXXX', (await page.inputValue('#r-phone')) === '514-555-0100');
    check('fax formats live to XXX-XXX-XXXX', (await page.inputValue('#r-fax')) === '514-555-0199');

    await page.fill('#r-name', 'Pharmacie Fictive Nord');
    await page.fill('#r-email', 'fictional@example.invalid');
    await page.fill('#r-password', 'fictional-pass-2026');
    await page.fill('#r-password-confirm', 'fictional-pass-2026');
    await page.fill('#r-applicant', 'Marie Test');
    await page.check('#r-terms');
    await page.check('#r-authority');

    await page.fill('#r-postal', 'M5V 1A1');
    await page.click('#register-submit');
    await page.waitForSelector('#register-error:not([hidden])', { timeout: 10_000 });
    check('non-Quebec postal code rejected client-side', /québécois/i.test(await page.textContent('#register-error') ?? ''));
    check('client rejection sends no pharmacy-start', state.startCalls.length === 0, `calls=${state.startCalls.length}`);

    await page.fill('#r-postal', 'H2X 1A1');
    await page.click('#register-submit');
    await page.waitForSelector('#register-verification:not([hidden])', { timeout: 10_000 });
    const sent = state.startCalls[0];
    check('pharmacy-start receives formatted phone/fax and branch', Boolean(sent)
      && sent.phone === '514-555-0100'
      && sent.fax === '514-555-0199'
      && sent.authority === true
      && sent.branch?.street === '100 Rue Fictive'
      && sent.branch?.city === 'Montréal'
      && sent.branch?.postalCode === 'H2X 1A1', JSON.stringify(sent));
    check('verification screen shows confirmed branch address', /100 Rue Fictive, Montréal, QC H2X 1A1/.test(await page.textContent('#verify-branch') ?? ''));
    check('verification screen shows destination phone', /514-555-0100/.test(await page.textContent('#verify-sent') ?? ''));

    await page.fill('#verify-code', '000000');
    await page.click('#verify-confirm');
    await page.waitForFunction(() => /Code invalide/.test(document.querySelector('#verify-status')?.textContent ?? ''));
    check('wrong OTP shows refusal status', state.verifyCalls.length === 1);

    await page.fill('#verify-code', '123456');
    await page.click('#verify-confirm');
    await page.waitForSelector('#register-success:not([hidden])', { timeout: 10_000 });
    check('valid OTP activates pharmacy account view', /compte pharmacie est actif/.test(await page.textContent('#success-status') ?? ''));
    check('happy path has zero pageerrors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // 3. Manual-review fallback preserves entered form data when #manual-correct is clicked.
  state.placesEnabled = false;
  state.manualReview = true;
  state.startCalls = [];
  {
    const { context, page, errors } = await openPage();
    await page.fill('#r-name', 'Pharmacie Manuelle');
    await page.fill('#r-street', '42 Rue Manuelle');
    await page.fill('#r-city', 'Québec');
    await page.fill('#r-postal', 'G1R 4S9');
    await page.fill('#r-phone', '4185550123');
    await page.fill('#r-email', 'manual@example.invalid');
    await page.fill('#r-password', 'fictional-pass-2026');
    await page.fill('#r-password-confirm', 'fictional-pass-2026');
    await page.fill('#r-applicant', 'Jean Test');
    await page.check('#r-terms');
    await page.check('#r-authority');
    await page.click('#register-submit');
    await page.waitForSelector('#register-manual:not([hidden])', { timeout: 10_000 });
    check('manual-review opens #register-manual', await page.locator('#register-manual').isVisible());
    await page.click('#manual-correct');
    await page.waitForSelector('#register-form:not([hidden])', { timeout: 10_000 });
    check('manual-correct preserves pharmacy name', (await page.inputValue('#r-name')) === 'Pharmacie Manuelle');
    check('manual-correct preserves street', (await page.inputValue('#r-street')) === '42 Rue Manuelle');
    check('manual-review path has zero pageerrors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // 4. Places outage still lets the pharmacy complete registration manually.
  state.placesEnabled = true;
  state.placesUnavailable = true;
  state.manualReview = false;
  state.searchCalls = [];
  state.startCalls = [];
  state.verifyCalls = [];
  {
    const { context, page, errors } = await openPage();
    await page.fill('#address-search', '100 Rue');
    await page.click('#address-search-button');
    await page.waitForFunction(() => /indisponible/i.test(document.querySelector('#address-search-status')?.textContent ?? ''));
    check('places outage keeps suggestions hidden', !(await page.locator('#address-suggestions').isVisible()));

    await page.fill('#r-name', 'Pharmacie Secours');
    await page.fill('#r-street', '99 Rue Secours');
    await page.fill('#r-city', 'Laval');
    await page.fill('#r-postal', 'H7N 1A1');
    await page.fill('#r-phone', '4505550188');
    await page.fill('#r-email', 'secours@example.invalid');
    await page.fill('#r-password', 'fictional-pass-2026');
    await page.fill('#r-password-confirm', 'fictional-pass-2026');
    await page.fill('#r-applicant', 'Luc Test');
    await page.check('#r-terms');
    await page.check('#r-authority');
    await page.click('#register-submit');
    await page.waitForSelector('#register-verification:not([hidden])', { timeout: 10_000 });
    await page.fill('#verify-code', '123456');
    await page.click('#verify-confirm');
    await page.waitForSelector('#register-success:not([hidden])', { timeout: 10_000 });
    check('manual registration succeeds despite Places outage', await page.locator('#register-success').isVisible());
    check('places outage path has zero pageerrors', errors.length === 0, errors.join(' | '));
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
