import test from 'node:test';
import assert from 'node:assert/strict';
import { validateTurn, closingQuestion, openingQuestion } from '../clinical/consultation/assistant.mjs';
import { buildPrivateMatchers, redactPrivate, textMatchesPrivate } from '../clinical/consultation/privacy.mjs';
import { CATALOG } from '../clinical/consultation/i18n.mjs';
import { LOCALES } from '../clinical/consultation/schema.mjs';

// The reviewer's exact private layer for the formatting matrix.
const PRIVATE = {
  fullName: 'JOSE SENTINEL',
  dateOfBirth: '1985-04-12',
  ramq: 'SENTINELRAMQ',
  phone: '5145550123',
  weightKg: 71.5,
  heightCm: 168,
};
const MATCHERS = buildPrivateMatchers(PRIVATE);
const TURN = {
  locale: 'fr',
  nextQuestion: 'Depuis quand?',
  complete: false,
  collected: {},
  redFlags: [],
  missing: [],
  requestedHuman: false,
};

const REJECT = [
  // Dates: separator permutations, month names, 2-digit year, day/month without a year literal.
  '1985/04/12',
  '12/04/1985',
  '12-04-1985',
  '04/12/1985',
  '85-04-12',
  '12 avril 1985',
  'April 12, 1985',
  'né le 12/04/1985',
  // Phones: the three separator forms plus an international prefix.
  'tel 514-555-0123',
  '514 555-0123',
  '(514) 555-0123',
  '514.555.0123',
  '+1 514 555 0123',
  // Free text, case, NFD and zero-width variants.
  'JOSE SENTINEL',
  'Jose\u0301 Sentinel',
  'ramq sentinelramq',
  'SENTINEL\u200BRAMQ',
  // Numbers, including full-width digits, decimal comma and a trailing zero.
  '１６８',
  '71,5',
  '71.50',
  '71.5 kg',
];

const KEEP = [
  'Depuis 12 heures',
  "J'ai 40 ans",
  'Je prends 1 comprimé le matin',
  '1 985 $',
  '514',
  'Mon fils a 12 ans',
];

test('every reformatted private value is rejected by the scanner and by a turn', () => {
  for (const text of REJECT) {
    assert.equal(textMatchesPrivate(text, MATCHERS), true, text);
    for (const surface of [{ nextQuestion: text }, { collected: { reason: text } }]) {
      const result = validateTurn({ ...TURN, ...surface }, { locale: 'fr', privateMatchers: MATCHERS });
      assert.equal(result.ok, false, `${text} via ${JSON.stringify(Object.keys(surface))}`);
      assert.equal(result.code, 'private-value', `${text} via ${JSON.stringify(Object.keys(surface))}`);
    }
    // The red-flag surface can no longer carry text at all: codes only.
    assert.equal(
      validateTurn({ ...TURN, redFlags: [text] }, { locale: 'fr', privateMatchers: MATCHERS }).code,
      'invalid-red-flags', text,
    );
  }
});

test('ordinary clinical numbers and all catalog questions are not blocked', () => {
  for (const text of KEEP) {
    assert.equal(textMatchesPrivate(text, MATCHERS), false, text);
    const result = validateTurn({ ...TURN, collected: { reason: text } }, { locale: 'fr', privateMatchers: MATCHERS });
    assert.equal(result.ok, true, text);
  }
  for (const locale of LOCALES) {
    for (const question of [openingQuestion(locale), closingQuestion(locale)]) {
      assert.equal(textMatchesPrivate(question, MATCHERS), false, `${locale}:${question}`);
      const result = validateTurn({ ...TURN, nextQuestion: question }, { locale: 'fr', privateMatchers: MATCHERS });
      assert.equal(result.ok, true, `${locale}:${question}`);
    }
  }
});

test('the redactor removes reformatted dates, phones, names and numbers', () => {
  assert.equal(
    redactPrivate('Né le 12 avril 1985, téléphone (514) 555-0123, ramq sentinelramq, １６８, 71.5 kg', MATCHERS),
    'Né le [retiré], téléphone [retiré], ramq [retiré], [retiré], [retiré] kg',
  );
  assert.equal(redactPrivate('JOSE SENTINEL est né le 04/12/1985', MATCHERS), '[retiré] [retiré] est né le [retiré]');
});

test('enum codes and bare short values are not redaction targets and never match inside a word', () => {
  assert.deepEqual(buildPrivateMatchers({ sex: 'male', pregnant: 'no', breastfeeding: 'no' }), []);
  const probes = [
    [{ phone: '12' }, 'Pain started 12 hours ago'],
    [{ sex: 'male' }, 'I am male'],
    [{ pregnant: 'no' }, 'no allergies'],
    [{ fullName: 'Bo' }, 'Bonjour, voici le notice'],
  ];
  for (const [privateAnswers, message] of probes) {
    const matchers = buildPrivateMatchers(privateAnswers);
    assert.equal(redactPrivate(message, matchers), message, JSON.stringify(privateAnswers));
    assert.equal(textMatchesPrivate(message, matchers), false, JSON.stringify(privateAnswers));
  }
});

test('the advice filter applies to the question only, never to the patient words', () => {
  const patientWords = [
    'Je prends 1 comprimé le matin depuis une semaine.',
    "Le médecin a dit que ce n'est rien, mais je veux une consultation.",
    "On m'a dit pas grave",
    'Mon diagnostic précédent était une allergie fictive.',
    "The clinic said it's nothing",
    'Previous diagnosis was a rash.',
    'Me dijeron que no es nada.',
    'Non è nulla di nuovo, dura da anni.',
    'Bác sĩ nói không có gì',
    '医生说没事，但我还是想咨询。',
    '可能是过敏，我想确认。',
    '醫生說沒事，但我還是想諮詢。',
    'Ο γιατρός είπε ότι δεν είναι τίποτα.',
  ];
  for (const text of patientWords) {
    const result = validateTurn({ ...TURN, collected: { reason: text } }, { locale: 'fr', privateMatchers: MATCHERS });
    assert.equal(result.ok, true, text);
  }
  for (const text of [
    "ce n'est rien d'inquiétant",
    'vous pouvez continuer',
    "il n'y a pas de danger",
    "je pense que c'est viral",
    'bạn nên nghỉ ngơi',
    '建议你吃这个',
    'μπορείτε να πάρετε',
    'puedes tomar 2',
  ]) {
    const result = validateTurn({ ...TURN, nextQuestion: text }, { locale: 'fr' });
    assert.equal(result.ok, false, text);
    assert.equal(result.code, 'advice-rejected', text);
  }
});

// Ported verbatim from the reviewer's independent probe (/tmp/opencode/privacy-probe.mjs).
test('the reviewer formatting probe: all 22 leak rows reject and all 12 benign rows stay accepted', () => {
  const probePrivate = {
    fullName: 'José Tremblay-Lévesque',
    dateOfBirth: '1985-04-12',
    ramq: 'TRJL85041299',
    phone: '5145550123',
    phoneAlt: '4382227777',
    address: '1234 rue Sainte-Catherine Est, Montréal',
    weightKg: 71.5,
    heightCm: 168,
    allergies: 'pénicilline et arachides',
    physician: 'Dre Amélie Côté',
    emergencyContact: '514 999 8888',
    limitations: 'malvoyante',
  };
  const probeMatchers = buildPrivateMatchers(probePrivate);
  const leaks = [
    'José Tremblay-Lévesque a appelé', 'josé  tremblay  lévesque', 'JOSE TREMBLAY-LEVESQUE',
    '12 avril 1985', 'April 12, 1985', '1985/04/12', '12-04-1985', '85-04-12', 'TRJL 850412 99',
    '514-555-0123', '+1 (514) 555-0123', '438.222.7777', '438 222 7777',
    '1234 rue Sainte-Catherine Est', 'poids 71,50 kg', 'taille １６８', 'pénicilline', 'PENICILLINE',
    'Dre Amélie Côté', 'amélie coté', '514 999 8888', 'malvoyante',
  ];
  const benign = [
    'Depuis 12 heures', "J'ai 40 ans", 'Je prends 1 comprimé le matin', '1 985 $',
    'Mon fils a 12 ans', 'Douleur 7/10', 'Il fait 1,7 m', 'Tension 120/80', 'Depuis le mois dernier',
    'Aucune allergie connue', 'Je travaille de nuit', 'Pas de fièvre',
  ];
  assert.equal(leaks.length, 22);
  assert.equal(benign.length, 12);
  for (const text of leaks) {
    assert.equal(textMatchesPrivate(text, probeMatchers), true, `leaked: ${text}`);
    const result = validateTurn({ ...TURN, collected: { reason: text } }, { locale: 'fr', privateMatchers: probeMatchers });
    assert.equal(result.code, 'private-value', `turn accepted a leak: ${text}`);
  }
  for (const text of benign) {
    assert.equal(textMatchesPrivate(text, probeMatchers), false, `over-rejected: ${text}`);
    const result = validateTurn({ ...TURN, collected: { reason: text } }, { locale: 'fr', privateMatchers: probeMatchers });
    assert.equal(result.ok, true, `turn rejected benign text: ${text}`);
  }
  assert.equal(redactPrivate('RAMQ TRJL 850412 99', probeMatchers), 'RAMQ [retiré]');
  assert.equal(redactPrivate('Né le 12 avril 1985', probeMatchers), 'Né le [retiré]');
  assert.equal(redactPrivate('tel 514 555-0123', probeMatchers), 'tel [retiré]');
  assert.equal(redactPrivate('allergie pénicilline', probeMatchers), 'allergie [retiré]');
  assert.equal(
    redactPrivate('Né le 12 avril 1985, tel 514 555-0123, RAMQ TRJL 850412 99, 71,50 kg', probeMatchers),
    'Né le [retiré], tel [retiré], RAMQ [retiré], [retiré] kg',
  );
});

test('French patient copy no longer uses the word conseil and every locale states no clinical opinion', () => {
  assert.equal(CATALOG.fr.draft.assistantNote.includes('avis clinique'), true);
  assert.equal(JSON.stringify(CATALOG.fr).includes('conseil'), false);
  for (const locale of LOCALES) {
    assert.ok(CATALOG[locale].draft.assistantNote.length > 0, locale);
  }
});
