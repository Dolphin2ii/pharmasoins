import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TURN_CAP, assistantStatus, buildProviderRequest, closingQuestion, createTestAssistantTransport,
  finalizeTurn, loadInstructions, openingQuestion, runAssistantTurn, staticTurn, validateTurn,
} from '../clinical/consultation/assistant.mjs';
import { LOCALES, RED_FLAG_CODES, presenceFlags } from '../clinical/consultation/schema.mjs';
import { redFlagLabel } from '../clinical/consultation/i18n.mjs';
import { buildPrivateMatchers } from '../clinical/consultation/privacy.mjs';

const PRIVATE = {
  fullName: 'Patient Fictif Assistant',
  dateOfBirth: '1985-04-12',
  phone: '555-0199',
  ramsey: 'ABCD 8504 1234',
  allergies: 'Allergie fictive aux arachides',
};
const PRESENCE = presenceFlags(PRIVATE);

const OPENING = {
  fr: 'Pour quelle raison voulez-vous consulter le pharmacien?',
  en: 'What would you like to consult the pharmacist about?',
  es: '¿Por qué motivo desea consultar al farmacéutico?',
  vi: 'Bạn muốn hỏi dược sĩ về vấn đề gì?',
  'zh-Hans': '您想就什么问题咨询药师？',
  'zh-Hant': '您想就什麼問題諮詢藥師？',
  el: 'Για ποιο λόγο θέλετε να συμβουλευτείτε τον φαρμακοποιό;',
  it: 'Per quale motivo desidera consultare il farmacista?',
};
const CLOSING = {
  fr: "Est-ce qu'il y a d'autres informations que vous voulez divulguer au pharmacien pour compléter l'analyse de votre cas?",
  en: 'Is there any other information you want to share with the pharmacist to complete the analysis of your case?',
  es: '¿Hay alguna otra información que desee compartir con el farmacéutico para completar el análisis de su caso?',
  vi: 'Bạn có thông tin nào khác muốn chia sẻ với dược sĩ để hoàn tất việc phân tích trường hợp của bạn không?',
  'zh-Hans': '您还有其他信息想告知药师，以便完成对您情况的分析吗？',
  'zh-Hant': '您還有其他資訊想告知藥師，以便完成對您情況的分析嗎？',
  el: 'Υπάρχουν άλλες πληροφορίες που θέλετε να κοινοποιήσετε στον φαρμακοποιό για να ολοκληρωθεί η ανάλυση της περίπτωσής σας;',
  it: 'Ci sono altre informazioni che desidera comunicare al farmacista per completare l\'analisi del suo caso?',
};

const VALID = {
  locale: 'fr',
  nextQuestion: 'Depuis quand ressentez-vous cela?',
  complete: false,
  collected: {
    reason: 'Démangeaisons au bras.',
    forSelf: true,
    chronology: { onset: 'depuis deux jours', course: 'progressif', alreadyConsulted: null, familyDoctorAware: null },
    symptoms: {
      location: 'bras', quality: 'démangeaison', intensity: 4, onsetCircumstances: '',
      aggravating: '', relieving: '', associated: ['aucun autre symptôme'],
    },
    products: [{ name: 'crème fictive', tried: true, duration: 'un jour', effect: 'partiel' }],
    context: { labs: '', support: '', preferences: '' },
  },
  redFlags: [],
  missing: ['onset'],
  requestedHuman: false,
};

function captureTransport(responses) {
  const calls = [];
  let index = 0;
  const transport = createTestAssistantTransport(async (payload) => {
    calls.push(payload);
    const value = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (value instanceof Error) throw value;
    return typeof value === 'string' ? value : JSON.stringify(value);
  });
  return { transport, calls, get count() { return calls.length; } };
}

test('the instruction file is loaded at runtime with its version line preserved', () => {
  const instructions = loadInstructions();
  assert.match(instructions.version, /^Version: 2 \(2026-11-15\)/);
  assert.match(instructions.source, /Required closing question/);
  for (const locale of LOCALES) {
    assert.equal(openingQuestion(locale), OPENING[locale], locale);
    assert.equal(closingQuestion(locale), CLOSING[locale], locale);
  }
});

test('the assistant is unconfigured without a key and never calls a transport', async () => {
  const { transport, calls } = captureTransport([VALID]);
  const status = assistantStatus({ apiKey: '' });
  assert.equal(status.assistant, 'unconfigured');
  assert.equal(status.model, null);
  const turn = await runAssistantTurn({ locale: 'fr', assistantTurns: 0, answeredCount: 0 }, { transport, apiKey: '' });
  assert.equal(turn.fallback, 'static');
  assert.equal(turn.status.assistant, 'unconfigured');
  assert.equal(turn.nextQuestion, staticTurn({ locale: 'fr', assistantTurns: 0 }).nextQuestion);
  assert.equal(calls.length, 0);
});

test('the static sequence ends with the exact closing question at the turn cap', () => {
  const turn = staticTurn({ locale: 'el', assistantTurns: TURN_CAP - 1, answeredCount: TURN_CAP - 1 });
  assert.equal(turn.complete, true);
  assert.equal(turn.nextQuestion, CLOSING.el);
  assert.equal(turn.nextQuestion, closingQuestion('el'));
  for (const locale of LOCALES) {
    const capped = staticTurn({ locale, assistantTurns: TURN_CAP - 1 });
    assert.equal(capped.complete, true, locale);
    assert.equal(capped.nextQuestion, CLOSING[locale], locale);
  }
});

test('a valid provider turn is accepted and a complete turn always ends with the closing question', async () => {
  const { transport, calls } = captureTransport([VALID]);
  const turn = await runAssistantTurn({ locale: 'fr', assistantTurns: 2, answeredCount: 2 }, { transport, apiKey: 'k'.repeat(32) });
  assert.equal(turn.complete, false);
  assert.equal(turn.nextQuestion, VALID.nextQuestion);
  assert.equal(calls.length, 1);
  // The captured outbound payload never contains a private value or identifier.
  const serialized = JSON.stringify(calls[0]);
  for (const value of Object.values(PRIVATE)) assert.equal(serialized.includes(value), false, value);
  assert.equal(serialized.includes('ABCD85041234'), false);
  assert.equal(serialized.includes('Patient Fictif'), false);

  const complete = { ...VALID, complete: true, nextQuestion: 'Question finale inventée', redFlags: ['chest-pain'] };
  const { transport: second } = captureTransport([complete]);
  const result = await runAssistantTurn({ locale: 'fr', assistantTurns: 4 }, { transport: second, apiKey: 'k'.repeat(32) });
  assert.equal(result.complete, true);
  assert.equal(result.nextQuestion, CLOSING.fr);
  assert.equal(result.closing, CLOSING.fr);
  assert.deepEqual(result.redFlags, ['chest-pain']);
});

test('the provider is capped at twelve assistant turns', async () => {
  const { transport } = captureTransport([{ ...VALID, locale: 'en' }]);
  const turn = await runAssistantTurn({ locale: 'en', assistantTurns: TURN_CAP - 1 }, { transport, apiKey: 'k'.repeat(32) });
  assert.equal(turn.complete, true);
  assert.equal(turn.nextQuestion, CLOSING.en);
  assert.equal(turn.capped, true);
});

test('an invalid turn is retried once and then falls back to the static sequence', async () => {
  const unknownKey = { ...VALID, answer: 'x' };
  const { transport, calls } = captureTransport([unknownKey, unknownKey, VALID]);
  const turn = await runAssistantTurn({ locale: 'fr', assistantTurns: 1 }, { transport, apiKey: 'k'.repeat(32) });
  assert.equal(calls.length, 2);
  assert.equal(turn.fallback, 'static');
  assert.equal(turn.fallbackReason, 'unknown-key');

  const recovered = captureTransport([unknownKey, VALID]);
  const ok = await runAssistantTurn({ locale: 'fr', assistantTurns: 1 }, { transport: recovered.transport, apiKey: 'k'.repeat(32) });
  assert.equal(ok.fallback, null);
  assert.equal(ok.nextQuestion, VALID.nextQuestion);
  assert.equal(recovered.count, 2);
});

test('advice, dosage and private values are rejected', () => {
  for (const nextQuestion of [
    'Vous devriez prendre 5 mg de ce produit.',
    'I recommend you take two tablets.',
    'Votre diagnostic est probablement une allergie.',
    'Prenez ce comprimé matin et soir.',
  ]) {
    const result = validateTurn({ ...VALID, nextQuestion }, { locale: 'fr' });
    assert.equal(result.ok, false, nextQuestion);
    assert.equal(result.code, 'advice-rejected');
  }
  const privateValue = validateTurn({ ...VALID, nextQuestion: `Bonjour ${PRIVATE.fullName}, depuis quand?` }, {
    locale: 'fr', privateMatchers: buildPrivateMatchers(PRIVATE),
  });
  assert.equal(privateValue.ok, false);
  assert.equal(privateValue.code, 'private-value');
});

test('advice, reassurance and directive phrasing are rejected in every locale', () => {
  const rejected = [
    // Reviewer-observed accepted strings.
    "ce n'est rien d'inquiétant",
    'vous pouvez continuer',
    "il n'y a pas de danger",
    "je pense que c'est viral",
    'bạn nên nghỉ ngơi',
    '建议你吃这个',
    'μπορείτε να πάρετε',
    'puedes tomar 2',
    // Two more per locale.
    'vous devriez arrêter ce médicament',
    "c'est probablement une infection",
    'you should stop taking it',
    'I recommend this product',
    'deberías descansar',
    'no hay peligro',
    'bạn có thể dùng thuốc này',
    'không có gì phải lo',
    '你应该多喝水',
    '可能是病毒感染',
    '您應該多休息',
    '可能是病毒感染',
    'θα πρέπει να το σταματήσετε',
    'δεν υπάρχει κίνδυνος',
    'dovresti riposare',
    "non c'è niente di grave",
  ];
  for (const nextQuestion of rejected) {
    const result = validateTurn({ ...VALID, nextQuestion }, { locale: 'fr' });
    assert.equal(result.ok, false, nextQuestion);
    assert.equal(result.code, 'advice-rejected', nextQuestion);
  }
  // The advice filter applies to the assistant's question only; collected text may quote the patient
  // and is covered by the privacy scan instead (see the patient-quote regressions).
  assert.equal(validateTurn({
    ...VALID,
    collected: { reason: 'vous pouvez continuer votre traitement habituel' },
  }, { locale: 'fr' }).ok, true);
  // Red flags cannot carry prose at all any more: they are a closed code enum.
  assert.equal(validateTurn({ ...VALID, redFlags: ["il n'y a pas de danger"] }, { locale: 'fr' }).code, 'invalid-red-flags');
  assert.equal(validateTurn({ ...VALID, redFlags: ['chest-pain'] }, { locale: 'fr' }).ok, true);
});

test('benign collection questions are not blocked by the advice filter', () => {
  const benign = [
    'Depuis quand prenez-vous ce médicament?',
    'Avez-vous arrêté un traitement récemment?',
    'Quelle dose avez-vous prise hier?',
    'When did you start taking this medication?',
    'Have you ever stopped a treatment because of a side effect?',
    'What dose did you take yesterday?',
    '¿Desde cuándo toma este medicamento?',
    '¿Ha dejado algún tratamiento recientemente?',
    'Bạn đã dùng thuốc này từ khi nào?',
    'Bạn có bỏ thuốc gần đây không?',
    '您从什么时候开始服用这个药？',
    '您最近停过药吗？',
    '您從什麼時候開始服用這個藥？',
    '您最近停過藥嗎？',
    'Από πότε παίρνετε αυτό το φάρμακο;',
    'Έχετε σταματήσει κάποια θεραπεία πρόσφατα;',
    'Da quando prende questo farmaco?',
    'Ha interrotto qualche terapia di recente?',
  ];
  for (const nextQuestion of benign) {
    const result = validateTurn({ ...VALID, nextQuestion }, { locale: 'fr' });
    assert.equal(result.ok, true, nextQuestion);
  }
});

test('private values are rejected in collected text, including numeric forms', () => {
  const matchers = buildPrivateMatchers({
    fullName: 'AB', ramq: 'SENTINELRAMQ', phone: '5145550123', weightKg: 71.5, heightCm: 168,
  });
  for (const surface of [
    { nextQuestion: 'Question sur SENTINELRAMQ?' },
    { collected: { reason: 'poids 71.5 kg' } },
    { collected: { reason: 'poids 71,5 kg' } },
    { collected: { chronology: { onset: 'taille 168' } } },
    { collected: { context: { labs: 'dossier AB' } } },
    { collected: { reason: 'dossier SENTINELRAMQ' } },
    { collected: { reason: 'téléphone 514-555-0123' } },
  ]) {
    const result = validateTurn({ ...VALID, ...surface }, { locale: 'fr', privateMatchers: matchers });
    assert.equal(result.ok, false, JSON.stringify(surface));
    assert.equal(result.code, 'private-value', JSON.stringify(surface));
  }
});

test('red flags are a closed code enum: unknown codes, free strings, objects and private values are rejected', () => {
  for (const code of RED_FLAG_CODES) {
    const turn = validateTurn({ ...VALID, redFlags: [code] }, { locale: 'fr' });
    assert.equal(turn.ok, true, code);
    assert.deepEqual(turn.value.redFlags, [code]);
  }
  for (const redFlags of [
    ['douleur thoracique'],
    ['chest pain'],
    ['CHEST-PAIN'],
    ['chest-pain ', 'unknown-code'],
    ['dossier SENTINELRAMQ'],
    ['téléphone 514-555-0123'],
    [{}],
    [{ code: 'chest-pain' }],
    [''],
  ]) {
    const turn = validateTurn({ ...VALID, redFlags }, { locale: 'fr', privateMatchers: buildPrivateMatchers(PRIVATE) });
    assert.equal(turn.ok, false, JSON.stringify(redFlags));
    assert.equal(turn.code, 'invalid-red-flags', JSON.stringify(redFlags));
  }
});

test('every red-flag code has a distinct localized label in all eight locales', () => {
  for (const locale of LOCALES) {
    const labels = RED_FLAG_CODES.map((code) => redFlagLabel(locale, code));
    for (const [index, label] of labels.entries()) {
      assert.ok(label && label !== RED_FLAG_CODES[index], `${locale}:${RED_FLAG_CODES[index]}`);
    }
    assert.equal(new Set(labels).size, RED_FLAG_CODES.length, locale);
  }
  assert.equal(redFlagLabel('fr', 'chest-pain'), 'Douleur thoracique');
  assert.equal(redFlagLabel('en', 'anaphylaxis'), 'Anaphylaxis');
  assert.equal(redFlagLabel('xx', 'chest-pain'), 'Douleur thoracique');
});

test('a provider locale that does not match the consultation locale is rejected', () => {
  const result = validateTurn({ ...VALID, locale: 'en' }, { locale: 'fr' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'locale-mismatch');
  assert.equal(validateTurn(VALID, { locale: 'fr' }).ok, true);
});

test('the provider request carries presence flags only, never a private value', () => {
  const payload = buildProviderRequest({
    locale: 'fr',
    presence: PRESENCE,
    transcript: [
      { role: 'assistant', content: OPENING.fr },
      { role: 'patient', content: 'Démangeaisons au bras depuis deux jours.' },
    ],
    collected: { reason: 'Démangeaisons au bras.' },
    answered: ['reason'],
  });
  const serialized = JSON.stringify(payload);
  for (const value of Object.values(PRIVATE)) {
    assert.equal(serialized.includes(value), false, value);
  }
  assert.equal(serialized.includes('ABCD85041234'), false);
  assert.equal(PRESENCE.hasFullName, true);
  assert.equal(payload.messages[0].role, 'system');
  assert.match(payload.messages[0].content, /^# Instruction — AI PharmAgent consultation assistant/);
  assert.equal(payload.messages[1].role, 'user');
  assert.deepEqual(JSON.parse(payload.messages[1].content).presence, PRESENCE);
});

test('the strict turn schema rejects missing, unknown, mistyped and out-of-range fields', () => {
  const cases = [
    [{ ...VALID, locale: 'xx' }, 'invalid-locale'],
    [{ ...VALID, complete: 'yes' }, 'invalid-flags'],
    [{ ...VALID, nextQuestion: 'x'.repeat(601) }, 'invalid-question'],
    [{ ...VALID, redFlags: ['x'.repeat(301)] }, 'invalid-red-flags'],
    [{ ...VALID, missing: ['not-a-field'] }, 'invalid-missing'],
    [{ ...VALID, collected: { ...VALID.collected, extra: 'x' } }, 'invalid-collected'],
    [{ ...VALID, collected: { ...VALID.collected, symptoms: { ...VALID.collected.symptoms, intensity: 15 } } }, 'invalid-collected'],
    [{ ...VALID, collected: { ...VALID.collected, products: [{ name: 'x', dose: '5mg' }] } }, 'invalid-collected'],
    [{ ...VALID, nextQuestion: '' }, 'empty-question'],
    ['{not json', 'invalid-json'],
  ];
  for (const [turn, code] of cases) {
    const result = validateTurn(turn, { locale: 'fr' });
    assert.equal(result.ok, false, JSON.stringify(turn).slice(0, 80));
    assert.equal(result.code, code, JSON.stringify(turn).slice(0, 80));
  }
  assert.equal(validateTurn(VALID, { locale: 'fr' }).ok, true);
});

test('a complete turn keeps the closing question last even when the model repeats a question', () => {
  const finalized = finalizeTurn({ ...VALID, complete: true, nextQuestion: 'Autre question?' }, { assistantTurns: 3 });
  assert.equal(finalized.complete, true);
  assert.equal(finalized.nextQuestion, CLOSING.fr);
});
