import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { buildPages } from '../scripts/build-pages.mjs';
import { startVaultServer } from '../scripts/pharmacy-vault-server.mjs';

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
  return ctx;
}

async function fillStageZeroPatient(page, { firstName, lastName, phone, ramq, sex }) {
  await page.locator('#private-firstName').fill(firstName);
  await page.locator('#private-lastName').fill(lastName);
  await page.locator('#private-phone').fill(phone);
  await page.locator('#private-ramq').fill(ramq);
  await page.locator('#private-sex').selectOption(sex);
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

  // 1. Workstation 1 creates the encrypted Pharmacy Vault and inspects recovery key.
  const ws1Ctx = await openContext({ width: 1440, height: 900 });
  const ws1 = await ws1Ctx.newPage();
  await ws1.goto(`${srv.origin}/tableau`);
  await ws1.locator('#vault-create-form').waitFor({ state: 'visible' });

  const ws1Overflow = await ws1.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(ws1Overflow <= 0, `/tableau create overflows at 1440px by ${ws1Overflow}px`);

  await ws1.locator('#vault-create-name').fill('Pharmacie Test Sync');
  await ws1.locator('#vault-create-phone').fill('5145550100');
  await ws1.locator('#vault-create-address').fill('100 Rue Test, Montréal');
  await ws1.locator('#vault-create-passphrase').fill(PASS);
  await ws1.locator('#vault-create-confirm').fill(PASS);
  await ws1.locator('#vault-create-submit').click();

  await ws1.locator('#vault-recovery-panel').waitFor({ state: 'visible' });
  const recoveryKey = (await ws1.locator('#vault-recovery-key').innerText()).trim();
  assert.match(recoveryKey, /^PS-[A-Z0-9-]+$/);
  await ws1.locator('#vault-recovery-ack').check();
  await ws1.locator('#vault-recovery-continue').click();

  await ws1.locator('#dashboard').waitFor({ state: 'visible' });
  await ws1.waitForFunction(() => document.getElementById('vault-sync-text')?.textContent === 'Synchronisé');

  // 2. Workstation 2 (separate browser context at 390px) unlocks the same vault.
  const ws2Ctx = await openContext({ width: 390, height: 844 });
  const ws2 = await ws2Ctx.newPage();
  await ws2.goto(`${srv.origin}/tableau`);
  await ws2.locator('#vault-unlock-form').waitFor({ state: 'visible' });
  assert.match(await ws2.locator('#vault-unlock-pharmacy').innerText(), /Pharmacie Test Sync/);
  await ws2.locator('#vault-unlock-secret').fill(PASS);
  await ws2.locator('#vault-unlock-submit').click();
  await ws2.locator('#dashboard').waitFor({ state: 'visible' });
  await ws2.waitForFunction(() => document.getElementById('vault-sync-text')?.textContent === 'Synchronisé');

  const ws2Overflow = await ws2.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(ws2Overflow <= 0, `/tableau overflows at 390px by ${ws2Overflow}px`);

  // 3. Workstation 1 creates a counter case -> Workstation 2 shows it automatically without reload.
  await ws1.locator('#counter-open').click();
  await ws1.locator('#consultation-dialog[open]').waitFor();
  await ws1.locator('#create-first-name').fill('Camille');
  await ws1.locator('#create-last-name').fill('Synchronisée');
  await ws1.locator('#create-phone').fill('5145550199');
  await ws1.locator('#create-reason').fill('Douleur oreille');
  await ws1.locator('#create-submit').click();
  await ws1.locator('#case-detail').waitFor({ state: 'visible' });

  await ws2.locator('button[data-panel="cases"]').click();
  await ws2.waitForFunction(() => /Camille Synchronisée/.test(document.getElementById('case-list')?.textContent ?? ''));

  // 4. Enable iPad Kiosk LAN mode -> submit from iPad viewport (zero QR, scrubbed URL, auto-ingest).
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

  await fillStageZeroPatient(ipad, {
    firstName: 'Léo', lastName: 'Tablette', phone: '5145550177', ramq: 'TABL92051200', sex: 'male',
  });
  await ipad.locator('#stage-next').click();
  await ipad.locator('#public-reason').fill('Fièvre tablette');
  for (let i = 1; i < 4; i += 1) await ipad.locator('#stage-next').click();
  await ipad.locator('#storage-consent').check();
  await ipad.locator('#handoff-submit').click();

  await ipad.locator('#kiosk-sent-box').waitFor({ state: 'visible' });
  assert.equal(await ipad.locator('#qr-result').isVisible(), false, 'zero QR shown on direct LAN kiosk send');
  assert.match(await ipad.locator('#kiosk-reset-countdown').innerText(), /Nouveau formulaire prêt/);

  const leakedStorage = await ipad.evaluate(() => Object.entries(localStorage).map(([k, v]) => `${k}=${v}`).join('\n'));
  assert.doesNotMatch(leakedStorage, /Tablette|Léo|TABL92051200/, 'kiosk never writes patient data to localStorage');

  await ipad.locator('#kiosk-next-patient').click();
  await ipad.locator('#view-form').waitFor({ state: 'visible' });
  assert.equal(await ipad.locator('#private-firstName').inputValue(), '');
  await ipadCtx.close();

  // Both workstations receive the iPad patient automatically via inbox + sync.
  await ws1.locator('button[data-panel="cases"]').click();
  await ws1.waitForFunction(() => /Léo Tablette/.test(document.getElementById('case-list')?.textContent ?? ''));
  await ws2.waitForFunction(() => /Léo Tablette/.test(document.getElementById('case-list')?.textContent ?? ''));

  // 5. Walk-in offline PIN QR (`PSQ1:`): verify closed gate button + `?mode=qr` + canvas decode + claim in /tableau.
  const walkinCtx = await openContext({ width: 390, height: 844 });
  const walkin = await walkinCtx.newPage();
  await walkin.goto(`${srv.origin}/formulaire`);
  await walkin.locator('#view-closed').waitFor({ state: 'visible' });
  await walkin.locator('#offline-qr-open').click();
  await walkin.locator('#view-form').waitFor({ state: 'visible' });

  await walkin.goto(`${srv.origin}/formulaire?mode=qr`);
  await walkin.locator('#view-form').waitFor({ state: 'visible' });
  await fillStageZeroPatient(walkin, {
    firstName: 'Nadia', lastName: 'HorsLigne', phone: '5145550188', ramq: 'HORN94061500', sex: 'female',
  });
  await walkin.locator('#stage-next').click();
  await walkin.locator('#public-reason').fill('Toux sèche');
  for (let i = 1; i < 4; i += 1) await walkin.locator('#stage-next').click();
  await walkin.locator('#storage-consent').check();
  await walkin.locator('#handoff-submit').click();

  await walkin.locator('#qr-result').waitFor({ state: 'visible' });
  await walkin.locator('#handoff-pin-box').waitFor({ state: 'visible' });
  const pinCode = (await walkin.locator('#handoff-pin-code').innerText()).replace(/\s+/g, '');
  assert.match(pinCode, /^\d{6}$/);
  const qrPng = await walkin.locator('#handoff-qr').screenshot();
  const decodedPinQr = decodePngQr(qrPng);
  assert.ok(decodedPinQr && decodedPinQr.startsWith('PSQ1:'), 'real canvas QR decodes as PSQ1 payload');
  await walkinCtx.close();

  await ws1.locator('button[data-panel="claim"]').click();
  await ws1.locator('#claim-ref').fill(decodedPinQr);
  await ws1.locator('#claim-pin-field').waitFor({ state: 'visible' });
  await ws1.locator('#claim-pin').fill(pinCode);
  await ws1.locator('#claim-terms').check();
  await ws1.locator('#claim-confirm').click();
  await ws1.locator('#case-detail').waitFor({ state: 'visible' });
  assert.match(await ws1.locator('#case-answers').innerText(), /Nadia HorsLigne/);

  // 6. Encrypted backup `.psbackup.enc` export, extra mutation, then verify + restore across workstations.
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
  assert.equal(backupJson.counts.cases, 3);

  await ws1.locator('button[data-panel="schedule"]').click();
  await ws1.locator('#counter-open').click();
  await ws1.locator('#consultation-dialog[open]').waitFor();
  await ws1.locator('#create-first-name').fill('Temporaire');
  await ws1.locator('#create-last-name').fill('Effacée');
  await ws1.locator('#create-phone').fill('5145550122');
  await ws1.locator('#create-submit').click();
  await ws1.locator('#case-detail').waitFor({ state: 'visible' });
  await ws2.waitForFunction(() => /Temporaire Effacée/.test(document.getElementById('case-list')?.textContent ?? ''));

  await ws1.locator('button[data-panel="settings"]').click();
  await ws1.locator('#vault-restore-file').setInputFiles(backupPath);
  await ws1.locator('#vault-restore-passphrase').fill('BackupSecretPass2026!');
  await ws1.locator('#vault-restore-preview').click();
  await ws1.locator('#vault-restore-confirm').waitFor({ state: 'visible' });
  assert.match(await ws1.locator('#vault-restore-summary').innerText(), /3 consultation/);
  await ws1.locator('#vault-restore-confirm').click();
  await ws1.waitForFunction(() => /Restauration terminée/.test(document.getElementById('vault-settings-message')?.textContent ?? ''));

  await ws1.locator('button[data-panel="cases"]').click();
  await ws1.waitForFunction(() => !/Temporaire Effacée/.test(document.getElementById('case-list')?.textContent ?? ''));
  const ws1List = await ws1.locator('#case-list').innerText();
  assert.match(ws1List, /Camille Synchronisée/);
  assert.match(ws1List, /Léo Tablette/);
  assert.match(ws1List, /Nadia HorsLigne/);

  await ws2.waitForFunction(() => !/Temporaire Effacée/.test(document.getElementById('case-list')?.textContent ?? ''));

  await ws1Ctx.close();
  await ws2Ctx.close();
  assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join(' | ')}`);
  assert.deepEqual(consoleErrors, [], `unexpected console errors: ${consoleErrors.join(' | ')}`);
  console.log('PASS vault-sync-browser: multi-workstation LAN sync, iPad kiosk, offline PIN QR decode/claim, and encrypted backup/restore');
} finally {
  await browser.close();
  await srv.close();
  await fs.rm(dir, { recursive: true, force: true });
}
