import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PROTOCOL_SCHEMA_VERSION,
  PROTOCOL_V2_SCHEMA_VERSION,
  RAMQ_SCHEMA_VERSION,
  validateClinicalProtocol,
  validateRamqCodeCatalog,
  filterIntakeQuestions,
  evaluateProtocolRedFlags,
  evaluateProtocolCalculators,
  evaluateProtocolDecisionTree,
} from '../clinical/shared/protocols.mjs';
import { validateAllProtocols } from '../scripts/validate-protocols.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TEMPLATE = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'protocols', 'conditions', 'example-pl67-minor-ailment.template.json'), 'utf8'),
);

function makeSampleV2() {
  return {
    schemaVersion: PROTOCOL_V2_SCHEMA_VERSION,
    id: 'sample-v2-strep',
    title: { fr: 'Exemple angine', en: 'Sample sore throat' },
    framework: 'PL67',
    category: 'minor-ailment-pl67',
    clinicalDomains: ['infectiologie'],
    verificationStatus: 'community-proposed',
    effectiveDate: '2026-12-07',
    summary: { fr: 'Évaluation structurée de test.', en: 'Structured test evaluation.' },
    emergencyRouting: {
      emergencyNumber: '911',
      infoSanteNumber: '811',
      emergencyGuidance: { fr: 'Appeler le 911 si détresse respiratoire.', en: 'Call 911 for respiratory distress.' },
      infoSanteGuidance: { fr: 'Appeler le 811 pour triage hors heures.', en: 'Call 811 for after-hours triage.' },
    },
    provenance: {
      curationMode: 'automatically curated; not human verified',
      cleanRoomBasis: 'Authored cleanly from INESSS and OPQ public clinical criteria.',
      humanVerification: 'unverified',
      lastReviewedAt: '2026-12-07',
    },
    regulatoryEligibility: {
      framework: 'PL67',
      activeLawSummary: { fr: 'Évaluation PL 67 encadrée par l’OPQ.', en: 'PL 67 assessment under OPQ framework.' },
      prerequisites: [
        { id: 'age-check', label: { fr: 'Âge >= 3 ans', en: 'Age >= 3 years' }, citationRef: 'inesss-ref' },
      ],
      legalExclusions: [
        { id: 'under-3', label: { fr: 'Enfant < 3 ans sans éclosion', en: 'Child < 3 years without outbreak' }, citationRef: 'inesss-ref' },
      ],
      documentationRequired: [{ fr: 'Consigner l’évaluation au dossier.', en: 'Document assessment in file.' }],
      physicianCommunicationRequired: true,
    },
    citations: [
      {
        id: 'inesss-ref',
        authority: 'INESSS',
        title: 'Guide d’usage optimal pharyngite-amygdalite',
        url: 'https://www.inesss.qc.ca/',
        publishedDate: '2026-12-07',
      },
    ],
    intakeQuestions: [
      { id: 'stridor', type: 'boolean', label: { fr: 'Stridor ?', en: 'Stridor?' } },
      { id: 'fever_gt_38', type: 'boolean', label: { fr: 'Fièvre > 38 °C ?', en: 'Fever > 38 °C?' } },
      { id: 'no_cough', type: 'boolean', label: { fr: 'Absence de toux ?', en: 'Absence of cough?' } },
      { id: 'rapid_test', type: 'single-select', label: { fr: 'Test rapide', en: 'Rapid test' }, options: [{ value: 'pos', label: { fr: 'Positif', en: 'Positive' } }, { value: 'neg', label: { fr: 'Négatif', en: 'Negative' } }] },
    ],
    redFlags: [
      { code: 'airway-stridor', severity: 'urgent-911', label: { fr: 'Stridor urgent', en: 'Urgent stridor' }, when: { questionId: 'stridor', equals: true }, citationRef: 'inesss-ref' },
    ],
    clinicalCalculators: [
      {
        id: 'centor-mini',
        name: { fr: 'Centor abrégé', en: 'Mini Centor' },
        description: { fr: 'Calculateur de test', en: 'Test calculator' },
        citationRef: 'inesss-ref',
        items: [
          { id: 'fever', questionId: 'fever_gt_38', label: { fr: 'Fièvre > 38 °C', en: 'Fever > 38 °C' }, points: 1, when: { questionId: 'fever_gt_38', equals: true } },
          { id: 'cough', questionId: 'no_cough', label: { fr: 'Sans toux', en: 'No cough' }, points: 1, when: { questionId: 'no_cough', equals: true } },
        ],
        bands: [
          { id: 'low', minScore: 0, maxScore: 1, label: { fr: 'Score faible', en: 'Low score' }, recommendation: { fr: 'Soutien seulement', en: 'Supportive only' } },
          { id: 'high', minScore: 2, maxScore: 2, label: { fr: 'Score élevé', en: 'High score' }, recommendation: { fr: 'Test rapide indiqué', en: 'Rapid test indicated' } },
        ],
      },
    ],
    decisionTree: [
      {
        id: 'urgent',
        priority: 10,
        outcome: 'urgent-911',
        label: { fr: 'Urgence 911', en: 'Emergency 911' },
        rationale: { fr: 'Signe d’obstruction des voies respiratoires.', en: 'Sign of airway obstruction.' },
        when: { any: [{ redFlagSeverity: 'urgent-911' }] },
        citationRef: 'inesss-ref',
      },
      {
        id: 'treat-strep',
        priority: 30,
        outcome: 'initiate-therapy',
        label: { fr: 'Amorcer antibiothérapie', en: 'Initiate antibiotic therapy' },
        rationale: { fr: 'Score élevé et test rapide positif.', en: 'High score and positive rapid test.' },
        when: { all: [{ calculatorId: 'centor-mini', gte: 2 }, { questionId: 'rapid_test', equals: 'pos' }] },
        citationRef: 'inesss-ref',
      },
      {
        id: 'support',
        priority: 90,
        outcome: 'observation-supportive',
        label: { fr: 'Mesures de soutien', en: 'Supportive care' },
        rationale: { fr: 'Pas de critères pour un test ou antibiothérapie.', en: 'No criteria for testing or antibiotics.' },
        when: { fallback: true },
        citationRef: 'inesss-ref',
      },
    ],
    therapeuticOptions: [
      {
        id: 'pen-v',
        line: 'first-line',
        population: 'adult',
        medicationInn: 'Penicillin V',
        route: 'PO',
        regimen: { fr: '600 mg PO BID', en: '600 mg PO BID' },
        duration: { fr: '10 jours', en: '10 days' },
        citationRef: 'inesss-ref',
      },
    ],
    nonPharmacologic: [
      { id: 'hydration', label: { fr: 'Hydratation et repos.', en: 'Hydration and rest.' }, citationRef: 'inesss-ref' },
    ],
    followUpPlan: [
      {
        id: 'f-48h',
        timeframe: { fr: '48 à 72 h', en: '48 to 72 h' },
        criteria: { fr: 'Absence d’amélioration ou aggravation.', en: 'Lack of improvement or worsening.' },
        actionIfNotImproved: { fr: 'Référer au médecin.', en: 'Refer to physician.' },
        citationRef: 'inesss-ref',
      },
    ],
    pl67Checklist: [
      { id: 'check-1', label: { fr: 'Confirmer critères cliniques.', en: 'Confirm clinical criteria.' }, citationRef: 'inesss-ref' },
    ],
    actionTemplates: [
      { id: 'doc-1', label: { fr: 'Consigner au dossier local.', en: 'Record in local file.' } },
    ],
  };
}

test('validateAllProtocols passes on committed protocol and RAMQ files', () => {
  const res = validateAllProtocols();
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.ok(res.conditionFiles >= 1);
  assert.ok(res.ramqCodes >= 5);
});

test('validateClinicalProtocol rejects missing citations, http links, bad severity, and PII patterns', () => {
  const bad = structuredClone(TEMPLATE);
  bad.citations = [{ authority: 'OPQ', title: 'Test', url: 'http://example.com', publishedDate: '2026-12-04' }];
  bad.redFlags[0].severity = 'unknown-level';
  bad.summary.fr = 'Patient RAMQ TEST12345678 test@example.com';

  const res = validateClinicalProtocol(bad);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('https://')));
  assert.ok(res.errors.some((e) => e.includes('severity')));
  assert.ok(res.errors.some((e) => e.includes('RAMQ identifier')));
  assert.ok(res.errors.some((e) => e.includes('email')));
});

test('validateClinicalProtocol validates v2 schema and rejects broken refs or missing 911/811', () => {
  const okV2 = makeSampleV2();
  assert.deepEqual(validateClinicalProtocol(okV2), { ok: true, errors: [] });

  const broken = makeSampleV2();
  broken.emergencyRouting.emergencyNumber = '000';
  broken.decisionTree[1].when.all[0].calculatorId = 'missing-calc';
  broken.therapeuticOptions[0].citationRef = 'missing-citation';

  const res = validateClinicalProtocol(broken);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('911')));
  assert.ok(res.errors.some((e) => e.includes('missing-calc')));
  assert.ok(res.errors.some((e) => e.includes('missing-citation')));
});

test('filterIntakeQuestions gates age-specific pediatric weight question', () => {
  const adultQs = filterIntakeQuestions(TEMPLATE, { age: 35, sex: 'female' }).map((q) => q.id);
  const childQs = filterIntakeQuestions(TEMPLATE, { age: 8, sex: 'male' }).map((q) => q.id);

  assert.equal(adultQs.includes('pediatric_weight_kg'), false);
  assert.equal(childQs.includes('pediatric_weight_kg'), true);
});

test('evaluateProtocolRedFlags is deterministic for matches and clean when absent', () => {
  assert.deepEqual(
    evaluateProtocolRedFlags(TEMPLATE, { severe_pain_or_vision_loss: false, persistent_days: 2 }),
    [],
  );

  const urgent = evaluateProtocolRedFlags(TEMPLATE, { severe_pain_or_vision_loss: true, persistent_days: 9 });
  assert.deepEqual(urgent.map((x) => x.code), ['acute-urgent-symptom', 'prolonged-course-72h']);
  assert.equal(urgent[0].severity, 'urgent-911');
  assert.equal(urgent[0].citationRef, 'opq-pl67-ref');
});

test('evaluateProtocolCalculators and evaluateProtocolDecisionTree execute deterministically', () => {
  const proto = makeSampleV2();

  const urgentRes = evaluateProtocolDecisionTree(proto, { stridor: true, fever_gt_38: true, no_cough: true, rapid_test: 'pos' });
  assert.equal(urgentRes.primaryDecision?.outcome, 'urgent-911');
  assert.equal(urgentRes.calculators['centor-mini'].score, 2);

  const treatRes = evaluateProtocolDecisionTree(proto, { stridor: false, fever_gt_38: true, no_cough: true, rapid_test: 'pos' });
  assert.equal(treatRes.primaryDecision?.outcome, 'initiate-therapy');
  assert.equal(treatRes.calculators['centor-mini'].band?.id, 'high');

  const fallbackRes = evaluateProtocolDecisionTree(proto, { stridor: false, fever_gt_38: false, no_cough: false });
  assert.equal(fallbackRes.primaryDecision?.outcome, 'observation-supportive');
  assert.equal(fallbackRes.calculators['centor-mini'].band?.id, 'low');
});

test('validateRamqCodeCatalog validates starter catalog and rejects duplicates or empty citations', () => {
  const valid = {
    schemaVersion: RAMQ_SCHEMA_VERSION,
    updatedAt: '2026-12-04',
    codes: [
      {
        code: 'O',
        category: 'service-exception',
        label: { fr: 'Code O', en: 'Code O' },
        summary: { fr: 'Résumé valide', en: 'Valid summary' },
        verificationStatus: 'needs-official-verification',
        effectiveDate: '2026-12-04',
        conditions: ['Condition 1'],
        exclusions: [],
        citations: [
          {
            authority: 'RAMQ',
            title: 'Manuel',
            url: 'https://www.ramq.gouv.qc.ca/',
            publishedDate: '2026-12-04',
          },
        ],
      },
    ],
  };
  assert.equal(validateRamqCodeCatalog(valid).ok, true);
  assert.equal(PROTOCOL_SCHEMA_VERSION, 'pharmasoins-protocol-v1');

  const dup = structuredClone(valid);
  dup.codes.push(structuredClone(valid.codes[0]));
  dup.codes[1].citations = [];
  const res = validateRamqCodeCatalog(dup);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('duplicate code')));
  assert.ok(res.errors.some((e) => e.includes('primary HTTPS citation')));
});

test('matchesCondition ignores NaN/Infinity and pl41-chc + pl67-pain prevent unsafe defaults and priority inversions', () => {
  const sample = makeSampleV2();
  const sampleWithAgeFlag = structuredClone(sample);
  sampleWithAgeFlag.intakeQuestions.push({ id: 'age_years', type: 'number', label: { fr: 'Âge', en: 'Age' } });
  sampleWithAgeFlag.redFlags.push({
    code: 'peds-under-3',
    severity: 'refer-md-same-day',
    label: { fr: 'Moins de 3 ans', en: 'Under 3 years' },
    when: { questionId: 'age_years', lte: 2 },
    citationRef: 'inesss-ref',
  });
  sampleWithAgeFlag.clinicalCalculators[0].items.push({
    id: 'age-child',
    questionId: 'age_years',
    label: { fr: '3-14 ans', en: '3-14 yrs' },
    points: 1,
    when: { questionId: 'age_years', gte: 3, lte: 14 },
  });
  for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.deepEqual(evaluateProtocolRedFlags(sampleWithAgeFlag, { age_years: badNum }), []);
    assert.equal(evaluateProtocolCalculators(sampleWithAgeFlag, { age_years: badNum })['centor-mini'].score, 0);
  }

  const pl41Chc = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'protocols', 'conditions', 'pl41-contraception-hormonale.json'), 'utf8'),
  );
  assert.equal(validateClinicalProtocol(pl41Chc).ok, true);
  const emptyChc = evaluateProtocolDecisionTree(pl41Chc, {});
  assert.equal(emptyChc.primaryDecision?.id, 'complete-chc-screening-before-initiating');
  assert.equal(emptyChc.primaryDecision?.outcome, 'test-then-treat');
  const readyChc = evaluateProtocolDecisionTree(pl41Chc, {
    aches_or_thrombotic_emergency: false,
    suspected_pregnancy_or_unexplained_bleeding: false,
    breast_cancer_or_severe_liver_disease: false,
    chc_cat4_estrogen_contraindications: ['none'],
    recent_emergency_contraception: 'none',
    enzyme_inducer_or_lamotrigine: false,
    baseline_bp_documented: true,
    preferred_method_class: 'chc-pill-patch-ring',
  });
  assert.equal(readyChc.primaryDecision?.id, 'initiate-chc-eligible');
  assert.equal(readyChc.primaryDecision?.outcome, 'initiate-therapy');

  const pl67Pain = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'protocols', 'conditions', 'pl67-douleur-legere-a-moderee.json'), 'utf8'),
  );
  assert.equal(validateClinicalProtocol(pl67Pain).ok, true);
  const apapAllergyMsk = evaluateProtocolDecisionTree(pl67Pain, {
    acetaminophen_hypersensitivity: true,
    nsaid_absolute_contraindication: false,
    pain_site_profile: 'localized-peripheral-msk',
    age_years: 68,
    pain_score_0_10: 5,
  });
  assert.equal(apapAllergyMsk.primaryDecision?.id, 'acetaminophen-allergy-nsaid-pathway');
  assert.equal(apapAllergyMsk.primaryDecision?.outcome, 'initiate-therapy');

  const dualCvCaution = evaluateProtocolDecisionTree(pl67Pain, {
    acetaminophen_hypersensitivity: true,
    nsaid_cv_or_renal_caution: true,
    age_years: 55,
  });
  assert.equal(dualCvCaution.primaryDecision?.id, 'dual-analgesic-contraindication-referral');
  assert.equal(dualCvCaution.primaryDecision?.outcome, 'refer-md-72h');

  const dualHighGi = evaluateProtocolDecisionTree(pl67Pain, {
    acetaminophen_hypersensitivity: true,
    age_years: 70,
    concomitant_gi_bleed_meds: 'anticoagulant',
  });
  assert.equal(dualHighGi.primaryDecision?.id, 'dual-analgesic-contraindication-referral');
});

test('Wave 3A: validator catches duplicate IDs, item.questionId mismatch, spaced RAMQ PII, verification mismatch, and protocol fixes', () => {
  const dupRf = makeSampleV2();
  dupRf.redFlags.push({ ...dupRf.redFlags[0] });
  assert.ok(validateClinicalProtocol(dupRf).errors.some((e) => e.includes('duplicate redFlag code')));

  const dupItem = makeSampleV2();
  dupItem.clinicalCalculators[0].items.push({ ...dupItem.clinicalCalculators[0].items[0] });
  assert.ok(validateClinicalProtocol(dupItem).errors.some((e) => e.includes('duplicate item id')));

  const dupBand = makeSampleV2();
  dupBand.clinicalCalculators[0].bands.push({ ...dupBand.clinicalCalculators[0].bands[0] });
  assert.ok(validateClinicalProtocol(dupBand).errors.some((e) => e.includes('duplicate band id')));

  const dupChk = makeSampleV2();
  dupChk.pl67Checklist.push({ ...dupChk.pl67Checklist[0] });
  assert.ok(validateClinicalProtocol(dupChk).errors.some((e) => e.includes('pl67Checklist[1].id: duplicate id')));

  const dupTpl = makeSampleV2();
  dupTpl.actionTemplates.push({ ...dupTpl.actionTemplates[0] });
  assert.ok(validateClinicalProtocol(dupTpl).errors.some((e) => e.includes('actionTemplates[1].id: duplicate id')));

  const mismatchQ = makeSampleV2();
  mismatchQ.clinicalCalculators[0].items[0].when = { questionId: 'cough_absent', equals: true };
  assert.ok(validateClinicalProtocol(mismatchQ).errors.some((e) => e.includes('when.questionId: must match item.questionId')));

  const spacedRamq = makeSampleV2();
  spacedRamq.summary.fr = 'Note patient ABCD 1234 5678 confidentielle.';
  assert.ok(validateClinicalProtocol(spacedRamq).errors.some((e) => e.includes('RAMQ identifier')));

  const pmidAllowed = makeSampleV2();
  pmidAllowed.citations[0].title = 'Biotin interference study (PMID 32118725)';
  assert.equal(validateClinicalProtocol(pmidAllowed).ok, true);

  const mismatchVerify = makeSampleV2();
  mismatchVerify.provenance.humanVerification = 'pharmacist-verified';
  assert.ok(validateClinicalProtocol(mismatchVerify).errors.some((e) => e.includes('verificationStatus "pharmacist-verified"')));

  const dyslip = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'protocols', 'conditions', 'chronic-dyslipidemie.json'), 'utf8'),
  );
  assert.equal(validateClinicalProtocol(dyslip).ok, true);
  assert.equal(evaluateProtocolCalculators(dyslip, { ldl_mmol_l: 5.2 })['ccs-lipid-escalation-index'].score, 2);

  const conj = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'protocols', 'conditions', 'pl67-conjonctivite-bacterienne.json'), 'utf8'),
  );
  assert.equal(validateClinicalProtocol(conj).ok, true);
  assert.equal(evaluateProtocolDecisionTree(conj, { vision_change_or_photophobia: true }).primaryDecision?.outcome, 'urgent-911');
});
