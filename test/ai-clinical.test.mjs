import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { test } from 'node:test';
import {
  AI_PRIVACY_NOTICE,
  analyzeConsultation,
  assistConsultation,
  generateAdaptiveQuestions,
  scrubClinicalPayloadForAi,
  scrubTextForAi,
} from '../clinical/shared/ai-clinical.mjs';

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
