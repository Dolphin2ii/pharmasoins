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
    assert.match(values.storage, /48/, `${locale} storage states the 48-hour window`);
    assert.match(values.qrLabel, /QR|二维码|二維碼/i, `${locale} QR label exists`);
    assert.match(values.qrNotice, /48/, `${locale} QR notice states the 48-hour window`);
    assert.equal(typeof values.codeNoHealth, 'string', `${locale} code-no-health notice`);
    assert.equal(typeof values.retentionNote, 'string', `${locale} retention distinction`);
    assert.notEqual(values.storage, values.share, `${locale} consents stay distinct`);
    assert.match(values.share, /pharmac|farmac|φαρμακ|药房|藥局|nhà thuốc/i, `${locale} sharing names the pharmacy`);
  assert.match(values.storage, /supprim|delete|xóa|elimin|διαγράψ|删除|刪除/i, `${locale} storage keeps the deletion right`);
    assert.match(values.emergency, /911/, locale);
    assert.match(values.emergency, /811/, locale);
  }
  const fr = copy('fr');
  assert.equal(fr.title, 'Demande de consultation');
  assert.equal(fr.intro, 'Remplissez le formulaire et remettez-le à votre pharmacien.');
  assert.equal(fr.create, 'Finaliser mon formulaire');
  assert.equal(fr.visit, 'Présenter ce formulaire au pharmacien');
  assert.equal(fr.storage, 'J’accepte que PharmaSoins conserve ce formulaire chiffré jusqu’à 48 heures pour préparer ma demande. Je peux le supprimer avant.');
  assert.equal(fr.share, 'J’accepte de partager ce formulaire avec la pharmacie à laquelle je présente ce code.');
  assert.equal(fr.qrLabel, 'Code QR de votre formulaire');
  assert.equal(copy('en').storage, 'I agree that PharmaSoins may store this form, encrypted, for up to 48 hours to prepare my request. I can delete it before then.');
});

async function followupCopySource() {
  const source = (await fs.readFile(new URL('../site/consultation-followup-copy.js', import.meta.url), 'utf8'))
    .replace("import { HANDOFF_LOCALES } from '/handoff-copy.js';", "const HANDOFF_LOCALES = ['fr','en','vi','es','el','it','zh-Hans','zh-Hant'];")
    .replace(/^export /gm, '');
  const context = vm.createContext({});
  vm.runInContext(source + '\n;globalThis.__followup = followupCopy;', context);
  return vm.runInContext('__followup', context);
}

test('all eight locales carry the S4 draft, requests and addendum copy', async () => {
  const copy = await followupCopySource();
  const keys = ['draftsTitle', 'draftsNote', 'sentTitle', 'sentNote', 'nonSent', 'continueDraft', 'deleteDraft',
    'emptyTwo', 'fillForm', 'savedContact', 'clearContact', 'validUntil', 'codeNoHealth', 'deleteForm',
    'editAnswers', 'claimedNotice', 'addendumTitle', 'addendumAdd', 'addendumFailed', 'addendaTitle',
    'addendumPrefix', 'createNewCode', 'expiredNew', 'revokedNew', 'renewConsentsRequired',
    'choosePrompt', 'previewConsent', 'previewNotice', 'previewButton', 'previewBanner', 'claimCta', 'claimSignin', 'patientCta',
    'previewActivate', 'professionalCta', 'fieldCategory', 'fieldCourse', 'fieldIntensity'];
  for (const locale of LOCALES) {
    const values = copy(locale);
    for (const key of keys) assert.equal(typeof values[key], 'string', `${locale} ${key}`);
  }
  const fr = copy('fr');
  assert.equal(fr.nonSent, 'Non envoyé');
  assert.equal(fr.codeNoHealth, 'Votre code ne contient aucun renseignement de santé.');
  assert.equal(fr.deleteForm, 'Supprimer ce formulaire');
  assert.equal(fr.editAnswers, 'Modifier mes réponses');
});

test('retired test-mode and validation copy is gone from the eight patient catalogs', () => {
  for (const locale of LOCALES) {
    assert.equal(INTAKE_COPY[locale].validationNotice, undefined, locale);
    assert.equal(CATALOG[locale].fields.allergies.includes('('), false, `${locale} allergies label is plain`);
    assert.equal(CATALOG[locale].questions.reason.hint, '', `${locale} reason hint is removed`);
    assert.doesNotMatch(INTAKE_COPY[locale].title, /test|démo|fictif/i, locale);
    assert.doesNotMatch(INTAKE_COPY[locale].safety, /48/, `${locale} safety has no 48-hour response deadline`);
  }
  assert.equal(INTAKE_COPY.fr.formTitle, 'Demande de consultation');
  assert.equal(INTAKE_COPY.fr.review, 'Relire mes réponses');
});
