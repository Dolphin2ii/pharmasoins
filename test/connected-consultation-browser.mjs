import assert from 'node:assert/strict';
import { chromium, firefox } from 'playwright';
import { PNG } from 'pngjs';
import jsQR from 'jsqr';

const origin = process.env.LOCAL_PREVIEW_ORIGIN ?? 'http://127.0.0.1:8788';
const browser = await chromium.launch({ channel: 'chrome' });
const recoveryBrowser = await firefox.launch();

async function intake(page, name, reason, callback, language = 'fr') {
  await page.goto(origin + '/intake?lang=' + language);
  const nameField = page.locator('#private-fullName');
  await nameField.waitFor();
  assert.equal(await page.locator('#private-priorFile').count(), 0);
  assert.match(await page.locator('#storage-label').innerText(), /48 (heures|hours)/i);
  assert.equal(await page.locator('#non-urgent-notice a[href="tel:911"]').count(), 1);
  assert.equal(await page.locator('#non-urgent-notice a[href="tel:811"]').count(), 1);
  await page.locator('#stage-next').click();
  assert.equal(await page.locator('#private-fullName-error').innerText(), language === 'fr' ? 'Indiquez votre nom.' : 'Enter your name.');
  await nameField.fill(name);
  await page.locator('#private-phone').fill('5145550199');
  await page.locator('#private-ramq').fill('ABCD95031500');
  await page.locator('#private-email').fill('invented@example.invalid');
  await page.locator('#stage-next').click();
  await page.locator('#stage-next').click();
  assert.equal(await page.locator('#public-reason-error').innerText(), language === 'fr' ? 'Indiquez le motif de la consultation.' : 'Enter the reason for the consultation.');
  await page.locator('#public-reason').fill(reason);
  await page.locator('#public-intent').selectOption('prevention');
  for (let stage = 1; stage < 4; stage += 1) await page.locator('#stage-next').click();
  assert.match(await page.locator('#form-progress').innerText(), language === 'fr' ? /Relire mes réponses/ : /Review/);
  const summary = await page.locator('#review-summary').innerText();
  if (language === 'fr') {
    for (const label of ['Votre nom', 'Motif de la consultation', 'Catégorie de consultation']) assert.ok(summary.includes(label));
  }
  const privacy = page.waitForEvent('popup');
  await page.locator('#privacy-link').click();
  const popup = await privacy;
  await popup.waitForLoadState();
  assert.match(await popup.locator('#confidentialite').innerText(), /Formulaire autonome et code QR/);
  assert.match(await popup.locator('#confidentialite').innerText(), /Accès à la pharmacie par téléphone[\s\S]*Ancien formulaire[\s\S]*Relais chiffré pour les invitations/);
  assert.doesNotMatch(await popup.locator('#confidentialite').innerText(), /données de test/);
  await popup.close();
  assert.match(await page.locator('#review-summary').innerText(), new RegExp(reason));
  await page.locator('#storage-consent').check();
  assert.equal(await page.locator('#visit-toggle').isChecked(), true);
  await page.locator('#callback-toggle').focus();
  await page.keyboard.press('Space');
  assert.equal(await page.locator('#callback-toggle').isChecked(), true);
  if (callback) {
    const option = page.locator('#callback-pharmacy option').nth(1);
    await option.waitFor({ state: 'attached' });
    assert.equal(await page.locator('#callback-select-label').innerText(), 'Choisir une pharmacie');
    assert.equal(await page.locator('#callback-pharmacy option').first().innerText(), 'Sélectionnez une pharmacie');
    assert.match(await option.innerText(), /Pharmacie du (Centre|Sud) · /);
    assert.equal(await page.locator('#visit-toggle').isVisible(), true);
    await page.locator('#callback-pharmacy').selectOption(await option.getAttribute('value'));
    assert.match(await page.locator('#share-label').innerText(), /pharmacie sélectionnée/);
  } else {
    await page.getByText(language === 'fr' ? /Aucune pharmacie n’offre de rappel/ : /No pharmacy offers callbacks/).waitFor();
  }
  await page.locator('#share-consent').check();
  await page.locator('#storage-consent').uncheck();
  await page.locator('#storage-consent').check();
  assert.equal(await page.locator('#share-consent').isChecked(), false);
  assert.equal(await page.locator('#handoff-submit').isDisabled(), true);
  await page.locator('#share-consent').check();
  await page.locator('#handoff-submit').click();
  await page.locator('#handoff-link').waitFor();
  const qr = await page.locator('#handoff-link').getAttribute('href');
  const png = PNG.sync.read(await page.locator('#handoff-qr').screenshot());
  assert.equal(jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data, qr);
  assert.equal(new URL(qr).origin, origin);
  if (callback) {
    assert.match(await page.locator('#callback-receipt').innerText(), /Rappel demandé à Pharmacie du (Centre|Sud)/);
    assert.equal(await page.locator('#callback-unscheduled').innerText(), 'Le rappel reste à planifier.');
    assert.match(await page.locator('#receipt-fallback').innerText(), /code QR/);
  }
  return qr;
}

async function authenticate(page, phone) {
  await page.locator('#access-phone').fill(phone);
  await page.locator('#access-begin').click();
  const display = page.locator('#access-code-display');
  await display.waitFor();
  const code = (await display.innerText()).match(/\d{6}$/)?.[0];
  assert.ok(code);
  await page.locator('#access-code').fill(code);
  await page.locator('#access-authorized').check();
  await page.locator('#access-confirm').click();
  await page.locator('#dashboard').waitFor();
}

try {
  for (const [width, phone] of [[1440, '514-111-1111'], [390, '514-555-0102']]) {
    const viewport = { width, height: width === 390 ? 844 : 900 };
    const patient = await browser.newContext({ viewport });
    await patient.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    const staff = await browser.newContext({ viewport });
    const recovered = await recoveryBrowser.newContext({ viewport });
    const page = await patient.newPage();
    const pharmacy = await staff.newPage();
    const newBrowser = await recovered.newPage();
    const errors = [];
    for (const tab of [page, pharmacy, newBrowser]) tab.on('pageerror', (error) => errors.push(error.message));
    assert.equal(await page.context().cookies().then((rows) => rows.length), 0);
    const original = await intake(page, 'Camille Exemple', 'Première demande', false);
    const other = await intake(page, 'Alex Exemple', 'Autre demande', false);
    await page.goto(original);
    await page.locator('#patient').click();
    await page.locator('#patient-details').waitFor();
    assert.equal(await page.locator(':focus').getAttribute('id'), 'prepared-status');
    assert.match(await page.locator('#answers').innerText(), /Camille Exemple/);
    await page.locator('#replace').click();
    await page.locator('#replacement').waitFor();
    assert.equal(await page.locator(':focus').getAttribute('id'), 'show-code');
    assert.equal(await page.locator('#copy-replacement').innerText(), 'Copier le lien');
    const replacement = await page.locator('#replacement-link').getAttribute('href');
    await page.locator('#copy-replacement').click();
    await page.locator('#copy-status').filter({ hasText: 'Lien copié.' }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), replacement);
    await page.evaluate((url) => { location.hash = new URL(url).hash; }, other);
    await page.locator('#patient-details').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#answers').innerText(), '');
    await page.locator('#patient').click();
    await page.locator('#patient-details').waitFor();
    assert.match(await page.locator('#answers').innerText(), /Alex Exemple/);
    await page.evaluate((url) => { location.hash = new URL(url).hash; }, original);
    await page.locator('#patient-details').waitFor({ state: 'hidden' });
    await page.locator('#patient').click();
    await page.locator('#message').filter({ hasText: /./ }).waitFor();
    assert.equal(await page.locator('#patient-details').isVisible(), false);
    assert.equal(await page.locator(':focus').getAttribute('id'), 'message');

    await pharmacy.goto(replacement);
    await pharmacy.locator('#choices').waitFor();
    assert.equal(await pharmacy.locator('#professional').isVisible(), true);
    assert.doesNotMatch(await pharmacy.locator('body').innerText(), /Camille Exemple|Première demande/);
    await pharmacy.locator('#patient').click();
    await pharmacy.locator('#message').filter({ hasText: /./ }).waitFor();
    assert.equal(await pharmacy.locator('#patient-details').isVisible(), false);
    await pharmacy.locator('#professional').click();
    await pharmacy.locator('#access-switch').click();
    assert.equal(new URL(pharmacy.url()).hash, new URL(replacement).hash);
    await authenticate(pharmacy, phone);
    const ref = new URL(replacement).hash.slice(3);
    const claimPath = '/relay/v1/handoff/pharmacy-claim';
    const claimRef = pharmacy.locator('#claim-ref');
    const confirmClaim = pharmacy.locator('#claim-confirm');
    assert.equal(await claimRef.inputValue(), ref);
    await pharmacy.locator('#claim-terms').check();
    await claimRef.fill('0'.repeat(64));
    await confirmClaim.click();
    await pharmacy.getByText('Cette demande ne peut pas être ajoutée.', { exact: true }).waitFor();
    await claimRef.fill(ref);
    let firstClaim;
    await pharmacy.route('**' + claimPath, async (route) => {
      firstClaim = await route.fetch();
      if (width === 390) {
        await route.fulfill({ status: 502, json: { ok: false, code: 'relay-unavailable' } });
      } else {
        await route.abort();
      }
    }, { times: 1 });
    await confirmClaim.click();
    await pharmacy.getByText('Impossible de confirmer l’ajout. Réessayez.', { exact: true }).waitFor();
    assert.equal(firstClaim.status(), 200);
    assert.equal(await claimRef.inputValue(), ref);
    assert.equal(new URL(pharmacy.url()).hash, new URL(replacement).hash);
    const retried = pharmacy.waitForResponse((response) => new URL(response.url()).pathname === claimPath);
    await confirmClaim.click();
    const retry = await retried;
    assert.equal(retry.status(), 200);
    assert.deepEqual(await retry.json(), await firstClaim.json());
    await pharmacy.locator('#case-detail').waitFor();
    assert.equal(await pharmacy.locator('#identity-alert').isVisible(), true);
    assert.match(await pharmacy.locator('#identity-alert').innerText(), /Le patient n’a pas fourni son adresse/);
    assert.equal(await pharmacy.locator('#case-list button').count(), 1);
    assert.equal(await pharmacy.locator(':focus').getAttribute('id'), 'result');
    assert.match(await pharmacy.locator('#case-answers').innerText(), /Camille Exemple[\s\S]*Première demande/);
    assert.match(await pharmacy.locator('#case-answers').innerText(), /Prévention/);
    await pharmacy.locator('#case-state').selectOption('callback');
    await pharmacy.locator('#save-state').click();
    await pharmacy.getByText('État enregistré.').waitFor();
    assert.equal(await pharmacy.locator(':focus').getAttribute('id'), 'result');

    await page.goto(origin + '/demandes');
    const list = page.locator('.request-followup');
    await list.nth(1).waitFor();
    assert.equal(await list.count(), 2);
    const labels = await list.allTextContents();
    assert.notEqual(labels[0].split(' · ')[0], labels[1].split(' · ')[0]);
    assert.ok(labels.every((label) => /^Demande [0-9A-F]{10} · /.test(label) && !label.includes('Exemple')));
    await list.filter({ hasText: 'Rappel planifié' }).click();
    await page.locator('#patient').click();
    await page.locator('#patient-details').waitFor();
    const history = await page.locator('#status-history li').allTextContents();
    assert.deepEqual(history.map((item) => item.split(' · ')[0]), ['Reçue par la pharmacie', 'Rappel planifié']);
    await page.locator('#recover-request').click();
    const recovery = await page.locator('#recovery-output a').getAttribute('href');
    await newBrowser.goto(origin + recovery);
    await newBrowser.locator('#recover').click();
    await newBrowser.locator('.request-followup').filter({ hasText: 'Rappel planifié' }).waitFor();
    assert.equal(await newBrowser.locator('.request-followup').count(), 1);
    await page.goto(other);
    await page.locator('#patient').click();
    await page.locator('#revoke').click();
    await page.locator('#patient-details').waitFor({ state: 'hidden' });
    assert.equal(await page.locator(':focus').getAttribute('id'), 'message');
    await page.evaluate((url) => { location.hash = new URL(url).hash; }, other);
    await page.locator('#patient').click();
    await page.locator('#message').filter({ hasText: /annul/i }).waitFor();
    assert.equal(await page.locator('#patient-details').isVisible(), false);

    await pharmacy.getByRole('button', { name: 'Paramètres' }).click();
    await pharmacy.locator('#callbacks').check();
    await pharmacy.locator('#save-settings').click();
    await pharmacy.getByText('Paramètres enregistrés.').waitFor();
    const callback = await intake(page, 'Sam Exemple', 'Demande de rappel', true);
    await page.goto(callback);
    await page.locator('#patient').click();
    await page.locator('#patient-details').waitFor();
    assert.match(await page.locator('#status-history').innerText(), /Rappel demandé[\s\S]*Reçue par la pharmacie/);
    assert.match(await page.locator('#receiving-pharmacy').innerText(), /Pharmacie du (Centre|Sud)/);
    await pharmacy.getByRole('button', { name: 'Consultations' }).click();
    await pharmacy.reload();
    await pharmacy.getByRole('button', { name: /Rappel demandé/ }).click();
    await pharmacy.locator('#case-detail').waitFor();
    assert.match(await pharmacy.locator('#case-answers').innerText(), /Sam Exemple[\s\S]*Demande de rappel/);
    await pharmacy.locator('#case-state').selectOption('done');
    await pharmacy.locator('#save-state').click();
    await pharmacy.getByText('État enregistré.').waitFor();
    await pharmacy.locator('#case-group').selectOption('closed');
    await pharmacy.getByRole('button', { name: /Terminée/ }).waitFor();
    await page.locator('#replace').click();
    await page.locator('#replacement').waitFor();
    await page.locator('#revoke').click();
    await page.locator('#message').filter({ hasText: /reste accessible/ }).waitFor();
    await pharmacy.reload();
    await pharmacy.locator('#case-group').selectOption('closed');
    await pharmacy.getByRole('button', { name: /Rappel demandé · Terminée/ }).click();
    await pharmacy.locator('#case-detail').waitFor();
    assert.match(await pharmacy.locator('#case-answers').innerText(), /Sam Exemple/);
    await page.locator('#message a').click();
    await page.locator('.request-followup').filter({ hasText: 'Terminée' }).click();
    await page.locator('#patient').click();
    await page.locator('#patient-details').waitFor();
    assert.match(await page.locator('#status-history').innerText(), /Rappel demandé[\s\S]*Terminée/);
    assert.equal(await page.locator('#qr-actions').isVisible(), false);
    if (width === 390) {
      const settings = pharmacy.getByRole('button', { name: 'Paramètres' });
      await settings.evaluate((node) => node.scrollIntoView());
      assert.equal(await settings.evaluate((node) => {
        const box = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
      }), true);
    }
    await pharmacy.getByRole('button', { name: 'Paramètres' }).click();
    await pharmacy.locator('#callbacks').uncheck();
    await pharmacy.locator('#save-settings').click();
    await pharmacy.getByText('Paramètres enregistrés.').waitFor();
    await pharmacy.locator('#signout').click();
    await authenticate(pharmacy, phone);
    if (width === 1440) {
      const english = await intake(page, 'Jamie Example', 'English request', false, 'en');
      await page.goto(english);
      await page.locator('#patient').click();
      await page.locator('#patient-details').waitFor();
      assert.match(await page.locator('#prepared-status').innerText(), /^Prepared · /);
      await page.locator('#saved-link').click();
      await page.getByRole('heading', { name: 'My requests' }).waitFor();
      assert.equal(await page.locator('#saved-title').innerText(), 'My requests');
      const translated = await page.evaluate(async () => {
        const { followupCopy, statusLabel } = await import('/consultation-followup-copy.js');
        const languages = ['fr', 'en', 'vi', 'es', 'el', 'it', 'zh-Hans', 'zh-Hant'];
        return languages.map((lang) => statusLabel(followupCopy(lang), 'callback-requested'));
      });
      assert.equal(new Set(translated).size, 8);
    }
    assert.deepEqual(errors, []);
    console.log('PASS Chromium ' + width + ' — intake QA, signup, sign-in, claim, callback, dashboard, follow-up and recovery');
    await Promise.all([patient.close(), staff.close(), recovered.close()]);
  }
} finally {
  await Promise.all([browser.close(), recoveryBrowser.close()]);
}
