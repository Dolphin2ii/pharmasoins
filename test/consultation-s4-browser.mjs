// Slice S4 browser checks: 7-day device drafts, opt-in saved contact details, two-list /demandes,
// pre-claim edit/delete on /remise, post-claim addendum on /remise and /tableau, and a fresh code
// after cancellation or expiry.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
import { buildPages, CSP } from '../scripts/build-pages.mjs';
import { consultationWorker, derivationKey, fixtureOtp, origin, prefix } from './helpers/consultation-handoff.mjs';

const runner = await consultationWorker();
await runner.set({
  CONSULTATION_PHARMACY_MODE: 'isolated-fixtures',
  CONSULTATION_FIXTURE_DRAFT_MINUTES: '2880',
  CONSULTATION_FIXTURE_CASE_MINUTES: '8000',
  CONSULTATION_FIXTURE_RECOVERY_MINUTES: '10',
});
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'consultation-s4-browser-'));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
const out = buildPages({ outDir: path.join(dir, 'dist') });
const errors = [];
let delayPath = '';
const ramq = 'ABCD95031500';
const token = () => randomBytes(32).toString('hex');

async function context(viewport = { width: 1440, height: 900 }) {
  const session = await browser.newContext({ viewport });
  session.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
  await session.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) throw new Error('third-party request: ' + url.origin);
    if (url.pathname.startsWith('/relay/v1/handoff/') || url.pathname === '/relay/v1/client-config') {
      if (delayPath && url.pathname.endsWith(delayPath)) await new Promise((resolve) => setTimeout(resolve, 500));
      const result = await runner.proxy(new Request(url, {
        method: req.method(), headers: await req.allHeaders(), body: req.postData() || undefined,
      }));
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

const api = (action, body, cookie) => runner.proxy(new Request(origin + prefix + action, {
  method: body ? 'POST' : 'GET',
  headers: { ...(body && { origin, 'content-type': 'application/json' }), ...(cookie && { cookie }) },
  body: body ? JSON.stringify(body) : undefined,
}));
const cookieFrom = (response) => response.headers.get('set-cookie').split(';')[0];
const valueOf = (cookie) => cookie.split('=')[1];

function form(reason = 'Fictional S4 browser reason') {
  return {
    attempt: token(), locale: 'fr', intent: null, storageConsent: true, shareConsent: true,
    identity: { fullName: 'Fictional Browser', phone: '5145550199', ramq, dateOfBirth: '1995-03-15' },
    answers: { reason },
  };
}

async function newRequest(body = form()) {
  const owner = cookieFrom(await api('session', {}));
  const created = await (await api('requests', body, owner)).json();
  assert.ok(created.ok, JSON.stringify(created));
  return { owner, ownerToken: valueOf(owner), ...created };
}

async function newRequestWith(owner, body = form()) {
  const created = await (await api('requests', body, owner)).json();
  assert.ok(created.ok, JSON.stringify(created));
  return { owner, ownerToken: valueOf(owner), ...created };
}

try {
  // 1. Draft save, resume, RAMQ exclusion, contact opt-in and one-click clearing.
  const owner = await context({ width: 390, height: 844 });
  const page = await owner.newPage();
  await page.goto(origin + '/intake?lang=fr');
  await page.locator('#private-fullName').waitFor();
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => localStorage.getItem('ps_consultation_draft_v1')), null, 'a blank open creates no ghost draft');
  assert.match(await page.locator('#save-contact-field').innerText(), /appareil/);
  await page.locator('#private-fullName').fill('Fictional Browser');
  await page.locator('#private-phone').fill('5145550199');
  await page.locator('#private-ramq').fill(ramq);
  await page.locator('#stage-next').click();
  await page.locator('#stage-1').waitFor();
  await page.locator('#save-later').click();
  await page.waitForFunction(() => document.querySelector('#draft-notice').textContent.includes('partagé'));
  await page.waitForTimeout(700);
  const stored = await page.evaluate(() => ({ draft: localStorage.getItem('ps_consultation_draft_v1'), contact: localStorage.getItem('ps_consultation_contact_v1') }));
  assert.ok(stored.draft);
  assert.ok(!stored.draft.includes(ramq), 'draft never contains the RAMQ number');
  const parsed = JSON.parse(stored.draft);
  assert.equal(parsed.identity.ramq, undefined);
  assert.equal(parsed.identity.sex, undefined);
  assert.equal(parsed.stage, 1);
  assert.equal(stored.contact, null);

  const preserve = await owner.newPage();
  await preserve.goto(origin + '/intake?lang=fr');
  await preserve.locator('#private-fullName').waitFor();
  await preserve.waitForTimeout(800);
  assert.equal(await preserve.evaluate(() => localStorage.getItem('ps_consultation_draft_v1')), stored.draft,
    'a non-resume open does not wipe the saved draft');
  await preserve.close();

  await page.goto(origin + '/intake?lang=fr&reprendre=1');
  await page.waitForFunction(() => /Étape 2 sur 5/.test(document.querySelector('#step-count').textContent));
  assert.equal(await page.locator('#private-fullName').inputValue(), 'Fictional Browser');
  assert.match(await page.locator('#step-count').innerText(), /Étape 2 sur 5/);
  assert.match(await page.locator('#draft-notice').innerText(), /RAMQ n’est pas enregistré/);
  await page.locator('#stage-back').click();
  await page.locator('#private-ramq').fill(ramq);
  await page.locator('#save-contact').check();
  await page.locator('#stage-next').click();
  await page.locator('#stage-1').waitFor();
  const contact = await page.evaluate(() => localStorage.getItem('ps_consultation_contact_v1'));
  assert.ok(contact);
  assert.ok(!contact.includes(ramq), 'saved contact never contains the RAMQ number');
  await page.locator('#clear-draft').click();
  await page.waitForTimeout(700);
  assert.equal(await page.evaluate(() => localStorage.getItem('ps_consultation_draft_v1')), null, 'clear-draft cancels the pending timer');
  await page.reload();
  await page.locator('#private-fullName').waitFor();
  assert.equal(await page.locator('#private-fullName').inputValue(), 'Fictional Browser');
  assert.match(await page.locator('#contact-notice').innerText(), /préremplies/);
  await page.locator('#clear-contact').click();
  await page.reload();
  await page.locator('#private-fullName').waitFor();
  assert.equal(await page.locator('#private-fullName').inputValue(), '');
  await page.close();

  // 2. A submitted request appears only in the sent list; a draft appears only in the draft list.
  const draftPage = await (await context({ width: 390, height: 844 })).newPage();
  await draftPage.goto(origin + '/intake?lang=fr');
  await draftPage.locator('#private-fullName').fill('Fictional Draft');
  await draftPage.locator('#private-phone').fill('5145550199');
  await draftPage.locator('#private-ramq').fill(ramq);
  await draftPage.locator('#stage-next').click();
  await draftPage.locator('#save-later').click();
  await draftPage.goto(origin + '/intake?lang=fr&reprendre=1');
  await draftPage.waitForFunction(() => /Étape 2 sur 5/.test(document.querySelector('#step-count').textContent));
  await draftPage.locator('#public-reason').fill('Fictional draft reason');
  for (let stage = 1; stage < 4; stage += 1) await draftPage.locator('#stage-next').click();
  await draftPage.locator('#storage-consent').check();
  await draftPage.locator('#share-consent').check();
  let missingRamqPosts = 0;
  draftPage.on('request', (request) => { if (request.url().endsWith('/handoff/requests')) missingRamqPosts += 1; });
  await draftPage.locator('#handoff-submit').click();
  await draftPage.waitForTimeout(600);
  assert.equal(missingRamqPosts, 0, 'missing RAMQ never reaches a generic POST 400');
  assert.equal(await draftPage.locator('#stage-0').isVisible(), true);
  assert.equal(await draftPage.locator('#private-ramq').getAttribute('aria-invalid'), 'true');
  const requestPage = await owner.newPage();
  await requestPage.goto(origin + '/intake?lang=fr');
  await requestPage.locator('#private-fullName').fill('Fictional Sent');
  await requestPage.locator('#private-phone').fill('5145550199');
  await requestPage.locator('#private-ramq').fill(ramq);
  await requestPage.locator('#stage-next').click();
  await requestPage.locator('#public-reason').fill('Fictional sent reason');
  for (let stage = 1; stage < 4; stage += 1) await requestPage.locator('#stage-next').click();
  await requestPage.locator('#storage-consent').check();
  await requestPage.locator('#share-consent').check();
  const [receipt] = await Promise.all([
    requestPage.waitForResponse((response) => response.url().endsWith('/handoff/requests')),
    requestPage.locator('#handoff-submit').click(),
  ]);
  assert.equal(receipt.status(), 201);
  await requestPage.locator('#handoff-link').waitFor();
  await requestPage.locator('#receipt-preview').waitFor();
  await requestPage.locator('#receipt-preview-consent').check();
  await requestPage.locator('#receipt-preview-enable').click();
  await requestPage.waitForFunction(() => !document.querySelector('#receipt-preview-result')?.hidden
    || document.querySelector('#receipt-preview-status')?.textContent.length > 0);
  if (await requestPage.locator('#receipt-preview-result').isHidden()) {
    console.log('preview-enable status:', await requestPage.locator('#receipt-preview-status').innerText());
  }
  await requestPage.locator('#receipt-preview-result').waitFor();
  assert.match(await requestPage.locator('#receipt-preview-link').getAttribute('href'), /#r=[a-f0-9]{64}&p=[a-f0-9]{64}$/);
  assert.match(await requestPage.locator('#handoff-code-notice').innerText(), /ne contient aucun renseignement de santé/);
  const href = await requestPage.locator('#handoff-link').getAttribute('href');
  await requestPage.waitForTimeout(700);
  const browserStorage = await requestPage.evaluate(() => ({
    draft: localStorage.getItem('ps_consultation_draft_v1'),
    contact: localStorage.getItem('ps_consultation_contact_v1'),
    pending: sessionStorage.getItem('aipharmagent.pending-submit'),
    sessionDump: JSON.stringify({ ...sessionStorage }),
  }));
  for (const value of Object.values(browserStorage)) assert.ok(!String(value ?? '').includes(ramq), 'no browser storage keeps the RAMQ number');
  assert.equal(browserStorage.draft, null, 'a successful send clears the local draft');
  await requestPage.goto(origin + '/demandes?lang=fr');
  await requestPage.locator('#requests').waitFor();
  assert.equal(await requestPage.locator('#drafts-section').isVisible(), false);
  assert.match(await requestPage.locator('#requests').innerText(), /Demande/);
  assert.doesNotMatch(await requestPage.locator('#requests').innerText(), /Non envoyé/);
  await draftPage.goto(origin + '/demandes?lang=fr');
  await draftPage.locator('#drafts-title').waitFor();
  assert.match(await draftPage.locator('#drafts-list').innerText(), /Non envoyé/);
  assert.match(await draftPage.locator('#drafts-list').innerText(), /Continuer/);
  await draftPage.locator('#drafts-list button').click();
  await draftPage.waitForFunction(() => document.querySelector('#message').textContent.includes('Brouillon supprimé'));
  assert.equal(await draftPage.locator('#drafts-section').isVisible(), false);
  assert.match(await draftPage.locator('#message').innerText(), /Brouillon supprimé/);
  await draftPage.close();

  // 3. Unclaimed delete removes the form and its old QR.
  const deletePage = await owner.newPage();
  await deletePage.goto(href);
  await deletePage.locator('#patient').click();
  await deletePage.locator('#patient-details').waitFor();
  assert.equal(await deletePage.locator('#delete-form').isVisible(), true);
  assert.equal(await deletePage.locator('#edit-answers').isVisible(), true);
  await deletePage.locator('#delete-form').click();
  await deletePage.waitForFunction(() => document.querySelector('#message').textContent.includes('supprimé'));
  await deletePage.goto(href);
  await deletePage.locator('#patient').click();
  await deletePage.waitForFunction(() => document.querySelector('#message').textContent.includes('appareil'));
  assert.equal(await deletePage.locator('#patient-details').isVisible(), false);
  await deletePage.close();

  // 4. Pre-claim edit rotates the reference and the old QR is refused.
  const edit = await newRequest();
  const editContext = await context();
  await editContext.addCookies([{ name: '__Host-ps_consultation_owner', value: edit.ownerToken, domain: 'pharmasoins.ca', path: '/', secure: true, httpOnly: true, sameSite: 'Strict' }]);
  const editPage = await editContext.newPage();
  await editPage.goto(origin + '/remise?lang=fr#r=' + edit.ref);
  await editPage.locator('#patient').click();
  await editPage.locator('#patient-details').waitFor();
  await editPage.locator('#edit-answers').click();
  await editPage.locator('#private-fullName').waitFor();
  await editPage.waitForFunction(() => document.querySelector('#private-fullName')?.value === 'Fictional Browser');
  assert.equal(await editPage.locator('#private-fullName').inputValue(), 'Fictional Browser');
  await editPage.locator('#stage-next').click();
  await editPage.locator('#public-reason').fill('Fictional edited reason');
  for (let stage = 1; stage < 4; stage += 1) await editPage.locator('#stage-next').click();
  await editPage.locator('#storage-consent').check();
  await editPage.locator('#share-consent').check();
  const [edited] = await Promise.all([
    editPage.waitForResponse((response) => response.url().endsWith('/handoff/edit')),
    editPage.locator('#handoff-submit').click(),
  ]);
  assert.equal(edited.status(), 200);
  await editPage.locator('#handoff-updated').waitFor();
  assert.match(await editPage.locator('#handoff-updated').innerText(), /remplace l’ancien/);
  const newHref = await editPage.locator('#handoff-link').getAttribute('href');
  assert.notEqual(newHref, origin + '/remise#r=' + edit.ref);
  const stale = await editContext.newPage();
  await stale.goto(origin + '/remise?lang=fr#r=' + edit.ref);
  await stale.locator('#patient').click();
  await stale.waitForFunction(() => document.querySelector('#message').textContent.includes('appareil'));
  assert.equal(await stale.locator('#patient-details').isVisible(), false);
  await stale.close();
  await editPage.close();
  await editContext.close();

  // 4b. An unclaimed request opened from /demandes by case id still offers edit and delete.
  const caseOnly = await newRequest(form('Fictional case-only reason'));
  const caseContext = await context();
  await caseContext.addCookies([{ name: '__Host-ps_consultation_owner', value: caseOnly.ownerToken, domain: 'pharmasoins.ca', path: '/', secure: true, httpOnly: true, sameSite: 'Strict' }]);
  const casePage = await caseContext.newPage();
  await casePage.goto(origin + '/remise?lang=fr#case=' + caseOnly.caseId);
  await casePage.locator('#patient').click();
  await casePage.locator('#patient-details').waitFor();
  assert.equal(await casePage.locator('#edit-answers').isVisible(), true);
  assert.equal(await casePage.locator('#delete-form').isVisible(), true);
  assert.equal(await casePage.locator('#qr-actions').isVisible(), false);
  await caseContext.close();

  // 5. A cancelled code offers a fresh code with the same answers.
  const cancelled = await newRequest();
  const cancelContext = await context();
  await cancelContext.addCookies([{ name: '__Host-ps_consultation_owner', value: cancelled.ownerToken, domain: 'pharmasoins.ca', path: '/', secure: true, httpOnly: true, sameSite: 'Strict' }]);
  const cancelPage = await cancelContext.newPage();
  await cancelPage.goto(origin + '/remise?lang=fr#r=' + cancelled.ref);
  await cancelPage.locator('#patient').click();
  await cancelPage.locator('#patient-details').waitFor();
  await cancelPage.locator('#revoke').click();
  await cancelPage.waitForFunction(() => document.querySelector('#message').textContent.includes('annulé'));
  await cancelPage.goto(origin + '/remise?lang=fr#r=' + cancelled.ref);
  await cancelPage.locator('#patient').click();
  await cancelPage.locator('#create-new-code').waitFor();
  assert.equal(await cancelPage.locator('#new-code-block').isVisible(), true);
  assert.equal(await cancelPage.locator('#new-code-storage').isChecked(), false);
  assert.equal(await cancelPage.locator('#new-code-share').isChecked(), false);
  const beforeConsent = cancelPage.url();
  await cancelPage.locator('#create-new-code').click();
  await cancelPage.waitForTimeout(300);
  assert.equal(cancelPage.url(), beforeConsent);
  assert.match(await cancelPage.locator('#new-code-message').innerText(), /deux consentements/);
  await cancelPage.locator('#new-code-storage').check();
  await cancelPage.locator('#new-code-share').check();
  await cancelPage.locator('#create-new-code').click();
  await cancelPage.waitForURL((url) => url.hash !== '#r=' + cancelled.ref && /#r=[a-f0-9]{64}$/.test(url.hash));
  await cancelPage.locator('#patient-details').waitFor();
  assert.equal(await cancelPage.locator('#new-code-block').isVisible(), false);
  assert.equal(await cancelPage.locator('#qr-actions').isVisible(), true);
  assert.equal(await cancelPage.locator('#replacement').isVisible(), true);
  assert.match(await cancelPage.locator('#replacement-link').getAttribute('href'), /#r=[a-f0-9]{64}$/);
  assert.notEqual(cancelPage.url(), origin + '/remise?lang=fr#r=' + cancelled.ref);
  await cancelPage.close();
  await cancelContext.close();

  // 5b. Switching cases while archive or renewal requests are in flight must never leak the old case.
  const raceOwner = cookieFrom(await api('session', {}));
  const raceA = await newRequestWith(raceOwner, form('Fictional race A'));
  const raceB = await newRequestWith(raceOwner, form('Fictional race B'));
  const raceC = await newRequestWith(raceOwner, form('Fictional race C'));
  await api('revoke', { ref: raceA.ref }, raceOwner);
  const raceContext = await context();
  await raceContext.addCookies([{ name: '__Host-ps_consultation_owner', value: valueOf(raceOwner), domain: 'pharmasoins.ca', path: '/', secure: true, httpOnly: true, sameSite: 'Strict' }]);
  const racePage = await raceContext.newPage();
  delayPath = '/handoff/archive';
  await racePage.goto(origin + '/remise?lang=fr#r=' + raceA.ref);
  await racePage.locator('#patient').click();
  await racePage.waitForTimeout(100);
  await racePage.evaluate((hash) => { location.hash = hash; }, '#r=' + raceB.ref);
  await racePage.waitForFunction(() => !document.querySelector('#choices').hidden);
  await racePage.locator('#patient').click();
  await racePage.locator('#patient-details').waitFor();
  await racePage.waitForTimeout(800);
  assert.equal(new URL(racePage.url()).hash, '');
  assert.match(await racePage.locator('#answers').innerText(), /Fictional race B/);
  assert.doesNotMatch(await racePage.locator('#answers').innerText(), /Fictional race A/);
  assert.equal(await racePage.locator('#new-code-block').isVisible(), false);
  delayPath = '';

  await racePage.locator('#revoke').click();
  await racePage.locator('#new-code-block').waitFor();
  await racePage.locator('#new-code-storage').check();
  await racePage.locator('#new-code-share').check();
  delayPath = '/handoff/renew';
  await racePage.locator('#create-new-code').click();
  await racePage.waitForTimeout(100);
  await racePage.evaluate((hash) => { location.hash = hash; }, '#r=' + raceC.ref);
  await racePage.waitForFunction(() => !document.querySelector('#choices').hidden);
  await racePage.locator('#patient').click();
  await racePage.locator('#patient-details').waitFor();
  await racePage.waitForTimeout(800);
  assert.equal(new URL(racePage.url()).hash, '');
  assert.match(await racePage.locator('#answers').innerText(), /Fictional race C/);
  assert.doesNotMatch(await racePage.locator('#answers').innerText(), /Fictional race B/);
  assert.equal(await racePage.locator('#new-code-block').isVisible(), false);
  assert.equal(await racePage.locator('#replacement').isVisible(), false);
  delayPath = '';
  await raceContext.close();

  // 5c. A renewal screen left open past the source retention cutoff must refuse and clear its state.
  const cutoff = await newRequest(form('Fictional cutoff reason'));
  await api('revoke', { ref: cutoff.ref }, cutoff.owner);
  const cutoffContext = await context();
  await cutoffContext.addCookies([{ name: '__Host-ps_consultation_owner', value: cutoff.ownerToken, domain: 'pharmasoins.ca', path: '/', secure: true, httpOnly: true, sameSite: 'Strict' }]);
  const cutoffPage = await cutoffContext.newPage();
  await cutoffPage.goto(origin + '/remise?lang=fr#r=' + cutoff.ref);
  await cutoffPage.locator('#patient').click();
  await cutoffPage.locator('#new-code-block').waitFor();
  await cutoffPage.locator('#new-code-storage').check();
  await cutoffPage.locator('#new-code-share').check();
  await runner.db.prepare('UPDATE consultation_handoffs SET draft_expires_at = ? WHERE creation_hash = ?')
    .bind(Date.now() - 1, cutoff.caseId).run();
  const cutoffUrl = cutoffPage.url();
  await cutoffPage.locator('#create-new-code').click();
  await cutoffPage.waitForFunction(() => document.querySelector('#new-code-message').textContent.includes('plus accessibles'));
  assert.equal(cutoffPage.url(), cutoffUrl);
  assert.equal(await cutoffPage.locator('#new-code-consents').isVisible(), false);
  assert.equal(await cutoffPage.locator('#create-new-code').isVisible(), false);
  assert.equal(await cutoffPage.locator('#replacement').isVisible(), false);
  await cutoffContext.close();

  // 6. Post-claim addendum is visible to the patient and to the claiming pharmacy.
  const claimed = await newRequest(form('Fictional claimed reason'));
  const began = await (await api('pharmacy-start', { phone: '5141111111', flow: 'signup' })).json();
  const staffCookie = cookieFrom(await api('pharmacy-verify', { challenge: began.challenge, code: await fixtureOtp(derivationKey, began.challenge), authorized: true }));
  const terms = await (await api('pharmacy-terms', null, staffCookie)).json();
  assert.equal((await api('pharmacy-settings', { callbacks: false, accept: terms.hash }, staffCookie)).status, 200);
  assert.equal((await api('pharmacy-claim', { ref: claimed.ref, confirm: true }, staffCookie)).status, 200);
  assert.equal((await api('addendum', { ref: claimed.ref, text: 'Fictional dated addition' }, claimed.owner)).status, 200);

  const claimedEditContext = await context();
  await claimedEditContext.addCookies([{ name: '__Host-ps_consultation_owner', value: claimed.ownerToken, domain: 'pharmasoins.ca', path: '/', secure: true, httpOnly: true, sameSite: 'Strict' }]);
  const claimedEditPage = await claimedEditContext.newPage();
  await claimedEditPage.goto(origin + '/intake?lang=fr&modifier=' + claimed.caseId);
  await claimedEditPage.waitForFunction(() => document.querySelector('#edit-notice').textContent.includes('reçue par la pharmacie'));
  assert.match(await claimedEditPage.locator('#edit-notice').innerText(), /reçue par la pharmacie/);
  assert.equal(await claimedEditPage.locator('#private-fullName').inputValue(), '');
  await claimedEditContext.close();

  const staffContext = await context();
  await staffContext.addCookies([
    { name: '__Host-ps_consultation_owner', value: claimed.ownerToken, domain: 'pharmasoins.ca', path: '/', secure: true, httpOnly: true, sameSite: 'Strict' },
    { name: '__Host-ps_consultation_staff', value: valueOf(staffCookie), domain: 'pharmasoins.ca', path: '/', secure: true, httpOnly: true, sameSite: 'Strict' },
  ]);
  const patientView = await staffContext.newPage();
  await patientView.goto(origin + '/remise?lang=fr#r=' + claimed.ref);
  await patientView.locator('#patient').click();
  await patientView.locator('#claimed-notice').waitFor();
  assert.equal(await patientView.locator('#claimed-notice').isVisible(), true);
  assert.match(await patientView.locator('#addenda').innerText(), /Fictional dated addition/);
  assert.match(await patientView.locator('#addenda').innerText(), /Ajout du/);
  assert.equal(await patientView.locator('#edit-answers').isVisible(), false);
  assert.equal(await patientView.locator('#qr-actions').isVisible(), false);
  assert.equal(await patientView.locator('#addendum-block').isVisible(), true);
  await patientView.close();

  const dashboard = await staffContext.newPage();
  await dashboard.goto(origin + '/tableau');
  await dashboard.locator('#dashboard').waitFor();
  await dashboard.locator('#case-list button').first().click();
  await dashboard.locator('#case-answers').waitFor();
  assert.match(await dashboard.locator('#case-answers').innerText(), /ABCD 9503 1500/);
  assert.match(await dashboard.locator('#case-addenda').innerText(), /Fictional dated addition/);
  await staffContext.close();

  assert.deepEqual(errors, []);
  console.log('PASS S4 drafts, contact, demandes, edit/delete, addendum and fresh code');
} finally {
  await browser.close();
  await runner.mf.dispose();
  await fs.rm(dir, { recursive: true, force: true });
}
