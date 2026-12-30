import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluatePharyngitisTriage,
  evaluateProtocolDecisionTree,
  validateClinicalProtocol,
} from '../clinical/shared/protocols.mjs';
import { validateClinicalEvidencePack } from '../clinical/shared/clinical-evidence.mjs';
import { validateClinicalGuideline } from '../clinical/shared/guidelines.mjs';
import { analyzeConsultation } from '../clinical/shared/ai-clinical.mjs';
import {
  compileClinicalEvidenceToTriples,
  compileGuidelineToTriples,
  compileProtocolToTriples,
} from '../scripts/compile-protocols-to-dkg.mjs';
import { scrapeTopics } from '../scripts/scrape-topics.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(ROOT, ...parts), 'utf8'));

test('Workstream 1: evaluatePharyngitisTriage enforces remote physical-exam gating and INESSS PMN #888054 rules', () => {
  // 1. Adult 50 y + cough + no fever + unexamined throat/nodes + no scarlet fever/red flags -> observation-supportive (max Centor = 1)
  const adult50 = evaluatePharyngitisTriage({
    ageYears: 50,
    symptomDays: 2,
    feverOver38C: false,
    coughAbsent: false,
    tonsillarExudateOrSwelling: 'not_examined',
    anteriorCervicalNodes: 'not_examined',
    scarletFeverSigns: 'absent',
    confirmedGasContact14d: false,
    pregnant: false,
    immunocompromisedOrTransplant: false,
    highArfRiskOrIndigenousNoTestAvailable: false,
    airwayOrDeepNeckRedFlag: false,
    priorGasRxLast4wOr3In12m: false,
    swabContraindicationEnt: false,
  });
  assert.equal(adult50.outcome, 'observation-supportive');
  assert.equal(adult50.maxPossibleCentor, 1);
  assert.equal(adult50.physicalExamRequired, false);

  // 2. Adult 30 y + no cough + no fever + unexamined throat/nodes -> in-person-physical-exam-required (never defaults to 0)
  const adult30 = evaluatePharyngitisTriage({
    ageYears: 30,
    symptomDays: 2,
    feverOver38C: false,
    coughAbsent: true,
    tonsillarExudateOrSwelling: 'not_examined',
    anteriorCervicalNodes: 'not_examined',
    scarletFeverSigns: 'not_examined',
    confirmedGasContact14d: false,
    pregnant: false,
    immunocompromisedOrTransplant: false,
    highArfRiskOrIndigenousNoTestAvailable: false,
    airwayOrDeepNeckRedFlag: false,
    priorGasRxLast4wOr3In12m: false,
    swabContraindicationEnt: false,
  });
  assert.equal(adult30.outcome, 'in-person-physical-exam-required');
  assert.equal(adult30.minPossibleCentor, 1);
  assert.equal(adult30.maxPossibleCentor, 3);
  assert.equal(adult30.physicalExamRequired, true);

  // 3. Child 8 y + cough + no fever + unexamined throat/nodes -> in-person-physical-exam-required (max Centor = 3)
  const child8 = evaluatePharyngitisTriage({
    ageYears: 8,
    symptomDays: 2,
    feverOver38C: false,
    coughAbsent: false,
    tonsillarExudateOrSwelling: 'not_examined',
    anteriorCervicalNodes: 'not_examined',
    scarletFeverSigns: 'not_examined',
    confirmedGasContact14d: false,
    pregnant: false,
    immunocompromisedOrTransplant: false,
    highArfRiskOrIndigenousNoTestAvailable: false,
    airwayOrDeepNeckRedFlag: false,
    priorGasRxLast4wOr3In12m: false,
    swabContraindicationEnt: false,
  });
  assert.equal(child8.outcome, 'in-person-physical-exam-required');
  assert.equal(child8.minPossibleCentor, 1);
  assert.equal(child8.maxPossibleCentor, 3);
  assert.equal(child8.physicalExamRequired, true);

  // 4. Any patient >= 3 y with scarlet fever signs -> in-person-exam-and-swab regardless of Centor score
  const scarlet = evaluatePharyngitisTriage({
    ageYears: 50,
    symptomDays: 2,
    feverOver38C: false,
    coughAbsent: false,
    tonsillarExudateOrSwelling: 'absent',
    anteriorCervicalNodes: 'absent',
    scarletFeverSigns: 'present',
    confirmedGasContact14d: false,
    pregnant: false,
    immunocompromisedOrTransplant: false,
    highArfRiskOrIndigenousNoTestAvailable: false,
    airwayOrDeepNeckRedFlag: false,
    priorGasRxLast4wOr3In12m: false,
    swabContraindicationEnt: false,
  });
  assert.equal(scarlet.outcome, 'in-person-exam-and-swab');
  assert.equal(scarlet.physicalExamRequired, true);

  // 5. Pregnant patient with Centor <= 2 -> refer-md-72h per PMN #888054 §5 (both remote and in-person)
  const pregnantRemote = evaluatePharyngitisTriage({
    ageYears: 30,
    symptomDays: 2,
    feverOver38C: false,
    coughAbsent: false,
    tonsillarExudateOrSwelling: 'not_examined',
    anteriorCervicalNodes: 'not_examined',
    scarletFeverSigns: 'absent',
    confirmedGasContact14d: false,
    pregnant: true,
    immunocompromisedOrTransplant: false,
    highArfRiskOrIndigenousNoTestAvailable: false,
    airwayOrDeepNeckRedFlag: false,
    priorGasRxLast4wOr3In12m: false,
    swabContraindicationEnt: false,
  });
  assert.equal(pregnantRemote.outcome, 'refer-md-72h');

  const pregnantInPerson = evaluatePharyngitisTriage({
    ageYears: 30,
    symptomDays: 2,
    feverOver38C: true,
    coughAbsent: true,
    tonsillarExudateOrSwelling: 'absent',
    anteriorCervicalNodes: 'absent',
    scarletFeverSigns: 'absent',
    confirmedGasContact14d: false,
    pregnant: true,
    immunocompromisedOrTransplant: false,
    highArfRiskOrIndigenousNoTestAvailable: false,
    airwayOrDeepNeckRedFlag: false,
    priorGasRxLast4wOr3In12m: false,
    swabContraindicationEnt: false,
  });
  assert.equal(pregnantInPerson.outcome, 'refer-md-72h');
  assert.equal(pregnantInPerson.centorScore, 2);

  // 6. Hard exclusions & 911
  assert.equal(evaluatePharyngitisTriage({ ageYears: 20, symptomDays: 2, airwayOrDeepNeckRedFlag: true }).outcome, 'urgent-911');
  assert.equal(evaluatePharyngitisTriage({ ageYears: 2, symptomDays: 2 }).outcome, 'refer-md-same-day');
  assert.equal(evaluatePharyngitisTriage({ ageYears: 25, symptomDays: 9 }).outcome, 'refer-md-same-day');
});

test('Workstream 1: pharyngitis protocols, evidence, and ai-clinical mirror PMN #888054 and remote exam gating', async () => {
  const pl67 = readJson('protocols', 'conditions', 'pl67-pharyngite-streptocoque.json');
  const pl31 = readJson('protocols', 'conditions', 'pl31-strep-test-prelevement.json');
  const inesss = readJson('protocols', 'clinical-evidence', 'inesss-guo-pmn-clinical.json');

  assert.equal(validateClinicalProtocol(pl67).ok, true);
  assert.equal(validateClinicalProtocol(pl31).ok, true);
  assert.equal(validateClinicalEvidencePack(inesss).ok, true);

  assert.ok(pl67.citations.some((c) => c.id === 'inesss-pmn-888054-pharyngite-2025' && c.publishedDate === '2025-06-01'));
  assert.ok(pl31.citations.some((c) => c.id === 'inesss-pmn-888054-pharyngite-2025' && c.publishedDate === '2025-06-01'));

  const evPhar = inesss.items.find((i) => i.id === 'pharyngite-amygdalite-streptocoque');
  assert.ok(evPhar);
  assert.equal(evPhar.publishedDate, '2025-06-01');
  assert.ok(evPhar.citations.some((c) => c.id === 'inesss-pmn-888054-pharyngite-2025'));

  // Protocol decisionTree remote incomplete exam triggers priority 48 test-then-treat
  const remoteDecision = evaluateProtocolDecisionTree(pl67, {
    age_years: 30,
    symptom_days: 2,
    airway_obstruction_or_stridor: false,
    neck_stiffness_or_trismus: false,
    unilateral_severe_or_systemic: false,
    high_arf_risk_or_immune: false,
    recent_or_recurrent_gas: false,
    swab_contraindicated: false,
    fever_over_38: false,
    absence_of_cough: true,
    exam_incomplete_remote: true,
    scarlet_fever_signs: false,
    pregnant_or_post_test_high_risk: false,
    rapid_strep_result: 'not-done',
  });
  assert.equal(remoteDecision.primaryDecision?.id, 'in-person-physical-exam-required');
  assert.equal(remoteDecision.primaryDecision?.outcome, 'test-then-treat');

  // ai-clinical remote pharyngitis never defaults unexamined nodes/exudates to 0
  const aiRes = await analyzeConsultation({
    form: {
      locale: 'fr',
      identity: { dateOfBirth: '1996-05-10', sex: 'female', allergies: 'Aucune' },
      answers: {
        reason: 'Mal de gorge sans toux',
        dynamicQa: [
          { id: 'throat_fever', group: 'clinical', question: 'Fièvre ?', answer: 'Non', isRedFlag: false },
          { id: 'throat_cough', group: 'clinical', question: 'Toux ?', answer: 'Non', isRedFlag: false },
        ],
      },
    },
  });
  const centor = aiRes.decisionRapide.scores.find((s) => s.id === 'centor_mcisaac');
  assert.ok(centor);
  assert.equal(centor.physicalExamRequired, true);
  assert.equal(centor.minPossible, 1);
  assert.equal(centor.maxPossible, 3);
  assert.match(centor.interpretation, /Examen physique en personne requis/i);
});

test('Workstream 2A: zero legacy XBB.1.5 references remain active across protocols/', () => {
  const matches = [];
  function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.json')) {
        const txt = fs.readFileSync(p, 'utf8');
        if (/XBB\.1\.5/i.test(txt)) matches.push(path.relative(ROOT, p));
      }
    }
  }
  walk(path.join(ROOT, 'protocols'));
  assert.deepEqual(matches, []);

  const cps = readJson('protocols', 'clinical-evidence', 'cps-pediatrics-bill67.json');
  assert.equal(validateClinicalEvidencePack(cps).ok, true);
  const covid = cps.items.find((i) => i.id === 'cps-vaccin-covid-19-enfants');
  assert.ok(covid);
  assert.equal(covid.ttlDays, 120);
  assert.match(covid.summary.fr, /XFG/);
  assert.match(covid.summary.en, /XFG/);
  assert.ok(covid.citations.some((c) => c.url.includes('page-26-covid-19-vaccine.html')));
  assert.ok(covid.citations.some((c) => c.url.includes('26-278-09W.pdf')));
});

test('Workstream 2B & 2C: HFnrEF (CCS/CHFS 2025) and COPD (GOLD 2026 vs CTS 2023) updates are valid and complete', () => {
  const hfProto = readJson('protocols', 'conditions', 'chronic-insuffisance-cardiaque.json');
  const hfGuide = readJson('protocols', 'guidelines', 'guideline-insuffisance-cardiaque.json');
  const rule32 = readJson('protocols', 'clinical-evidence', 'chronic-rule32-evidence.json');
  assert.equal(validateClinicalProtocol(hfProto).ok, true);
  assert.equal(validateClinicalGuideline(hfGuide).ok, true);
  assert.equal(validateClinicalEvidencePack(rule32).ok, true);

  const hfEv = rule32.items.find((i) => i.id === 'hfpef-hfmref-sglt2-congestion');
  assert.ok(hfEv);
  assert.ok(hfEv.citations.some((c) => c.url === 'https://doi.org/10.1016/j.cjca.2025.07.027'));
  assert.match(hfEv.summary.en, /SGLT2/i);
  assert.match(hfEv.summary.en, /mineralocorticoid|MRA/i);
  assert.match(hfEv.summary.en, /within 1 week/i);
  assert.doesNotMatch(JSON.stringify(hfProto), /iSGLT2 seul \(ICFEp\)/i);

  const copdProto = readJson('protocols', 'conditions', 'chronic-mpoc.json');
  const copdGuide = readJson('protocols', 'guidelines', 'guideline-mpoc.json');
  assert.equal(validateClinicalProtocol(copdProto).ok, true);
  assert.equal(validateClinicalGuideline(copdGuide).ok, true);

  assert.ok(copdProto.citations.some((c) => c.url === 'https://goldcopd.org/2026-gold-report-and-pocket-guide/' && c.publishedDate === '2026-01-01'));
  assert.ok(copdGuide.citations.some((c) => c.url === 'https://goldcopd.org/2026-gold-report-and-pocket-guide/' && c.publishedDate === '2026-01-01'));
  const abe = copdGuide.diagnosticCriteria.find((d) => d.id === 'groupes-abe');
  assert.ok(abe);
  assert.match(abe.criteria.en, /GOLD 2026/i);
  assert.match(abe.criteria.en, /Group E lowered to >= 1 moderate or severe/i);
  assert.match(abe.criteria.en, /CTS 2023/i);
  assert.match(abe.criteria.en, /CAAT/i);
});

test('Workstream 3 & 4: citation consistency, verifiedCurrentAt RDF triples, and opq-catalog repair', async () => {
  // Penicillin allergy 2025 consistency across evidence pack and pharyngitis protocol
  const penPack = readJson('protocols', 'clinical-evidence', 'beta-lactam-cross-reactivity-penfast.json');
  const penItem = penPack.items.find((i) => i.id === 'inesss-quebec-penicillin-allergy-classification');
  const pl67 = readJson('protocols', 'conditions', 'pl67-pharyngite-streptocoque.json');
  const pl67PenCit = pl67.citations.find((c) => c.id === 'inesss-pen-allergy');
  assert.equal(penItem.publishedDate, '2025-10-02');
  assert.equal(pl67PenCit.publishedDate, '2025-10-02');

  // Lyme PEP 2019 PMN vs 2025-05-27 serology reconciliation
  const inesss = readJson('protocols', 'clinical-evidence', 'inesss-guo-pmn-clinical.json');
  const lymeEv = inesss.items.find((i) => i.id === 'maladie-lyme-ppe');
  const lymeProto = readJson('protocols', 'conditions', 'pl31-maladie-lyme-prophylaxie.json');
  assert.equal(lymeEv.publishedDate, '2019-05-28');
  assert.equal(lymeProto.citations.find((c) => c.id === 'inesss-pmn-lyme').publishedDate, '2019-05-28');
  assert.equal(lymeProto.citations.find((c) => c.id === 'msss-lyme-ppe').publishedDate, '2025-05-27');

  // RDF compilation emits verifiedCurrentAt, officialUpdateStatus, and sourceDocumentEn
  const protoTriples = compileProtocolToTriples(pl67).join('\n');
  assert.match(protoTriples, /ontology#verifiedCurrentAt> "2026-12-30"/);
  assert.match(protoTriples, /ontology#officialUpdateStatus> "active-latest-edition"/);
  assert.match(protoTriples, /ontology#sourceDocumentEn> <https:\/\/www\.inesss\.qc\.ca\/fileadmin\/doc\/INESSS\/Ordonnances_collectives\/Pharyngite-amygdalite\/Symptomes_pharyngite_amygdalite_PMN_eng_INESSS\.pdf>/);

  const evTriples = compileClinicalEvidenceToTriples(inesss).join('\n');
  assert.match(evTriples, /ontology#verifiedCurrentAt> "2026-12-30"/);
  assert.match(evTriples, /ontology#officialUpdateStatus> "active-latest-edition"/);

  const guideTriples = compileGuidelineToTriples(readJson('protocols', 'guidelines', 'guideline-mpoc.json')).join('\n');
  assert.match(guideTriples, /ontology#verifiedCurrentAt> "2026-12-30"/);

  // opq-catalog scraper uses updated PL67 guide seed and tolerates partial seed failure
  const seenUrls = [];
  const res = await scrapeTopics({
    only: 'opq-catalog',
    dryRun: true,
    delayMs: 0,
    robotsImpl: async () => true,
    fetchImpl: async (url) => {
      seenUrls.push(url);
      if (url.includes('/presse/')) return new Response('Not Found', { status: 404 });
      return new Response('<a href="/wp-content/uploads/2026/guide-test.pdf">Guide d’exercice OPQ PL 67</a>', { status: 200 });
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.topics['opq-catalog'].status, 'ok');
  assert.ok(seenUrls.includes('https://www.opq.org/materiel-documentation/guide-exercice-activites-prof-pharm/'));
  assert.ok(!seenUrls.some((u) => u.includes('guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67')));
});
