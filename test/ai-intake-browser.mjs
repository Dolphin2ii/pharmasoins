import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright');
import { onRequest as onAiQuestions } from '../functions/api/ai/questions.js';
import { onRequest as onAiAnalyze } from '../functions/api/ai/analyze.js';
import { onRequest as onAiAssist } from '../functions/api/ai/assist.js';
import { buildPages, CSP } from '../scripts/build-pages.mjs';
import { consultationWorker, origin } from './helpers/consultation-handoff.mjs';

const SAMPLE_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';

const runner = await consultationWorker();
await runner.set({ CONSULTATION_PHARMACY_MODE: 'isolated-fixtures' });
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-intake-browser-'));
const out = buildPages({ outDir: path.join(dir, 'dist') });
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  args: ['--no-sandbox'],
});
const errors = [];
const aiPayloads = [];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

async function openContext(viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, locale: 'fr-CA' });
  ctx.on('page', (page) => page.on('pageerror', (err) => errors.push(err.message)));
  await ctx.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/ai/questions' || url.pathname === '/api/ai/analyze' || url.pathname === '/api/ai/assist') {
      const rawBody = req.postData() || '';
      if (rawBody) aiPayloads.push({ path: url.pathname, body: rawBody });
      const fn = url.pathname === '/api/ai/questions'
        ? onAiQuestions
        : (url.pathname === '/api/ai/assist' ? onAiAssist : onAiAnalyze);
      const result = await fn({
        request: new Request(url, { method: req.method(), headers: await req.allHeaders(), body: rawBody || undefined }),
        env: {},
      });
      return route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: await result.text() });
    }
    if (url.pathname.startsWith('/relay/v1/handoff/') || url.pathname === '/relay/v1/client-config' || url.pathname === '/relay/v1/terms') {
      const rawBody = req.postData() || '';
      if (rawBody && /\/(?:ai-questions|pharmacy-ai-(?:analyze|assist))$/.test(url.pathname)) {
        aiPayloads.push({ path: url.pathname, body: rawBody });
      }
      const result = await runner.proxy(new Request(url, {
        method: req.method(), headers: await req.allHeaders(), body: rawBody || undefined,
      }));
      return route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: await result.text() });
    }
    const requested = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = path.join(out, path.extname(requested) ? requested : `${requested}.html`);
    try {
      const body = await fs.readFile(file);
      const type = MIME_TYPES[path.extname(file)] || 'application/octet-stream';
      return route.fulfill({ body, contentType: type, headers: { 'content-security-policy': CSP } });
    } catch {
      return route.fulfill({ status: 404 });
    }
  });
  return ctx;
}

try {
  // 1. Simplified email-only pharmacy signup -> instant confirmation link -> /tableau.
  const staffCtx = await openContext({ width: 1440, height: 900 });
  const staffPage = await staffCtx.newPage();
  await staffPage.goto(`${origin}/inscription`);
  await staffPage.locator('#register-form').waitFor({ state: 'visible' });
  await staffPage.locator('#r-email').fill('clinixio.test@example.invalid');
  await staffPage.locator('#r-password').fill('fictional-secret-2026!');
  await staffPage.locator('#r-password-confirm').fill('fictional-secret-2026!');
  await staffPage.locator('#r-name').fill('Pharmacie Clinixio QC');
  await staffPage.locator('#r-terms').check();
  await staffPage.locator('#register-submit').click();
  await staffPage.locator('#register-email-sent').waitFor({ state: 'visible' });
  await staffPage.locator('#dev-confirm-link').click();
  await staffPage.waitForURL((u) => u.pathname === '/tableau');
  await staffPage.locator('#dashboard').waitFor({ state: 'visible' });

  // 2. Dual QR sharing dialog (?pharmacy=<id>, mailto:, sms:).
  await staffPage.locator('#qr-print-open').click();
  await staffPage.locator('#patient-qr-dialog[open]').waitFor();
  const qrHref = await staffPage.locator('#patient-qr-link').getAttribute('href');
  assert.match(qrHref, /\?pharmacy=ph-[a-f0-9]+/);
  await staffPage.locator('#patient-qr-email').click();
  const mailHref = await staffPage.locator('#patient-qr-email').getAttribute('data-share-href');
  assert.match(mailHref ?? '', /^mailto:/);
  await staffPage.locator('#patient-qr-sms').click();
  const smsHref = await staffPage.locator('#patient-qr-sms').getAttribute('data-share-href');
  assert.match(smsHref ?? '', /^sms:/);
  await staffPage.locator('#patient-qr-close').click();
  await staffPage.locator('#patient-qr-dialog[open]').waitFor({ state: 'detached' });

  // Ensure staff stays on Horaire tab so the live incoming badge + toast trigger when patient submits.
  assert.equal(await staffPage.locator('#cases-badge').isVisible(), false);

  // 3. Direct patient flow on /formulaire?pharmacy=<id> (Clinixio 5-step intake + photo + adaptive Q&A).
  const patientCtx = await openContext({ width: 390, height: 844 });
  const patientPage = await patientCtx.newPage();
  await patientPage.goto(qrHref);
  await patientPage.locator('#view-form').waitFor({ state: 'visible' });
  await patientPage.locator('#direct-pharmacy-banner').waitFor({ state: 'visible' });
  assert.match(await patientPage.locator('#direct-pharmacy-banner').innerText(), /Pharmacie Clinixio QC/);

  // Step 0: Category + Motif + Photo upload (compressed via canvas).
  await patientPage.locator('#intake-category-cards button[data-category="consultation"]').click();
  await patientPage.locator('#public-reason').fill('Mal de gorge et fièvre depuis 2 jours');
  await patientPage.locator('#intake-photo-input').setInputFiles({
    name: 'gorge.png',
    mimeType: 'image/png',
    buffer: Buffer.from(SAMPLE_PNG_BASE64, 'base64'),
  });
  await patientPage.locator('#intake-photo-preview-wrap').waitFor({ state: 'visible' });
  await patientPage.locator('#stage-next').click();

  // Step 1: Adaptive targeted questions + 1-click pill answers.
  await patientPage.locator('#ai-questions-host .ai-question-card').first().waitFor({ state: 'visible' });
  const questionCards = await patientPage.locator('#ai-questions-host .ai-question-card').count();
  assert.ok(questionCards >= 5, `expected >= 5 adaptive questions, got ${questionCards}`);
  for (const [qid, choice] of [
    ['throat_breath', 'no'],
    ['throat_trismus', 'no'],
    ['throat_saliva', 'no'],
    ['throat_neck', 'no'],
    ['throat_fever', 'yes'],
    ['throat_cough', 'no'],
    ['throat_nodes', 'yes'],
    ['throat_exudate', 'yes'],
  ]) {
    const card = patientPage.locator(`#ai-questions-host .ai-question-card[data-question-id="${qid}"]`);
    if (await card.count()) {
      await card.locator(`button.toggle-pill[data-value="${choice}"]`).click();
    }
  }
  await patientPage.locator('#stage-next').click();

  // Step 2: Allergies & safety.
  await patientPage.locator('#private-allergies-choice button[data-value="yes"]').click();
  await patientPage.locator('#private-allergies').fill('Pénicilline');
  await patientPage.locator('#stage-next').click();

  // Step 3: Identity & RAMQ.
  await patientPage.locator('#private-firstName').fill('Léa');
  await patientPage.locator('#private-lastName').fill('Tremblay');
  await patientPage.locator('#private-phone').fill('5145550133');
  await patientPage.locator('#private-ramq').fill('TREL92051200');
  await patientPage.locator('#private-sex').selectOption('female');
  await patientPage.locator('#stage-next').click();

  // Step 4: Review & direct send.
  await patientPage.locator('#stage-review').waitFor({ state: 'visible' });
  const reviewText = await patientPage.locator('#review-summary').innerText();
  assert.match(reviewText, /Consultation/);
  assert.match(reviewText, /Photo jointe/);
  await patientPage.locator('#storage-consent').check();
  await patientPage.locator('#handoff-submit').click();
  await patientPage.locator('#direct-sent-box').waitFor({ state: 'visible' });
  assert.match(await patientPage.locator('#direct-sent-box').innerText(), /Pharmacie Clinixio QC/);

  // 4. Live incoming toast + badge in /tableau -> Décision rapide, Plan rapide, photo modal, Boîte à outils.
  await staffPage.locator('#incoming-toast').waitFor({ state: 'visible', timeout: 15_000 });
  assert.match(await staffPage.locator('#incoming-toast-title').innerText(), /Léa Tremblay/);
  assert.equal((await staffPage.locator('#cases-badge').innerText()).trim(), '1');
  await staffPage.locator('#incoming-toast-open').click();
  await staffPage.locator('#case-detail').waitFor({ state: 'visible', timeout: 10_000 }).catch(async (err) => {
    const diag = await staffPage.evaluate(() => ({
      casesHidden: document.getElementById('cases-panel')?.hidden,
      detailHidden: document.getElementById('case-detail')?.hidden,
      res: document.getElementById('result')?.textContent,
      listText: document.getElementById('case-list')?.innerText,
      toastHidden: document.getElementById('incoming-toast')?.hidden,
    }));
    throw new Error(`case-detail remained hidden: ${JSON.stringify(diag)} | errors=${JSON.stringify(errors)} | ${err.message}`);
  });
  assert.equal(await staffPage.locator('#cases-badge').isVisible(), false);

  // Verify unwrapped layout: #ai-clinical-panel inside #section-pharmacist-eval, scroll-to-top on open, labs collapsed, Progression right rail separate & clickable.
  const layoutCheck = await staffPage.evaluate(() => {
    const aiPanel = document.getElementById('ai-clinical-panel');
    const pharmEval = document.getElementById('section-pharmacist-eval');
    const progPanel = document.getElementById('workflow-progress-panel');
    const mainCol = document.querySelector('.dossier-main');
    const activeRow = document.querySelector('#case-list li.is-active-row');
    const dupSummaryName = document.querySelector('#case-detail #case-answers .summary-patient-name');
    const progRect = progPanel?.getBoundingClientRect();
    const mainRect = mainCol?.getBoundingClientRect();
    return {
      scrollY: window.scrollY,
      labsOpen: document.getElementById('tech-labs-details')?.open,
      aiInsidePharmEval: Boolean(pharmEval && aiPanel && pharmEval.contains(aiPanel)),
      aiContainsProg: Boolean(aiPanel && progPanel && aiPanel.contains(progPanel)),
      progContainsAi: Boolean(aiPanel && progPanel && progPanel.contains(aiPanel)),
      aiInsideMain: Boolean(mainCol && aiPanel && mainCol.contains(aiPanel)),
      progRightOfMain: Boolean(progRect && mainRect && progRect.left >= mainRect.right - 2),
      activeRowHeight: activeRow ? activeRow.getBoundingClientRect().height : -1,
      dupNameHeight: dupSummaryName ? dupSummaryName.getBoundingClientRect().height : -1,
    };
  });
  assert.ok(layoutCheck.scrollY <= 8, `expected openCase scrollY <= 8, got ${layoutCheck.scrollY}`);
  assert.equal(layoutCheck.labsOpen, false);
  assert.equal(layoutCheck.aiInsidePharmEval, true);
  assert.equal(layoutCheck.aiContainsProg, false);
  assert.equal(layoutCheck.progContainsAi, false);
  assert.equal(layoutCheck.aiInsideMain, true);
  assert.equal(layoutCheck.progRightOfMain, true);
  assert.ok(layoutCheck.activeRowHeight >= 0 && layoutCheck.activeRowHeight <= 2, `active card row should collapse vertically, got ${layoutCheck.activeRowHeight}`);
  assert.ok(layoutCheck.dupNameHeight >= 0 && layoutCheck.dupNameHeight <= 2, `duplicate patient name in summary should stay visually collapsed, got ${layoutCheck.dupNameHeight}`);

  // Clicking Progression rail navigates quickly to dossier sections; Labs open only when summary is clicked.
  for (const label of ['Formulaire patient', 'Validation Tech / ATP', 'Validation pharmacien', 'Intervention']) {
    await staffPage.locator('#workflow-progress-panel button', { hasText: label }).click();
  }
  await staffPage.locator('#tech-labs-summary').click();
  assert.equal(await staffPage.locator('#tech-labs-details').evaluate((el) => el.open), true);

  // Verify photo viewer modal inside #case-answers.
  await staffPage.locator('.summary-photo-card button').click();
  await staffPage.locator('#summary-photo-modal[open]').waitFor();
  assert.match(await staffPage.locator('#summary-photo-full').getAttribute('src') ?? '', /^data:image\/jpeg;base64,/);
  await staffPage.locator('#summary-photo-modal button').click();
  await staffPage.locator('#summary-photo-modal[open]').waitFor({ state: 'detached' });

  // Verify Tech AI guidance, Pharmacist Decision Rapide & AQPP Claimability box, and workflow AI buttons.
  await staffPage.locator('#tech-ai-guidance').waitFor({ state: 'visible' });
  await staffPage.locator('#ai-decision-card').waitFor({ state: 'visible' });
  assert.match(await staffPage.locator('#ai-privacy-pill').innerText(), /Zéro PII|Jamais envoyé/);
  assert.match(await staffPage.locator('#ai-scores-box').innerText(), /McIsaac|Centor/);
  assert.match(await staffPage.locator('#ai-attention-box').innerText(), /Pénicilline/);
  await staffPage.locator('#ai-claimability-box').waitFor({ state: 'visible' });
  assert.match(await staffPage.locator('#ai-claimability-rule').innerText(), /Règle|AQPP/i);
  assert.match(await staffPage.locator('#ai-claimability-disclaimer').innerText(), /vérif/i);
  assert.ok((await staffPage.locator('#ai-references-list li a').count()) >= 1);
  const firstRefHref = await staffPage.locator('#ai-references-list li a').first().getAttribute('href');
  assert.match(firstRefHref ?? '', /^https:\/\//);

  // Custom plan item + Pharmacist clarification + Document plan + AI draft/intervention/ERP doc/1-click follow-up.
  await staffPage.locator('#ai-plan-custom-input').fill('Effectuer test strep rapide');
  await staffPage.locator('#ai-plan-custom-add').click();
  await staffPage.locator('#pharmacist-clarification').fill('Exsudat blanc visible à l’examen.');
  await staffPage.locator('#pharmacist-reanalyze-btn').click();
  await staffPage.waitForFunction(() => /Exsudat blanc/.test(document.getElementById('ai-facts-list')?.textContent ?? ''));
  await staffPage.locator('#ai-document-plan-btn').click();
  assert.match(await staffPage.locator('#eval-assessment').inputValue(), /Décision rapide/);
  assert.match(await staffPage.locator('#intervention-summary').inputValue(), /Effectuer test strep rapide/);

  await staffPage.locator('#eval-ai-generate-btn').click();
  await staffPage.waitForFunction(() => /Ébauche générée sans PII/.test(document.getElementById('eval-message')?.textContent ?? ''));
  assert.ok((await staffPage.locator('#eval-assessment').inputValue()).length > 20);

  await staffPage.locator('#intervention-ai-draft-btn').click();
  await staffPage.waitForFunction(() => /Acte déduit/.test(document.getElementById('intervention-inferred-badge')?.textContent ?? '')
    && (document.getElementById('intervention-patient-summary')?.value ?? '').trim().length > 10);

  await staffPage.locator('#doc-ai-generate-btn').click();
  await staffPage.waitForFunction(() => (document.getElementById('doc-final-note')?.value ?? '').includes('[Patient]'));
  assert.doesNotMatch(await staffPage.locator('#doc-final-note').inputValue(), /Léa|Tremblay|TREL92051200/);

  await staffPage.locator('#followup-ai-suggest-btn').click();
  await staffPage.locator('#followup-ai-apply-btn').waitFor({ state: 'visible' });
  await staffPage.locator('#followup-ai-apply-btn').click();
  await staffPage.waitForFunction(() => (document.getElementById('case-followups-list')?.children?.length ?? 0) >= 1);

  // Boîte à outils search + Vos références local bookmark add & remove.
  await staffPage.locator('#toolbox-open').click();
  await staffPage.locator('#toolbox-dialog[open]').waitFor();
  await staffPage.locator('#toolbox-search').fill('Streptocoque');
  await staffPage.waitForFunction(() => document.querySelectorAll('#toolbox-results li').length >= 1);
  await staffPage.locator('#toolbox-add-details summary').click();
  await staffPage.locator('#toolbox-custom-title').fill('Repère strep comptoir');
  await staffPage.locator('#toolbox-custom-authority').fill('Équipe clinique');
  await staffPage.locator('#toolbox-custom-url').fill('https://www.inesss.qc.ca/repere-local-strep');
  await staffPage.locator('#toolbox-custom-add-btn').click();
  await staffPage.waitForFunction(() => /Repère strep comptoir/.test(document.getElementById('toolbox-results')?.textContent ?? ''));
  await staffPage.locator('#toolbox-results button', { hasText: 'Supprimer' }).click();
  await staffPage.locator('#toolbox-close').click();
  await staffPage.locator('#toolbox-dialog[open]').waitFor({ state: 'detached' });

  // Verify consultation card hover contrast in both light and dark modes (no invisible white-on-light or black-on-dark).
  await staffPage.locator('#case-detail-close').click();
  await staffPage.locator('#case-detail').waitFor({ state: 'hidden' });
  const checkCardHoverContrast = async (themeMode) => {
    await staffPage.evaluate((mode) => {
      document.documentElement.dataset.theme = mode;
    }, themeMode);
    const card = staffPage.locator('#case-list .case-card-btn').first();
    await card.hover();
    const styles = await staffPage.evaluate(() => {
      const btn = document.querySelector('#case-list .case-card-btn');
      const name = btn?.querySelector('.case-card-name');
      return {
        bg: getComputedStyle(btn).backgroundColor,
        btnColor: getComputedStyle(btn).color,
        nameColor: getComputedStyle(name).color,
      };
    });
    const parseRgb = (s) => (/rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(s) || []).slice(1, 4).map(Number);
    const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const bgLum = lum(parseRgb(styles.bg));
    const fgLum = lum(parseRgb(styles.nameColor));
    assert.ok(Math.abs(bgLum - fgLum) >= 90, `${themeMode} card hover contrast too low: bg=${styles.bg} name=${styles.nameColor}`);
  };
  await checkCardHoverContrast('light');
  await checkCardHoverContrast('dark');
  await staffPage.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

  // 5. Autonomous flow with 0-10 scale intensity persistence -> non-PII /remise Aperçu never leaks name, RAMQ, or photo.
  const autoPage = await patientCtx.newPage();
  await autoPage.goto(`${origin}/formulaire`);
  await autoPage.locator('#public-reason').fill('Douleur au dos depuis 3 jours');
  await autoPage.locator('#intake-photo-input').setInputFiles({
    name: 'rash.png',
    mimeType: 'image/png',
    buffer: Buffer.from(SAMPLE_PNG_BASE64, 'base64'),
  });
  await autoPage.locator('#intake-photo-preview-wrap').waitFor({ state: 'visible' });
  await autoPage.locator('#stage-next').click();
  await autoPage.locator('#ai-questions-host .ai-question-card').first().waitFor({ state: 'visible' });
  const scaleCard = autoPage.locator('#ai-questions-host .ai-question-card', { has: autoPage.locator('.ai-scale-group') });
  assert.equal(await scaleCard.count(), 1);
  const pill7 = scaleCard.locator('.ai-scale-group button[data-value="7"]');
  await pill7.click();
  assert.equal(await pill7.getAttribute('aria-pressed'), 'true');
  assert.match(await scaleCard.locator('.ai-scale-value').innerText(), /7 \/ 10/);
  await autoPage.locator('#stage-next').click();
  await autoPage.locator('#stage-next').click();
  await autoPage.locator('#private-firstName').fill('Autonome');
  await autoPage.locator('#private-lastName').fill('Privee');
  await autoPage.locator('#private-phone').fill('5145550199');
  await autoPage.locator('#private-ramq').fill('PRIA90010100');
  await autoPage.locator('#private-sex').selectOption('other');
  await autoPage.locator('#stage-next').click();
  await autoPage.locator('#stage-review').waitFor({ state: 'visible' });
  assert.match(await autoPage.locator('#review-summary').innerText(), /7\/10/);
  await autoPage.locator('#storage-consent').check();
  await autoPage.locator('#handoff-submit').click();
  await autoPage.locator('#handoff-link').waitFor({ state: 'visible' });
  const remUrl = await autoPage.locator('#handoff-link').getAttribute('href');

  const visitorCtx = await openContext({ width: 390, height: 844 });
  const visitorPage = await visitorCtx.newPage();
  await visitorPage.goto(remUrl);
  await visitorPage.locator('#apercu-panel').waitFor({ state: 'visible' });
  const apercuHtml = await visitorPage.locator('#apercu-panel').innerHTML();
  const apercuText = await visitorPage.locator('#apercu-panel').innerText();
  assert.match(apercuText, /Consultation/);
  assert.match(apercuText, /Douleur au dos depuis 3 jours/);
  assert.doesNotMatch(apercuText, /Autonome|Privee|PRIA90010100|5145550199/);
  assert.doesNotMatch(apercuHtml, /data:image\//);

  assert.ok(aiPayloads.length >= 4, `expected captured AI endpoint calls, got ${aiPayloads.length}`);
  const combinedAiPayloads = aiPayloads.map((p) => `${p.path}:${p.body}`).join('\n');
  assert.doesNotMatch(
    combinedAiPayloads,
    /Léa|Tremblay|TREL92051200|5145550133|Autonome|Privee|PRIA90010100|5145550199|data:image\//i,
    'zero patient PII or base64 photo ever sent to AI endpoints',
  );

  assert.deepEqual(errors, []);
  console.log('PASS ai-intake-browser: email signup, dual QR, 5-step Clinixio flow, live alert, Décision rapide, Boîte à outils & non-PII Aperçu');
} finally {
  await browser.close();
  await runner.mf.dispose();
  await fs.rm(dir, { recursive: true, force: true });
}
