import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { buildPages } from '../scripts/build-pages.mjs';
import { startVaultServer } from '../scripts/pharmacy-vault-server.mjs';
import { analyzeConsultation, assistConsultation } from '../clinical/shared/ai-clinical.mjs';

const require = createRequire(import.meta.url);
const jsQR = require(process.env.JSQR_MODULE || 'jsqr');
const { PNG } = require(process.env.PNGJS_MODULE || 'pngjs');

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vault-sync-browser-'));
const distDir = path.join(dir, 'dist');
const vaultDir = path.join(dir, 'vault');
buildPages({ outDir: distDir });
const srv = await startVaultServer({ dir: vaultDir, distDir, port: 0, host: '127.0.0.1' });

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  args: ['--no-sandbox'],
});

const pageErrors = [];
const consoleErrors = [];

async function openContext(viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  ctx.on('page', (page) => {
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const text = msg.text();
      if (/Failed to load resource.*404/.test(text)) return;
      consoleErrors.push(text);
    });
  });
  // Deterministic zero-PII AI: run the same local functions with no hosted-AI env.
  await ctx.route('**/api/ai/assist', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    const result = await assistConsultation(body, { env: {} });
    await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(result) });
  });
  await ctx.route('**/api/ai/analyze', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    const result = await analyzeConsultation(body, { env: {} });
    await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(result) });
  });
  return ctx;
}

async function fillStageZeroPatient(page, { firstName, lastName, phone, ramq, sex }) {
  await page.locator('#private-firstName').fill(firstName);
  await page.locator('#private-lastName').fill(lastName);
  await page.locator('#private-phone').fill(phone);
  await page.locator('#private-ramq').fill(ramq);
  await page.locator(`#private-sex button[data-value="${sex}"]`).click();
}

function decodePngQr(pngBuffer) {
  const parsed = PNG.sync.read(pngBuffer);
  const decoded = jsQR(new Uint8ClampedArray(parsed.data), parsed.width, parsed.height, {
    inversionAttempts: 'attemptBoth',
  });
  return decoded?.data ?? null;
}

try {
  const PASS = 'SecretVaultPass2026!';

  async function submitPatientOfflineForm(page, {
    url, firstName, lastName, phone, ramq, sex, reason, expectPin = true,
  }) {
    await page.goto(url);
    await page.locator('#view-form').waitFor({ state: 'visible' });
    await page.locator('#public-reason').fill(reason);
    await page.locator('#stage-next').click();
    await page.locator('#stage-next').click();
    await page.locator('#stage-next').click();
    await fillStageZeroPatient(page, { firstName, lastName, phone, ramq, sex });
    await page.locator('#stage-next').click();
    await page.locator('#storage-consent').check();
    await page.locator('#handoff-submit').click();
    await page.locator('#qr-result').waitFor({ state: 'visible' });
    if (expectPin) await page.locator('#handoff-pin-box').waitFor({ state: 'visible' });
  }

  // 1. Away-from-pharmacy /formulaire (before any pharmacy vault exists): opens directly into #view-form,
  // emits a URL QR (`#q=PSQ1:...`), aligns NIP box to QR canvas, supports edit + /demandes -> /remise#local=.
  const walkinCtx = await openContext({ width: 390, height: 844 });
  const walkin = await walkinCtx.newPage();
  await walkin.goto(`${srv.origin}/formulaire`);
  await walkin.locator('#view-form').waitFor({ state: 'visible' });
  assert.equal(await walkin.locator('#view-closed').isVisible(), false, '/formulaire opens directly into the form');
  const walkinOverflow = await walkin.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(walkinOverflow <= 0, `/formulaire overflows at 390px by ${walkinOverflow}px`);

  // Verify smart date auto-formatting (19850315 -> 1985-03-15) on /formulaire DOB before submitting.
  await walkin.locator('#public-reason').fill('Test date');
  await walkin.locator('#stage-next').click();
  await walkin.locator('#stage-next').click();
  await walkin.locator('#stage-next').click();
  await walkin.locator('#private-noRamq').check();
  await walkin.locator('#private-dateOfBirth').click();
  await walkin.locator('#private-dateOfBirth').pressSequentially('19850315');
  assert.equal(await walkin.locator('#private-dateOfBirth').inputValue(), '1985-03-15');
  await walkin.locator('#private-dateOfBirth').fill('');
  await walkin.locator('#private-noRamq').uncheck();

  await submitPatientOfflineForm(walkin, {
    url: `${srv.origin}/formulaire`,
    firstName: 'Nadia', lastName: 'HorsLigne', phone: '5145550188', ramq: 'HORN94061500', sex: 'female',
    reason: 'Toux sèche',
    expectPin: true,
  });

  const receiptText = await walkin.locator('#view-handoff').innerText();
  assert.doesNotMatch(receiptText, /fonctionne sans connexion Internet/);
  await walkin.locator('#handoff-download-qr').waitFor({ state: 'visible' });
  await walkin.locator('#handoff-copy').waitFor({ state: 'visible' });
  await walkin.locator('#receipt-edit').waitFor({ state: 'visible' });
  await walkin.locator('#receipt-requests').waitFor({ state: 'visible' });

  const qrBox = await walkin.locator('#handoff-qr').boundingBox();
  const pinBox = await walkin.locator('#handoff-pin-box').boundingBox();
  assert.ok(qrBox && pinBox, 'QR canvas and NIP box have bounding boxes');
  assert.ok(
    Math.abs((pinBox.x + pinBox.width / 2) - (qrBox.x + qrBox.width / 2)) <= 2 && pinBox.width <= qrBox.width + 2,
    `NIP box centered with QR canvas (qr=${JSON.stringify(qrBox)}, pin=${JSON.stringify(pinBox)})`,
  );

  const firstDecoded = decodePngQr(await walkin.locator('#handoff-qr').screenshot());
  assert.ok(firstDecoded && firstDecoded.startsWith(`${srv.origin}/remise#q=PSQ1:`),
    `expected URL QR starting with ${srv.origin}/remise#q=PSQ1:, got ${firstDecoded}`);

  // Edit answers in-memory and re-submit.
  await walkin.locator('#receipt-edit').click();
  await walkin.locator('#view-form').waitFor({ state: 'visible' });
  assert.equal(await walkin.locator('#public-reason').inputValue(), 'Toux sèche');
  await walkin.locator('#public-reason').fill('Toux persistante');
  for (let i = 0; i < 4; i += 1) await walkin.locator('#stage-next').click();
  await walkin.locator('#storage-consent').check();
  await walkin.locator('#handoff-submit').click();
  await walkin.locator('#qr-result').waitFor({ state: 'visible' });
  await walkin.locator('#handoff-pin-box').waitFor({ state: 'visible' });

  const pinCode1 = (await walkin.locator('#handoff-pin-code').innerText()).replace(/\s+/g, '');
  assert.match(pinCode1, /^\d{6}$/);
  const decodedUrl1 = decodePngQr(await walkin.locator('#handoff-qr').screenshot());
  assert.ok(decodedUrl1 && decodedUrl1.startsWith(`${srv.origin}/remise#q=PSQ1:`));

  // Verify /demandes -> /remise#local=<id> preserves receipt + NIP.
  await walkin.locator('#receipt-requests').click();
  await walkin.locator('.request-followup').waitFor({ state: 'visible' });
  assert.match(await walkin.locator('#requests').innerText(), /Toux persistante/);
  await walkin.locator('.request-followup').click();
  await walkin.locator('#local-receipt').waitFor({ state: 'visible' });
  assert.equal((await walkin.locator('#local-pin-code').innerText()).replace(/\s+/g, ''), pinCode1);
  const localDecoded = decodePngQr(await walkin.locator('#local-qr').screenshot());
  assert.equal(localDecoded, decodedUrl1);
  assert.equal(await walkin.locator('#local-email-box').isVisible(), true, '#local-email-box must be visible for PSQ1: URL QR receipts');

  // Second patient offline PIN-QR for existing-pharmacy login routing check below.
  await submitPatientOfflineForm(walkin, {
    url: `${srv.origin}/formulaire`,
    firstName: 'Marc', lastName: 'Deuxieme', phone: '5145550189', ramq: 'DEUM89021200', sex: 'male',
    reason: 'Douleur dorsale',
    expectPin: true,
  });
  const pinCode2 = (await walkin.locator('#handoff-pin-code').innerText()).replace(/\s+/g, '');
  assert.match(pinCode2, /^\d{6}$/);
  const decodedUrl2 = decodePngQr(await walkin.locator('#handoff-qr').screenshot());
  assert.ok(decodedUrl2 && decodedUrl2.startsWith(`${srv.origin}/remise#q=PSQ1:`));

  // Offline PIN-QRs for Quebec fr-CA USB barcode scanner tests below.
  await submitPatientOfflineForm(walkin, {
    url: `${srv.origin}/formulaire`,
    firstName: 'Luc', lastName: 'Troisieme', phone: '5145550171', ramq: 'TROL88041000', sex: 'male',
    reason: 'Brûlures d’estomac',
    expectPin: true,
  });
  const pinCode3 = (await walkin.locator('#handoff-pin-code').innerText()).replace(/\s+/g, '');
  const decodedUrl3 = decodePngQr(await walkin.locator('#handoff-qr').screenshot());
  assert.ok(decodedUrl3 && decodedUrl3.startsWith(`${srv.origin}/remise#q=PSQ1:`));

  await submitPatientOfflineForm(walkin, {
    url: `${srv.origin}/formulaire`,
    firstName: 'Anne', lastName: 'Quatrieme', phone: '5145550172', ramq: 'QUAA91072200', sex: 'female',
    reason: 'Mal de gorge',
    expectPin: true,
  });
  const pinCode4 = (await walkin.locator('#handoff-pin-code').innerText()).replace(/\s+/g, '');
  const decodedUrl4 = decodePngQr(await walkin.locator('#handoff-qr').screenshot());
  assert.ok(decodedUrl4 && decodedUrl4.startsWith(`${srv.origin}/remise#q=PSQ1:`));
  await walkinCtx.close();

  // 2. Brand-new pharmacy scans patient URL QR -> routed to /inscription -> recovery key -> auto-unlock /tableau -> Claim.
  const ws1Ctx = await openContext({ width: 1440, height: 900 });
  const ws1 = await ws1Ctx.newPage();
  await ws1.goto(decodedUrl1);
  await ws1.locator('#register-form').waitFor({ state: 'visible' });
  assert.match(ws1.url(), /\/inscription/);
  await ws1.locator('#register-trust-banner').waitFor({ state: 'visible' });
  assert.match(await ws1.locator('#register-trust-banner').innerText(), /Sécurité clinique|gratuit|open source/i);
  await ws1.locator('#register-pending').waitFor({ state: 'visible' });
  assert.equal(await ws1.locator('#register-closed').isVisible(), false);

  const regOverflow = await ws1.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(regOverflow <= 0, `/inscription overflows at 1440px by ${regOverflow}px`);

  await ws1.locator('#r-email').fill('pharma@test.example');
  await ws1.locator('#r-password').fill(PASS);
  await ws1.locator('#r-password-confirm').fill(PASS);
  await ws1.locator('#r-name').fill('Pharmacie Test Sync');
  await ws1.locator('#r-terms').check();
  await ws1.locator('#register-submit').click();

  await ws1.locator('#register-recovery-box').waitFor({ state: 'visible' });
  const recoveryKey = (await ws1.locator('#register-recovery-key').innerText()).trim();
  assert.match(recoveryKey, /^PS-[A-Z0-9-]+$/);
  assert.equal(await ws1.locator('#register-open-dashboard').isDisabled(), true);
  await ws1.locator('#register-recovery-ack').check();
  assert.equal(await ws1.locator('#register-open-dashboard').isDisabled(), false);
  await ws1.locator('#register-open-dashboard').click();

  await ws1.locator('#dashboard').waitFor({ state: 'visible' });
  await ws1.waitForFunction(() => document.getElementById('vault-sync-text')?.textContent === 'Synchronisé');
  await ws1.locator('#claim-dialog[open]').waitFor();
  await ws1.locator('#claim-panel').waitFor({ state: 'visible' });
  // A QR claim lands on Consultations, not Paramètres, with the claim panel inside the modal.
  assert.equal(await ws1.locator('#cases-panel').isVisible(), true);
  assert.equal(await ws1.locator('#settings-panel').isVisible(), false);
  assert.equal(await ws1.locator('#claim-dialog #claim-panel').isVisible(), true);
  assert.ok((await ws1.locator('#claim-ref').inputValue()).startsWith('PSQ1:'), 'claim-ref prefilled after signup');
  await ws1.locator('#claim-pin-field').waitFor({ state: 'visible' });
  assert.equal(await ws1.locator('#claim-terms').isChecked(), true, 'terms pre-accepted after /inscription');

  await ws1.locator('#claim-pin').fill(pinCode1);
  await ws1.locator('#claim-confirm').click();
  await ws1.locator('#case-detail').waitFor({ state: 'visible' });
  const case1Text = await ws1.locator('#case-answers').innerText();
  assert.match(case1Text, /Nadia HorsLigne/);
  assert.match(case1Text, /Toux persistante/);

  const ws1Overflow = await ws1.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(ws1Overflow <= 0, `/tableau overflows at 1440px by ${ws1Overflow}px`);

  // 3. Existing pharmacy: /professionnel.html dynamic access summary + QR scan -> /connexion -> /tableau -> Claim.
  const proCtx = await openContext({ width: 390, height: 844 });
  const pro = await proCtx.newPage();
  await pro.goto(`${srv.origin}/professionnel.html`);
  await pro.waitForFunction(() =>
    document.getElementById('pharmacy-access-summary')?.textContent === 'Connectez-vous ou inscrivez votre pharmacie.');
  const proOverflow = await pro.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(proOverflow <= 0, `/professionnel.html overflows at 390px by ${proOverflow}px`);
  await proCtx.close();

  const scanCtx = await openContext({ width: 1440, height: 900 });
  const scanPage = await scanCtx.newPage();
  await scanPage.goto(decodedUrl2);
  await scanPage.locator('#connexion-form').waitFor({ state: 'visible' });
  assert.match(scanPage.url(), /\/connexion/);
  await scanPage.locator('#connexion-pending').waitFor({ state: 'visible' });
  await scanPage.locator('#login-phone').fill('pharma@test.example');
  await scanPage.locator('#login-password').fill(PASS);
  await scanPage.locator('#login-submit').click();

  await scanPage.locator('#dashboard').waitFor({ state: 'visible' });
  await scanPage.locator('#claim-dialog[open]').waitFor();
  await scanPage.locator('#claim-panel').waitFor({ state: 'visible' });
  assert.equal(await scanPage.locator('#cases-panel').isVisible(), true);
  assert.equal(await scanPage.locator('#settings-panel').isVisible(), false);
  assert.equal(await scanPage.locator('#claim-dialog #claim-panel').isVisible(), true);
  assert.ok((await scanPage.locator('#claim-ref').inputValue()).startsWith('PSQ1:'));
  await scanPage.locator('#claim-pin').fill(pinCode2);
  await scanPage.locator('#claim-confirm').click();
  await scanPage.locator('#case-detail').waitFor({ state: 'visible' });
  assert.match(await scanPage.locator('#case-answers').innerText(), /Marc Deuxieme/);
  await scanCtx.close();

  // 4. Workstation 2 (separate browser context at 390px) unlocks via /connexion using email.
  const ws2Ctx = await openContext({ width: 390, height: 844 });
  const ws2 = await ws2Ctx.newPage();
  await ws2.goto(`${srv.origin}/connexion`);
  await ws2.locator('#connexion-form').waitFor({ state: 'visible' });
  await ws2.locator('#login-phone').fill('pharma@test.example');
  await ws2.locator('#login-password').fill(PASS);
  await ws2.locator('#login-submit').click();
  await ws2.locator('#dashboard').waitFor({ state: 'visible' });
  await ws2.waitForFunction(() => document.getElementById('vault-sync-text')?.textContent === 'Synchronisé');

  const ws2Overflow = await ws2.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(ws2Overflow <= 0, `/tableau overflows at 390px by ${ws2Overflow}px`);

  // 5. Workstation 1 creates an assisted case -> Workstation 2 shows it automatically without reload.
  await ws1.locator('button[data-panel="schedule"]').click();
  assert.equal(await ws1.locator('#qr-print-open').evaluate((el) => el.classList.contains('btn-qr-standout')), true);
  assert.equal(await ws1.locator('#assisted-open').evaluate((el) => el.classList.contains('btn-assisted-standout')), true);
  await ws1.locator('#assisted-open').click();
  await ws1.locator('#assisted-dialog[open]').waitFor();
  await ws1.locator('#assisted-no-ramq').check();
  await ws1.locator('#assisted-first-name').fill('Camille');
  await ws1.locator('#assisted-last-name').fill('Synchronisée');
  await ws1.locator('#assisted-phone').fill('5145550199');
  await ws1.locator('#assisted-sex').selectOption('female');
  await ws1.locator('#assisted-dob').fill('1992-06-14');
  await ws1.locator('#assisted-reason').fill('Douleur oreille');
  await ws1.locator('#assisted-consent').check();
  await ws1.locator('#assisted-submit').click();
  await ws1.locator('#case-detail').waitFor({ state: 'visible' });

  await ws2.locator('button[data-panel="cases"]').click();
  await ws2.waitForFunction(() => /Camille Synchronisée/.test(document.getElementById('case-list')?.textContent ?? ''));

  // 5b. Printable patient QR dialog on Schedule offers all 3 print formats with Vault waiting-room URL.
  await ws1.locator('button[data-panel="schedule"]').click();
  await ws1.locator('#qr-print-open').click();
  await ws1.locator('#patient-qr-dialog[open]').waitFor();
  await ws1.waitForFunction(() => {
    const c = document.getElementById('patient-qr-canvas');
    return Boolean(c && c.width > 0 && c.height > 0);
  });
  assert.match(await ws1.locator('#patient-qr-link').getAttribute('href'), /\/formulaire#mode=qr&patient=1/);
  await ws1.locator('#qr-format-group button[data-qr-format="label"]').click();
  assert.equal(await ws1.locator('#patient-qr-sheet').getAttribute('data-print-format'), 'label');
  await ws1.locator('#qr-format-group button[data-qr-format="receipt"]').click();
  assert.equal(await ws1.locator('#patient-qr-sheet').getAttribute('data-print-format'), 'receipt');
  await ws1.locator('#patient-qr-close').click();
  await ws1.locator('#patient-qr-dialog[open]').waitFor({ state: 'detached' });

  // 6. Waiting-room Poster QR (`PSV1:`, zero PIN): verify poster in Settings -> phone submit -> URL claim.
  await ws1.locator('button[data-panel="settings"]').click();
  await ws1.locator('#vault-kiosk-section').waitFor({ state: 'visible' });
  // The QR studio is a modal opened from Paramètres; stats stay inline on Paramètres.
  await ws1.locator('#settings-stats-section').waitFor({ state: 'visible' });
  assert.equal(await ws1.locator('#settings-qr-dialog #settings-qr-studio').isVisible(), false);
  await ws1.locator('#settings-qr-open').click();
  await ws1.locator('#settings-qr-dialog[open]').waitFor();
  assert.equal(await ws1.locator('#settings-qr-dialog #settings-qr-studio').isVisible(), true);
  await ws1.locator('#settings-qr-close').click();
  await ws1.locator('#settings-qr-dialog[open]').waitFor({ state: 'detached' });
  await ws1.locator('#poster-card').waitFor({ state: 'visible' });
  const posterCanvasSize = await ws1.locator('#poster-qr').evaluate((c) => ({ w: c.width, h: c.height }));
  assert.ok(posterCanvasSize.w > 0 && posterCanvasSize.h > 0, 'waiting-room poster QR rendered');
  const posterUrl = await ws1.locator('#poster-link').getAttribute('href');
  assert.match(posterUrl, /\/formulaire#mode=qr&patient=1/);

  const posterPatientCtx = await openContext({ width: 390, height: 844 });
  const posterPatient = await posterPatientCtx.newPage();
  await submitPatientOfflineForm(posterPatient, {
    url: posterUrl,
    firstName: 'Sophie', lastName: 'SalleAttente', phone: '5145550166', ramq: 'SALS95011500', sex: 'female',
    reason: 'Renouvellement',
    expectPin: false,
  });
  assert.equal(await posterPatient.evaluate(() => document.body.classList.contains('kiosk-mode')), false);
  assert.match(await posterPatient.locator('#kiosk-pharmacy-name').innerText(), /Pharmacie Test Sync/);
  assert.equal(await posterPatient.locator('#handoff-pin-box').isVisible(), false, 'waiting-room QR hides NIP box');
  const decodedVaultUrl = decodePngQr(await posterPatient.locator('#handoff-qr').screenshot());
  assert.ok(decodedVaultUrl && decodedVaultUrl.startsWith(`${srv.origin}/remise#v=PSV1:`),
    `expected waiting-room QR URL starting with ${srv.origin}/remise#v=PSV1:, got ${decodedVaultUrl}`);
  await posterPatientCtx.close();

  await ws1.locator('button[data-panel="cases"]').click();
  await ws1.locator('#cases-claim-open').click();
  await ws1.locator('#claim-dialog[open]').waitFor();
  assert.equal(await ws1.locator('#claim-dialog #claim-panel').isVisible(), true);
  await ws1.locator('#claim-ref').fill(decodedVaultUrl);
  assert.equal(await ws1.locator('#claim-pin-field').isVisible(), false, 'PSV1 URL hides NIP field');
  await ws1.locator('#claim-confirm').click();
  await ws1.locator('#claim-dialog[open]').waitFor({ state: 'detached' });
  await ws1.locator('#case-detail').waitFor({ state: 'visible' });
  await ws1.waitForFunction(() => /Sophie SalleAttente/.test(document.getElementById('case-answers')?.innerText ?? ''));
  assert.match(await ws1.locator('#case-answers').innerText(), /Sophie SalleAttente/);

  // 7. Enable iPad Kiosk LAN mode -> submit from iPad viewport (zero QR, scrubbed URL, auto-ingest).
  await ws1.locator('button[data-panel="settings"]').click();
  await ws1.locator('#vault-kiosk-section').waitFor({ state: 'visible' });
  await ws1.locator('#kiosk-enabled').check();
  await ws1.locator('#kiosk-transport').selectOption('lan');
  await ws1.locator('#kiosk-save').click();
  await ws1.locator('#kiosk-pairing-box').waitFor({ state: 'visible' });
  const qrCanvasSize = await ws1.locator('#kiosk-pairing-qr').evaluate((c) => ({ w: c.width, h: c.height }));
  assert.ok(qrCanvasSize.w > 0 && qrCanvasSize.h > 0, 'pairing QR rendered');
  const pairingUrl = await ws1.locator('#kiosk-pairing-link').getAttribute('href');
  assert.match(pairingUrl, /\?kiosk=1#mode=lan/);

  const ipadCtx = await openContext({ width: 768, height: 1024 });
  const ipad = await ipadCtx.newPage();
  await ipad.goto(pairingUrl);
  await ipad.locator('#view-form').waitFor({ state: 'visible' });
  await ipad.locator('#kiosk-header-bar').waitFor({ state: 'visible' });
  assert.match(await ipad.locator('#kiosk-pharmacy-name').innerText(), /Pharmacie Test Sync/);
  assert.equal(new URL(ipad.url()).hash, '', 'kiosk pairing token scrubbed from URL hash');

  const ipadOverflow = await ipad.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(ipadOverflow <= 0, `kiosk /formulaire overflows at 768px by ${ipadOverflow}px`);

  await ipad.locator('#public-reason').fill('Fièvre tablette');
  await ipad.locator('#stage-next').click();
  await ipad.locator('#stage-next').click();
  assert.equal(await ipad.locator('#private-intolerances-choice button[data-value="none"]').getAttribute('aria-pressed'), 'true');
  await ipad.locator('#stage-next').click();
  await fillStageZeroPatient(ipad, {
    firstName: 'Léo', lastName: 'Tablette', phone: '5145550177', ramq: 'TABL92051200', sex: 'male',
  });
  await ipad.locator('#stage-next').click();
  await ipad.locator('#storage-consent').check();
  await ipad.locator('#handoff-submit').click();

  await ipad.locator('#kiosk-sent-box').waitFor({ state: 'visible' });
  assert.equal(await ipad.locator('#qr-result').isVisible(), false, 'zero QR shown on direct LAN kiosk send');
  assert.match(await ipad.locator('#kiosk-reset-countdown').innerText(), /Nouveau formulaire prêt/);

  const leakedStorage = await ipad.evaluate(() => Object.entries(localStorage).map(([k, v]) => `${k}=${v}`).join('\n'));
  assert.doesNotMatch(leakedStorage, /Tablette|Léo|TABL92051200/, 'kiosk never writes patient data to localStorage');

  await ipad.locator('#kiosk-next-patient').click();
  await ipad.locator('#view-form').waitFor({ state: 'visible' });
  assert.equal(await ipad.locator('#public-reason').inputValue(), '');
  await ipadCtx.close();

  // Both workstations receive the iPad patient automatically via inbox + sync.
  await ws1.locator('button[data-panel="cases"]').click();
  await ws1.waitForFunction(() => /Léo Tablette/.test(document.getElementById('case-list')?.textContent ?? ''));
  await ws2.waitForFunction(() => /Léo Tablette/.test(document.getElementById('case-list')?.textContent ?? ''));

  // 7b. Verify clinical workflow overhaul (items 1-20) across desktop (ws1) and mobile 390px (ws2).
  assert.equal(await ws1.locator('select#case-urgency-filter').count(), 1);
  assert.equal(await ws1.locator('select#case-urgency-filter').inputValue(), 'all');
  await ws1.locator('#case-search').fill('Toux persistante');
  await ws1.waitForFunction(() => /Nadia HorsLigne/.test(document.getElementById('case-list')?.textContent ?? '')
    && !/Léo Tablette/.test(document.getElementById('case-list')?.textContent ?? ''));
  await ws1.locator('#case-search').fill('');
  await ws1.waitForFunction(() => /Léo Tablette/.test(document.getElementById('case-list')?.textContent ?? ''));

  await ws1.locator('#case-list .case-card-btn', { hasText: 'Léo Tablette' }).click();
  await ws1.locator('#case-detail').waitFor({ state: 'visible' });
  await ws1.waitForFunction(() => document.querySelector('.case-card-btn.is-active')?.textContent?.includes('Léo Tablette'));
  assert.equal(await ws1.evaluate(() => document.getElementById('cases-panel')?.classList.contains('has-open-case')), true);
  assert.match(await ws1.locator('#case-detail-title').innerText(), /Léo Tablette/);

  const detailHeadings = await ws1.locator('#case-detail').innerText();
  assert.doesNotMatch(detailHeadings, /Dossier de consultation|Collecte technicien|Évaluation du pharmacien|Conditions \/ problèmes actifs|Progression du dossier/);
  assert.match(detailHeadings, /Validation Technicien\(ne\) \/ ATP/);
  assert.match(detailHeadings, /Évaluation pharmacien/);
  assert.match(detailHeadings, /Calculs cliniques/);
  assert.match(detailHeadings, /Précision du pharmacien/);
  assert.equal((await ws1.locator('#progress-title').innerText()).trim(), 'Progression');

  // Phase 2 dossier: fixed 6-step rail, grouped Tech AI guidance, consolidated AI/intervention
  // panels, and removed documentation/closure/jump sections.
  assert.equal(await ws1.locator('#workflow-progress-list li').count(), 6);
  const railLabels = await ws1.evaluate(() => Array.from(document.querySelectorAll('#workflow-progress-list li'))
    .map((li) => li.querySelector('.workflow-step-label')?.childNodes?.[0]?.textContent?.trim() ?? ''));
  assert.deepEqual(railLabels, [
    'Formulaire patient', 'Vérification Tech / ATP', 'Évaluation pharmacien',
    'Intervention pharmacien', 'Suivi(s)', 'Terminée',
  ]);
  for (const absentId of ['section-documentation', 'section-closure', 'workflow-jump-ai',
    'tech-complements-none-missing', 'patient-link-select']) {
    assert.equal(await ws1.locator(`#${absentId}`).count(), 0, `#${absentId} must be absent`);
  }
  await ws1.locator('#tech-ai-guidance').waitFor({ state: 'visible' });
  await ws1.waitForFunction(() => document.querySelectorAll('#tech-ai-guidance .tech-ai-group').length > 0);
  assert.ok(await ws1.locator('#tech-ai-guidance .tech-ai-group').count() <= 2,
    'Tech AI guidance must stay grouped to <= 2 rows');
  await ws1.locator('#pharm-capture-dropzone').waitFor({ state: 'visible' });
  await ws1.locator('#pharmacist-reanalyze-btn').waitFor({ state: 'visible' });
  assert.equal((await ws1.locator('#ai-panel-title').innerText()).trim(), 'Suggestion IA (pharmacien)');
  await ws1.locator('#ai-decision-card').waitFor({ state: 'visible' });
  assert.doesNotMatch(await ws1.locator('#ai-clinical-panel').innerText(), /Sans PII|IA OpenCode Go/);
  assert.ok((await ws1.locator('#ai-disclaimer').innerText()).length < 240, 'AI disclaimer must stay short');
  assert.equal(await ws1.locator('#ai-explainer-details').evaluate((el) => el.open), false);
  await ws1.locator('#section-intervention').waitFor({ state: 'visible' });
  assert.equal((await ws1.locator('#intervention-ai-draft-btn').innerText()).trim(), 'Finaliser la note et résumé patient (IA)');
  for (const presentId of ['eval-assessment', 'intervention-patient-summary', 'copy-local-btn', 'copy-ai-btn', 'print-case-btn']) {
    assert.equal(await ws1.locator(`#${presentId}`).count(), 1, `#${presentId} must exist`);
  }

  // Identity alert stays inside #section-tech-intake; the binary Urgent toggle + elapsed timer
  // now sit in the case detail context actions (top right), not in the tech section.
  assert.equal(await ws1.locator('#section-tech-intake #identity-alert').isVisible(), true);
  assert.equal(await ws1.locator('#section-tech-intake #case-urgent-toggle').count(), 0);
  assert.equal(await ws1.locator('.case-detail-context-actions #case-urgent-toggle').isVisible(), true);
  assert.equal(await ws1.locator('.case-detail-context-actions #case-elapsed-timer').isVisible(), true);
  assert.equal(await ws1.locator('#case-elapsed-timer').getAttribute('data-stopped'), 'false');
  const timerBefore = await ws1.locator('#case-elapsed-timer').innerText();
  await ws1.waitForTimeout(1100);
  assert.notEqual(await ws1.locator('#case-elapsed-timer').innerText(), timerBefore, 'active case timer keeps running');
  const intolChipAlert = await ws1.locator('#case-answers .safety-chip', { hasText: 'Intolérances' }).getAttribute('data-alert');
  assert.equal(intolChipAlert, 'ok');

  // Urgency change in the context bar updates the badge.
  await ws1.locator('#case-urgent-toggle').click();
  assert.equal(await ws1.locator('#case-detail-urgency-badge').innerText(), 'Urgent');

  // Tech clinical complements are inline per theme (no global "nothing missing" shortcut) & collapsible biometrics.
  // The details start open only while checks are missing; open it for editing if it is already complete.
  if (!(await ws1.locator('#tech-complements-details').evaluate((el) => el.open))) {
    await ws1.locator('#tech-complements-summary').click();
  }
  assert.equal(await ws1.locator('#tech-complements-details').evaluate((el) => el.open), true);
  await ws1.locator('#tech-complements-grid [data-tech-comp-key="allergies"] button[data-val="no"]').click();
  await ws1.waitForFunction(() => /Vérifications enregistrées/.test(document.getElementById('tech-complements-status')?.textContent ?? ''));
  await ws1.locator('#tech-complements-grid [data-tech-comp-key="smoking"] button[data-val="yes"]').click();
  await ws1.waitForFunction(() => /Vérifications enregistrées/.test(document.getElementById('tech-complements-status')?.textContent ?? ''));

  // Biométrie starts collapsed by default, even when empty.
  assert.equal(await ws1.locator('#tech-biometrics-details').evaluate((el) => el.open), false);
  await ws1.locator('#tech-biometrics-summary').click();
  assert.equal(await ws1.locator('#tech-biometrics-details').evaluate((el) => el.open), true);
  await ws1.locator('#tech-weight').fill('110');
  await ws1.locator('#tech-weight').dispatchEvent('change');
  await ws1.locator('#tech-height').fill('175');
  await ws1.locator('#tech-height').dispatchEvent('change');

  // Signes vitaux minimized by default; open -> 1-click vital toggle: BP (TAs/TAd) <-> Glycemia, plus smart date formatting.
  assert.equal(await ws1.locator('#tech-vitals-details').evaluate((el) => el.open), false);
  await ws1.locator('#tech-vitals-summary').click();
  assert.equal(await ws1.locator('#tech-vitals-details').evaluate((el) => el.open), true);
  assert.equal(await ws1.locator('#vital-bp-fields').isVisible(), true);
  assert.equal(await ws1.locator('#vital-glycemia-field').isVisible(), false);
  assert.match(await ws1.locator('label[for="vital-sbp"]').innerText(), /TAs \(mmHg\)/);
  assert.match(await ws1.locator('label[for="vital-dbp"]').innerText(), /TAd \(mmHg\)/);
  await ws1.locator('#vital-kind-group button[data-vital-kind="glycemia"]').click();
  assert.equal(await ws1.locator('#vital-glycemia-field').isVisible(), true);
  assert.equal(await ws1.locator('#vital-bp-fields').isVisible(), false);
  await ws1.locator('#vital-kind-group button[data-vital-kind="blood-pressure"]').click();
  await ws1.locator('#vital-date').fill('');
  await ws1.locator('#vital-date').pressSequentially('20261201');
  assert.equal(await ws1.locator('#vital-date').inputValue(), '2026-12-01');
  await ws1.locator('#vital-sbp').fill('145');
  await ws1.locator('#vital-dbp').fill('90');
  await ws1.locator('#vital-add').click();
  await ws1.waitForFunction(() => /TA 145\/90 mmHg/.test(document.getElementById('vitals-list')?.textContent ?? ''));

  // Labs minimized by default; open on demand -> 5-col table, auto-save across panel switch, #lab-date propagation.
  assert.equal(await ws1.locator('#tech-labs-details').evaluate((el) => el.open), false);
  await ws1.locator('#tech-labs-summary').click();
  assert.equal(await ws1.locator('#tech-labs-details').evaluate((el) => el.open), true);
  const labHeaders = await ws1.locator('#lab-panel-body thead th').allTextContents();
  assert.deepEqual(labHeaders, ['Analyte', 'Valeur', 'Unité', 'Valeurs de référence', 'Date']);
  assert.equal(await ws1.locator('#lab-panel-body .lab-add').count(), 0);
  await ws1.locator('#lab-panel-body input[aria-label="Valeur Plaq"]').fill('220');
  await ws1.waitForFunction(() => document.getElementById('lab-save-status')?.dataset?.state === 'saved');

  await ws1.locator('#lab-panels button[data-panel="lipidique"]').click();
  await ws1.locator('#lab-panel-body input[aria-label="Valeur Chol"]').fill('6.2');
  await ws1.locator('#lab-panel-body input[aria-label="Valeur HDL"]').fill('1.1');
  await ws1.waitForFunction(() => document.getElementById('lab-save-status')?.dataset?.state === 'saved');

  await ws1.locator('#lab-panels button[data-panel="fsc"]').click();
  assert.equal(await ws1.locator('#lab-panel-body input[aria-label="Valeur Plaq"]').inputValue(), '220');
  assert.match(await ws1.locator('#lab-panels button[data-panel="fsc"]').innerText(), /\(1\)/);

  await ws1.locator('#lab-date').fill('');
  await ws1.locator('#lab-date').pressSequentially('20261125');
  assert.equal(await ws1.locator('#lab-date').inputValue(), '2026-11-25');
  assert.equal(await ws1.locator('#lab-panel-body input[aria-label="Date Plaq"]').inputValue(), '2026-11-25');
  await ws1.waitForFunction(() => /2026-11-25/.test(document.getElementById('labs-list')?.textContent ?? '')
    && document.getElementById('lab-save-status')?.dataset?.state === 'saved');

  // Automatic FRS without ack/smoker dropdowns + inline HTA checkbox (calcOnly: never completes pharmacist_eval) + (i) popovers + removed legacy panels.
  assert.equal(await ws1.locator('#eval-smoker').count(), 0);
  assert.equal(await ws1.locator('#eval-frs-ack').count(), 0);
  assert.equal(await ws1.locator('#eval-conditions').count(), 0);
  assert.equal(await ws1.locator('#eval-meds').count(), 0);
  assert.equal(await ws1.locator('#pl67-details').count(), 0);
  assert.equal(await ws1.locator('#dkg-preview-details').count(), 0);
  assert.ok((await ws1.locator('#calc-scores-grid .calc-info-btn').count()) >= 1);
  assert.ok((await ws1.locator('#calc-scores-grid .calc-info-popover').count()) >= 1);
  assert.equal(await ws1.locator('input[type="checkbox"]#eval-treated-hta').count(), 1);
  await ws1.waitForFunction(() => /\d/.test(
    Array.from(document.querySelectorAll('#calc-scores-grid .calc-kpi-card'))
      .find((c) => c.textContent?.includes('FRS 10 ans'))?.querySelector('.calc-kpi-value')?.textContent ?? '',
  ));
  const evalBeforeHta = await ws1.locator('#workflow-progress-list li:nth-child(3)').getAttribute('data-state');
  assert.notEqual(evalBeforeHta, 'done');
  const frsUnchecked = await ws1.locator('.calc-kpi-card', { hasText: 'FRS 10 ans' }).locator('.calc-kpi-value').innerText();
  await ws1.locator('#eval-treated-hta').check();
  await ws1.waitForTimeout(150);
  const frsChecked = await ws1.locator('.calc-kpi-card', { hasText: 'FRS 10 ans' }).locator('.calc-kpi-value').innerText();
  assert.notEqual(frsChecked, frsUnchecked);
  assert.notEqual(await ws1.locator('#workflow-progress-list li:nth-child(3)').getAttribute('data-state'), 'done');
  assert.match(await ws1.locator('#calc-scores-grid').innerText(), /Poids idéal \(Devine\)/i);
  assert.match(await ws1.locator('#calc-scores-grid').innerText(), /Cholestérol non-HDL/i);
  assert.match(await ws1.locator('#calc-scores-grid').innerText(), /\bPAM\b[\s\S]*mmHg/i);
  await ws1.locator('.calc-kpi-card', { hasText: 'PAM' }).locator('.calc-info-btn').hover();
  assert.equal(await ws1.locator('.calc-kpi-card', { hasText: 'PAM' }).locator('.calc-info-popover').isVisible(), true);

  // Tech "Ajouter des données": one AI ingest from the dropzone fills vitals and labs automatically.
  await ws1.waitForTimeout(900); // let the debounced lab save settle so ingest is not merged into a dirty draft
  await ws1.locator('#tech-capture-dropzone').waitFor({ state: 'visible' });
  await ws1.locator('#case-note-input').fill('TA 152/96 mmHg, pouls 88/min. Créatinine 84 µmol/L, HbA1c 7.1 %.');
  await ws1.locator('#save-case-note').click();
  await ws1.waitForFunction(() => /152\/96/.test(document.getElementById('vitals-list')?.textContent ?? ''));
  await ws1.waitForFunction(() => /Créatinine/.test(document.getElementById('labs-list')?.textContent ?? ''));
  await ws1.waitForFunction(() => /Données ajoutées/.test(document.getElementById('tech-ingest-status')?.textContent ?? ''));

  // Tech confirm + OPQ evaluation templates with non-destructive confirmation.
  await ws1.locator('#tech-initials').fill('AB');
  await ws1.locator('#tech-confirm-btn').click();
  await ws1.waitForFunction(() => /transmise au pharmacien/.test(document.getElementById('tech-message')?.textContent ?? ''));

  await ws1.locator('#eval-ai-generate-btn').click();
  await ws1.waitForFunction(() => /S — Subjectif/.test(document.getElementById('eval-assessment')?.value ?? ''));
  const generatedSoap = await ws1.locator('#eval-assessment').inputValue();
  for (const section of ['S — Subjectif :', 'O — Objectif :', 'A — Appréciation :', 'P — Plan :']) {
    assert.ok(generatedSoap.includes(section), `structured SOAP note must include ${section}`);
  }
  await ws1.locator('#eval-assessment').fill('');

  await ws1.locator('#eval-template-bar button[data-eval-template="soap"]').click();
  assert.match(await ws1.locator('#eval-assessment').inputValue(), /S — SUBJECTIF[\s\S]*O — OBJECTIF/);
  await ws1.locator('#eval-assessment').fill('Note clinique existante');
  await ws1.locator('#eval-template-bar button[data-eval-template="dap"]').click();
  await ws1.locator('#eval-template-confirm').waitFor({ state: 'visible' });
  await ws1.locator('#eval-tpl-append').click();
  assert.match(await ws1.locator('#eval-assessment').inputValue(), /^Note clinique existante[\s\S]*D — DONNÉES/);
  await ws1.locator('#intervention-save-btn').click();
  await ws1.waitForFunction(() => /Intervention et évaluation enregistrées/.test(document.getElementById('intervention-message')?.textContent ?? ''));

  // Follow-up AI autofill and completion confirmation from linked follow-up and "no follow-up".
  await ws1.locator('#followup-ai-suggest-btn').click();
  await ws1.waitForFunction(() => /Suivi recommandé|Suivi conditionnel/.test(document.getElementById('followup-ai-rationale')?.textContent ?? ''));
  await ws1.waitForFunction(() => (document.getElementById('case-fu-date')?.value ?? '').length === 10);
  assert.equal(await ws1.locator('#followup-ai-apply-btn').isVisible(), true);
  // Manual follow-up inputs live in a collapsed details block; open it before using the date.
  if (!(await ws1.locator('#case-fu-manual-details').evaluate((el) => el.open))) {
    await ws1.locator('#case-fu-manual-details summary').click();
  }
  assert.equal(await ws1.locator('#case-fu-manual-details').evaluate((el) => el.open), true);
  await ws1.locator('#case-fu-add').click();
  await ws1.locator('#complete-confirm-dialog[open]').waitFor();
  await ws1.locator('#complete-confirm-keep').click();
  await ws1.locator('#complete-confirm-dialog[open]').waitFor({ state: 'detached' });
  await ws1.locator('#no-followup-btn').click();
  await ws1.locator('#complete-confirm-dialog[open]').waitFor();
  await ws1.locator('#complete-confirm-keep').click();
  await ws1.locator('#complete-confirm-dialog[open]').waitFor({ state: 'detached' });

  // The right rail opens the patient history dialog; the dossier-link autocomplete replaces the legacy <select>.
  await ws1.locator('#rail-patient-link-btn').click();
  await ws1.locator('#patient-link-dialog[open]').waitFor();
  assert.equal(await ws1.locator('#patient-link-dialog').isVisible(), true);
  await ws1.locator('#patient-link-details summary').click();
  await ws1.locator('#patient-link-search').fill('Nadia');
  await ws1.waitForFunction(() => Boolean(document.getElementById('patient-link-results')?.querySelector?.('button[data-case-id]')));
  assert.ok((await ws1.locator('#patient-link-results button[data-case-id]').count()) >= 1);
  assert.equal(await ws1.locator('#patient-link-select').count(), 0);
  await ws1.locator('#patient-link-search').fill('');
  await ws1.locator('#patient-link-close').click();
  await ws1.locator('#patient-link-dialog[open]').waitFor({ state: 'detached' });
  assert.equal(await ws1.locator('#workflow-progress-panel #rail-toolbox-btn').count(), 1);
  assert.equal(await ws1.locator('#workflow-progress-panel #rail-scroll-top-btn').count(), 1);

  const detailOverflowDesktop = await ws1.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(detailOverflowDesktop <= 0, `/tableau open dossier overflows at 1440px by ${detailOverflowDesktop}px`);

  // #case-detail-close is retired: the identity header minimizes and restores the dossier.
  await ws1.locator('#case-detail-identity').click();
  assert.equal(await ws1.evaluate(() => document.getElementById('case-detail')?.classList.contains('is-minimized')), true);
  assert.equal(await ws1.locator('#case-detail .dossier-grid').isVisible(), false);
  await ws1.locator('#case-detail-identity').click();
  assert.equal(await ws1.evaluate(() => document.getElementById('case-detail')?.classList.contains('is-minimized')), false);

  // Patients top tab renders the indexed directory panel.
  await ws1.locator('button[data-panel="patients"]').click();
  await ws1.locator('#patients-panel').waitFor({ state: 'visible' });
  assert.match(await ws1.locator('#patients-count').innerText(), /patient/);
  assert.ok((await ws1.locator('#patients-list li').count()) >= 1);
  await ws1.locator('button[data-panel="cases"]').click();

  // Mobile (390px) open dossier layout check + zero overflow.
  await ws2.locator('#case-list .case-card-btn', { hasText: 'Léo Tablette' }).click();
  await ws2.locator('#case-detail').waitFor({ state: 'visible' });
  const detailOverflowMobile = await ws2.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(detailOverflowMobile <= 0, `/tableau open dossier overflows at 390px by ${detailOverflowMobile}px`);
  await ws2.locator('#case-detail-identity').click();
  assert.equal(await ws2.evaluate(() => document.getElementById('case-detail')?.classList.contains('is-minimized')), true);

  // 8. Encrypted backup `.psbackup.enc` export, extra mutation, then verify + restore across workstations.
  await ws1.locator('button[data-panel="settings"]').click();
  await ws1.locator('#vault-storage-section').waitFor({ state: 'visible' });
  await ws1.locator('#vault-export-passphrase').fill('BackupSecretPass2026!');
  const [download] = await Promise.all([
    ws1.waitForEvent('download'),
    ws1.locator('#vault-export-backup').click(),
  ]);
  const backupPath = path.join(dir, 'exported.psbackup.enc');
  await download.saveAs(backupPath);
  const backupJson = JSON.parse(await fs.readFile(backupPath, 'utf8'));
  assert.equal(backupJson.format, 'pharmasoins-vault-backup');
  assert.equal(backupJson.counts.cases, 5);

  await ws1.locator('button[data-panel="schedule"]').click();
  await ws1.locator('#assisted-open').click();
  await ws1.locator('#assisted-dialog[open]').waitFor();
  await ws1.locator('#assisted-no-ramq').check();
  await ws1.locator('#assisted-first-name').fill('Temporaire');
  await ws1.locator('#assisted-last-name').fill('Effacée');
  await ws1.locator('#assisted-phone').fill('5145550122');
  await ws1.locator('#assisted-sex').selectOption('female');
  await ws1.locator('#assisted-dob').fill('1990-02-02');
  await ws1.locator('#assisted-reason').fill('Test restauration');
  await ws1.locator('#assisted-consent').check();
  await ws1.locator('#assisted-submit').click();
  await ws1.locator('#case-detail').waitFor({ state: 'visible' });
  await ws2.waitForFunction(() => /Temporaire Effacée/.test(document.getElementById('case-list')?.textContent ?? ''));

  // Completing a consultation stops the elapsed timer (data-stopped="true") and freezes its display.
  await ws1.locator('#no-followup-btn').click();
  await ws1.locator('#complete-confirm-dialog[open]').waitFor();
  await ws1.locator('#complete-confirm-ok').click();
  await ws1.locator('#complete-confirm-dialog[open]').waitFor({ state: 'detached' });
  await ws1.waitForFunction(() => document.getElementById('case-elapsed-timer')?.dataset?.stopped === 'true');
  const stoppedTimer = await ws1.locator('#case-elapsed-timer').innerText();
  await ws1.waitForTimeout(1100);
  assert.equal(await ws1.locator('#case-elapsed-timer').innerText(), stoppedTimer, 'completed case timer stays frozen');

  await ws1.locator('button[data-panel="settings"]').click();
  await ws1.locator('#vault-restore-file').setInputFiles(backupPath);
  await ws1.locator('#vault-restore-passphrase').fill('BackupSecretPass2026!');
  await ws1.locator('#vault-restore-preview').click();
  await ws1.locator('#vault-restore-confirm').waitFor({ state: 'visible' });
  assert.match(await ws1.locator('#vault-restore-summary').innerText(), /5 consultation/);
  await ws1.locator('#vault-restore-confirm').click();
  await ws1.waitForFunction(() => /Restauration terminée/.test(document.getElementById('vault-settings-message')?.textContent ?? ''));

  await ws1.locator('button[data-panel="cases"]').click();
  await ws1.waitForFunction(() => !/Temporaire Effacée/.test(document.getElementById('case-list')?.textContent ?? ''));
  const ws1List = await ws1.locator('#case-list').innerText();
  assert.match(ws1List, /Camille Synchronisée/);
  assert.match(ws1List, /Léo Tablette/);
  assert.match(ws1List, /Nadia HorsLigne/);
  assert.match(ws1List, /Marc Deuxieme/);
  assert.match(ws1List, /Sophie SalleAttente/);

  await ws2.waitForFunction(() => !/Temporaire Effacée/.test(document.getElementById('case-list')?.textContent ?? ''));

  // 9. Quick v2 `.psbackup.enc` export (no separate passphrase), merge restore + pre-restore checkpoint, and gate recovery.
  await ws1.locator('button[data-panel="settings"]').click();
  await ws1.locator('#vault-quick-export').waitFor({ state: 'visible' });
  const [quickDownload] = await Promise.all([
    ws1.waitForEvent('download'),
    ws1.locator('#vault-quick-export').click(),
  ]);
  const quickBackupPath = path.join(dir, 'quick-v2.psbackup.enc');
  await quickDownload.saveAs(quickBackupPath);
  const quickJson = JSON.parse(await fs.readFile(quickBackupPath, 'utf8'));
  assert.equal(quickJson.format, 'pharmasoins-vault-backup');
  assert.equal(quickJson.version, 2);
  assert.equal(quickJson.authMode, 'vault-key');
  assert.equal(quickJson.counts.cases, 5);

  await ws1.locator('button[data-panel="schedule"]').click();
  await ws1.locator('#assisted-open').click();
  await ws1.locator('#assisted-dialog[open]').waitFor();
  await ws1.locator('#assisted-no-ramq').check();
  await ws1.locator('#assisted-first-name').fill('Fusion');
  await ws1.locator('#assisted-last-name').fill('Garde');
  await ws1.locator('#assisted-phone').fill('5145550133');
  await ws1.locator('#assisted-sex').selectOption('female');
  await ws1.locator('#assisted-dob').fill('1991-03-03');
  await ws1.locator('#assisted-reason').fill('Test fusion sauvegarde');
  await ws1.locator('#assisted-consent').check();
  await ws1.locator('#assisted-submit').click();
  await ws1.locator('#case-detail').waitFor({ state: 'visible' });

  await ws1.locator('button[data-panel="settings"]').click();
  await ws1.locator('#vault-restore-mode').selectOption('merge');
  await ws1.locator('#vault-restore-file').setInputFiles(quickBackupPath);
  await ws1.locator('#vault-restore-passphrase').fill('');
  await ws1.locator('#vault-restore-preview').click();
  await ws1.locator('#vault-restore-confirm').waitFor({ state: 'visible' });
  assert.match(await ws1.locator('#vault-restore-summary').innerText(), /Format coffre v2.*5 consultation/);
  await ws1.locator('#vault-restore-confirm').click();
  await ws1.waitForFunction(() => /Restauration terminée/.test(document.getElementById('vault-settings-message')?.textContent ?? ''));
  await ws1.locator('#vault-checkpoints-wrap').waitFor({ state: 'visible' });
  assert.match(await ws1.locator('#vault-checkpoints-list').innerText(), /Avant restauration/);

  await ws1.locator('button[data-panel="cases"]').click();
  const mergedList = await ws1.locator('#case-list').innerText();
  assert.match(mergedList, /Camille Synchronisée/);
  assert.match(mergedList, /Fusion Garde/);

  const ws3Ctx = await openContext({ width: 1280, height: 860 });
  const ws3 = await ws3Ctx.newPage();
  await ws3.goto(`${srv.origin}/tableau`);
  await ws3.locator('#vault-gate-restore-open').waitFor({ state: 'visible' });
  await ws3.locator('#vault-gate-restore-open').click();
  await ws3.locator('#vault-gate-restore-panel').waitFor({ state: 'visible' });
  await ws3.locator('#vault-gate-restore-file').setInputFiles(quickBackupPath);
  await ws3.locator('#vault-gate-restore-secret').fill(PASS);
  await ws3.locator('#vault-gate-restore-target').selectOption('browser');
  await ws3.locator('#vault-gate-restore-preview').click();
  await ws3.locator('#vault-gate-restore-confirm').waitFor({ state: 'visible' });
  assert.match(await ws3.locator('#vault-gate-restore-summary').innerText(), /5 consultation/);
  await ws3.locator('#vault-gate-restore-confirm').click();
  await ws3.locator('#dashboard').waitFor({ state: 'visible' });
  await ws3.locator('button[data-panel="cases"]').click();
  const recoveredList = await ws3.locator('#case-list').innerText();
  assert.match(recoveredList, /Camille Synchronisée/);
  assert.match(recoveredList, /Sophie SalleAttente/);
  await ws3Ctx.close();

  // DS9208 USB barcode-wedge recovery for Quebec fr-CA mangled URLs (`https:ÉÉ...Éremise/q=PSQ1:...`).
  const mangleFrCa = (url) => url.replace('://', ':ÉÉ').replace('/remise#', 'Éremise/');
  await ws1.locator('button[data-panel="cases"]').click();
  await ws1.locator('#cases-claim-open').click();
  await ws1.locator('#claim-dialog[open]').waitFor();
  await ws1.locator('#claim-ref').fill(mangleFrCa(decodedUrl3));
  await ws1.locator('#claim-ref').press('Enter');
  assert.ok((await ws1.locator('#claim-ref').inputValue()).startsWith('PSQ1:'), 'Enter normalizes fr-CA mangled QR into PSQ1:');
  await ws1.locator('#claim-pin-field').waitFor({ state: 'visible' });
  assert.equal(await ws1.evaluate(() => document.activeElement?.id), 'claim-pin');
  await ws1.locator('#claim-pin').fill(pinCode3);
  await ws1.locator('#claim-pin').press('Enter');
  await ws1.locator('#claim-dialog[open]').waitFor({ state: 'detached' });
  await ws1.locator('#case-detail').waitFor({ state: 'visible' });
  await ws1.waitForFunction(() => /Luc Troisieme/.test(document.getElementById('case-answers')?.innerText ?? ''));

  // Global USB barcode-wedge capture on /tableau while #claim-dialog is closed and no input is focused.
  await ws1.evaluate(() => document.activeElement?.blur?.());
  await ws1.keyboard.type(mangleFrCa(decodedUrl4), { delay: 0 });
  await ws1.keyboard.press('Enter');
  await ws1.locator('#claim-dialog[open]').waitFor();
  assert.ok((await ws1.locator('#claim-ref').inputValue()).startsWith('PSQ1:'), 'Global wedge opens claim modal with extracted PSQ1:');
  await ws1.locator('#claim-pin-field').waitFor({ state: 'visible' });
  assert.equal(await ws1.evaluate(() => document.activeElement?.id), 'claim-pin');
  await ws1.locator('#claim-pin').fill(pinCode4);
  await ws1.locator('#claim-pin').press('Enter');
  await ws1.locator('#claim-dialog[open]').waitFor({ state: 'detached' });
  await ws1.waitForFunction(() => /Anne Quatrieme/.test(document.getElementById('case-answers')?.innerText ?? ''));

  await ws1Ctx.close();
  await ws2Ctx.close();
  assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join(' | ')}`);
  assert.deepEqual(consoleErrors, [], `unexpected console errors: ${consoleErrors.join(' | ')}`);
  console.log('PASS vault-sync-browser: direct /formulaire, URL QR scan -> /inscription & /connexion -> /tableau, poster PSV1:, LAN kiosk, multi-tab sync & backup');
} finally {
  await browser.close();
  await srv.close();
  await fs.rm(dir, { recursive: true, force: true });
}
