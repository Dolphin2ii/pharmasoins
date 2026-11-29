// S1/S2 founder redesign checks against the local preview. Fictional data only.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = process.env.LOCAL_PREVIEW_ORIGIN ?? 'http://127.0.0.1:8797';
const pages = ['/', '/patient', '/intake', '/documents', '/remise', '/demandes', '/professionnel',
  '/register', '/connexion', '/tableau', '/agent', '/conditions', '/staff', '/comment'];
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
      if (path === '/intake') await page.locator('#private-fullName').waitFor();
      const select = page.locator('#theme-select');
      assert.equal(await select.count(), 1, `${path} has one theme selector at ${width}px`);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme?.length > 0), true,
        `${path} applies a theme before paint at ${width}px`);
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
    // 200 % zoom: the CSS viewport halves; the 390 px phone must still show the safety line first.
    if (viewport.width === 390) {
      await page.setViewportSize({ width: Math.floor(viewport.width / 2), height: Math.floor(viewport.height / 2) });
      const zoomSafety = await page.locator('.safety').boundingBox();
      assert.ok(zoomSafety.y + zoomSafety.height <= Math.floor(viewport.height / 2),
        `safety fits the first viewport at 200% zoom (${viewport.width}px)`);
    }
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
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'system');
    const darkSurface = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ps-surface').trim());
    await page.selectOption('#theme-select', 'light');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    const lightSurface = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ps-surface').trim());
    assert.notEqual(darkSurface, lightSurface, 'the stored light choice overrides OS dark mode');
    const realData = await page.locator('#confidentialite').innerText();
    assert.match(realData, /Aucune donnée réelle/);
    await context.close();
  }

  // Intake: one safety line, progressbar, clickable completed step, two consents and final CTA.
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`intake ${width}: ${error.message}`));
    await page.goto(origin + '/intake?lang=fr');
    await page.locator('#private-fullName').waitFor();
    assert.equal(await page.locator('h1#form-title').innerText(), 'Demande de consultation');
    assert.equal(await page.locator('#non-urgent-notice').count(), 1);
    assert.equal(await page.locator('#form-safety').count(), 0);
    assert.equal(await page.locator('#validation-notice').count(), 0);
    assert.match(await page.locator('#consultation-intro').innerText(), /Remplissez le formulaire et remettez-le à votre pharmacien\./);
    const progress = page.locator('#step-count');
    assert.equal(await progress.getAttribute('role'), 'progressbar');
    assert.equal(await progress.getAttribute('aria-valuenow'), '1');
    assert.match(await progress.innerText(), /Étape 1 sur 5/);
    assert.equal(await page.locator('#theme-select').count(), 1);
    assert.equal(await page.locator('#lang').count(), 1);

    await page.locator('#private-fullName').fill('Camille Exemple');
    await page.locator('#private-email').fill('invented@example.invalid');
    await page.locator('#stage-next').click();
    await page.locator('#stage-next').click();
    await page.locator('#public-reason').fill('Motif synthétique');
    for (let stage = 1; stage < 4; stage += 1) await page.locator('#stage-next').click();
    await page.locator('#stage-review').waitFor();
    assert.equal(await page.locator('#step-count').getAttribute('aria-valuenow'), '5');
    assert.match(await page.locator('#step-count').innerText(), /Étape 5 sur 5/);

    // A completed step is a button that jumps back without losing answers or validating.
    const back = page.locator('#form-progress li[data-done="true"] button').first();
    assert.match(await back.getAttribute('aria-label'), /Vos coordonnées/);
    await back.click();
    assert.equal(await page.locator('#private-fullName').inputValue(), 'Camille Exemple');
    assert.equal(await page.locator('#stage-0').isVisible(), true);
    assert.equal(await page.locator('#step-count').getAttribute('aria-valuenow'), '1');
    await page.locator('#form-progress li[data-done="true"] button').first().count();
    // Forward again, answer kept, to the review.
    await page.locator('#stage-next').click();
    for (let stage = 1; stage < 4; stage += 1) await page.locator('#stage-next').click();
    await page.locator('#stage-review').waitFor();

    assert.equal(await page.locator('#storage-consent').isChecked(), false);
    assert.equal(await page.locator('#share-consent').isChecked(), false);
    assert.equal(await page.locator('#visit-toggle').isChecked(), true);
    assert.equal(await page.locator('#storage-label').innerText(),
      'J’accepte que PharmaSoins conserve ce formulaire chiffré pendant 48 heures pour préparer ma demande. Je peux le supprimer avant.');
    await page.locator('#storage-consent').check();
    assert.equal(await page.locator('#share-label').innerText(),
      'J’accepte de partager ce formulaire avec la pharmacie à laquelle je présente ce code.');
    assert.equal(await page.locator('#handoff-submit').innerText(), 'Finaliser mon formulaire');
    await page.locator('#share-consent').check();
    await page.locator('#storage-consent').uncheck();
    assert.equal(await page.locator('#share-consent').isChecked(), false);
    assert.equal(await page.locator('#handoff-submit').isDisabled(), true);
    await page.locator('#storage-consent').check();
    await page.locator('#callback-toggle').check();
    await page.waitForFunction(() => document.querySelector('#callback-message').textContent.includes('Aucune pharmacie n’offre de rappel'));
    assert.match(await page.locator('#callback-message').innerText(), /Présentez votre formulaire à une pharmacie/);
    await context.close();
  }

  assert.deepEqual(errors, []);
  console.log('PASS S1/S2 redesign: pages, themes, patient first viewport, documents and intake flow');
} finally {
  await browser.close();
}
