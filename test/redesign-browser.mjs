// S1/S2 founder redesign checks. Fictional data only. With LOCAL_PREVIEW_ORIGIN unset this
// self-hosts the Pages build and proxies the handoff API to the consultation test worker, so CI
// needs no separately running preview.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { buildPages, CSP } from '../scripts/build-pages.mjs';
import { consultationWorker, origin as workerOrigin } from './helpers/consultation-handoff.mjs';

const pages = ['/', '/patient', '/formulaire', '/documents', '/remise', '/demandes', '/professionnel',
  '/inscription', '/connexion', '/tableau', '/agent', '/conditions', '/equipe', '/comment'];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml',
};

let server;
let runner;
let tempDir;
let origin = process.env.LOCAL_PREVIEW_ORIGIN;

if (!origin) {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'redesign-browser-'));
  const outDir = path.join(tempDir, 'dist');
  buildPages({ outDir });
  runner = await consultationWorker();
  server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/relay/v1/client-config') {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        return res.end(JSON.stringify({ ok: true, pharmacyIntake: false, synthetic: false }));
      }
      if (url.pathname.startsWith('/relay/v1/handoff/')) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = chunks.length ? Buffer.concat(chunks) : undefined;
        const upstream = new Request(workerOrigin + url.pathname + url.search, {
          method: req.method, headers: req.headers, body,
        });
        const result = await runner.proxy(upstream);
        const headers = {};
        for (const [name, value] of result.headers) if (name !== 'set-cookie') headers[name] = value;
        const cookies = result.headers.getSetCookie?.() ?? [];
        if (cookies.length) headers['set-cookie'] = cookies;
        res.writeHead(result.status, headers);
        return res.end(Buffer.from(await result.arrayBuffer()));
      }
      let file = decodeURIComponent(url.pathname);
      if (file === '/') file = '/index.html';
      if (!path.posix.extname(file)) file += '.html';
      const target = path.resolve(outDir, '.' + file);
      if (!target.startsWith(outDir + path.sep)) { res.writeHead(404); return res.end(); }
      const body = await fs.readFile(target);
      res.writeHead(200, {
        'content-type': TYPES[path.extname(target)] ?? 'application/octet-stream',
        'content-security-policy': CSP,
        'x-content-type-options': 'nosniff',
        'cache-control': path.extname(target) === '.html' ? 'no-store' : 'no-cache',
      });
      res.end(body);
    } catch {
      if (!res.headersSent) res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
}

const browser = await chromium.launch({ channel: 'chrome' });
const errors = [];

try {
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`${width}: ${error.message}`));
    for (const path of pages) {
      await page.goto(origin + path);
      await page.waitForLoadState('domcontentloaded');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 0, `${path} overflows at ${width}px by ${overflow}px`);
      if (path === '/formulaire') await page.locator('#public-reason').waitFor();
      const toggle = page.locator('#theme-toggle');
      assert.equal(await toggle.count(), 1, `${path} has one theme toggle at ${width}px`);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light',
        `${path} applies the light default before paint at ${width}px`);
    }
    await context.close();
  }

  // Patient: consultation-first copy, one primary action, 911/811 below the buttons and in view.
  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 640 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`patient: ${error.message}`));
    await page.goto(origin + '/patient');
    assert.equal(await page.locator('h1').innerText(), 'Préparez votre consultation.');
    assert.equal(await page.locator('a.button').innerText(), 'Remplir le formulaire');
    assert.doesNotMatch(await page.locator('body').innerText(), /joindre votre pharmacie|annuaire/i);
    const cta = await page.locator('.cta-row').boundingBox();
    const safety = await page.locator('.safety').boundingBox();
    const steps = await page.locator('.flow-steps').boundingBox();
    assert.ok(safety.y >= cta.y && safety.y < steps.y, 'safety sits below the buttons and before the steps');
    assert.ok(safety.y + safety.height <= viewport.height, `safety fits the first viewport at ${viewport.width}px`);
    assert.equal(await page.locator('.safety a[href="tel:911"]').count(), 1);
    assert.equal(await page.locator('.safety a[href="tel:811"]').count(), 1);
    assert.ok(parseFloat(await page.locator('.safety').evaluate((node) => getComputedStyle(node).fontSize)) >= 14,
      `safety text stays at least 14px at ${viewport.width}px`);
    // 200 % zoom: the CSS viewport halves; the 390 px phone must still show the safety line first.
    if (viewport.width === 390) {
      await page.setViewportSize({ width: Math.floor(viewport.width / 2), height: Math.floor(viewport.height / 2) });
      const zoomSafety = await page.locator('.safety').boundingBox();
      assert.ok(zoomSafety.y + zoomSafety.height <= Math.floor(viewport.height / 2),
        `safety fits the first viewport at 200% zoom (${viewport.width}px)`);
    }
    await context.close();
  }

  // 200 % zoom desktop: the 911/811 line must fit a 720x450 CSS viewport.
  {
    const context = await browser.newContext({ viewport: { width: 720, height: 450 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`patient 720x450: ${error.message}`));
    await page.goto(origin + '/patient');
    const safety = await page.locator('.safety').boundingBox();
    assert.ok(safety.y + safety.height <= 450, `safety fits 720x450 (bottom ${Math.round(safety.y + safety.height)})`);
    await context.close();
  }

  // Documents: exact H1, three cards, ten reachable privacy items, theme survives OS dark mode.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`documents: ${error.message}`));
    await page.goto(origin + '/documents');
    assert.equal(await page.locator('h1').innerText(), 'Préparer sa consultation. Comprendre ses références.');
    assert.equal(await page.locator('.doc-card').count(), 3);
    assert.equal(await page.locator('#confidentialite h3').count() >= 13, true);
    assert.equal(await page.locator('#inscription-telephone').count(), 1);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light',
      'the light default overrides OS dark mode');
    const lightSurface = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ps-surface').trim());
    await page.locator('#theme-toggle').click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    const darkSurface = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ps-surface').trim());
    assert.notEqual(darkSurface, lightSurface, 'toggling to dark changes the surface palette');
    await page.locator('#theme-toggle').click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ps-surface').trim()), lightSurface,
      'toggling back restores the light palette');
    const realData = await page.locator('#confidentialite').innerText();
    assert.match(realData, /Aucune donnée réelle/);
    await context.close();
  }

  // Intake: one safety line, progressbar, clickable completed step, two consents and final CTA.
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`intake ${width}: ${error.message}`));
    await page.goto(origin + '/formulaire?lang=fr');
    await page.locator('#public-reason').waitFor();
    assert.equal(await page.locator('h1#form-title').innerText(), 'Demande de consultation');
    assert.equal(await page.locator('#non-urgent-notice').count(), 0);
    assert.equal(await page.locator('#form-safety').count(), 0);
    assert.equal(await page.locator('#validation-notice').count(), 0);
    assert.match(await page.locator('#consultation-intro').innerText(), /Remplissez le formulaire et remettez-le à votre pharmacien\./);
    const progress = page.locator('#step-count');
    assert.equal(await progress.getAttribute('role'), 'progressbar');
    assert.equal(await progress.getAttribute('aria-valuenow'), '1');
    assert.match(await progress.innerText(), /Étape 1 sur 5/);
    assert.equal(await page.locator('#progress-fill').evaluate((node) => node.style.width), '20%');
    if (width === 390) {
      const stack = await page.locator('#form-progress').boundingBox();
      const field = await page.locator('#public-reason').boundingBox();
      assert.ok(stack.height <= 64, `mobile progress bar is compact (${Math.round(stack.height)}px)`);
      assert.ok(field.y < 700, `first field sits inside the initial viewport (y=${Math.round(field.y)})`);
    }
    assert.equal(await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName), 'BODY',
      'initial render does not focus Vos coordonnées heading');
    assert.equal(await page.locator('#theme-toggle').count(), 1);
    assert.equal(await page.locator('#lang').count(), 1);

    await page.locator('#public-reason').fill('Motif synthétique');
    await page.locator('#stage-next').click();
    await page.locator('#stage-1').waitFor();
    assert.equal(await page.locator('#public-preferences').count(), 0);
    assert.equal(await page.locator('#public-clsc').count(), 0);
    assert.equal(await page.locator('#public-support').count(), 0);
    await page.locator('#intake-classic-symptoms summary').click();
    assert.equal(await page.locator('#public-productRecommendedBy').isVisible(), false);
    await page.locator('#public-product').fill('Acétaminophène');
    assert.equal(await page.locator('#public-productRecommendedBy').isVisible(), true);
    await page.locator('#stage-next').click();
    await page.locator('#stage-2').waitFor();
    assert.equal(await page.locator('#private-intolerances-choice button[data-value="none"]').getAttribute('aria-pressed'), 'true');
    await page.locator('#private-intolerances-choice button[data-value="yes"]').click();
    assert.equal(await page.locator('#private-intolerances').isVisible(), true);
    await page.locator('#stage-next').click();
    await page.locator('#stage-3').waitFor();
    await page.locator('#private-firstName').fill('Camille');
    await page.locator('#private-lastName').fill('Exemple');
    await page.locator('#private-phone').fill('5145550199');
    await page.locator('#private-ramq').fill('ABCD95031500');
    // Explicit sex is never auto-selected from RAMQ.
    assert.equal(await page.locator('#private-sex').inputValue(), '');
    await page.locator('#stage-next').click();
    assert.equal(await page.locator('#private-sex-error').isVisible(), true);
    await page.locator('#private-sex').selectOption('male');
    await page.locator('#private-email').fill('invented@example.invalid');
    await page.locator('#stage-next').click();
    await page.locator('#stage-review').waitFor();
    assert.equal(await page.locator('#step-count').getAttribute('aria-valuenow'), '5');
    assert.match(await page.locator('#step-count').innerText(), /Étape 5 sur 5/);
    const summaryText = await page.locator('#review-summary').innerText();
    assert.doesNotMatch(summaryText, /ABCD95031500/);
    assert.match(summaryText, /ABCD •••• 1500/);
    assert.equal(new URL(page.url()).searchParams.has('ramq'), false);

    // A visited step is a button that jumps back without losing answers, and Terminer jumps back to review.
    const back = page.locator('#form-progress li[data-done="true"] button').first();
    assert.match(await back.getAttribute('aria-label'), /Motif et catégorie/);
    await back.click();
    assert.equal(await page.locator('#public-reason').inputValue(), 'Motif synthétique');
    assert.equal(await page.locator('#stage-0').isVisible(), true);
    assert.equal(await page.locator('#step-count').getAttribute('aria-valuenow'), '1');
    assert.equal(await page.locator('#stage-finish').isVisible(), true);
    await page.locator('#stage-finish').click();
    await page.locator('#stage-review').waitFor();

    assert.equal(await page.locator('#storage-consent').isChecked(), false);
    assert.equal(await page.locator('#share-consent').count(), 0);
    assert.equal(await page.locator('#visit-toggle').isChecked(), true);
    assert.equal(await page.locator('#storage-label').innerText(),
      'J’accepte que PharmaSoins conserve ce formulaire chiffré jusqu’à 48 heures pour préparer ma demande. Je peux le supprimer avant.');
    assert.equal(await page.locator('#handoff-submit').isDisabled(), true);
    await page.locator('#storage-consent').check();
    assert.equal(await page.locator('#handoff-submit').innerText(), 'Finaliser mon formulaire');
    assert.equal(await page.locator('#handoff-submit').isDisabled(), false);
    await page.locator('#storage-consent').uncheck();
    assert.equal(await page.locator('#handoff-submit').isDisabled(), true);
    await page.locator('#storage-consent').check();
    await page.locator('#callback-toggle').check();
    await page.waitForFunction(() => document.querySelector('#callback-message').textContent.includes('Aucune pharmacie n’offre de rappel'));
    assert.match(await page.locator('#callback-message').innerText(), /Présentez votre formulaire à une pharmacie/);
    await context.close();
  }

  // English locale must not keep French skip/theme/progress labels.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`intake en: ${error.message}`));
    await page.goto(origin + '/formulaire?lang=en');
    await page.locator('#public-reason').waitFor();
    assert.equal((await page.locator('.skip').innerText()).trim(), 'Skip to content');
    const themeToggle = page.locator('#theme-toggle');
    assert.equal(await themeToggle.getAttribute('aria-label'), 'Theme : Dark');
    assert.equal(await themeToggle.getAttribute('aria-pressed'), 'false');
    await themeToggle.click();
    assert.equal(await themeToggle.getAttribute('aria-label'), 'Theme : Light');
    assert.equal(await themeToggle.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#form-progress-list').getAttribute('aria-label'), 'Form steps');
    assert.doesNotMatch(await page.locator('header').innerText(), /Thème|Passer au mode|Comme mon appareil/);
    assert.equal(await page.locator('#non-urgent-notice').count(), 0);
    await context.close();
  }

  // Identity edge cases: required name/phone, ambiguous century confirmation, mask and no-card branch.
  async function gotoIdentityStep(page) {
    await page.locator('#public-reason').waitFor();
    await page.locator('#public-reason').fill('Motif test identité');
    await page.locator('#stage-next').click();
    await page.locator('#stage-next').click();
    await page.locator('#stage-next').click();
    await page.locator('#private-firstName').waitFor();
  }
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`identity: ${error.message}`));
    await page.goto(origin + '/formulaire?lang=fr');
    await gotoIdentityStep(page);
    assert.equal(await page.locator('#private-ramq').getAttribute('aria-describedby'), 'private-ramq-error');
    await page.locator('#stage-next').click();
    assert.equal(await page.locator('#private-firstName-error').innerText(), 'Indiquez votre nom.');
    await page.locator('#private-firstName').fill('Camille');
    await page.locator('#private-lastName').fill('Exemple');
    await page.locator('#stage-next').click();
    assert.equal(await page.locator('#private-phone-error').innerText(), 'Indiquez votre numéro de téléphone.');
    assert.equal(await page.locator('#private-phone').getAttribute('aria-invalid'), 'true');
    assert.equal(await page.locator('#private-phone').evaluate((el) => el.closest('.field')?.classList.contains('field-invalid') ?? false), true);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'private-phone');
    await page.locator('#private-phone').fill('5145550199');
    assert.equal(await page.locator('#private-phone').inputValue(), '(514) 555-0199');
    await page.locator('#private-ramq').fill('ABCD00001500');
    assert.equal(await page.locator('#private-ramq-error').innerText(), 'Vérifiez votre numéro RAMQ.');
    assert.doesNotMatch(await page.locator('#private-ramq-error').innerText(), /0000/);
    await page.locator('#private-ramq').fill('ABCD20011500');
    await page.waitForSelector('#private-ramq-century .row button');
    assert.equal(await page.locator('#private-ramq-century .row button').count(), 2);
    assert.equal(await page.locator('#private-ramq-century .row').getAttribute('role'), 'group');
    assert.match(await page.locator('#private-ramq-century').innerText(), /Deux dates sont possibles avec ce numéro/);
    await page.locator('#private-ramq-century .row button').first().click();
    assert.equal(await page.locator('#private-dateOfBirth').inputValue(), '1920-01-15');
    assert.equal(await page.locator('#private-ramq').inputValue(), 'ABCD 2001 1500');
    await page.locator('#private-sex').selectOption('female');
    await page.locator('#stage-next').click();
    assert.equal(await page.locator('#stage-review').isVisible(), true);
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`no-card: ${error.message}`));
    await page.goto(origin + '/formulaire?lang=fr');
    await gotoIdentityStep(page);
    await page.locator('#private-noRamq').check();
    assert.equal(await page.locator('#private-ramq').isHidden(), true);
    await page.locator('#private-firstName').fill('Camille');
    await page.locator('#private-lastName').fill('Exemple');
    await page.locator('#private-phone').fill('5145550199');
    await page.locator('#stage-next').click();
    for (const id of ['private-sex', 'private-dateOfBirth', 'private-address', 'private-postalCode']) {
      assert.equal(await page.locator(`#${id}-error`).isVisible(), true, id);
    }
    await page.locator('#private-sex').selectOption('female');
    await page.locator('#private-dateOfBirth').fill('1985-03-12');
    await page.locator('#private-address').fill('1 rue Fictive');
    await page.locator('#private-postalCode').fill('H1A1A1');
    await page.locator('#stage-next').click();
    assert.equal(await page.locator('#stage-review').isVisible(), true);
    await context.close();
  }

  // Invalid markers/dates keep the RAMQ error on Continue; editing to an ambiguous number clears old DOB.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`invalid-ramq: ${error.message}`));
    await page.goto(origin + '/formulaire?lang=fr');
    await gotoIdentityStep(page);
    await page.locator('#private-firstName').fill('Camille');
    await page.locator('#private-lastName').fill('Exemple');
    await page.locator('#private-phone').fill('5145550199');
    for (const invalid of ['ABCD00001500', 'ABCD95131500', 'ABCD95033200', 'ABCD95023000']) {
      await page.locator('#private-ramq').fill(invalid);
      await page.locator('#stage-next').click();
      assert.equal(await page.locator('#private-ramq-error').innerText(), 'Vérifiez votre numéro RAMQ.', invalid);
      assert.doesNotMatch(await page.locator('#private-ramq-error').innerText(), /Deux dates/, invalid);
    }
    await page.locator('#private-ramq').fill('ABCD95031500');
    assert.equal(await page.locator('#private-dateOfBirth').inputValue(), '1995-03-15');
    await page.locator('#private-ramq').fill('ABCD20011500');
    assert.equal(await page.locator('#private-dateOfBirth').inputValue(), '');
    await page.locator('#private-sex').selectOption('female');
    await page.locator('#stage-next').click();
    assert.equal(await page.locator('#private-ramq-error').innerText(), 'Deux dates sont possibles avec ce numéro. Laquelle est la bonne?');
    await context.close();
  }

  // Localized sex labels live cleanly inside the explicit #private-sex select, never guessed from RAMQ.
  for (const [locale, female] of [['fr', 'Féminin'], ['en', 'Female'], ['zh-Hans', '女性']]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`sex ${locale}: ${error.message}`));
    await page.goto(`${origin}/formulaire?lang=${locale}`);
    await page.locator('#public-reason').waitFor();
    await page.locator('#public-reason').fill('Symptom check');
    await page.locator('#stage-next').click();
    await page.locator('#stage-next').click();
    await page.locator('#stage-next').click();
    await page.locator('#private-firstName').waitFor();
    await page.locator('#private-firstName').fill('Camille');
    await page.locator('#private-lastName').fill('Exemple');
    await page.locator('#private-phone').fill('5145550199');
    await page.locator('#private-ramq').fill('ABCD95531500');
    assert.equal(await page.locator('#private-sex').inputValue(), '');
    assert.match(await page.locator('#private-sex option[value="female"]').innerText(), new RegExp(female));
    await context.close();
  }

  assert.deepEqual(errors, []);
  console.log('PASS S1/S2 redesign: pages, themes, patient first viewport, documents and intake flow');
} finally {
  await browser.close();
  if (server) {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
  if (runner) await runner.mf.dispose();
  if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
}
