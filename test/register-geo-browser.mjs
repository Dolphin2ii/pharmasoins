// Browser check for the optional registration geolocation. Not part of `npm test`.
// PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs CHROME_PATH=/path/to/chrome \
// node test/register-geo-browser.mjs
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || '/tmp/opencode/pw/node_modules/playwright-core/index.mjs');
const CHROME = process.env.CHROME_PATH || '/root/.cache/ms-playwright/chromium-1228/chrome-linux64/chrome';
const ROOT = fileURLToPath(new URL('../site/', import.meta.url));
const pageFiles = {
  '/inscription.html': ['inscription.html', 'text/html; charset=utf-8'],
  '/register.js': ['register.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
};
const posts = [];
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url ?? '/', 'http://test').pathname;
  if (req.method === 'POST' && pathname === '/relay/v1/registration-requests') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      posts.push(JSON.parse(body));
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, reference: 'REG-TEST', phoneControl: 'unverified' }));
    });
    return;
  }
  const file = pageFiles[pathname];
  if (!file) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': file[1] });
  res.end(fs.readFileSync(path.join(ROOT, file[0])));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail }); if (!ok) console.log(`FAIL ${name} — ${detail}`); };

async function open({ latitude = 45.50169999, longitude = -73.56739999, accuracy = 12.1 } = {}) {
  const context = await browser.newContext({ viewport: { width: 900, height: 1200 }, locale: 'fr-CA' });
  await context.addInitScript(({ latitude, longitude, accuracy }) => {
    window.__geo = { calls: 0, next: { latitude, longitude, accuracy } };
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition(success) { window.__geo.calls += 1; success({ coords: window.__geo.next }); },
      },
    });
  }, { latitude, longitude, accuracy });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/inscription.html`);
  await page.fill('#r-name', 'Pharmacie Fictive Géo');
  await page.fill('#r-address', '1 rue Test');
  await page.fill('#r-city', 'Montréal');
  await page.fill('#r-phone', '5145550100');
  await page.fill('#r-owner', 'Marie Test');
  await page.fill('#r-representative', 'Marie Test');
  await page.fill('#r-role', 'Propriétaire');
  await page.check('#r-consent');
  // Current origin/main renders the draft conditions controls; older archives do not. Probe instead
  // of assuming either tree so the same harness submits on both.
  if (await page.locator('#r-terms').count()) {
    await page.check('#r-terms');
    await page.check('#r-fallback');
    await page.check('#r-authority');
  }
  return { context, page, errors };
}
async function submit(page) {
  const before = posts.length;
  await page.click('#register-submit');
  await page.waitForSelector('#register-result:not([hidden])', { timeout: 10_000 });
  return posts[before];
}

try {
  const first = await open();
  check('no geolocation request before the explicit click',
    (await first.page.evaluate(() => window.__geo.calls)) === 0);
  await first.page.click('#r-geo');
  const calls = await first.page.evaluate(() => window.__geo?.calls ?? 'missing');
  check('the click is the first geolocation request', calls === 1, `calls=${calls} status=${await first.page.textContent('#r-geo-status')} errors=${first.errors.join(' | ')}`);
  const sent = await submit(first.page);
  check('the posted payload carries the coarse coordinates and round-up accuracy',
    sent?.geo?.lat === 45.502 && sent?.geo?.lon === -73.567 && sent?.geo?.accuracyM === 13,
    JSON.stringify(sent?.geo));
  check('the registration page has no page error', first.errors.length === 0, first.errors.join(' | '));
  await first.context.close();

  const removed = await open({ accuracy: 0 });
  await removed.page.click('#r-geo');
  await removed.page.click('#r-geo-remove');
  const removedBody = await submit(removed.page);
  check('removal excludes the optional location from the payload', removedBody && !('geo' in removedBody), JSON.stringify(removedBody?.geo));
  await removed.context.close();

  const malformed = await open({ latitude: null, longitude: null, accuracy: null });
  await malformed.page.click('#r-geo');
  const status = await malformed.page.textContent('#r-geo-status');
  check('null coordinates are refused instead of becoming 0/0', /non disponible/i.test(status), status);
  const malformedBody = await submit(malformed.page);
  check('a malformed position is omitted, not sent as zero', malformedBody && !('geo' in malformedBody), JSON.stringify(malformedBody?.geo));
  check('the malformed-position path has no page error', malformed.errors.length === 0, malformed.errors.join(' | '));
  await malformed.context.close();
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
const failed = checks.filter((entry) => !entry.ok).length;
console.log(`${checks.length} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
