import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import jsQR from 'jsqr';
import { buildPages, CSP } from '../scripts/build-pages.mjs';
import { consultationWorker, origin } from './helpers/consultation-handoff.mjs';

const runner = await consultationWorker();
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'consultation-browser-'));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
const out = buildPages({ outDir: path.join(dir, 'dist') });
const errors = [];
let dropReplacement = false;

async function context(viewport) {
  const session = await browser.newContext({ viewport });
  session.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
  await session.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    assert.equal(url.origin, origin, 'no third-party requests');
    if (url.pathname.startsWith('/relay/v1/handoff/') || url.pathname === '/relay/v1/client-config') {
      const result = await runner.proxy(new Request(url, {
        method: req.method(), headers: await req.allHeaders(), body: req.postData() || undefined,
      }));
      if (dropReplacement && url.pathname.endsWith('/handoff/replace') && result.status === 201) {
        dropReplacement = false;
        await result.arrayBuffer();
        return route.abort('failed');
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

try {
  await runner.set({ CONSULTATION_MODE: 'off' });
  const closed = await context({ width: 390, height: 844 });
  const gate = await closed.newPage();
  await gate.goto(origin + '/formulaire');
  await gate.waitForLoadState('networkidle');
  assert.equal(await gate.locator('#view-closed').isVisible(), true);
  assert.equal(await gate.locator('#view-form').isVisible(), false);
  assert.equal(await gate.locator('#view-lookup').isVisible(), false);
  await closed.close();
  await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' });

  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const owner = await context(viewport);
    const page = await owner.newPage();
    await page.goto(origin + '/patient.html');
    await page.evaluate(() => localStorage.setItem('aipharmagent.intake.lang', 'it'));
    await page.getByRole('link', { name: 'Remplir le formulaire' }).click();
    await page.locator('#public-reason').waitFor();
    assert.equal(await page.locator('#lang').inputValue(), 'fr');
    assert.equal(await page.locator('#lang option').count(), 8);
    assert.equal(await page.locator('#view-lookup').isVisible(), false);
    assert.equal(await page.locator('#callback-toggle').isVisible(), false);
    await page.locator('#stage-next').click();
    assert.equal(await page.locator('#public-reason').getAttribute('aria-invalid'), 'true');
    await page.locator('#public-reason').fill('Fictional example');
    await page.locator('#public-intent').selectOption('prevention');
    await page.locator('#lang').selectOption('zh-Hant');
    await page.waitForFunction(() => document.documentElement.lang === 'zh-Hant');
    assert.equal(await page.locator('#public-reason').inputValue(), 'Fictional example');
    assert.equal(await page.locator('#public-intent').inputValue(), 'prevention');
    await page.locator('#lang').selectOption('fr');
    await page.waitForFunction(() => document.documentElement.lang === 'fr');
    await page.locator('#stage-next').click();
    await page.locator('#stage-next').click();
    await page.locator('#stage-next').click();
    await page.locator('#private-firstName').waitFor();
    await page.locator('#stage-next').click();
    assert.equal(await page.locator('#private-firstName').getAttribute('aria-invalid'), 'true');
    await page.locator('#private-firstName').fill('Fictional');
    await page.locator('#private-lastName').fill('Browser');
    await page.locator('#private-phone').fill('5145550199');
    await page.locator('#private-ramq').fill('ABCD95031500');
    await page.locator('#private-sex').selectOption('female');
    await page.locator('#stage-next').click();
    await page.locator('#stage-review').waitFor();
    assert.match(await page.locator('#review-summary').innerText(), /Fictional/);
    assert.match(await page.locator('#review-summary').innerText(), /Browser/);
    assert.equal(await page.locator('#callback-toggle').isVisible(), false);
    await page.locator('#storage-consent').check();
    assert.equal(await page.locator('#handoff-submit').isDisabled(), false);
    await page.locator('#callback-toggle').check();
    await page.waitForFunction(() => document.querySelector('#callback-message').textContent.includes('Aucune pharmacie'));
    assert.equal(await page.locator('#handoff-submit').isVisible(), true);
    // Two tabs start with no owner cookie, then submit different requests together.
    const sibling = await owner.newPage();
    await sibling.goto(origin + '/formulaire?lang=fr');
    await sibling.locator('#public-reason').fill('Fictional sibling request');
    await sibling.locator('#stage-next').click();
    await sibling.locator('#stage-next').click();
    await sibling.locator('#stage-next').click();
    await sibling.locator('#private-firstName').fill('Fictional');
    await sibling.locator('#private-lastName').fill('Second Tab');
    await sibling.locator('#private-phone').fill('5145550199');
    await sibling.locator('#private-ramq').fill('ABCD95031500');
    await sibling.locator('#private-sex').selectOption('female');
    await sibling.locator('#stage-next').click();
    await sibling.locator('#storage-consent').check();
    const receipts = await Promise.all([page, sibling].map(async (tab) => {
      const [response] = await Promise.all([
        tab.waitForResponse((res) => res.url().endsWith('/handoff/requests')), tab.locator('#handoff-submit').click(),
      ]);
      return response.status();
    }));
    assert.deepEqual(receipts, [201, 201]);
    await sibling.locator('#receipt-view').click();
    await sibling.locator('#patient-details').waitFor();
    assert.match(await sibling.locator('#answers').innerText(), /Fictional sibling request/);
    await sibling.close();
    await page.locator('#handoff-link').waitFor();
    const href = await page.locator('#handoff-link').getAttribute('href');
    const qr = PNG.sync.read(await page.locator('#handoff-qr').screenshot());
    assert.equal(jsQR(new Uint8ClampedArray(qr.data), qr.width, qr.height)?.data, href);
    assert.match(href, /^https:\/\/pharmasoins\.ca\/remise#r=[a-f0-9]{64}$/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);

    const visitor = await context(viewport);
    const scan = await visitor.newPage();
    await scan.goto(href);
    await scan.locator('#apercu-panel').waitFor({ state: 'visible' });
    const apercu = await scan.locator('#apercu-panel').innerText();
    assert.match(apercu, /Fictional example/);
    assert.doesNotMatch(apercu, /5145550199|514-555-0199|ABCD95031500/);
    assert.equal(await scan.locator('#answers').isVisible(), false);
    assert.equal(await scan.locator('#apercu-signup').isVisible(), true);
    await scan.locator('#apercu-signin').click();
    await scan.waitForURL((url) => url.pathname === '/connexion');
    assert.equal(await scan.locator('#connexion-pending').isVisible(), true);
    assert.equal(await scan.locator('#answers').count(), 0);
    await visitor.close();

    const caseHref = await page.locator('#receipt-view').getAttribute('href');
    await page.goto(origin + caseHref);
    await page.locator('#patient-details').waitFor();
    assert.match(await page.locator('#answers').innerText(), /Fictional example/);
    assert.match(await page.locator('#answers').innerText(), /Pr\u00e9vention/);
    assert.match(await page.locator('#answers').innerText(), /ABCD •••• 1500/);
    assert.doesNotMatch(await page.locator('#answers').innerText(), /ABCD95031500/);
    assert.match(await page.locator('#answers').innerText(), /15 mars 1995/);
    assert.match(await page.locator('#prepared-status').innerText(), /Préparée/);
    dropReplacement = true;
    const oldRef = new URL(href).hash.slice(3);
    await page.locator('#replace').click();
    await page.waitForFunction(() => document.querySelector('#message').textContent.length > 0);
    const staleStatus = await page.evaluate(async (ref) => {
      const response = await fetch('/relay/v1/handoff/patient', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ref }),
      });
      return response.status;
    }, oldRef);
    assert.equal(staleStatus, 403);
    await page.goto(origin + caseHref);
    await page.locator('#patient-details').waitFor();
    const newHref = await page.locator('#replacement-link').getAttribute('href');
    assert.notEqual(newHref, href);
    await page.locator('#revoke').click();
    await page.locator('#patient-details').waitFor({ state: 'hidden' });
    const stale = await owner.newPage();
    await stale.goto(origin + '/invitation');
    await stale.locator('#open-standalone').waitFor();
    assert.equal(await stale.locator('#open-standalone').getAttribute('href'), '/formulaire?lang=fr');
    await owner.close();
    console.log('PASS standalone intake and scanned QR at ' + viewport.width + 'px');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await runner.mf.dispose();
  await fs.rm(dir, { recursive: true, force: true });
}
