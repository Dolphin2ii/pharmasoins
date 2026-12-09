import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.AIPHARM_READER_TOKEN = process.env.AIPHARM_READER_TOKEN || 'test-reader-token';
process.env.AIPHARM_GRAPH_ID = 'aipharmagent';
process.env.DKG_API_TOKEN = process.env.DKG_API_TOKEN || 'node-token';

import { GUIDELINE_V1_SCHEMA_VERSION, validateClinicalGuideline } from '../clinical/shared/guidelines.mjs';
import { auditAllGuidelines } from '../scripts/audit-guidelines.mjs';
import { compileGuidelineToTriples, compileAll } from '../scripts/compile-protocols-to-dkg.mjs';
import {
  listGuidelines,
  getGuideline,
  searchClinicalKnowledge,
  listPharmasoinsTopics,
  clearPharmasoinsGraphCache,
} from '../pharmasoins-graph.mjs';
import { fetchClinicalKnowledgeContext } from '../clinical/shared/dkg-rag.mjs';
import { createApp } from '../server.mjs';

function makeMinimalGuideline() {
  return {
    schemaVersion: GUIDELINE_V1_SCHEMA_VERSION,
    id: 'test-guideline-thyroid',
    title: {
      fr: 'Ligne directrice test — Hypothyroïdie',
      en: 'Test Guideline — Hypothyroidism',
    },
    conditionName: {
      fr: 'Hypothyroïdie primaire',
      en: 'Primary hypothyroidism',
    },
    clinicalDomains: ['endocrinologie', 'soins-chroniques'],
    relatedProtocolIds: ['chronic-hypothyroidie'],
    framework: 'chronic-guideline',
    verificationStatus: 'community-proposed',
    effectiveDate: '2026-12-08',
    summary: {
      fr: 'Synthèse structurée des lignes directrices pour la prise en charge pharmacothérapeutique de l’hypothyroïdie.',
      en: 'Structured guideline synthesis for the pharmacotherapeutic management of hypothyroidism.',
    },
    keywords: ['hypothyroidie', 'tsh', 'levothyroxine', 'biotine'],
    emergencyRouting: {
      emergencyNumber: '911',
      infoSanteNumber: '811',
      emergencyGuidance: {
        fr: 'Composer le 911 devant hypothermie, bradycardie sévère, confusion ou douleur thoracique.',
        en: 'Call 911 for hypothermia, severe bradycardia, confusion, or acute chest pain.',
      },
      infoSanteGuidance: {
        fr: 'Appeler Info-Santé 811 pour un triage infirmier non urgent.',
        en: 'Call Info-Santé 811 for non-urgent nurse triage.',
      },
    },
    provenance: {
      curationMode: 'automatically curated; not human verified',
      cleanRoomBasis: 'Reconstructed clean-room from ATA 2014/2017 guidelines and Health Canada monographs.',
      humanVerification: 'unverified',
      lastReviewedAt: '2026-12-08',
      reconstructedFromPrimarySources: true,
    },
    citations: [
      {
        id: 'ata-2014',
        authority: 'American Thyroid Association',
        title: 'Guidelines for the Treatment of Hypothyroidism (Thyroid 2014)',
        url: 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4267409/',
        publishedDate: '2014-12-01',
      },
    ],
    diagnosticCriteria: [
      {
        id: 'overt-hypo',
        category: 'overt-primary',
        title: { fr: 'Hypothyroïdie primaire franche', en: 'Overt primary hypothyroidism' },
        criteria: { fr: 'TSH élevée (> 10 mUI/L) et T4 libre abaissée.', en: 'Elevated TSH (> 10 mIU/L) with low free T4.' },
        labThresholds: { fr: 'TSH > 10 mUI/L; T4L < limite inférieure.', en: 'TSH > 10 mIU/L; FT4 below lower limit.' },
        citationRef: 'ata-2014',
      },
    ],
    therapeuticTargets: [
      {
        id: 'adult-target',
        population: { fr: 'Adulte non enceinte', en: 'Non-pregnant adult' },
        parameter: { fr: 'TSH sérique', en: 'Serum TSH' },
        targetRange: { fr: '0,4 à 4,0 mUI/L (selon laboratoire)', en: '0.4 to 4.0 mIU/L (lab reference)' },
        rationale: { fr: 'Éviter le sous-dosage et la suppression thyrotoxique.', en: 'Avoid under-replacement and iatrogenic thyrotoxicosis.' },
        citationRef: 'ata-2014',
      },
    ],
    pharmacotherapyOptions: [
      {
        id: 'levothyroxine',
        drugClass: { fr: 'Hormone thyroïdienne T4 synthétique', en: 'Synthetic T4 thyroid hormone' },
        medicationInn: 'Levothyroxine sodium',
        brandExamplesCanada: ['Synthroid', 'Eltroxin', 'Euthyrox'],
        therapyRole: 'first-line',
        t3T4Ratio: '0:1',
        startingDose: { fr: '1,6 mcg/kg/jour (adulte jeune sain) ou 12,5–25 mcg/jour (MCV/aîné)', en: '1.6 mcg/kg/day (healthy young adult) or 12.5–25 mcg/day (CAD/elderly)' },
        maintenanceAndMaxDose: { fr: 'Titration selon TSH (usuelle 50–200 mcg/jour)', en: 'Titrate to TSH (typical 50–200 mcg/day)' },
        titrationGuidance: { fr: 'Ajuster par paliers de 12,5–25 mcg/jour toutes les 6–8 semaines.', en: 'Adjust in 12.5–25 mcg/day increments every 6–8 weeks.' },
        renalAdjustment: { fr: 'Aucun ajustement requis en insuffisance rénale.', en: 'No renal dose adjustment required.' },
        hepaticAdjustment: { fr: 'Aucun ajustement hépatique requis.', en: 'No hepatic dose adjustment required.' },
        contraindications: { fr: 'Thyrotoxicose non traitée, infarctus aigu, insuffisance surrénalienne non corrigée.', en: 'Untreated thyrotoxicosis, acute MI, uncorrected adrenal insufficiency.' },
        adverseEffects: { fr: 'Symptômes d’hyperthyroïdie, FA et ostéoporose si surdosage.', en: 'Hyperthyroid signs, AFib, and bone loss with over-replacement.' },
        canadianAvailabilityAndCoverage: { fr: 'Disponible au Canada et remboursé RAMQ.', en: 'Marketed in Canada and RAMQ covered.' },
        clinicalPearls: { fr: 'Conserver une marque constante (indice thérapeutique étroit).', en: 'Maintain consistent manufacturer brand.' },
        citationRef: 'ata-2014',
      },
    ],
    doseEquivalences: [
      {
        id: 't4-t3-approx',
        summary: { fr: 'Équivalence approximative : 100 mcg lévothyroxine ≈ 25 mcg liothyronine.', en: 'Approximate equivalence: 100 mcg levothyroxine ≈ 25 mcg liothyronine.' },
        cautions: { fr: 'Les préparations T3 ont une cinétique rapide; non recommandées d’emblée.', en: 'T3 agents have rapid peaks; not first-line.' },
        citationRef: 'ata-2014',
      },
    ],
    interactions: [
      {
        id: 'biotin-immunoassay',
        category: 'lab-assay-interference',
        direction: { fr: 'Fausse baisse de TSH et fausse hausse de T4L', en: 'Falsely lowers TSH and elevates FT4' },
        interactingAgents: ['Biotine à forte dose'],
        mechanism: { fr: 'Interférence avec les immunoessais streptavidine-biotine.', en: 'Interference in streptavidin-biotin immunoassays.' },
        clinicalManagement: { fr: 'Cesser les suppléments >= 48–72 h avant le prélèvement sanguin.', en: 'Hold supplements >= 48–72 h before blood draw.' },
        citationRef: 'ata-2014',
      },
    ],
    titrationAndAlgorithms: [
      {
        id: 'adult-low-risk',
        profile: { fr: 'Adulte < 65 ans sans maladie cardiovasculaire', en: 'Adult < 65 yrs without CVD' },
        initialDose: { fr: '1,6 mcg/kg/jour selon poids idéal', en: '1.6 mcg/kg/day based on ideal body weight' },
        stepAdjustment: { fr: 'Paliers de 12,5–25 mcg/jour selon TSH', en: '12.5–25 mcg/day increments by TSH' },
        monitoringInterval: { fr: 'TSH aux 6–8 semaines puis annuellement une fois stable.', en: 'TSH every 6–8 weeks then annually once stable.' },
        escalationOrReferralCriteria: { fr: 'Référer si TSH reste instable malgré adhésion vérifiée ou si suspicion d’étiologie centrale.', en: 'Refer if TSH remains unstable despite verified adherence or if central etiology suspected.' },
        citationRef: 'ata-2014',
      },
    ],
    doseStepLadder: [
      { currentDose: '25 mcg', nextStepUp: '50 mcg', context: 'adult-standard' },
      { currentDose: '50 mcg', nextStepUp: '75 mcg', context: 'adult-standard' },
    ],
    monitoringSchedule: [
      {
        id: 'post-change-6-8wk',
        phase: { fr: 'Post-initiation ou post-ajustement', en: 'Post-initiation or dose adjustment' },
        parameters: { fr: 'TSH sérique (T4 libre si malabsorption ou cause centrale)', en: 'Serum TSH (free T4 if malabsorption or central suspicion)' },
        interval: { fr: '6 à 8 semaines', en: '6 to 8 weeks' },
        actionThresholds: { fr: 'Ajuster de 12,5–25 mcg/jour si hors cible.', en: 'Adjust by 12.5–25 mcg/day if outside target.' },
        citationRef: 'ata-2014',
      },
    ],
    specialPopulations: [
      {
        id: 'pregnancy',
        population: { fr: 'Grossesse', en: 'Pregnancy' },
        recommendations: { fr: 'Augmenter de ~20–30 % dès confirmation et suivre la TSH aux 4 semaines.', en: 'Increase by ~20–30% upon confirmation and check TSH q4wk.' },
        cautionsAndExclusions: { fr: 'Espacer fer et calcium prénatals d’au moins 4 heures.', en: 'Separate prenatal iron and calcium by at least 4 hours.' },
        citationRef: 'ata-2014',
      },
    ],
    nonPharmacologicAndCounseling: [
      {
        id: 'empty-stomach',
        topic: { fr: 'Moment de prise optimal', en: 'Optimal administration timing' },
        guidance: { fr: 'Prendre à jeun avec de l’eau 30–60 min avant le déjeuner.', en: 'Take with water on an empty stomach 30–60 min before breakfast.' },
        expectedTimelineOrEffect: { fr: 'Amélioration clinique graduelle en 2 à 6 semaines; résolution complète parfois 3–6 mois.', en: 'Gradual symptom relief in 2–6 weeks; full resolution up to 3–6 months.' },
        citationRef: 'ata-2014',
      },
    ],
    publicPatientResources: [
      {
        id: 'tfc-fr',
        authority: 'Fondation canadienne de la Thyroïde',
        title: { fr: 'Matériel d’information sur la maladie thyroïdienne', en: 'Thyroid disease patient resources' },
        url: 'https://thyroid.ca/materiel-de-ressource/information-sur-la-maladie-thyroidienne/?lang=fr',
      },
    ],
  };
}

test('validateClinicalGuideline accepts valid schema and rejects missing 911, bad provenance, unknown citationRef, and PII', () => {
  const valid = makeMinimalGuideline();
  assert.deepEqual(validateClinicalGuideline(valid), { ok: true, errors: [] });

  const broken = makeMinimalGuideline();
  broken.emergencyRouting.emergencyNumber = '000';
  broken.provenance.reconstructedFromPrimarySources = false;
  broken.provenance.humanVerification = 'pharmacist-verified';
  broken.diagnosticCriteria[0].citationRef = 'missing-cite';
  broken.summary.fr = 'RAMQ ABCD12345678 tel 514-555-0199 test@example.com';

  const res = validateClinicalGuideline(broken);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('911')));
  assert.ok(res.errors.some((e) => e.includes('reconstructedFromPrimarySources')));
  assert.ok(res.errors.some((e) => e.includes('pharmacist-verified')));
  assert.ok(res.errors.some((e) => e.includes('missing-cite')));
  assert.ok(res.errors.some((e) => e.includes('RAMQ')));
  assert.ok(res.errors.some((e) => e.includes('email')));
  assert.ok(res.errors.some((e) => e.includes('phone')));
});

test('auditAllGuidelines rejects forbidden hosts, third-party boilerplate, unknown protocols, and 8-word shingle overlap', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-guide-audit-'));
  try {
    const guideDir = path.join(tmp, 'protocols', 'guidelines');
    const condDir = path.join(tmp, 'protocols', 'conditions');
    const corpusDir = path.join(tmp, 'corpus');
    fs.mkdirSync(guideDir, { recursive: true });
    fs.mkdirSync(condDir, { recursive: true });
    fs.mkdirSync(corpusDir, { recursive: true });

    fs.writeFileSync(path.join(condDir, 'chronic-hypothyroidie.json'), JSON.stringify({ id: 'chronic-hypothyroidie' }));
    fs.writeFileSync(
      path.join(corpusDir, 'full-text.txt'),
      'Phrase clinique originale totalement interdite si recopiee mot pour mot dans la sortie.',
    );

    const bad = makeMinimalGuideline();
    bad.citations[0].url = 'https://reclamacie.com/ajustements/HypoT4-boite-a-outil.pdf';
    bad.publicPatientResources[0].url = 'https://www.passeportsante.net/fr/diet';
    bad.relatedProtocolIds = ['nonexistent-protocol'];
    bad.summary.fr = 'Phrase clinique originale totalement interdite si recopiee mot pour mot dans la sortie. Source APPSQ.';

    fs.writeFileSync(path.join(guideDir, 'guideline-bad.json'), JSON.stringify(bad, null, 2));

    const res = auditAllGuidelines({ root: tmp, privateCorpusDir: corpusDir, maxOverlapShingles: 2 });
    assert.equal(res.ok, false);
    const errs = res.results[0].errors;
    assert.ok(errs.some((e) => e.includes('reclamacie.com')));
    assert.ok(errs.some((e) => e.includes('passeportsante.net')));
    assert.ok(errs.some((e) => e.includes('nonexistent-protocol')));
    assert.ok(errs.some((e) => e.includes('boilerplate/brand')));
    assert.ok(errs.some((e) => e.includes('matching 8-word shingles')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('compileGuidelineToTriples and compileAll(--only-guidelines) emit deterministic N-Triples', () => {
  const g = makeMinimalGuideline();
  const a = compileGuidelineToTriples(g);
  const b = compileGuidelineToTriples(g);
  assert.deepEqual(a, b);
  const text = a.join('\n');
  assert.match(text, /<https:\/\/pharmasoins\.ca\/ka\/guideline\/test-guideline-thyroid>/);
  assert.match(text, /#ClinicalGuideline>/);
  assert.match(text, /#guidelineSha256>/);
  assert.match(text, /#relatesToProtocol> <https:\/\/pharmasoins\.ca\/ka\/protocol\/chronic-hypothyroidie>/);
  assert.match(text, /#DiagnosticCriterion>/);
  assert.match(text, /#TherapeuticTarget>/);
  assert.match(text, /#PharmacotherapyOption>/);
  assert.match(text, /#DrugInteraction>/);
  assert.match(text, /#TitrationAlgorithm>/);
  assert.match(text, /#DoseStep>/);
  assert.match(text, /#MonitoringMilestone>/);
  assert.match(text, /#SpecialPopulationGuidance>/);
  assert.match(text, /#CounselingGuidance>/);
  assert.match(text, /"automatically curated; not human verified"/);
  assert.match(text, /"911"/);
  assert.match(text, /"811"/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-guide-compile-'));
  try {
    const guideDir = path.join(tmp, 'protocols', 'guidelines');
    const outDir = path.join(tmp, 'out');
    fs.mkdirSync(guideDir, { recursive: true });
    fs.writeFileSync(path.join(guideDir, 'guideline-test.json'), JSON.stringify(g));
    const compiled = compileAll({ root: tmp, outDir, onlyGuidelines: true });
    assert.equal(compiled.assetCount, 1);
    assert.equal(compiled.assets[0].kaName, 'guideline-test-guideline-thyroid');
    assert.ok(fs.existsSync(compiled.assets[0].ntPath));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('pharmasoins-graph, server (/api/guidelines & /mcp), and dkg-rag retrieve, filter sections, compact, and enforce PHI guards', async () => {
  clearPharmasoinsGraphCache();
  const g = makeMinimalGuideline();
  const baseUri = `https://pharmasoins.ca/ka/guideline/${g.id}`;

  const triples = compileGuidelineToTriples(g).map((line) => {
    const m = /^<([^>]+)>\s+<([^>]+)>\s+(.+)\s+\.$/u.exec(line);
    const s = { value: m[1] };
    const p = { value: m[2] };
    const rawO = m[3];
    if (rawO.startsWith('<')) return { s, p, o: { value: rawO.slice(1, -1) } };
    const langM = /^"(.*)"@([a-z-]+)$/u.exec(rawO);
    if (langM) return { s, p, o: { value: JSON.parse(`"${langM[1]}"`), 'xml:lang': langM[2] } };
    const typeM = /^"(.*)"\^\^<[^>]+>$/u.exec(rawO);
    if (typeM) return { s, p, o: { value: JSON.parse(`"${typeM[1]}"`) } };
    return { s, p, o: { value: JSON.parse(rawO) } };
  });

  const mockRequest = async (_method, _path, body) => {
    const sparql = body?.sparql || '';
    if (sparql.includes('?guideline a ps:ClinicalGuideline') && sparql.includes('dcterms:identifier ?id')) {
      return {
        result: {
          bindings: [
            {
              guideline: { value: baseUri },
              id: { value: g.id },
              title: { value: g.title.fr, 'xml:lang': 'fr' },
              conditionName: { value: g.conditionName.fr, 'xml:lang': 'fr' },
              description: { value: g.summary.fr, 'xml:lang': 'fr' },
              framework: { value: g.framework },
              verificationStatus: { value: g.verificationStatus },
              curationLabel: { value: g.provenance.curationMode },
              humanVerification: { value: g.provenance.humanVerification },
            },
          ],
        },
      };
    }
    if (sparql.includes('ps:clinicalDomain ?domain')) {
      return { result: { bindings: [{ guideline: { value: baseUri }, domain: { value: 'endocrinologie' } }] } };
    }
    if (sparql.includes('ps:keyword ?keyword')) {
      return { result: { bindings: [{ guideline: { value: baseUri }, keyword: { value: 'biotine' } }] } };
    }
    if (sparql.includes('ps:relatesToProtocol ?proto')) {
      return {
        result: {
          bindings: [{ guideline: { value: baseUri }, proto: { value: 'https://pharmasoins.ca/ka/protocol/chronic-hypothyroidie' } }],
        },
      };
    }
    if (sparql.includes('?guideline a ps:ClinicalGuideline ; ps:hasPharmacotherapyOption')) {
      return { result: { bindings: [{ guideline: { value: baseUri }, inn: { value: 'Levothyroxine sodium' } }] } };
    }
    if (sparql.includes(`STRSTARTS(STR(?s), "${baseUri}#")`)) {
      return { result: { bindings: triples } };
    }
    if (sparql.includes('GROUP BY ?type')) {
      return { result: { bindings: [{ type: { value: 'https://pharmasoins.ca/ontology#ClinicalGuideline' }, count: { value: '1' } }] } };
    }
    return { result: { bindings: [] } };
  };

  await assert.rejects(() => listGuidelines({ query: 'ABCD12345678', request: mockRequest }), /Patient-identifying/i);
  await assert.rejects(() => getGuideline('ABCD12345678', { request: mockRequest }), /Patient-identifying/i);
  await assert.rejects(() => getGuideline(g.id, { section: 'unknown', request: mockRequest }), /Invalid guideline section/i);

  const listed = await listGuidelines({ query: 'hypothyroidie', domain: 'endocrinologie', request: mockRequest });
  assert.equal(listed.total, 1);
  assert.equal(listed.guidelines[0].id, g.id);

  const interOnly = await getGuideline(g.id, { section: 'interactions', language: 'en', request: mockRequest });
  assert.equal(interOnly.section, 'interactions');
  assert.equal(interOnly.guideline.interactions.length, 1);
  assert.equal(interOnly.guideline.diagnosticCriteria, undefined);
  assert.equal(interOnly.guideline.emergencyRouting.emergencyNumber, '911');

  const sem = await searchClinicalKnowledge({ query: 'hypothyroidie biotine', includeCatalog: false, request: mockRequest });
  assert.equal(sem.matchedGuidelines.length, 1);
  assert.equal(sem.matchedGuidelines[0].id, g.id);
  assert.equal(sem.matchedGuidelines[0].interactions.length, 1);

  const topics = await listPharmasoinsTopics({ request: mockRequest });
  assert.equal(topics.totalGuidelines, 1);
  assert.equal(topics.entityCounts.ClinicalGuideline, 1);

  const origFetch = global.fetch;
  global.fetch = async (url, opts) => {
    if (!String(url).includes('/api/query')) return origFetch(url, opts);
    const body = JSON.parse(opts?.body || '{}');
    return new Response(JSON.stringify(await mockRequest('POST', '/api/query', body)), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const httpList = await origFetch(`${origin}/api/guidelines?q=hypothyroidie`);
    assert.equal(httpList.status, 200);
    const httpListJson = await httpList.json();
    assert.equal(httpListJson.guidelines[0].id, g.id);

    const httpGet = await origFetch(`${origin}/api/guidelines?id=${g.id}&section=targets&language=fr`);
    assert.equal(httpGet.status, 200);
    const httpGetJson = await httpGet.json();
    assert.equal(httpGetJson.guideline.therapeuticTargets.length, 1);
    assert.equal(httpGetJson.guideline.interactions, undefined);

    const httpPhi = await origFetch(`${origin}/api/guidelines?id=ABCD12345678`);
    assert.equal(httpPhi.status, 400);

    const rpcGet = await origFetch(`${origin}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 88,
        method: 'tools/call',
        params: { name: 'get_guideline', arguments: { id: g.id, section: 'interactions' } },
      }),
    });
    assert.equal(rpcGet.status, 200);
    const rpcText = await rpcGet.text();
    assert.match(rpcText, /Biotine/);

    const ragRes = await fetchClinicalKnowledgeContext({
      env: { PHARMASOINS_MCP_ORIGIN: 'https://mcp.pharmasoins.test' },
      scrubbed: { locale: 'fr', category: 'consultation', motif: 'Hypothyroïdie biotine TSH' },
      fetchImpl: (u, init) => origFetch(String(u).replace('https://mcp.pharmasoins.test', origin), init),
    });
    assert.ok(ragRes);
    assert.equal(ragRes.knowledgeMeta.guidelineCount, 1);
    assert.equal(ragRes.knowledgeMeta.matchedGuidelines[0].id, g.id);
    assert.ok(JSON.stringify(ragRes.promptBlock).length <= 4000);
    assert.ok(ragRes.citations.some((c) => c.url.includes('PMC4267409')));
  } finally {
    global.fetch = origFetch;
    clearPharmasoinsGraphCache();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
