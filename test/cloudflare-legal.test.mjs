// Public legal/notice checks for the Cloudflare slice. These are content checks, not legal approval.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { currentTerms, TERMS_VERSION, TERMS_STATUS } from '../cloudflare/worker/terms.mjs';
import { readiness } from '../cloudflare/worker/readiness.mjs';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('the participation conditions are labelled a draft and never claim legal validation', async () => {
  const page = read('site/conditions.html');
  const doc = read('docs/legal/conditions-participation-pharmacie.md');
  for (const text of [page, doc]) {
    assert.match(text, /brouillon|draft/i);
    assert.match(text, /non validé|not legal advice|non validée/i);
    assert.match(text, /préjudice corporel|faute lourde/);
    assert.match(text, /aucun délai|no transmission or response time/i);
    assert.doesNotMatch(text, /Loi 25 conforme|Loi 25 compliant|entièrement conforme|certifié/i);
    assert.doesNotMatch(text, /renonciation totale|waive all liability|libère de toute responsabilité/i);
  }
  assert.match(page, /href="\/inscription"/);
  assert.match(page, /href="\/formulaire\?lang=fr"/);
});

test('the patient notice appears once on /patient and never repeats inside the intake', () => {
  const patient = read('site/patient.html');
  const html = read('site/formulaire.html');
  const script = read('site/intake.js');
  const notice = patient.indexOf('class="safety"');
  assert.ok(notice > 0, 'the notice is present on /patient');
  assert.equal((patient.match(/class="safety"/g) ?? []).length, 1, 'the notice appears once');
  assert.doesNotMatch(html, /non-urgent-notice|tracking-safety|class="safety"/, 'intake carries no repeated 911/811 notice');
  assert.match(script, /nonUrgentNotice:/);
  for (const key of ['fr', 'en', 'vi', 'es', 'el', 'it', "'zh-Hans'", "'zh-Hant'"]) {
    assert.ok(script.includes(`${key}: {`), key);
  }
  assert.match(script, /911/);
  assert.match(script, /811/);
});

test('registration requires explicit, unpreselected terms and authority acknowledgements', () => {
  const html = read('site/inscription.html');
  for (const id of ['r-terms', 'r-authority']) {
    assert.match(html, new RegExp(`<input type="checkbox" id="${id}"`));
    assert.doesNotMatch(html, new RegExp(`id="${id}"[^>]*checked`));
  }
  assert.match(html, /Je confirme être autorisé à inscrire cette pharmacie\./);
  assert.doesNotMatch(html, /accès téléphonique indépendant/);
  assert.match(html, /href="\/conditions"/);
  assert.match(html, /id="terms-version"/);
  const script = read('site/register.js');
  assert.match(script, /if \(!\$\('r-terms'\)\.checked\)/);
  assert.match(script, /if \(!\$\('r-authority'\)\.checked\)/);
  assert.match(script, /authority: true/);
  assert.match(script, /termsVersion: \$\('terms-version'\)\.textContent/);
  assert.doesNotMatch(script, /hash:/, 'the client never supplies the terms hash');
});

test('the served terms payload is the same draft version and stays unapproved', async () => {
  const terms = await currentTerms();
  assert.equal(terms.version, TERMS_VERSION);
  assert.equal(terms.status, TERMS_STATUS);
  assert.equal(terms.legalReview.state, 'pending');
  assert.match(terms.hash, /^[a-f0-9]{64}$/);
  assert.match(read('site/conditions.html'), new RegExp(TERMS_VERSION));
  // The encryption paragraph describes envelope encryption and the central key/JS trust limit; it
  // must not claim an unconditional end-to-end encryption of the whole service.
  const encryption = terms.encryption.join(' ');
  assert.match(encryption, /chiffrées entre le navigateur et le connecteur/);
  assert.match(encryption, /ne garantit pas un chiffrement de bout en bout du service complet/);
  assert.match(encryption, /poste central compromis/);
  assert.doesNotMatch(encryption, /sont chiffrées de bout en bout entre le navigateur/);
  assert.match(read('site/conditions.html'), /ne garantit\s+pas un chiffrement de bout en bout du service complet/);
});

test('readiness is hard-blocked and a config flag is reported, not honoured', () => {
  const base = readiness({});
  assert.equal(base.realPatientReady, false);
  assert.ok(base.gates.length >= 10);
  assert.ok(base.gates.every((gate) => gate.status === 'unresolved'));
  const attempted = readiness({ REAL_PATIENT_READY: 'true', REAL_PATIENT_DATA: 'true' });
  assert.equal(attempted.realPatientReady, false);
  assert.deepEqual(attempted.ignoredReadinessConfiguration.sort(), ['REAL_PATIENT_DATA', 'REAL_PATIENT_READY']);
});
