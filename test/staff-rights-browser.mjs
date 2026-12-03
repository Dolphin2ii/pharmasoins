// Browser check for the C3/C4 staff surfaces: settings sections, MFA enrollment and the dedicated
// disable form, the dossier rights rail, and horizontal overflow at desktop and phone widths.
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { ConsultationStore } from '../clinical/consultation/store.mjs';
import { createConsultationService, hashPassword } from '../clinical/consultation/service.mjs';
import { createConsultationApp } from '../clinical/consultation/http.mjs';
import { createStaffAuth, totpCode } from '../clinical/consultation/staff-auth.mjs';
import { auditRenderedContrast } from './theme-contrast.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-review-'));
const shotDir = process.env.SHOT_DIR || dir;
fs.mkdirSync(shotDir, { recursive: true });
const store = new ConsultationStore(path.join(dir, 'db.sqlite'));
store.ensurePharmacy('pharmacie-ui', 'Pharmacie UI');
const passwordHash = hashPassword('synthetic-ui-pass-1');
// One account per viewport: the first iteration enrolls a factor, which must not affect the second.
const USERS = { 1440: 'owner-desktop', 390: 'owner-mobile' };
for (const username of Object.values(USERS)) {
  store.setStaffPassword({ pharmacyId: 'pharmacie-ui', username, role: 'pharmacist', passwordHash, at: new Date().toISOString() });
}
store.setStaffPassword({ pharmacyId: 'pharmacie-ui', username: 'tech-ui', role: 'technician', passwordHash, at: new Date().toISOString() });
store.setStaffPassword({ pharmacyId: 'pharmacie-ui', username: 'pharm-ui', role: 'pharmacist', passwordHash, at: new Date().toISOString() });
store.setStaffPassword({ pharmacyId: 'pharmacie-ui', username: 'pharm-ui-2', role: 'pharmacist', passwordHash, at: new Date().toISOString() });
const staffAuth = createStaffAuth({ store, accounts: {} });
const freePort = await new Promise((resolve) => {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});
const origin = `http://127.0.0.1:${freePort}`;
const app = express();
app.use('/consultation', createConsultationApp({
  staffLimit: 5000, loginLimit: 200, // this long multi-session scenario shares one client IP; rate limiting is covered elsewhere
  store, service: createConsultationService({ store }),
  staffAccounts: Object.fromEntries([...Object.values(USERS).map((username) => [
    username, { pharmacyId: 'pharmacie-ui', hash: passwordHash, role: 'pharmacist' },
  ]), ['tech-ui', { pharmacyId: 'pharmacie-ui', hash: passwordHash, role: 'technician' }],
  ['pharm-ui', { pharmacyId: 'pharmacie-ui', hash: passwordHash, role: 'pharmacist' }],
  ['pharm-ui-2', { pharmacyId: 'pharmacie-ui', hash: passwordHash, role: 'pharmacist' }]]), staffAuth,
  sessionKey: randomBytes(32), origin, secureCookies: false,
}));
const server = app.listen(freePort, '127.0.0.1');
await once(server, 'listening');
const base = origin;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || chromium.executablePath() });
let checks = 0;
let failed = 0;
const ok = (condition, label) => { checks += 1; if (!condition) { failed += 1; console.log(`FAIL ${label}`); } };
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${base}/consultation/equipe`, { waitUntil: 'domcontentloaded' });
    await page.fill('#username', USERS[width]);
    await page.fill('#password', 'synthetic-ui-pass-1');
    await page.click('#login-submit');
    await page.waitForSelector('#workspace:not(.hidden)', { timeout: 15000 });

    // A case to open in the dossier rail (CSRF comes from the authenticated session endpoint).
    const session = await (await page.request.get(`${base}/consultation/api/staff/session`)).json();
    const created = await (await page.request.post(`${base}/consultation/api/staff/cases`, {
      headers: { origin, 'x-consultation-csrf': session.csrf },
      data: { locale: 'fr' },
    })).json();
    ok(created.ok === true, `case created at ${width}`);
    // Make it a submitted case so the queue (and therefore the dossier rail) lists it.
    store.setConsultationStatus(created.consultation.id, 'submitted', new Date().toISOString());

    await page.click('#settings-open');
    await page.waitForSelector('#settings-dialog[open]', { timeout: 10000 });
    ok(await page.isVisible('#settings-mfa'), `mfa section at ${width}`);
    ok(await page.isVisible('#settings-clinical-audit'), `audit section at ${width}`);
    ok(await page.isVisible('#retention-section'), `retention section at ${width}`);
    ok(await page.isHidden('#mfa-disable-form'), `disable form hidden while no factor at ${width}`);

    await page.click('#mfa-setup');
    await page.waitForSelector('#mfa-enroll:not(.hidden)', { timeout: 10000 });
    ok(await page.isVisible('#mfa-qr'), `QR rendered at ${width}`);
    ok((await page.$$eval('#mfa-backup-list li', (nodes) => nodes.length)) === 8, `eight backup codes at ${width}`);
    const secret = (await page.textContent('#mfa-secret-value')).trim();
    await page.fill('#mfa-code', totpCode(secret));
    await page.click('#mfa-enable');
    await page.waitForSelector('#mfa-disable-form:not(.hidden)', { timeout: 10000 });
    ok(await page.isVisible('#mfa-disable-password'), `dedicated disable password at ${width}`);
    ok(await page.isVisible('#mfa-disable-code'), `dedicated disable code at ${width}`);
    const settingsScroll = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
    ok(settingsScroll.doc <= settingsScroll.win + 1, `settings overflow at ${width} (${settingsScroll.doc}/${settingsScroll.win})`);
    await page.screenshot({ path: path.join(shotDir, `settings-review-${width}.png`) });
    await page.click('#settings-close');

    // Dossier rail: the waiting-list row opens the case, and the rights card must fit.
    await page.click('#waiting-open');
    await page.waitForSelector('#queue-list li button', { timeout: 20000 });
    await page.locator('#queue-list li').first().locator('button').last().click();
    await page.waitForSelector('#dossier-view:not(.hidden)', { timeout: 20000 });
    await page.waitForSelector('#rights-section:not(.hidden)', { timeout: 20000 });
    ok(await page.isVisible('#rights-section'), `rights rail at ${width}`);
    ok(await page.isVisible('#worksheet-panel'), `worksheet panel at ${width}`);
    ok((await page.locator('#ws-dimensions .ws-dimension').count()) === 4, `four worksheet dimensions at ${width}`);
    ok(!(await page.isDisabled('#ws-save')), `pharmacist can save the worksheet at ${width}`);
    ok(await page.isVisible('#patient-export'), `export control at ${width}`);
    const dossierScroll = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
    ok(dossierScroll.doc <= dossierScroll.win + 1, `dossier overflow at ${width} (${dossierScroll.doc}/${dossierScroll.win})`);
    await page.screenshot({ path: path.join(shotDir, `dossier-review-${width}.png`) });

    // Theme matrix: the same dossier must meet rendered contrast in dark, not only in light.
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await page.waitForTimeout(100);
    const darkAudit = await auditRenderedContrast(page);
    ok(darkAudit.failures.length === 0,
      `dossier dark contrast at ${width} ${JSON.stringify(darkAudit.failures.slice(0, 3))}`);
    ok(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', `dark theme applied at ${width}`);
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await page.close();
  }

  // Technician sees the worksheet but cannot save or confirm it; clarification remains available.
  const techPage = await browser.newPage({ viewport: { width: 390, height: 900 } });
  await techPage.goto(`${base}/consultation/equipe`, { waitUntil: 'domcontentloaded' });
  await techPage.fill('#username', 'tech-ui');
  await techPage.fill('#password', 'synthetic-ui-pass-1');
  await techPage.click('#login-submit');
  await techPage.waitForSelector('#workspace:not(.hidden)', { timeout: 15000 });
  await techPage.click('#waiting-open');
  await techPage.waitForSelector('#queue-list li button', { timeout: 20000 });
  await techPage.locator('#queue-list li').first().locator('button').last().click();
  await techPage.waitForSelector('#dossier-view:not(.hidden)', { timeout: 20000 });
  ok(await techPage.isVisible('#worksheet-panel'), 'technician sees the worksheet panel');
  ok(await techPage.isDisabled('#ws-save'), 'technician cannot save the worksheet');
  ok(await techPage.isDisabled('#ws-confirm'), 'technician cannot confirm the worksheet');
  ok(await techPage.isDisabled('#ws-add-citation'), 'technician cannot add a worksheet citation');
  ok(await techPage.isDisabled('#ws-question'), 'technician cannot enter an unresolved worksheet question');
  ok(await techPage.isDisabled('#ws-add-question'), 'technician cannot submit an unresolved worksheet question');
  ok(!(await techPage.isDisabled('#ws-clarification')), 'technician can write a clarification');
  ok((await techPage.locator('select[id$="-missing"]').count()) === 4, 'technician sees four linked-item selects');
  await techPage.emulateMedia({ reducedMotion: 'reduce' });
  await techPage.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await techPage.waitForTimeout(100);
  const techDark = await auditRenderedContrast(techPage);
  ok(techDark.failures.length === 0, `technician dossier dark contrast ${JSON.stringify(techDark.failures.slice(0, 3))}`);
  ok(await techPage.isDisabled('#ws-save'), 'technician save stays disabled in dark');
  await techPage.close();

  // Pharmacist completes a worksheet at phone width, including the linked-item select and focus.
  const pharmPage = await browser.newPage({ viewport: { width: 390, height: 900 } });
  let confirmError = '';
  pharmPage.on('response', async (response) => {
    if (response.url().includes('/worksheet/confirm')) confirmError = await response.text().catch(() => '');
  });
  await pharmPage.goto(`${base}/consultation/equipe`, { waitUntil: 'domcontentloaded' });
  await pharmPage.fill('#username', 'pharm-ui');
  await pharmPage.fill('#password', 'synthetic-ui-pass-1');
  await pharmPage.click('#login-submit');
  await pharmPage.waitForSelector('#workspace:not(.hidden)', { timeout: 15000 });
  const pharmSession = await (await pharmPage.request.get(`${base}/consultation/api/staff/session`)).json();
  ok(pharmSession.role === 'pharmacist', `pharmacist role at 390 (${pharmSession.role})`);
  await pharmPage.click('#waiting-open');
  await pharmPage.waitForSelector('#queue-list li button', { timeout: 20000 });
  await pharmPage.locator('#queue-list li').first().locator('button').last().click();
  await pharmPage.waitForSelector('#dossier-view:not(.hidden)', { timeout: 20000 });
  const pharmQueue = await (await pharmPage.request.get(`${base}/consultation/api/staff/queue?status=submitted`)).json();
  const openedShort = (await pharmPage.textContent('#case-title')).match(/[0-9a-f]{8}/)?.[0] ?? '';
  const pharmCaseId = (pharmQueue.consultations ?? []).find((entry) => entry.id.startsWith(openedShort))?.id;
  store.db.prepare(`UPDATE consultations SET original_source = 'patient-submission',
    submitted_public_answers = public_answers, submitted_private_answers = private_answers WHERE id = ?`).run(pharmCaseId);
  ok((await pharmPage.locator('select[id$="-missing"]').count()) === 4, 'four linked-item selects at 390');
  await pharmPage.focus('#ws-rationale');
  ok(await pharmPage.evaluate(() => document.activeElement?.id === 'ws-rationale'), 'rationale receives keyboard focus at 390');

  // Adding a citation and an unresolved question on a fresh case keeps unsaved worksheet edits intact.
  await pharmPage.selectOption('#ws-activity', 'renewal');
  await pharmPage.fill('#ws-rationale', 'Justification fictive mobile.');
  await pharmPage.click('#ws-add-citation');
  ok(await pharmPage.isVisible('#ws-citation-0-source'), 'citation row renders immediately on fresh case');
  ok((await pharmPage.inputValue('#ws-rationale')) === 'Justification fictive mobile.', 'adding citation keeps unsaved rationale');
  ok((await pharmPage.inputValue('#ws-activity')) === 'renewal', 'adding citation keeps unsaved activity');
  await pharmPage.fill('#ws-question', 'Question fictive mobile');
  await pharmPage.click('#ws-add-question');
  const unresolvedText = await pharmPage.textContent('#ws-unresolved');
  ok(unresolvedText.includes('Question fictive mobile') && unresolvedText.includes('·') && !unresolvedText.includes('┬╖'),
    `unresolved question renders with clean separator (${unresolvedText})`);
  ok((await pharmPage.inputValue('#ws-rationale')) === 'Justification fictive mobile.', 'adding question keeps unsaved rationale');
  const defaultMissingLabel = await pharmPage.textContent('#ws-dim-reimbursementEligibility-missing option[value=""]');
  ok(Boolean(defaultMissingLabel && defaultMissingLabel.trim().length > 0), `default missing-item option is labelled (${defaultMissingLabel})`);
  ok((await pharmPage.locator('#ws-dim-reimbursementEligibility-missing option[value="question:0"]').count()) === 1,
    'adding question refreshes linked missing-item selector');

  // Marking a checklist item missing refreshes linked-item options immediately without saving first.
  await pharmPage.selectOption('#ws-requiredConditions-documentation-state', 'missing');
  ok((await pharmPage.locator('#ws-dim-reimbursementEligibility-missing option[value="documentation"]').count()) === 1,
    'marking documentation missing refreshes linked-item options immediately');

  // Basis error codes match backend codes and move focus to the basis textarea.
  await pharmPage.fill('#ws-service-date', '2026-11-20');
  await pharmPage.selectOption('#ws-dim-professionalAuthority-state', 'pharmacist-confirmed');
  await pharmPage.click('#ws-save');
  await pharmPage.waitForFunction(() => /Fondement/.test(document.querySelector('#ws-message')?.textContent ?? ''), null, { timeout: 10000 });
  ok(await pharmPage.evaluate(() => document.activeElement?.id === 'ws-authority'),
    'professionalAuthority-basis-required focuses #ws-authority');

  await pharmPage.evaluate(() => {
    const set = (id, value, event = 'change') => {
      const node = document.getElementById(id);
      if (!node) return;
      node.value = value;
      node.dispatchEvent(new Event(event, { bubbles: true }));
    };
    set('ws-service-date', '', 'input');
    set('ws-activity', 'renewal');
    const rationale = document.getElementById('ws-rationale');
    rationale.value = 'Justification fictive mobile.';
    rationale.dispatchEvent(new Event('input', { bubbles: true }));
    for (const list of ['requiredConditions', 'exclusions', 'documentationPresent']) {
      for (const select of document.querySelectorAll(`[id^="ws-${list}-"][id$="-state"]`)) {
        set(select.id, select.id === 'ws-requiredConditions-documentation-state' ? 'missing' : 'confirmed');
      }
    }
    set('ws-dim-clinicalJudgment-state', 'pharmacist-confirmed');
    set('ws-dim-professionalAuthority-state', 'not-applicable');
    set('ws-dim-professionalAuthority-reason', 'Fictif', 'input');
    set('ws-dim-reimbursementEligibility-state', 'needs-information');
    set('ws-dim-reimbursementEligibility-missing', 'documentation');
    set('ws-dim-claimSubmissionPayment-state', 'not-applicable');
    set('ws-dim-claimSubmissionPayment-reason', 'Fictif', 'input');
  });
  await pharmPage.click('#ws-save');
  await pharmPage.waitForTimeout(1500);
  const savedMessage = await pharmPage.textContent('#ws-message');
  ok(/Brouillon enregistré/.test(savedMessage ?? ''), `worksheet draft saved at 390 (${savedMessage})`);
  ok((await pharmPage.inputValue('#ws-dim-reimbursementEligibility-missing')) === 'documentation',
    'saved linked missing item persists across refresh');
  await pharmPage.click('#ws-confirm');
  await pharmPage.waitForTimeout(1500);
  const confirmedMessage = await pharmPage.textContent('#ws-message');
  ok(/Aucune demande n’a été transmise/.test(confirmedMessage ?? ''), `worksheet confirmed at 390 (${confirmedMessage}) ${confirmError}`);
  ok(await pharmPage.isDisabled('#ws-save'), 'pharmacist worksheet is read-only after confirm at 390');
  ok(await pharmPage.isDisabled('#ws-confirm'), 'confirm control is disabled after confirm at 390');
  ok(await pharmPage.isDisabled('#ws-add-citation'), 'add-citation control is disabled after confirm');
  ok(await pharmPage.isDisabled('#ws-question'), 'question input is disabled after confirm');
  ok(await pharmPage.isDisabled('#ws-add-question'), 'add-question button is disabled after confirm');

  // Assigned + attested case with a pending follow-up displays French responsibility copy instead of raw "follow-up".
  await pharmPage.click('#assign-me');
  await pharmPage.waitForFunction(() => /pharm-ui/.test(document.querySelector('#care-assigned')?.textContent ?? ''), null, { timeout: 10000 });
  await pharmPage.fill('#followup-due', '2030-02-01');
  await pharmPage.fill('#followup-note', 'Suivi fictif');
  await pharmPage.click('#followup-add');
  await pharmPage.waitForFunction(() => /Suivi à traiter\./.test(document.querySelector('#overview-list')?.textContent ?? ''), null, { timeout: 10000 });
  const overviewText = await pharmPage.textContent('#overview-list');
  ok(overviewText.includes('Suivi à traiter.') && !overviewText.includes('follow-up'),
    `follow-up responsibility uses localized label (${overviewText})`);
  await pharmPage.close();

  // Regression: two-session confirmation locks dirty local drafts, and case/session switches clear #ws-question.
  const makeSubmittedCase = async (page, csrfToken, fullName) => {
    const res = await (await page.request.post(`${base}/consultation/api/staff/cases`, {
      headers: { origin, 'x-consultation-csrf': csrfToken },
      data: { locale: 'fr' },
    })).json();
    ok(res.ok === true, `created case ${fullName}`);
    const id = res.consultation.id;
    const nowIso = new Date().toISOString();
    store.setConsultationStatus(id, 'submitted', nowIso);
    const priv = JSON.stringify({ fullName, phone: '514 555 0101', priorFile: 'no' });
    const pub = JSON.stringify({ reason: `Motif fictif ${fullName}`, forSelf: 'self' });
    store.db.prepare(`UPDATE consultations SET original_source = 'patient-submission',
      public_answers = ?, private_answers = ?,
      original_public_answers = ?, original_private_answers = ?,
      submitted_public_answers = ?, submitted_private_answers = ? WHERE id = ?`)
      .run(pub, priv, pub, priv, pub, priv, id);
    return id;
  };
  const openQueueCase = async (page, fullName) => {
    if (await page.isVisible('#dossier-back')) await page.click('#dossier-back');
    await page.click('#waiting-open');
    await page.waitForSelector('#queue-list li button', { timeout: 20000 });
    const row = page.locator('#queue-list li', { hasText: fullName }).first();
    await row.locator('button').last().click();
    await page.waitForSelector('#dossier-view:not(.hidden)', { timeout: 20000 });
    await page.waitForSelector('#worksheet-panel:not(.hidden)', { timeout: 20000 });
  };

  const ctx1 = await browser.newContext({ viewport: { width: 390, height: 900 } });
  await ctx1.addInitScript(() => {
    const origSetInterval = window.setInterval;
    window.setInterval = (fn, ms, ...rest) => {
      if (ms === 20000) window.__pollStaff = fn;
      return origSetInterval(fn, ms, ...rest);
    };
  });
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const page1 = await ctx1.newPage();
  const page2 = await ctx2.newPage();
  await page1.goto(`${base}/consultation/equipe`, { waitUntil: 'domcontentloaded' });
  await page1.fill('#username', 'pharm-ui');
  await page1.fill('#password', 'synthetic-ui-pass-1');
  await page1.click('#login-submit');
  await page1.waitForSelector('#workspace:not(.hidden)', { timeout: 15000 });

  await page2.goto(`${base}/consultation/equipe`, { waitUntil: 'domcontentloaded' });
  await page2.fill('#username', 'pharm-ui-2');
  await page2.fill('#password', 'synthetic-ui-pass-1');
  await page2.click('#login-submit');
  await page2.waitForSelector('#workspace:not(.hidden)', { timeout: 15000 });

  const s1 = await (await page1.request.get(`${base}/consultation/api/staff/session`)).json();
  const s2 = await (await page2.request.get(`${base}/consultation/api/staff/session`)).json();
  const caseTwoPoll = await makeSubmittedCase(page1, s1.csrf, 'Patient Fictif TwoPoll');
  const caseTwoSave = await makeSubmittedCase(page1, s1.csrf, 'Patient Fictif TwoSave');
  const caseSwitchA = await makeSubmittedCase(page1, s1.csrf, 'Patient Fictif SwitchA');
  const caseSwitchB = await makeSubmittedCase(page1, s1.csrf, 'Patient Fictif SwitchB');
  const caseLateSaveA = await makeSubmittedCase(page1, s1.csrf, 'Patient Fictif LateSaveA');
  const caseLateConfirmA = await makeSubmittedCase(page1, s1.csrf, 'Patient Fictif LateConfirmA');
  const caseLateClarifA = await makeSubmittedCase(page1, s1.csrf, 'Patient Fictif LateClarifA');
  const caseLateB = await makeSubmittedCase(page1, s1.csrf, 'Patient Fictif LateB');
  const caseSessionLate = await makeSubmittedCase(page1, s1.csrf, 'Patient Fictif SessionLate');

  const confirmPayload = (rationale) => ({
    serviceDate: '',
    activityCategory: 'renewal',
    activityRationale: rationale,
    lists: {
      requiredConditions: ['service-date', 'activity-qualifies', 'product-and-indication', 'documentation']
        .map((id) => ({ id, state: 'confirmed', note: '' })),
      exclusions: ['product-exclusion', 'indication-exclusion', 'qualifier-exclusion']
        .map((id) => ({ id, state: 'confirmed', note: '' })),
      documentationPresent: ['assessment-note', 'activity-rationale', 'duration', 'follow-up-plan']
        .map((id) => ({ id, state: 'confirmed', note: '' })),
    },
    dimensions: {
      clinicalJudgment: { state: 'pharmacist-confirmed', reason: '', missingItem: '' },
      professionalAuthority: { state: 'not-applicable', reason: 'Fictif', missingItem: '' },
      reimbursementEligibility: { state: 'not-applicable', reason: 'Fictif', missingItem: '' },
      claimSubmissionPayment: { state: 'not-applicable', reason: 'Fictif', missingItem: '' },
    },
  });

  // 1a. Two-session confirmation via same-case poll refresh while Session 1 has a dirty draft.
  await openQueueCase(page1, 'Patient Fictif TwoPoll');
  await page1.selectOption('#ws-activity', 'other');
  await page1.fill('#ws-rationale', 'Brouillon sale session 1');
  await page1.fill('#ws-question', 'Question non soumise session 1');
  const confirmPollRes = await (await page2.request.post(`${base}/consultation/api/staff/consultations/${caseTwoPoll}/worksheet/confirm`, {
    headers: { origin, 'x-consultation-csrf': s2.csrf },
    data: confirmPayload('Confirmé par session 2.'),
  })).json();
  ok(confirmPollRes.ok === true, `session 2 confirmed caseTwoPoll (${JSON.stringify(confirmPollRes)})`);
  await page1.evaluate(() => window.__pollStaff?.());
  await page1.waitForFunction(() => document.querySelector('#ws-save')?.disabled === true, null, { timeout: 10000 });
  ok((await page1.inputValue('#ws-rationale')) === 'Confirmé par session 2.', 'two-session poll replaces dirty rationale with confirmed server state');
  ok((await page1.inputValue('#ws-question')) === '', 'two-session poll clears unsubmitted #ws-question');
  for (const sel of ['#ws-save', '#ws-confirm', '#ws-add-citation', '#ws-question', '#ws-add-question', '#ws-clarification', '#ws-clarification-save', '#ws-rationale', '#ws-activity']) {
    ok(await page1.isDisabled(sel), `two-session poll locks ${sel}`);
  }
  ok(/Aucune demande n’a été transmise/.test((await page1.textContent('#ws-message')) ?? ''), 'two-session poll shows confirmed notice');

  // 1b. Two-session confirmation when Session 1 clicks Save before the next poll fires.
  await openQueueCase(page1, 'Patient Fictif TwoSave');
  await page1.fill('#ws-rationale', 'Brouillon avant save');
  const confirmSaveRes = await (await page2.request.post(`${base}/consultation/api/staff/consultations/${caseTwoSave}/worksheet/confirm`, {
    headers: { origin, 'x-consultation-csrf': s2.csrf },
    data: confirmPayload('Confirmé avant save.'),
  })).json();
  ok(confirmSaveRes.ok === true, `session 2 confirmed caseTwoSave (${JSON.stringify(confirmSaveRes)})`);
  await page1.click('#ws-save');
  await page1.waitForFunction(() => document.querySelector('#ws-save')?.disabled === true, null, { timeout: 10000 });
  ok((await page1.inputValue('#ws-rationale')) === 'Confirmé avant save.', 'saveWorksheet on confirmed case refreshes to server rationale');
  ok(await page1.isDisabled('#ws-clarification'), 'saveWorksheet on confirmed case locks #ws-clarification');

  // 2. Case switching clears #ws-question and stale #ws-message so unsubmitted text cannot bleed across dossiers.
  await openQueueCase(page1, 'Patient Fictif SwitchA');
  ok((await page1.textContent('#ws-message')) === '', 'opening unconfirmed caseSwitchA clears stale confirmed #ws-message');
  await page1.fill('#ws-question', 'FICTIONAL-QUESTION-MARKER-A');
  await openQueueCase(page1, 'Patient Fictif SwitchB');
  ok((await page1.inputValue('#ws-question')) === '', 'switching to caseSwitchB clears #ws-question');
  await page1.click('#ws-add-question');
  const switchUnresolved = (await page1.textContent('#ws-unresolved')) ?? '';
  ok(!switchUnresolved.includes('FICTIONAL-QUESTION-MARKER-A'), 'caseSwitchA question marker cannot be added to caseSwitchB');

  // 3. Logout/re-login session switching (including reopening the same case ID) clears #ws-question and dirty state.
  await page1.fill('#ws-rationale', 'DIRTY-SESSION-RATIONALE');
  await page1.fill('#ws-question', 'FICTIONAL-QUESTION-SESSION-MARKER');
  await page1.click('#logout');
  await page1.waitForSelector('#login-panel:not(.hidden)', { timeout: 10000 });
  await page1.fill('#username', 'pharm-ui');
  await page1.fill('#password', 'synthetic-ui-pass-1');
  await page1.click('#login-submit');
  await page1.waitForSelector('#workspace:not(.hidden)', { timeout: 15000 });
  await openQueueCase(page1, 'Patient Fictif SwitchB');
  ok((await page1.inputValue('#ws-question')) === '', 're-login and reopening same case clears #ws-question');
  ok((await page1.inputValue('#ws-rationale')) === '', 're-login and reopening same case clears dirty rationale');
  ok((await page1.textContent('#ws-message')) === '', 're-login and reopening same case clears stale #ws-message');

  // 4. Delayed worksheet responses must not mutate another dossier or a subsequent staff session.
  const holdNextWorksheetPost = async (page, caseId) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let captured;
    const capturedPromise = new Promise((resolve) => { captured = resolve; });
    const pattern = `**/consultation/api/staff/consultations/${caseId}/worksheet`;
    await page.route(pattern, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      await page.unroute(pattern);
      captured();
      await gate;
      try {
        const response = await route.fetch();
        await route.fulfill({ response });
      } catch {
        try { await route.abort(); } catch { /* page/session closed */ }
      }
    });
    return { capturedPromise, release };
  };

  // 4a. Late 200 save response after navigating Case A -> Case B preserves Case B edits & status.
  await openQueueCase(page1, 'Patient Fictif LateSaveA');
  const delayedSaveA = await holdNextWorksheetPost(page1, caseLateSaveA);
  await page1.fill('#ws-rationale', 'Sauvegarde tardive A');
  await page1.click('#ws-save');
  await delayedSaveA.capturedPromise;
  await openQueueCase(page1, 'Patient Fictif LateB');
  await page1.fill('#ws-rationale', 'Brouillon B preserve');
  delayedSaveA.release();
  await page1.waitForTimeout(200);
  ok((await page1.inputValue('#ws-rationale')) === 'Brouillon B preserve', 'late save ok from Case A leaves Case B dirty rationale intact');
  ok((await page1.textContent('#ws-message')) === '', 'late save ok from Case A leaves Case B #ws-message empty');
  ok((await page1.isDisabled('#ws-save')) === false, 'late save ok from Case A leaves Case B controls unlocked');

  // 4b. Late 409 worksheet-confirmed response after navigating Case A -> Case B cannot discard Case B edits or lock Case B.
  await openQueueCase(page1, 'Patient Fictif LateConfirmA');
  await page1.fill('#ws-rationale', 'Brouillon A avant confirmation tardive');
  const lateConfirmRes = await (await page2.request.post(`${base}/consultation/api/staff/consultations/${caseLateConfirmA}/worksheet/confirm`, {
    headers: { origin, 'x-consultation-csrf': s2.csrf },
    data: confirmPayload('Confirme A pour collision tardive.'),
  })).json();
  ok(lateConfirmRes.ok === true, `session 2 confirmed caseLateConfirmA (${JSON.stringify(lateConfirmRes)})`);
  const delayedConfirmA = await holdNextWorksheetPost(page1, caseLateConfirmA);
  await page1.click('#ws-save');
  await delayedConfirmA.capturedPromise;
  await openQueueCase(page1, 'Patient Fictif LateB');
  await page1.fill('#ws-rationale', 'Brouillon B intact apres 409 A');
  await page1.fill('#ws-question', 'Question B intacte');
  delayedConfirmA.release();
  await page1.waitForTimeout(200);
  ok((await page1.inputValue('#ws-rationale')) === 'Brouillon B intact apres 409 A', 'late worksheet-confirmed from Case A does not overwrite Case B rationale');
  ok((await page1.inputValue('#ws-question')) === 'Question B intacte', 'late worksheet-confirmed from Case A does not clear Case B question');
  ok((await page1.isDisabled('#ws-save')) === false, 'late worksheet-confirmed from Case A does not lock Case B');
  ok((await page1.textContent('#ws-message')) === '', 'late worksheet-confirmed from Case A leaves Case B message untouched');

  // 4c. Late clarification response (technician) after Case A -> Case B leaves Case B clarification intact.
  const ctxTech = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const lateTechPage = await ctxTech.newPage();
  await lateTechPage.goto(`${base}/consultation/equipe`, { waitUntil: 'domcontentloaded' });
  await lateTechPage.fill('#username', 'tech-ui');
  await lateTechPage.fill('#password', 'synthetic-ui-pass-1');
  await lateTechPage.click('#login-submit');
  await lateTechPage.waitForSelector('#workspace:not(.hidden)', { timeout: 15000 });
  await openQueueCase(lateTechPage, 'Patient Fictif LateClarifA');
  const delayedClarifA = await holdNextWorksheetPost(lateTechPage, caseLateClarifA);
  await lateTechPage.fill('#ws-clarification', 'Clarification tardive A');
  await lateTechPage.click('#ws-clarification-save');
  await delayedClarifA.capturedPromise;
  await openQueueCase(lateTechPage, 'Patient Fictif LateB');
  await lateTechPage.fill('#ws-clarification', 'Clarification B preservee');
  delayedClarifA.release();
  await lateTechPage.waitForTimeout(200);
  ok((await lateTechPage.inputValue('#ws-clarification')) === 'Clarification B preservee', 'late clarification save from Case A preserves Case B input');
  ok((await lateTechPage.textContent('#ws-message')) === '', 'late clarification save from Case A leaves Case B message empty');
  await ctxTech.close();

  // 4d. Session change (logout & re-login reopening the exact same case ID) ignores delayed response from prior session.
  await openQueueCase(page1, 'Patient Fictif SessionLate');
  const delayedSessionSave = await holdNextWorksheetPost(page1, caseSessionLate);
  await page1.fill('#ws-rationale', 'Brouillon session 1 tardif');
  await page1.click('#ws-save');
  await delayedSessionSave.capturedPromise;
  await page1.click('#logout');
  await page1.waitForSelector('#login-panel:not(.hidden)', { timeout: 10000 });
  await page1.fill('#username', 'pharm-ui');
  await page1.fill('#password', 'synthetic-ui-pass-1');
  await page1.click('#login-submit');
  await page1.waitForSelector('#workspace:not(.hidden)', { timeout: 15000 });
  await openQueueCase(page1, 'Patient Fictif SessionLate');
  await page1.fill('#ws-rationale', 'Brouillon session 2 neuf');
  delayedSessionSave.release();
  await page1.waitForTimeout(200);
  ok((await page1.inputValue('#ws-rationale')) === 'Brouillon session 2 neuf', 'late save from prior session cannot clobber reopened case in new session');
  ok((await page1.textContent('#ws-message')) === '', 'late save from prior session cannot set #ws-message in new session');

  // 4e & 4f. Post-save delayed /preview response and copy state stay scoped to active case and session.
  const holdNextPreviewGet = async (page, caseId, stalePreviewText) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let captured;
    const capturedPromise = new Promise((resolve) => { captured = resolve; });
    const pattern = `**/consultation/api/staff/consultations/${caseId}/preview`;
    await page.route(pattern, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      await page.unroute(pattern);
      captured();
      await gate;
      try {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            preview: stalePreviewText,
            deidentifiedPreview: `${stalePreviewText}-AI`,
          }),
        });
      } catch {
        try { await route.abort(); } catch { /* page/session closed */ }
      }
    });
    return { capturedPromise, release };
  };

  await page1.evaluate(() => {
    window.__copiedPreviews = [];
    Object.defineProperty(Navigator.prototype, 'clipboard', {
      configurable: true,
      get: () => ({ writeText: async (value) => { window.__copiedPreviews.push(value); } }),
    });
  });

  // 4e. Case switch after post-save /preview launch discards delayed preview and keeps Case B preview & copy isolated.
  await openQueueCase(page1, 'Patient Fictif LateSaveA');
  await page1.waitForFunction(() => (document.querySelector('#preview-text')?.textContent ?? '').includes('LateSaveA'));
  const delayedPreviewA = await holdNextPreviewGet(page1, caseLateSaveA, 'STALE_PREVIEW_CASE_A');
  await page1.fill('#ws-rationale', 'Rationale avant apercu tardif A');
  await page1.click('#ws-save');
  await delayedPreviewA.capturedPromise;
  await openQueueCase(page1, 'Patient Fictif LateB');
  await page1.waitForFunction(() => (document.querySelector('#preview-text')?.textContent ?? '').includes('LateB'));
  delayedPreviewA.release();
  await page1.waitForTimeout(200);
  const previewTextB = (await page1.textContent('#preview-text')) ?? '';
  ok(!previewTextB.includes('STALE_PREVIEW_CASE_A'), 'delayed post-save preview from Case A cannot overwrite Case B display');
  ok(previewTextB.includes('LateB'), 'Case B retains its own dossier preview after delayed Case A response');
  await page1.click('#preview-copy');
  await page1.click('#preview-copy-ai');
  const copiedAfterSwitch = await page1.evaluate(() => window.__copiedPreviews.slice());
  ok(copiedAfterSwitch.length === 2, 'copy buttons record Case B full and deidentified previews');
  ok(copiedAfterSwitch.every((entry) => !entry.includes('STALE_PREVIEW_CASE_A') && !entry.includes('LateSaveA')), 'copy buttons never copy stale Case A preview');

  // 4f. Logout + re-login on the same case ID clears preview/copy state and rejects prior session post-save preview.
  await openQueueCase(page1, 'Patient Fictif SessionLate');
  await page1.waitForFunction(() => (document.querySelector('#preview-text')?.textContent ?? '').includes('SessionLate'));
  const delayedSessionPreview = await holdNextPreviewGet(page1, caseSessionLate, 'STALE_PREVIEW_SESSION_1');
  await page1.fill('#ws-rationale', 'Rationale avant logout preview');
  await page1.click('#ws-save');
  await delayedSessionPreview.capturedPromise;
  await page1.click('#logout');
  await page1.waitForSelector('#login-panel:not(.hidden)', { timeout: 10000 });
  const previewAfterLogout = (await page1.textContent('#preview-text')) ?? '';
  ok(!previewAfterLogout.includes('SessionLate'), 'logout clears identifiable dossier preview text');
  await page1.fill('#username', 'pharm-ui');
  await page1.fill('#password', 'synthetic-ui-pass-1');
  await page1.click('#login-submit');
  await page1.waitForSelector('#workspace:not(.hidden)', { timeout: 15000 });
  await openQueueCase(page1, 'Patient Fictif SessionLate');
  await page1.waitForFunction(() => (document.querySelector('#preview-text')?.textContent ?? '').includes('SessionLate'));
  delayedSessionPreview.release();
  await page1.waitForTimeout(200);
  const previewSession2 = (await page1.textContent('#preview-text')) ?? '';
  ok(!previewSession2.includes('STALE_PREVIEW_SESSION_1'), 'delayed post-save preview from prior session cannot overwrite reopened dossier');
  await page1.evaluate(() => { window.__copiedPreviews.length = 0; });
  await page1.click('#preview-copy');
  await page1.waitForFunction(() => window.__copiedPreviews.length >= 1);
  const copiedSession2 = await page1.evaluate(() => window.__copiedPreviews.slice());
  ok(copiedSession2.length === 1 && !copiedSession2[0].includes('STALE_PREVIEW_SESSION_1'), 'copy after session change never uses stale preview');

  // 4g & 4h. Delayed clipboard completion (resolve or reject) must suppress stale #preview-message after case/session change.
  await page1.evaluate(() => {
    window.__delayedClipboard = null;
    Object.defineProperty(Navigator.prototype, 'clipboard', {
      configurable: true,
      get: () => ({
        writeText: (value) => new Promise((resolve, reject) => {
          window.__delayedClipboard = { value, resolve, reject };
        }),
      }),
    });
  });

  // 4g. Delayed clipboard resolve after switching Case A -> Case B must not show "Copied" on Case B.
  await openQueueCase(page1, 'Patient Fictif LateSaveA');
  await page1.waitForFunction(() => (document.querySelector('#preview-text')?.textContent ?? '').includes('LateSaveA'));
  await page1.click('#preview-copy');
  await page1.waitForFunction(() => Boolean(window.__delayedClipboard));
  await openQueueCase(page1, 'Patient Fictif LateB');
  await page1.waitForFunction(() => (document.querySelector('#preview-text')?.textContent ?? '').includes('LateB'));
  await page1.evaluate(() => window.__delayedClipboard.resolve());
  await page1.waitForTimeout(150);
  ok((await page1.textContent('#preview-message')) === '', 'delayed clipboard resolve after case switch suppresses stale preview-message');

  // 4h. Delayed clipboard rejection across logout + re-login on same case ID must not show error on reopened dossier.
  await openQueueCase(page1, 'Patient Fictif SessionLate');
  await page1.waitForFunction(() => (document.querySelector('#preview-text')?.textContent ?? '').includes('SessionLate'));
  await page1.evaluate(() => { window.__delayedClipboard = null; });
  await page1.click('#preview-copy-ai');
  await page1.waitForFunction(() => Boolean(window.__delayedClipboard));
  await page1.click('#logout');
  await page1.waitForSelector('#login-panel:not(.hidden)', { timeout: 10000 });
  await page1.fill('#username', 'pharm-ui');
  await page1.fill('#password', 'synthetic-ui-pass-1');
  await page1.click('#login-submit');
  await page1.waitForSelector('#workspace:not(.hidden)', { timeout: 15000 });
  await openQueueCase(page1, 'Patient Fictif SessionLate');
  await page1.waitForFunction(() => (document.querySelector('#preview-text')?.textContent ?? '').includes('SessionLate'));
  await page1.evaluate(() => window.__delayedClipboard.reject(new Error('delayed-denied')));
  await page1.waitForTimeout(150);
  ok((await page1.textContent('#preview-message')) === '', 'delayed clipboard failure across session change suppresses stale preview-message');

  await ctx1.close();
  await ctx2.close();
} finally {
  await browser.close();
  server.close();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(JSON.stringify({ checks, failed }));
process.exitCode = failed ? 1 : 0;
