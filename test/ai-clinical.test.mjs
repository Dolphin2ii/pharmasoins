import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { test } from 'node:test';
import {
  AI_PRIVACY_NOTICE,
  analyzeConsultation,
  assistConsultation,
  detectConsultationTopic,
  ensureSevenDimensions,
  gatherCandidateCatalogReferences,
  generateAdaptiveQuestions,
  isDuplicateFixedFormQuestion,
  parseClinicalTextOffline,
  parseNaturalFollowUpText,
  questionsMatchLocale,
  sanitizeImages,
  scrubClinicalPayloadForAi,
  scrubTextForAi,
  translateClinicalSummary,
} from '../clinical/shared/ai-clinical.mjs';
import {
  formatStructuredClinicalNote,
  ingestClinicalData,
} from '../clinical/shared/ai-workflow-assist.mjs';
import {
  AI_DISCLAIMERS,
  SEVEN_DIMENSION_IDS,
  SUPPORTED_LOCALES,
  getLocalizedCouProtocol,
  getLocalizedGeneralProtocol,
  getLocalizedHypertensionProtocol,
  getLocalizedNewFileProtocol,
  getLocalizedVoyageProtocol,
} from '../clinical/shared/cou-questions-i18n.mjs';

const catalogRaw = await fs.readFile(new URL('../protocols/references-catalog.json', import.meta.url), 'utf8');
const catalogUrls = new Set(JSON.parse(catalogRaw).references.map((r) => r.url));

test('scrubClinicalPayloadForAi strips all PII and photos while computing ageYears', () => {
  const scrubbedText = scrubTextForAi(
    'Patient Jean Tremblay RAMQ ABCD95031500 tel 514-555-0199 courriel jean@example.com H2X 1Y4 souffre de toux.',
  );
  assert.doesNotMatch(scrubbedText, /ABCD\s?9503\s?1500/i);
  assert.doesNotMatch(scrubbedText, /514-555-0199/);
  assert.doesNotMatch(scrubbedText, /jean@example\.com/);
  assert.doesNotMatch(scrubbedText, /H2X\s?1Y4/);

  const scrubbed = scrubClinicalPayloadForAi({
    form: {
      locale: 'fr',
      intent: 'symptoms',
      identity: {
        firstName: 'Camille',
        lastName: 'Bouchard',
        fullName: 'Camille Bouchard',
        ramq: 'BOUC95031500',
        dateOfBirth: '1995-03-15',
        phone: '514-555-0144',
        email: 'camille@example.com',
        address: '123 Rue Sainte-Catherine',
        postalCode: 'H2X 1Y4',
        sex: 'female',
        allergies: 'Pénicilline',
        intolerances: 'Aucune',
      },
      answers: {
        category: 'consultation',
        reason: 'Mal de gorge intense. Me joindre au 514-555-0144 ou BOUC95031500.',
        photoAttachment: { dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQ==' },
        dynamicQa: [
          { id: 'throat_fever', group: 'clinical', question: 'Fièvre ?', answer: 'Oui', isRedFlag: false },
        ],
      },
    },
    clinical: {
      pharmacistClarification: 'Exsudats blancs observés (camille@example.com).',
    },
  });

  const serialized = JSON.stringify(scrubbed);
  assert.doesNotMatch(serialized, /Camille/i);
  assert.doesNotMatch(serialized, /Bouchard/i);
  assert.doesNotMatch(serialized, /BOUC95031500/);
  assert.doesNotMatch(serialized, /1995-03-15/);
  assert.doesNotMatch(serialized, /514-555-0144/);
  assert.doesNotMatch(serialized, /camille@example\.com/);
  assert.doesNotMatch(serialized, /123 Rue Sainte-Catherine/);
  assert.doesNotMatch(serialized, /H2X 1Y4/);
  assert.doesNotMatch(serialized, /data:image\/jpeg/);
  assert.ok(Number.isInteger(scrubbed.ageYears) && scrubbed.ageYears >= 25);
  assert.equal(scrubbed.allergies, 'Pénicilline');
  assert.equal(scrubbed.category, 'consultation');
});

test('generateAdaptiveQuestions returns tailored local protocols for consultation, voyage and vaccination', async () => {
  const throat = await generateAdaptiveQuestions({ locale: 'fr', category: 'consultation', motif: 'Mal de gorge et fièvre depuis 2 jours' });
  assert.equal(throat.ok, true);
  assert.equal(throat.source, 'protocol-local');
  assert.equal(throat.privacyNotice, AI_PRIVACY_NOTICE);
  assert.ok(throat.questions.length >= 5);
  assert.ok(throat.questions.some((q) => q.group === 'red_flags' && q.redFlagIf === 'yes'));

  const travel = await generateAdaptiveQuestions({ locale: 'fr', category: 'voyage', motif: 'Voyage au Costa Rica' });
  assert.equal(travel.ok, true);
  assert.equal(travel.category, 'voyage');
  assert.ok(travel.questions.length >= 4);

  const vaccine = await generateAdaptiveQuestions({ locale: 'fr', category: 'vaccination', motif: 'Vaccin zona Shingrix' });
  assert.equal(vaccine.ok, true);
  assert.equal(vaccine.category, 'vaccination');
  assert.ok(vaccine.questions.length >= 4);
});

test('generateAdaptiveQuestions bounds stalled OpenCode Go calls cleanly and falls back to protocol-local', async () => {
  const slowFetch = (_url, init) => new Promise((_resolve, reject) => {
    const onAbort = () => reject(init?.signal?.reason || new DOMException('Aborted', 'TimeoutError'));
    if (init?.signal?.aborted) return onAbort();
    init?.signal?.addEventListener('abort', onAbort, { once: true });
  });
  const startedAt = Date.now();
  const result = await generateAdaptiveQuestions(
    { locale: 'fr', category: 'consultation', motif: 'Mal de gorge et fièvre depuis 2 jours' },
    { env: { OPENCODE_GO_API_KEY: 'sk-test-opencode-key-1234' }, fetchImpl: slowFetch, timeoutMs: 120 },
  );
  const elapsed = Date.now() - startedAt;
  assert.ok(elapsed < 1000, `expected bounded abort fallback < 1000ms, got ${elapsed}ms`);
  assert.equal(result.ok, true);
  assert.equal(result.source, 'protocol-local');
  assert.ok(result.questions.some((q) => String(q.id).startsWith('throat_')));
});

test('analyzeConsultation computes Centor/McIsaac score, escalates red flags, and filters non-catalog URLs', async () => {
  const analysis = await analyzeConsultation({
    form: {
      locale: 'fr',
      identity: { dateOfBirth: '1995-03-15', sex: 'female', allergies: 'Pénicilline' },
      answers: {
        category: 'consultation',
        reason: 'Mal de gorge intense sans toux',
        dynamicQa: [
          { id: 'throat_fever', group: 'clinical', question: 'Fièvre > 38 °C ?', answer: 'Oui', isRedFlag: false },
          { id: 'throat_cough', group: 'clinical', question: 'Toux présente ?', answer: 'Non', isRedFlag: false },
          { id: 'throat_nodes', group: 'clinical', question: 'Ganglions sensibles ?', answer: 'Oui', isRedFlag: false },
          { id: 'throat_exudate', group: 'clinical', question: 'Amygdales avec points blancs ?', answer: 'Oui', isRedFlag: false },
        ],
      },
    },
    pharmacistClarification: 'Test rapide strep disponible sur place.',
  });
  assert.equal(analysis.ok, true);
  assert.equal(analysis.source, 'protocol-local');
  assert.equal(analysis.decisionRapide.triage, 'further-assessment');
  assert.ok(analysis.decisionRapide.scores.length >= 1);
  assert.equal(analysis.decisionRapide.scores[0].score, 4);
  assert.ok(analysis.explainer.factsUsed.some((line) => line.includes('Test rapide strep disponible')));
  assert.ok(analysis.references.length >= 1);
  for (const ref of analysis.references) {
    assert.ok(catalogUrls.has(ref.url), `reference URL must exist in catalog: ${ref.url}`);
  }

  const emergency = await analyzeConsultation({
    form: {
      locale: 'fr',
      identity: { dateOfBirth: '1990-01-01', sex: 'male' },
      answers: {
        category: 'consultation',
        reason: 'Mal de gorge',
        dynamicQa: [
          { id: 'rf_airway', group: 'red_flags', question: 'Difficulté à respirer ou à avaler votre salive ?', answer: 'Oui', isRedFlag: true },
        ],
      },
    },
  });
  assert.equal(emergency.decisionRapide.triage, 'emergency-911');
});

test('OpenCode Go integration uses zero-PII outbound payload and drops hallucinated URLs', async () => {
  const capturedBodies = [];
  const mockFetch = async (url, init) => {
    capturedBodies.push({ url, headers: init.headers || {}, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            patientSummary: 'Pharyngite à évaluer',
            decisionRapide: {
              triage: 'further-assessment',
              headline: 'Test rapide streptococcique indiqué',
              rationale: 'Critères cliniques suggestifs selon INESSS.',
              attentionPoints: ['Allergie pénicilline déclarée'],
            },
            planRapide: [{ id: 'p1', category: 'Test', label: 'Effectuer RADT', detail: 'INESSS' }],
            explainer: {
              factsUsed: ['Fièvre', 'Allergie pénicilline'],
              reasoningSteps: ['Vérifier critères', 'Écarter contre-indications'],
              missingInfo: [],
            },
            references: [
              { id: 'nonexistent-hallucinated-id', url: 'https://evil.invalid/fake-guideline', whyRelevant: 'invented' },
              { id: 'ines-maux-gorge-2016', whyRelevant: 'Protocole pharyngite' },
            ],
          }),
        },
      }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const result = await analyzeConsultation({
    form: {
      locale: 'fr',
      identity: {
        firstName: 'JeanSecret',
        lastName: 'PatientPrive',
        ramq: 'PATJ88041200',
        dateOfBirth: '1988-04-12',
        phone: '514-555-9876',
        email: 'jeansecret@example.com',
        allergies: 'Pénicilline',
      },
      answers: {
        category: 'consultation',
        reason: 'Mal de gorge pour JeanSecret PATJ88041200',
        photoAttachment: { dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQ==' },
      },
    },
  }, {
    env: { OPENCODE_GO_API_KEY: 'sk-test-opencode-key-1234' },
    fetchImpl: mockFetch,
  });

  assert.equal(result.source, 'opencode-go');
  assert.equal(capturedBodies.length, 1);
  assert.equal(capturedBodies[0].url, 'https://opencode.ai/zen/go/v1/chat/completions');
  assert.equal(capturedBodies[0].body.model, 'deepseek-v4.1-flash');
  assert.equal(capturedBodies[0].body.reasoning_effort, 'low');
  assert.match(String(capturedBodies[0].headers['x-opencode-session'] ?? ''), /^ses_[a-z0-9]+$/i);

  const wireText = JSON.stringify(capturedBodies[0].body);
  assert.doesNotMatch(wireText, /JeanSecret/);
  assert.doesNotMatch(wireText, /PatientPrive/);
  assert.doesNotMatch(wireText, /PATJ88041200/);
  assert.doesNotMatch(wireText, /514-555-9876/);
  assert.doesNotMatch(wireText, /jeansecret@example\.com/);
  assert.doesNotMatch(wireText, /data:image\/jpeg/);

  assert.ok(result.references.every((r) => catalogUrls.has(r.url)));
  assert.equal(result.references.some((r) => /evil\.invalid/.test(r.url)), false);
  assert.ok(result.decisionRapide.headline.length <= 95);
  assert.ok(result.decisionRapide.rationale.length <= 240);
  assert.ok(result.claimability && typeof result.claimability.rule === 'string');
});

test('analyzeConsultation emits compact Décision rapide and AQPP claimability RAG across rules', async () => {
  const strep = await analyzeConsultation({
    form: {
      locale: 'fr',
      identity: { dateOfBirth: '1992-07-10', sex: 'female' },
      answers: { category: 'consultation', reason: 'Mal de gorge intense et fièvre depuis 24h' },
    },
  });
  assert.ok(strep.decisionRapide.headline.length <= 95);
  assert.ok(strep.decisionRapide.rationale.length <= 240);
  assert.ok(strep.decisionRapide.attentionPoints.length <= 3);
  assert.ok(strep.planRapide.length >= 3 && strep.planRapide.length <= 4);
  assert.equal(strep.claimability.rule, 'Règle 30');
  assert.equal(strep.claimability.status, 'potentially-claimable');
  assert.match(strep.claimability.disclaimer, /pharmacien/i);

  const vacc = await analyzeConsultation({
    form: {
      locale: 'fr',
      identity: { dateOfBirth: '1960-02-01', sex: 'male' },
      answers: { category: 'vaccination', reason: 'Vaccination zona Shingrix et grippe' },
    },
  });
  assert.equal(vacc.claimability.rule, 'Règle 42');
  assert.notEqual(vacc.claimability.rule, 'Règle 31');
});

test('assistConsultation supports all 5 zero-PII clinical modes deterministically and via mocked OpenCode Go', async () => {
  const secretForm = {
    locale: 'fr',
    intent: 'symptoms',
    identity: {
      firstName: 'SecretPatient',
      lastName: 'NomConfidentiel',
      ramq: 'SECP90010100',
      dateOfBirth: '1990-01-01',
      phone: '514-555-7777',
      email: 'secret@example.com',
      address: '999 Rue Privée',
      sex: 'female',
      allergies: 'Sulfamides',
    },
    answers: {
      category: 'consultation',
      reason: 'Brûlure urinaire pour SecretPatient SECP90010100 tel 514-555-7777',
    },
  };

  for (const mode of ['tech-guidance', 'evaluation', 'intervention', 'documentation', 'followup']) {
    const out = await assistConsultation({
      mode,
      template: 'soap',
      form: secretForm,
      evalNotes: 'Cystite aiguë simple chez SecretPatient.',
      interventionNotes: 'Traitement prescrit après DSQ.',
    });
    assert.equal(out.ok, true, mode);
    assert.equal(out.source, 'protocol-local', mode);
    assert.equal(out.privacyNotice, AI_PRIVACY_NOTICE, mode);
    const dumped = JSON.stringify(out);
    assert.doesNotMatch(dumped, /SecretPatient/);
    assert.doesNotMatch(dumped, /NomConfidentiel/);
    assert.doesNotMatch(dumped, /SECP90010100/);
    assert.doesNotMatch(dumped, /1990-01-01/);
    assert.doesNotMatch(dumped, /514-555-7777/);
    assert.doesNotMatch(dumped, /secret@example\.com/);
    assert.doesNotMatch(dumped, /999 Rue Privée/);
  }

  const captured = [];
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    captured.push(body);
    return new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            actType: 'minor-ailment',
            internalNotes: 'Prescription triméthoprime-sulfaméthoxazole évitée vu allergie sulfamides.',
            patientSummary: 'Hydratation et traitement sécuritaire remis. Consulter si fièvre ou douleur lombaire.',
          }),
        },
      }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const liveInt = await assistConsultation({
    mode: 'intervention',
    form: secretForm,
    interventionNotes: 'Option sans sulfa choisie pour SecretPatient',
  }, { env: { OPENCODE_GO_API_KEY: 'sk-test-opencode-key-1234' }, fetchImpl: mockFetch });
  assert.equal(liveInt.ok, true);
  assert.equal(liveInt.source, 'opencode-go');
  assert.equal(liveInt.actType, 'minor-ailment');
  const wire = JSON.stringify(captured[0]);
  assert.doesNotMatch(wire, /SecretPatient/);
  assert.doesNotMatch(wire, /SECP90010100/);
  assert.doesNotMatch(wire, /514-555-7777/);
  assert.doesNotMatch(wire, /secret@example\.com/);
  assert.doesNotMatch(wire, /999 Rue Privée/);

  const bad = await assistConsultation({ mode: 'unknown-mode' });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'mode-invalid');
});

// ---------------------------------------------------------------------------
// Adaptive questions: every locale must be fully localized.
// ---------------------------------------------------------------------------

const ADAPTIVE_CASES = [
  ['cou', getLocalizedCouProtocol, { category: 'cou', motif: '' }],
  ['hypertension', getLocalizedHypertensionProtocol, { category: 'consultation', motif: 'Hypertension artérielle' }],
  ['voyage', getLocalizedVoyageProtocol, { category: 'voyage', motif: 'Voyage au Costa Rica' }],
  ['consultation', getLocalizedGeneralProtocol, { category: 'consultation', motif: 'Consultation générale' }],
];

// Distinctive French strings that must never leak into another locale.
const FRENCH_LEAK = /(grossesse|Avez-vous|Êtes-vous|Quel est le délai|dernières menstruations|Souhaitez-vous|Contraception orale|Tension artérielle|Santé voyage|Évaluation clinique générale|Depuis quand ce problème|Intensité de la gêne|Qu’avez-vous déjà essayé|Date de départ|Vaccins déjà reçus|Préoccupations particulières|médicaments qui accélèrent|test de grossesse)/i;

test('generateAdaptiveQuestions is fully localized for cou, hypertension, voyage and consultation in all 8 locales', async () => {
  assert.deepEqual(SUPPORTED_LOCALES, ['fr', 'en', 'vi', 'es', 'el', 'it', 'zh-Hans', 'zh-Hant']);

  for (const [kind, getProtocol, input] of ADAPTIVE_CASES) {
    const french = getProtocol('fr');
    const frenchLabels = new Set(french.questions.map((q) => q.label));

    for (const locale of SUPPORTED_LOCALES) {
      const out = await generateAdaptiveQuestions({ ...input, locale });
      const expected = getProtocol(locale);
      const label = `${kind}/${locale}`;

      assert.equal(out.ok, true, label);
      assert.equal(out.source, 'protocol-local', label);
      assert.equal(out.privacyNotice, AI_PRIVACY_NOTICE, label);
      assert.equal(out.topicLabel, expected.topicLabel, `${label} topic label`);
      assert.deepEqual(out.questions, expected.questions, `${label} questions`);
      assert.equal(out.disclaimer, AI_DISCLAIMERS[locale], `${label} disclaimer`);
      assert.ok(out.questions.length >= 4, `${label} has a useful number of questions`);

      if (locale !== 'fr') {
        assert.notEqual(out.topicLabel, french.topicLabel, `${label} topic label is not French`);
        assert.notEqual(out.disclaimer, AI_DISCLAIMERS.fr, `${label} disclaimer is not French`);
        assert.doesNotMatch(out.disclaimer, /pharmacien/i, `${label} disclaimer avoids French`);
        for (const question of out.questions) {
          assert.ok(!frenchLabels.has(question.label), `${label} reuses a French question: ${question.label}`);
        }
        assert.doesNotMatch(
          JSON.stringify({ topicLabel: out.topicLabel, questions: out.questions, disclaimer: out.disclaimer }),
          FRENCH_LEAK,
          `${label} contains a French leak`,
        );
      }
    }
  }
});

test('fixed-form topics are detected as duplicates while COU keeps its two clinical exceptions', async () => {
  const duplicates = [
    'Are you pregnant?',
    'Are you currently breastfeeding?',
    'Do you have any allergies?',
    'Do you have food intolerances?',
    'What is your height?',
    'What is your weight?',
    'What is your BMI?',
    'Do you smoke?',
    'Do you drink alcohol?',
    'Do you use another pharmacy?',
    'Did you get a new prescription?',
    'Have you tried OTC products?',
    'Avez-vous une grossesse en cours ?',
    'Quel est votre poids ?',
    'Quel est votre IMC ?',
  ];
  for (const question of duplicates) {
    assert.equal(isDuplicateFixedFormQuestion(question, 'consultation'), true, question);
  }

  const unique = [
    'Do you have a fever?',
    'When did the sore throat start?',
    'Have you ever had a severe allergic reaction (anaphylaxis)?',
    'Depuis quand avez-vous mal à la gorge ?',
  ];
  for (const question of unique) {
    assert.equal(isDuplicateFixedFormQuestion(question, 'consultation'), false, question);
  }

  const cou = getLocalizedCouProtocol('fr');
  const pregnancyTest = cou.questions.find((q) => q.id === 'cou_pregnancy_test');
  const liverMeds = cou.questions.find((q) => q.id === 'cou_liver_meds');
  assert.ok(pregnancyTest && liverMeds);

  // The positive-pregnancy-test check and the enzyme-inducer safety check survive for COU only.
  assert.equal(isDuplicateFixedFormQuestion(pregnancyTest.label, 'cou'), false);
  assert.equal(isDuplicateFixedFormQuestion(pregnancyTest.label, 'consultation'), true);
  assert.equal(isDuplicateFixedFormQuestion(liverMeds.label, 'cou'), false);
  assert.equal(isDuplicateFixedFormQuestion('Avez-vous fait récemment un test de grossesse positif ?', 'cou'), false);
  assert.equal(isDuplicateFixedFormQuestion('Avez-vous fait récemment un test de grossesse ?', 'cou'), true);

  const couResult = await generateAdaptiveQuestions({ locale: 'fr', category: 'cou' });
  const couIds = couResult.questions.map((q) => q.id);
  assert.ok(couIds.includes('cou_pregnancy_test'), 'COU keeps the pregnancy-test question');
  assert.ok(couIds.includes('cou_liver_meds'), 'COU keeps the enzyme-inducer safety question');
});

test('AI questions that duplicate the fixed intake form are dropped and the localized protocol tops the list up', async () => {
  const captured = [];
  const mockFetch = async (_url, init) => {
    captured.push(JSON.parse(init.body));
    return new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            topicLabel: 'Huyết áp',
            questions: [
              { id: 'ai_measure', group: 'clinical', type: 'yesno', label: 'Các chỉ số của bạn có ổn định trong tuần qua không?' },
              { id: 'ai_timing', group: 'context', type: 'text', label: 'Bạn uống thuốc vào thời điểm nào trong ngày?' },
              { id: 'dup_allergy', group: 'clinical', type: 'yesno', label: 'Bạn có bị dị ứng không?' },
              { id: 'dup_weight', group: 'clinical', type: 'text', label: 'Cân nặng của bạn là bao nhiêu?' },
              { id: 'dup_pregnancy', group: 'clinical', type: 'yesno', label: 'Êtes-vous enceinte ?' },
            ],
          }),
        },
      }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const out = await generateAdaptiveQuestions(
    { locale: 'vi', category: 'consultation', motif: 'Hypertension artérielle' },
    { env: { OPENCODE_GO_API_KEY: 'sk-test-opencode-key-1234' }, fetchImpl: mockFetch },
  );
  assert.equal(captured.length, 1);
  assert.equal(out.source, 'opencode-go');
  assert.ok(out.questions.length >= 5);
  assert.equal(out.questions[0].id, 'ai_measure');
  assert.equal(out.questions[1].id, 'ai_timing');
  for (const question of out.questions) {
    assert.equal(isDuplicateFixedFormQuestion(question.label, 'hypertension'), false, question.label);
  }
  const viLabels = new Set(getLocalizedHypertensionProtocol('vi').questions.map((q) => q.label));
  assert.ok(
    out.questions.slice(2).every((q) => viLabels.has(q.label)),
    'the top-up questions come from the localized Vietnamese protocol',
  );
  assert.doesNotMatch(JSON.stringify(out.questions), /allergies|poids|enceinte|dị ứng|Cân nặng|mang thai/i);

  // An AI reply made entirely of duplicates falls back to the localized protocol.
  const onlyDuplicates = async () => new Response(JSON.stringify({
    choices: [{
      message: {
        content: JSON.stringify({
          questions: [
            { id: 'dup1', group: 'clinical', type: 'yesno', label: 'Avez-vous des allergies ?' },
            { id: 'dup2', group: 'clinical', type: 'text', label: 'Quel est votre poids ?' },
          ],
        }),
      },
    }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  const fallback = await generateAdaptiveQuestions(
    { locale: 'fr', category: 'consultation', motif: 'Hypertension artérielle' },
    { env: { OPENCODE_GO_API_KEY: 'sk-test-opencode-key-1234' }, fetchImpl: onlyDuplicates },
  );
  assert.equal(fallback.source, 'protocol-local');
  assert.deepEqual(fallback.questions, getLocalizedHypertensionProtocol('fr').questions);
});

// ---------------------------------------------------------------------------
// translateClinicalSummary
// ---------------------------------------------------------------------------

function optionLabel(protocol, questionId, value) {
  return protocol.questions.find((q) => q.id === questionId).options.find((o) => o.value === value).label;
}

function openCodeJson(content) {
  return new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify(content) } }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });
}

test('translateClinicalSummary is a noop for the same locale or empty input', async () => {
  const same = await translateClinicalSummary({
    sourceLocale: 'fr',
    targetLocale: 'fr',
    motif: 'Mal de gorge',
    dynamicQa: [{ id: 'cou_delay', question: 'x', answer: 'Moins de 24 h' }],
  });
  assert.equal(same.ok, true);
  assert.equal(same.translated, false);
  assert.equal(same.source, 'noop');
  assert.equal(same.motif, 'Mal de gorge');
  assert.equal(same.privacyNotice, AI_PRIVACY_NOTICE);

  const empty = await translateClinicalSummary({ sourceLocale: 'fr', targetLocale: 'en' });
  assert.equal(empty.translated, false);
  assert.equal(empty.source, 'noop');
  assert.deepEqual(empty.dynamicQa, []);
});

test('translateClinicalSummary uses exact local protocol translations for vi/es/en to fr/en', async () => {
  const couFr = getLocalizedCouProtocol('fr');
  for (const [sourceLocale, targetLocale, answerValue, expectedAnswer] of [
    ['vi', 'fr', optionLabel(getLocalizedCouProtocol('vi'), 'cou_delay', 'lt24'), optionLabel(couFr, 'cou_delay', 'lt24')],
    ['es', 'en', optionLabel(getLocalizedCouProtocol('es'), 'cou_delay', 'lt24'), optionLabel(getLocalizedCouProtocol('en'), 'cou_delay', 'lt24')],
    ['en', 'fr', optionLabel(getLocalizedCouProtocol('en'), 'cou_reason', 'condom'), optionLabel(couFr, 'cou_reason', 'condom')],
  ]) {
    const sourceProtocol = getLocalizedCouProtocol(sourceLocale);
    const targetProtocol = getLocalizedCouProtocol(targetLocale);
    const id = sourceLocale === 'en' ? 'cou_reason' : 'cou_delay';
    const question = sourceProtocol.questions.find((q) => q.id === id).label;
    const out = await translateClinicalSummary({
      sourceLocale,
      targetLocale,
      motif: '',
      dynamicQa: [{ id, question, answer: answerValue }],
    });
    assert.equal(out.translated, true, `${sourceLocale}->${targetLocale}`);
    assert.equal(out.source, 'protocol-local', `${sourceLocale}->${targetLocale}`);
    assert.equal(out.dynamicQa[0].question, targetProtocol.questions.find((q) => q.id === id).label);
    assert.equal(out.dynamicQa[0].answer, expectedAnswer);
  }

  // A motif that exactly matches a protocol question is also translated locally.
  const viReason = getLocalizedCouProtocol('vi').questions.find((q) => q.id === 'cou_reason').label;
  const motif = await translateClinicalSummary({
    sourceLocale: 'vi',
    targetLocale: 'fr',
    motif: viReason,
    dynamicQa: [],
  });
  assert.equal(motif.source, 'protocol-local');
  assert.equal(motif.translated, true);
  assert.equal(motif.motif, couFr.questions.find((q) => q.id === 'cou_reason').label);
});

test('translateClinicalSummary calls OpenCode Go with strict JSON for genuine free text', async () => {
  const captured = [];
  const fetchImpl = async (url, init) => {
    captured.push({ url, body: JSON.parse(init.body) });
    return openCodeJson({
      motif: 'Sore throat for two days',
      dynamicQa: [],
      clinicalTexts: { onset: 'for two days' },
    });
  };

  const out = await translateClinicalSummary({
    sourceLocale: 'fr',
    targetLocale: 'en',
    motif: 'Mal de gorge depuis deux jours',
    dynamicQa: [],
    clinicalTexts: { onset: 'depuis deux jours' },
  }, { env: { OPENCODE_GO_API_KEY: 'sk-test-opencode-key-1234' }, fetchImpl });

  assert.equal(out.source, 'opencode-go');
  assert.equal(out.translated, true);
  assert.equal(out.model, 'deepseek-v4.1-flash');
  assert.equal(out.motif, 'Sore throat for two days');
  assert.equal(out.clinicalTexts.onset, 'for two days');
  assert.equal(captured.length, 1);
  assert.match(captured[0].url, /\/chat\/completions$/);
  const user = JSON.parse(captured[0].body.messages.find((m) => m.role === 'user').content);
  assert.equal(user.sourceLocale, 'fr');
  assert.equal(user.targetLocale, 'en');
  assert.equal(user.motif, 'Mal de gorge depuis deux jours');
  assert.equal(user.clinicalTexts.onset, 'depuis deux jours');
});

test('translateClinicalSummary falls back locally when OpenCode Go is offline or has no key', async () => {
  let called = false;
  const fetchImpl = async () => {
    called = true;
    throw new Error('network down');
  };

  const unbudgeted = await translateClinicalSummary({
    sourceLocale: 'fr',
    targetLocale: 'en',
    motif: 'Mal de gorge depuis deux jours',
    clinicalTexts: { onset: 'depuis deux jours' },
  });
  assert.equal(called, false, 'an unset key must never reach the network');
  assert.equal(unbudgeted.source, 'noop');
  assert.equal(unbudgeted.translated, false);
  assert.equal(unbudgeted.motif, 'Mal de gorge depuis deux jours');
  assert.equal(unbudgeted.clinicalTexts.onset, 'depuis deux jours');

  // A reachable-looking key that fails still keeps the local protocol translation.
  const protocolQa = {
    id: 'cou_delay',
    question: getLocalizedCouProtocol('fr').questions.find((q) => q.id === 'cou_delay').label,
    answer: optionLabel(getLocalizedCouProtocol('fr'), 'cou_delay', 'lt24'),
  };
  const partial = await translateClinicalSummary({
    sourceLocale: 'fr',
    targetLocale: 'en',
    motif: 'Mal de gorge depuis deux jours',
    dynamicQa: [protocolQa],
    clinicalTexts: {},
  }, { env: { OPENCODE_GO_API_KEY: 'sk-test-opencode-key-1234' }, fetchImpl });
  assert.equal(called, true);
  assert.equal(partial.source, 'protocol-local');
  assert.equal(partial.translated, true);
  assert.equal(partial.dynamicQa[0].question, getLocalizedCouProtocol('en').questions.find((q) => q.id === 'cou_delay').label);
  assert.equal(partial.dynamicQa[0].answer, optionLabel(getLocalizedCouProtocol('en'), 'cou_delay', 'lt24'));
  assert.equal(partial.motif, 'Mal de gorge depuis deux jours', 'unmatched free text is never invented offline');
});

test('translateClinicalSummary scrubs every outbound and returned identifier', async () => {
  const captured = [];
  const fetchImpl = async (_url, init) => {
    captured.push(JSON.parse(init.body));
    return openCodeJson({
      motif: 'Masked clinical reason',
      dynamicQa: [],
      clinicalTexts: { onset: 'for two days', tried: 'already tried' },
    });
  };

  const out = await translateClinicalSummary({
    sourceLocale: 'fr',
    targetLocale: 'en',
    identity: {
      firstName: 'JeanSecret',
      lastName: 'PatientPrive',
      ramq: 'PATJ88041200',
      phone: '514-555-9876',
      email: 'jeansecret@example.com',
    },
    motif: 'JeanSecret PatientPrive RAMQ PATJ88041200 tel 514-555-9876 courriel jeansecret@example.com',
    dynamicQa: [{
      id: 'cou_delay',
      question: getLocalizedCouProtocol('fr').questions.find((q) => q.id === 'cou_delay').label,
      answer: optionLabel(getLocalizedCouProtocol('fr'), 'cou_delay', 'lt24'),
    }],
    clinicalTexts: {
      onset: 'JeanSecret depuis 2 jours',
      tried: 'PatientPrive a pris 514-555-9876',
    },
  }, { env: { OPENCODE_GO_API_KEY: 'sk-test-opencode-key-1234' }, fetchImpl });

  assert.equal(out.source, 'opencode-go');
  assert.equal(captured.length, 1);
  const wire = JSON.stringify(captured[0]);
  const returned = JSON.stringify(out);
  for (const secret of ['JeanSecret', 'PatientPrive', 'PATJ88041200', '514-555-9876', 'jeansecret@example.com']) {
    assert.ok(!wire.includes(secret), `outbound payload leaked ${secret}`);
    assert.ok(!returned.includes(secret), `returned summary leaked ${secret}`);
  }
  assert.match(wire, /\[masqué\]/);
});

// ---------------------------------------------------------------------------
// Phase-2 clinical catalogue, multimodal ingest, SOAP formatting and
// Nouveau dossier contracts.
// ---------------------------------------------------------------------------

const HTA_FORM = {
  locale: 'fr',
  answers: {
    category: 'consultation',
    reason: 'Hypertension artérielle non contrôlée, suivi chronique',
  },
};

test('HTA candidates and analysis never surface Warfarine, Hypolipémiants or ophtalmologie references', async () => {
  const scrubbed = scrubClinicalPayloadForAi({ form: HTA_FORM });
  assert.equal(scrubbed.category, 'consultation');

  const candidates = gatherCandidateCatalogReferences(scrubbed, 'hypertension');
  assert.ok(candidates.length >= 2, `expected hypertension candidates, got ${candidates.length}`);
  const candidateText = JSON.stringify(candidates);
  assert.doesNotMatch(candidateText, /warfarine|warfarin/i, 'Warfarine reference leaked into hypertension candidates');
  assert.doesNotMatch(candidateText, /\binr\b/i, 'INR reference leaked into hypertension candidates');
  assert.doesNotMatch(candidateText, /hypolip[ée]miants?|hypolipemiants?/i, 'Hypolipémiants leaked into hypertension candidates');
  assert.doesNotMatch(candidateText, /ophtalm/i, 'ophtalmologie reference leaked into hypertension candidates');
  assert.ok(candidates.some((ref) => ref.id === 'sqha-hta-lignes-directrices'));
  assert.ok(candidates.some((ref) => ref.id === 'appsq-boite-a-outils-hta'));

  const analysis = await analyzeConsultation({ form: HTA_FORM });
  assert.equal(analysis.ok, true);
  assert.ok(analysis.references.length >= 2);
  const analysisText = JSON.stringify(analysis.references);
  assert.doesNotMatch(analysisText, /warfarine|warfarin/i, 'Warfarine leaked into HTA analysis references');
  assert.doesNotMatch(analysisText, /\binr\b/i, 'INR leaked into HTA analysis references');
  assert.doesNotMatch(analysisText, /hypolip[ée]miants?|hypolipemiants?/i, 'Hypolipémiants leaked into HTA analysis references');
  assert.doesNotMatch(analysisText, /ophtalm/i, 'ophtalmologie leaked into HTA analysis references');
  for (const ref of analysis.references) {
    assert.ok(catalogUrls.has(ref.url), `reference URL must exist in catalog: ${ref.url}`);
  }
});

const DSQ_TEXT = [
  'DSQ : Créatinine 95 µmol/L, DFGe 60 mL/min, Potassium 4.2 mmol/L, Sodium 139 mmol/L,',
  'HbA1c 7.1 %, LDL 2.4 mmol/L, TSH 2.5 mUI/L, RIN 2.3, ALT 31 U/L.',
  'TA 145/92, pouls 78, glycémie 7.2 mmol/L.',
  'Poids 82 kg, taille 172 cm.',
  'Diagnostic : HTA et diabète de type 2. Médication : amlodipine, metformine.',
].join(' ');

test('ingestClinicalData extracts DSQ labs, vitals and biometrics deterministically offline', async () => {
  const first = await ingestClinicalData({ text: DSQ_TEXT, locale: 'fr' });
  assert.equal(first.ok, true);
  assert.equal(first.source, 'protocol-local');
  assert.equal(first.privacyNotice, AI_PRIVACY_NOTICE);

  const labs = new Map(first.extractedLabs.map((lab) => [lab.key, lab]));
  for (const key of ['creatinine', 'dfge', 'potassium', 'hba1c', 'ldl', 'tsh', 'inr']) {
    assert.ok(labs.has(key), `missing DSQ lab: ${key}`);
    assert.ok(labs.get(key).value.length > 0, `${key} must carry a numeric value`);
  }
  assert.equal(labs.get('creatinine').value, '95');
  assert.equal(labs.get('dfge').value, '60');
  assert.equal(labs.get('potassium').value, '4.2');
  assert.equal(labs.get('hba1c').value, '7.1');
  assert.equal(labs.get('ldl').value, '2.4');
  assert.equal(labs.get('tsh').value, '2.5');
  assert.equal(labs.get('inr').value, '2.3');

  const bp = first.extractedVitals.find((vital) => vital.kind === 'blood-pressure');
  assert.ok(bp, 'blood pressure must be extracted');
  assert.equal(bp.sbp, 145);
  assert.equal(bp.dbp, 92);
  const pulse = first.extractedVitals.find((vital) => vital.kind === 'heart-rate');
  assert.equal(pulse?.pulse, 78);
  assert.ok(first.extractedVitals.some((vital) => vital.kind === 'glycemia' && vital.glucose === 7.2));

  assert.equal(first.extractedBiometrics.weightKg, 82);
  assert.equal(first.extractedBiometrics.heightCm, 172);
  assert.ok(first.extractedConditions.includes('Hypertension'));
  assert.ok(first.extractedConditions.includes('Diabète'));
  assert.ok(first.extractedMeds.includes('Amlodipine'));
  assert.ok(first.extractedMeds.includes('Metformine'));

  const second = await ingestClinicalData({ text: DSQ_TEXT, locale: 'fr' });
  assert.deepEqual(second.extractedLabs, first.extractedLabs, 'offline extraction must be deterministic');
  assert.deepEqual(second.extractedVitals, first.extractedVitals);
  assert.deepEqual(second.extractedBiometrics, first.extractedBiometrics);

  const viaAssist = await assistConsultation({ mode: 'ingest-data', text: DSQ_TEXT, locale: 'fr' });
  assert.equal(viaAssist.ok, true);
  assert.equal(viaAssist.source, 'protocol-local');
  assert.deepEqual(viaAssist.extractedLabs, first.extractedLabs);
  assert.deepEqual(viaAssist.extractedVitals, first.extractedVitals);
});

test('ingestClinicalData accepts bounded image data URLs while dropping invalid, non-image and oversized entries', async () => {
  const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lw8hLQAAAABJRU5ErkJggg==';
  const validJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQ==';
  const oversized = `data:image/png;base64,${'A'.repeat(950_001)}`;

  assert.deepEqual(
    sanitizeImages([validPng, 'not-a-data-url', 'http://example.invalid/a.png', 'data:image/gif;base64,AAAA', oversized, validJpeg]),
    [validPng, validJpeg],
    'only bounded png/jpeg/webp data URLs survive sanitization',
  );
  assert.equal(sanitizeImages(Array(10).fill(validPng)).length, 4, 'images are capped at four');

  const offline = await ingestClinicalData({
    text: DSQ_TEXT,
    locale: 'fr',
    images: [validPng, 'not-a-data-url', oversized],
  });
  assert.equal(offline.ok, true);
  assert.equal(offline.source, 'protocol-local');
  assert.ok(offline.extractedLabs.length >= 7, 'offline extraction still runs when images are dropped');

  const captured = [];
  const fetchImpl = async (_url, init) => {
    captured.push(JSON.parse(init.body));
    return openCodeJson({});
  };
  await ingestClinicalData({
    text: DSQ_TEXT,
    locale: 'fr',
    images: [validPng, 'not-a-data-url', oversized, validJpeg],
  }, { env: { OPENCODE_GO_API_KEY: 'sk-test-opencode-key-1234' }, fetchImpl });

  assert.equal(captured.length, 1);
  const userContent = captured[0].messages.find((message) => message.role === 'user').content;
  assert.ok(Array.isArray(userContent));
  const images = userContent.filter((part) => part.type === 'image_url');
  assert.equal(images.length, 2, 'only the two valid images are forwarded');
  assert.deepEqual(images.map((part) => part.image_url.url), [validPng, validJpeg]);
});

test('formatStructuredClinicalNote emits newline-separated S/O/A/P headers', () => {
  const note = formatStructuredClinicalNote(
    'S Subjectif : douleur. O Objectif : TA 145/92. A Appréciation : HTA. P Plan : ajuster la dose.',
  );
  const lines = note.split('\n');
  for (const header of ['S — Subjectif :', 'O — Objectif :', 'A — Appréciation :', 'P — Plan :']) {
    assert.ok(lines.includes(header), `missing standalone header: ${header}`);
  }
  assert.match(note, /(^|\n)S — Subjectif :\n\S/);
  assert.match(note, /(^|\n)O — Objectif :\n\S/);
  assert.match(note, /(^|\n)A — Appréciation :\n\S/);
  assert.match(note, /(^|\n)P — Plan :\n\S/);
  assert.doesNotMatch(note, /Subjectif :.*Objectif :/, 'sections must not collapse on one line');
});

test('intervention assist returns a simplified plain-language patient summary', async () => {
  const form = {
    locale: 'fr',
    answers: { category: 'consultation', reason: 'HTA non contrôlée' },
  };
  const offline = await assistConsultation({
    mode: 'intervention',
    form,
    interventionNotes: 'Ajuster amlodipine PRN BID',
  });
  assert.equal(offline.ok, true);
  assert.equal(offline.source, 'protocol-local');
  assert.equal(typeof offline.patientSummary, 'string');
  assert.ok(offline.patientSummary.length > 40);
  assert.doesNotMatch(offline.patientSummary, /\bHTA\b|\bPRN\b|\bBID\b|\bPO\b/, 'jargon abbreviations must be expanded');
  assert.doesNotMatch(offline.patientSummary, /Subjectif|Objectif|Appréciation/, 'the patient summary must not be a SOAP note');
  assert.match(offline.patientSummary, /pharmacien/i);
  assert.match(offline.patientSummary, /811|911/);

  const fetchImpl = async () => openCodeJson({
    actType: 'adaptation',
    finalizedNote: 'S — Subjectif : HTA.\nO — Objectif : TA 145/92.\nA — Appréciation : à ajuster.\nP — Plan : ajuster.',
    internalNotes: 'Ajuster amlodipine.',
    patientSummary: 'Prenez votre HTA PRN BID et PO.',
  });
  const live = await assistConsultation({
    mode: 'intervention',
    form,
    interventionNotes: 'Ajuster amlodipine',
  }, { env: { OPENCODE_GO_API_KEY: 'sk-test-opencode-key-1234' }, fetchImpl });
  assert.equal(live.source, 'opencode-go');
  assert.match(live.patientSummary, /tension artérielle/);
  assert.match(live.patientSummary, /au besoin/);
  assert.match(live.patientSummary, /deux fois par jour/);
  assert.doesNotMatch(live.patientSummary, /\bHTA\b|\bPRN\b|\bBID\b|\bPO\b/);
});

test("'nouveau-dossier' is supported in topic/category normalization and the local protocol works in all 8 locales", () => {
  const scrubbed = scrubClinicalPayloadForAi({
    form: { locale: 'fr', answers: { category: 'nouveau-dossier', reason: 'Ouverture de dossier' } },
  });
  assert.equal(scrubbed.category, 'nouveau-dossier');
  assert.equal(detectConsultationTopic('', 'nouveau-dossier'), 'nouveau-dossier');
  assert.equal(detectConsultationTopic('Transfert de pharmacie', 'nouveau-dossier'), 'nouveau-dossier');

  const fr = getLocalizedNewFileProtocol('fr');
  assert.equal(fr.topicLabel, 'Nouveau dossier — Collecte de données');
  assert.equal(fr.questions.length, 8);
  assert.deepEqual(
    fr.questions.map((question) => question.id),
    ['nd_conditions', 'nd_meds_current', 'nd_prev_pharmacy', 'nd_family_doctor', 'nd_adherence', 'nd_recent_hospital', 'nd_delivery', 'nd_priority_question'],
  );

  assert.deepEqual(SUPPORTED_LOCALES, ['fr', 'en', 'vi', 'es', 'el', 'it', 'zh-Hans', 'zh-Hant']);
  const frLabels = new Set(fr.questions.map((question) => question.label));
  for (const locale of SUPPORTED_LOCALES) {
    const protocol = getLocalizedNewFileProtocol(locale);
    assert.ok(protocol.topicLabel.length > 3, `${locale} topicLabel`);
    assert.equal(protocol.questions.length, fr.questions.length, `${locale} question count`);
    assert.deepEqual(
      protocol.questions.map((question) => question.id),
      fr.questions.map((question) => question.id),
      `${locale} question ids`,
    );
    for (const question of protocol.questions) {
      assert.ok(question.label && question.label.length >= 5, `${locale} ${question.id} label`);
    }
    if (locale !== 'fr') {
      assert.notEqual(protocol.topicLabel, fr.topicLabel, `${locale} topicLabel must be translated`);
      const localized = new Set(protocol.questions.map((question) => question.label));
      assert.ok(
        [...localized].filter((label) => !frLabels.has(label)).length >= 6,
        `${locale} must translate the fixed new-file questions`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// Offline biometric parsing: imperial/metric conversion and unit false positives.
// ---------------------------------------------------------------------------

test('parseClinicalTextOffline converts imperial and metric biometrics without unit false positives', () => {
  const biometrics = (text) => parseClinicalTextOffline(text, '2026-12-01').extractedBiometrics;

  assert.deepEqual(biometrics('50lbs 175cm'), { weightKg: 22.7, heightCm: 175 });
  assert.equal(biometrics('160 lb').weightKg, 72.6);
  assert.equal(biometrics(`5'10"`).heightCm, 177.8);
  assert.equal(biometrics('69 po').heightCm, 175.3);
  assert.equal(biometrics('1.75 m').heightCm, 175);

  // mmol/L and the word "pièces" must not be mistaken for metres / feet / inches.
  for (const text of ['1.75 mmol/L', '5 pièces']) {
    const parsed = biometrics(text);
    assert.equal(parsed.weightKg, null, `${text} carries no weight`);
    assert.equal(parsed.heightCm, null, `${text} carries no height`);
  }
});

// ---------------------------------------------------------------------------
// Nouveau dossier: routine global review vs. clinical priority filtering.
// ---------------------------------------------------------------------------

test('routine nouveau-dossier submissions return no plan, references or claimability', async () => {
  for (const reason of ['', 'Nouveau dossier patient', 'Ouverture de dossier']) {
    const label = reason || '<empty>';
    const out = await analyzeConsultation({
      form: { locale: 'fr', answers: { category: 'nouveau-dossier', reason } },
    });
    assert.equal(out.ok, true, label);
    assert.deepEqual(out.planRapide, [], `${label}: no pharmacist plan`);
    assert.deepEqual(out.references, [], `${label}: no references`);
    assert.equal(out.claimability, null, `${label}: no claimability`);
    assert.equal(out.decisionRapide.triage, 'pharmacy-treatable', `${label}: global review triage`);
    assert.match(out.decisionRapide.headline, /Nouveau dossier|global/i, `${label}: global headline`);
    assert.match(
      out.decisionRapide.rationale,
      /Aucun motif clinique|validation globale|sans intervention/i,
      `${label}: global rationale`,
    );
  }
});

test('clinical nouveau-dossier filters tech/ATP logistics out of the pharmacist plan', async () => {
  const LOGISTICS = /livraison|delivery|ramassage|pickup|transfert|pilulier/i;
  const form = {
    locale: 'fr',
    answers: {
      category: 'nouveau-dossier',
      reason: 'Nouveau dossier patient',
      dynamicQa: [{
        id: 'nd_priority_question',
        group: 'clinical',
        question: 'Questions précises sur mes médicaments',
        answer: 'Mes nouveaux médicaments interagissent-ils avec la warfarine ?',
        isRedFlag: false,
      }],
    },
  };

  // Offline fallback must not propose logistics either.
  const offline = await analyzeConsultation({ form });
  assert.equal(offline.ok, true);
  assert.ok(offline.planRapide.length >= 1, 'a clinical priority still produces a pharmacist plan');
  assert.doesNotMatch(JSON.stringify(offline.planRapide), LOGISTICS, 'offline plan has no logistics');
  assert.notEqual(offline.claimability, null, 'a clinical priority keeps claimability');

  // An AI plan that mixes logistics with a real clinical action keeps only the clinical action.
  const mockFetch = async () => new Response(JSON.stringify({
    choices: [{
      message: {
        content: JSON.stringify({
          decisionRapide: {
            triage: 'further-assessment',
            headline: 'Validation clinique requise',
            rationale: 'Vérifier les interactions médicamenteuses.',
          },
          claimability: null,
          planRapide: [
            { id: 'log1', category: 'Logistique', label: 'Organiser la livraison à domicile', detail: 'Livraison' },
            { id: 'log2', category: 'Administratif', label: 'Transfert de pharmacie et ramassage', detail: 'pickup' },
            { id: 'log3', category: 'Logistique', label: 'Préparer le pilulier', detail: 'Pilulier' },
            { id: 'clin1', category: 'Clinique', label: 'Vérifier les interactions avec la warfarine', detail: 'DSQ' },
          ],
          explainer: { factsUsed: [], reasoningSteps: [], missingInfo: [] },
          references: [],
        }),
      },
    }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });

  const live = await analyzeConsultation({ form }, {
    env: { OPENCODE_GO_API_KEY: 'sk-test-opencode-key-1234' },
    fetchImpl: mockFetch,
  });
  assert.equal(live.source, 'opencode-go');
  assert.deepEqual(live.planRapide.map((item) => item.id), ['clin1'], 'logistics items are dropped');
  assert.doesNotMatch(JSON.stringify(live.planRapide), LOGISTICS, 'AI plan has no logistics');
});

// ---------------------------------------------------------------------------
// Natural follow-up parsing: multi-cadence requests and explicit negation.
// ---------------------------------------------------------------------------

test('parseNaturalFollowUpText splits multi-cadence requests and honours explicit negation', async () => {
  const request = 'suivi TA aux mois pour 2 reprises et prise de sang dans 8 semaines';

  const parsed = parseNaturalFollowUpText(request);
  assert.equal(parsed.recommended, true);
  assert.equal(parsed.items.length, 2);
  assert.deepEqual(
    {
      actType: parsed.items[0].actType,
      firstDueInDays: parsed.items[0].firstDueInDays,
      intervalDays: parsed.items[0].intervalDays,
      plannedCount: parsed.items[0].plannedCount,
    },
    { actType: 'suivi-clinique', firstDueInDays: 30, intervalDays: 30, plannedCount: 2 },
  );
  assert.deepEqual(
    {
      actType: parsed.items[1].actType,
      firstDueInDays: parsed.items[1].firstDueInDays,
      intervalDays: parsed.items[1].intervalDays,
      plannedCount: parsed.items[1].plannedCount,
    },
    { actType: 'labo', firstDueInDays: 56, intervalDays: 56, plannedCount: 1 },
  );

  const assisted = await assistConsultation({ mode: 'followup', naturalRequest: request });
  assert.equal(assisted.ok, true);
  assert.equal(assisted.source, 'protocol-local');
  assert.equal(assisted.recommended, true);
  assert.equal(assisted.items.length, 2);
  assert.equal(assisted.items[0].actType, 'suivi-clinique');
  assert.equal(assisted.items[0].firstDueInDays, 30);
  assert.equal(assisted.items[0].intervalDays, 30);
  assert.equal(assisted.items[0].plannedCount, 2);
  assert.equal(assisted.items[1].actType, 'labo');
  assert.equal(assisted.items[1].firstDueInDays, 56);
  assert.equal(assisted.items[1].intervalDays, 56);
  assert.equal(assisted.items[1].plannedCount, 1);

  const negated = parseNaturalFollowUpText('aucun suivi');
  assert.equal(negated.recommended, false);
  assert.deepEqual(negated.items, []);

  const negatedAssist = await assistConsultation({ mode: 'followup', naturalRequest: 'aucun suivi' });
  assert.equal(negatedAssist.ok, true);
  assert.equal(negatedAssist.recommended, false);
  assert.deepEqual(negatedAssist.items, []);
});

test('all symptom consultation protocols and mocked OpenCode Go output include the 7 OPQ dimensions', async () => {
  const expectedDims = ['gen_onset', 'gen_location', 'gen_quality', 'gen_intensity', 'gen_circumstances', 'gen_factors', 'gen_associated'];
  assert.deepEqual([...SEVEN_DIMENSION_IDS], expectedDims);

  const symptomMotifs = [
    'Mal de gorge depuis 2 jours',
    'Brûlures mictionnelles',
    'Oeil rouge et larmoiement',
    'Éruption cutanée sur le bras',
    'Toux sèche nocturne',
    'Nausées et diarrhée aiguë',
    'Consultation générale',
  ];
  for (const motif of symptomMotifs) {
    const out = await generateAdaptiveQuestions({ category: 'consultation', motif, locale: 'fr' });
    assert.equal(out.ok, true, motif);
    const ids = new Set(out.questions.map((q) => q.id));
    for (const dim of expectedDims) {
      assert.ok(ids.has(dim), `${motif} missing dimension ${dim}`);
    }
    const intensity = out.questions.find((q) => q.id === 'gen_intensity');
    assert.equal(intensity?.type, 'scale');
    assert.match(intensity?.label ?? '', /1\s*(?:à|to|-)\s*10/);
  }

  // Mocked OpenCode Go returns personalized wording for 2 dimensions + an extra question;
  // ensureSevenDimensions keeps the AI labels intact and appends any missing dimensions.
  const mockFetch = async () => new Response(JSON.stringify({
    choices: [{
      message: {
        content: JSON.stringify({
          topicLabel: 'Évaluation mal de gorge',
          questions: [
            { id: 'gen_onset', group: 'context', label: 'Depuis exactement combien d’heures avez-vous mal à la gorge ?', type: 'text' },
            { id: 'gen_location', group: 'clinical', label: 'La douleur est-elle d’un seul côté de la gorge ?', type: 'single', options: ['Oui', 'Des deux côtés'] },
            { id: 'ai_fever_check', group: 'red_flags', label: 'Avez-vous mesuré votre température ?', type: 'boolean' },
          ],
        }),
      },
    }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });

  const live = await generateAdaptiveQuestions(
    { category: 'consultation', motif: 'Mal de gorge intense', locale: 'fr' },
    { env: { OPENCODE_GO_API_KEY: 'sk-test-opencode-key-1234' }, fetchImpl: mockFetch },
  );
  assert.equal(live.ok, true);
  assert.equal(live.source, 'opencode-go');
  const byId = new Map(live.questions.map((q) => [q.id, q]));
  assert.equal(byId.get('gen_onset')?.label, 'Depuis exactement combien d’heures avez-vous mal à la gorge ?');
  assert.equal(byId.get('ai_fever_check')?.label, 'Avez-vous mesuré votre température ?');
  for (const dim of expectedDims) {
    assert.ok(byId.has(dim), `OpenCode Go output missing ${dim}`);
  }
  const padded = ensureSevenDimensions([{ id: 'gen_onset', label: 'Custom', type: 'text' }], 'en');
  assert.equal(padded[0].label, 'Custom');
  assert.equal(new Set(padded.map((q) => q.id)).size, expectedDims.length);
});

test('generateAdaptiveQuestions rejects French-leaked LLM output for non-French locales and supports 8-locale nouveau-dossier', async () => {
  const frenchLeakFetch = async () => new Response(JSON.stringify({
    choices: [{
      message: {
        content: JSON.stringify({
          topicLabel: 'Mal de gorge',
          questions: [
            { id: 'gen_onset', group: 'clinical', type: 'text', label: 'Depuis quand avez-vous mal à la gorge ?' },
            { id: 'q_fever', group: 'clinical', type: 'yesno', label: 'Avez-vous de la fièvre ?' },
            { id: 'q_cough', group: 'clinical', type: 'yesno', label: 'Avez-vous de la toux ?' },
          ],
        }),
      },
    }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });

  for (const locale of ['zh-Hans', 'zh-Hant', 'vi', 'el']) {
    const out = await generateAdaptiveQuestions(
      { category: 'consultation', motif: 'Mal de gorge', locale },
      { env: { OPENCODE_GO_API_KEY: 'sk-test-opencode-key-1234' }, fetchImpl: frenchLeakFetch },
    );
    assert.equal(out.ok, true, locale);
    assert.equal(out.source, 'protocol-local', `${locale} must discard leaked French AI output`);
    assert.equal(questionsMatchLocale(out.questions, locale), true, locale);
    assert.doesNotMatch(JSON.stringify(out), FRENCH_LEAK, `${locale} must contain zero French leaks`);
  }

  for (const locale of SUPPORTED_LOCALES) {
    const out = await generateAdaptiveQuestions({ category: 'nouveau-dossier', motif: '', locale });
    assert.equal(out.ok, true, locale);
    assert.equal(out.source, 'protocol-local', locale);
    assert.equal(out.questions.length, 8, locale);
    if (locale !== 'fr') {
      assert.doesNotMatch(JSON.stringify(out), FRENCH_LEAK, `nouveau-dossier ${locale} must contain zero French leaks`);
    }
  }
});
