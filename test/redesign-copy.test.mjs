// Founder redesign S1/S2 copy parity: eight locales, exact consent elements and no retired labels.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { INTAKE_COPY } from '../clinical/consultation/intake-copy.mjs';
import { CATALOG } from '../clinical/consultation/i18n.mjs';

const LOCALES = ['fr', 'en', 'vi', 'es', 'el', 'it', 'zh-Hans', 'zh-Hant'];

async function handoffCopy() {
  const source = (await fs.readFile(new URL('../site/consultation-handoff-copy.js', import.meta.url), 'utf8'))
    .replace("import { HANDOFF_COPY } from '/handoff-copy.js';", 'const HANDOFF_COPY = new Proxy({}, { get: () => ({}) });')
    .replace(/^export /gm, '');
  const context = vm.createContext({});
  vm.runInContext(source + '\n;globalThis.__copy = handoffCopy;', context);
  return vm.runInContext('__copy', context);
}

test('all eight locales carry the S1/S2 consultation copy and both consent elements', async () => {
  const copy = await handoffCopy();
  for (const locale of LOCALES) {
    const values = copy(locale);
    assert.equal(typeof values.title, 'string', locale);
    assert.equal(typeof values.intro, 'string', locale);
    assert.equal(typeof values.create, 'string', locale);
    assert.equal(typeof values.show, 'string', locale);
    assert.match(values.storage, /30/, `${locale} storage states the 30-minute window`);
    assert.match(values.qrLabel, /QR|二维码|二維碼/i, `${locale} QR label exists`);
    assert.match(values.qrNotice, /30/, `${locale} QR notice states the 30-minute window`);
    assert.notEqual(values.storage, values.share, `${locale} consents stay distinct`);
    assert.match(values.share, /pharmac|farmac|φαρμακ|药房|藥局|nhà thuốc/i, `${locale} sharing names the pharmacy`);
    assert.match(values.emergency, /911/, locale);
    assert.match(values.emergency, /811/, locale);
  }
  const fr = copy('fr');
  assert.equal(fr.title, 'Demande de consultation');
  assert.equal(fr.intro, 'Remplissez le formulaire et remettez-le à votre pharmacien.');
  assert.equal(fr.create, 'Finaliser mon formulaire');
  assert.equal(fr.visit, 'Présenter ce formulaire au pharmacien');
  assert.equal(fr.storage, 'J’accepte que PharmaSoins conserve ce formulaire chiffré pendant 30 minutes pour préparer ma demande. Je peux annuler ce code avant.');
  assert.equal(fr.share, 'J’accepte de partager ce formulaire avec la pharmacie à laquelle je présente ce code.');
  assert.equal(fr.qrLabel, 'Code QR de votre formulaire');
});

test('retired test-mode and validation copy is gone from the eight patient catalogs', () => {
  for (const locale of LOCALES) {
    assert.equal(INTAKE_COPY[locale].validationNotice, undefined, locale);
    assert.equal(CATALOG[locale].fields.allergies.includes('('), false, `${locale} allergies label is plain`);
    assert.equal(CATALOG[locale].questions.reason.hint, '', `${locale} reason hint is removed`);
    assert.doesNotMatch(INTAKE_COPY[locale].title, /test|démo|fictif/i, locale);
  }
  assert.equal(INTAKE_COPY.fr.formTitle, 'Demande de consultation');
  assert.equal(INTAKE_COPY.fr.review, 'Relire mes réponses');
});
