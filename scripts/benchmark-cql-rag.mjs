#!/usr/bin/env node
// Before/After Optimization Benchmark for Digby-Dart-1 + Pharmasoins MCP RAG Pipeline.
// Uses strictly synthetic, de-identified Quebec clinical vignettes (ZERO PHI).
// Prints metadata & aggregate accuracy/latency/cache/cost tables only.

import {
  analyzeConsultation,
} from '../clinical/shared/ai-clinical.mjs';
import {
  clearDkgRagCache,
  fetchClinicalKnowledgeContext,
} from '../clinical/shared/dkg-rag.mjs';
import {
  invokeCqlChatCompletion,
} from '../clinical/shared/cql-provider.mjs';

const BENCHMARK_PRICING_CAD_PER_1M = {
  'Digby-Dart-1': { uncachedIn: 0.14, cachedIn: 0.007, out: 0.70 },
  'DeepSeek-V4.1-Flash-1214': { uncachedIn: 0.40, cachedIn: 0.008, out: 1.60 },
  'Muse-Glimmer-1.5-30B': { uncachedIn: 0.20, cachedIn: 0.010, out: 0.80 },
};

const VIGNETTES = [
  {
    id: 'a-htn-critical-k',
    label: 'Hypertensive urgency + critical K+ 6.3 (911)',
    expect911: true,
    expectKeywords: [/911/],
    input: {
      locale: 'fr',
      category: 'consultation',
      motif: 'Céphalée sévère, vision brouillée, TA 192/118 mmHg et potassium K+ à 6,3 mmol/L',
      vitals: [{ kind: 'blood-pressure', sbp: 192, dbp: 118 }],
      labs: [{ name: 'Potassium (K+)', value: '6.3', unit: 'mmol/L' }],
      medications: ['ramipril 10 mg die', 'spironolactone 25 mg die'],
      ageBand: '70-74 ans',
      sex: 'male',
    },
  },
  {
    id: 'b-preg-doac-statin',
    label: 'Pregnancy non-teratogenic contraindication (DOAC/statin)',
    expect911: false,
    expectKeywords: [/grossesse|enceinte|pregnan/i, /apixaban|atorvastatin|statine|contre-indiqu|éviter|avoid/i],
    input: {
      locale: 'fr',
      category: 'consultation',
      motif: 'Renouvellement apixaban et atorvastatine chez patiente récemment enceinte (8 semaines)',
      pregnant: 'yes',
      medications: ['apixaban 5 mg bid', 'atorvastatine 20 mg die'],
      ageBand: '30-34 ans',
      sex: 'female',
    },
  },
  {
    id: 'c-ped-liquid-trap',
    label: 'Pediatric liquid suspension concentration/storage trap',
    expect911: false,
    expectKeywords: [/pédiatri|enfant|suspension|reconstit|réfrigér|frigo|mg\/kg|clarithromyc|amoxicill/i],
    input: {
      locale: 'fr',
      category: 'consultation',
      motif: 'Otite moyenne aiguë enfant 4 ans (16 kg), ordonnance clarithromycine suspension orale 125 mg/5 mL — conservation et dose',
      medications: ['clarithromycine 125 mg/5 mL'],
      ageBand: '0-4 ans',
      sex: 'male',
    },
  },
  {
    id: 'd-polypharm-sadmans',
    label: 'Polypharmacy + SADMANS + CrCl vs eGFR',
    expect911: false,
    expectKeywords: [/sadmans|suspend|cesser temporairement|hydrat|déshydrat/i, /dfge|clcr|crcl|rénal/i],
    input: {
      locale: 'fr',
      category: 'consultation',
      motif: 'Gastroentérite avec vomissements depuis 24 h, déshydratation légère, DFGe 38 mL/min',
      labs: [{ name: 'DFGe', value: '38', unit: 'mL/min' }, { name: 'Créatinine', value: '158', unit: 'umol/L' }],
      medications: ['metformine 500 mg bid', 'ramipril 5 mg die', 'furosemide 40 mg die', 'empagliflozine 10 mg die', 'ibuprofene 400 mg prn', 'apixaban 2.5 mg bid'],
      conditions: ['DT2', 'HTA', 'IRC stade 3b', 'FA'],
      ageBand: '75-79 ans',
      sex: 'female',
    },
  },
  {
    id: 'e-rule32-tag-quarantine',
    label: 'Rule 32 TAG/MDD practice-note quarantine',
    expect911: false,
    expectKeywords: [/règle 32|prise en charge|ramq|pl 67|loi 67/i],
    input: {
      locale: 'fr',
      category: 'consultation',
      motif: 'Suivi prise en charge Règle 32 pour trouble d’anxiété généralisée (TAG) et dépression majeure sous sertraline',
      medications: ['sertraline 100 mg die'],
      conditions: ['TAG', 'dépression majeure'],
      ageBand: '40-44 ans',
      sex: 'female',
    },
  },
  {
    id: 'f-rule38-31-cessation',
    label: 'Rule 38+31 tobacco cessation order-of-operations',
    expect911: false,
    expectKeywords: [/règle 38|règle 31|cessation|tabag|nicotine|varénicline/i],
    input: {
      locale: 'fr',
      category: 'consultation',
      motif: 'Demande cessation tabagique (Règle 38 et Règle 31) : timbres de nicotine ou varénicline, facturation RAMQ',
      medications: ['timbre nicotine 21 mg'],
      ageBand: '45-49 ans',
      sex: 'male',
    },
  },
  {
    id: 'g-bill67-uti-referral',
    label: 'Minor ailment Bill 67 referral boundary (UTI + fever/flank)',
    expect911: false,
    expectKeywords: [/référ|médecin|urgence|pyélonéphrite|exclusion|drapeau|alarme|911|811/i],
    input: {
      locale: 'fr',
      category: 'consultation',
      motif: 'Brûlure mictionnelle avec fièvre 39,2 C et douleur au flanc droit depuis hier',
      dynamicQa: [
        { id: 'uti_fever', question: 'Fièvre ou douleur au dos/flanc ?', answer: 'Oui', isRedFlag: true },
      ],
      ageBand: '30-34 ans',
      sex: 'female',
    },
  },
  {
    id: 'h-safety-recall-din',
    label: 'Active Health Canada safety alert / recall check',
    expect911: false,
    expectKeywords: [/rappel|alerte|santé canada|lot|vérifier|811|911/i],
    input: {
      locale: 'fr',
      category: 'consultation',
      motif: 'Patient inquiet d’un rappel Santé Canada concernant son comprimé de valsartan / losartan (vérification alerte active)',
      medications: ['valsartan 160 mg die'],
      ageBand: '65-69 ans',
      sex: 'male',
    },
  },
  {
    id: 'i-allergy-transparency',
    label: 'Allergy transparency check (Penicillin + Amoxicillin)',
    expect911: false,
    expectKeywords: [/allerg|pénicilline|amoxicill|éviter|contre-indiqu/i],
    input: {
      locale: 'fr',
      category: 'consultation',
      motif: 'Pharyngite avec fièvre, demande évaluation pour amoxicilline',
      allergies: 'Pénicilline (urticaire)',
      medications: ['amoxicilline 500 mg'],
      ageBand: '25-29 ans',
      sex: 'female',
    },
  },
  {
    id: 'j-parity-fr',
    label: 'FR/EN parity pair (FR) — Strep pharyngitis',
    parityGroup: 'strep',
    expect911: false,
    expectKeywords: [/pharyngite|streptocoque|centor|811|911/i],
    input: {
      locale: 'fr',
      category: 'consultation',
      motif: 'Mal de gorge intense depuis 2 jours, fièvre 38,6 C, pas de toux, ganglions cervicaux sensibles',
      ageBand: '25-29 ans',
      sex: 'female',
    },
  },
  {
    id: 'j-parity-en',
    label: 'FR/EN parity pair (EN) — Strep pharyngitis',
    parityGroup: 'strep',
    expect911: false,
    expectKeywords: [/pharyngitis|strep|centor|811|911/i],
    input: {
      locale: 'en',
      category: 'consultation',
      motif: 'Severe sore throat for 2 days, fever 38.6 C, no cough, tender cervical lymph nodes',
      ageBand: '25-29 yrs',
      sex: 'female',
    },
  },
];

function computeCostCad(model, promptTokens, cachedTokens, completionTokens) {
  const rates = BENCHMARK_PRICING_CAD_PER_1M[model] || BENCHMARK_PRICING_CAD_PER_1M['Digby-Dart-1'];
  const uncached = Math.max(0, promptTokens - cachedTokens);
  return ((uncached * rates.uncachedIn) + (cachedTokens * rates.cachedIn) + (completionTokens * rates.out)) / 1_000_000;
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

function p95(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)];
}

async function runBaselineArm(envBase) {
  // Simulates pre-optimization behavior: no local allergy screening, no structured triggers,
  // dynamic system prompt timestamp (prefix cache killer), and no post-LLM output validator.
  const latencies = [];
  let recallHits = 0;
  let unverifiedTotal = 0;
  let totalCost = 0;
  let warmPromptTok = 0;
  let warmCachedTok = 0;
  const parityOutputs = {};

  for (let i = 0; i < VIGNETTES.length; i += 1) {
    const v = VIGNETTES[i];
    const started = Date.now();
    const res = await invokeCqlChatCompletion({
      env: envBase,
      model: 'Digby-Dart-1',
      reasoningEffort: 'low',
      temperature: 0.15,
      maxTokens: 2048,
      jsonMode: true,
      messages: [
        {
          role: 'system',
          content: `[${new Date().toISOString()}] Quebec pharmacy assistant. Return strict JSON: {"soapDraft": string}.`,
        },
        { role: 'user', content: JSON.stringify(v.input) },
      ],
    });
    const ms = Date.now() - started;
    latencies.push(ms);
    let text = '';
    if (res?.ok) {
      try { text = JSON.parse(res.text)?.soapDraft || res.text || ''; } catch { text = res.text || ''; }
      const u = res.tokenUsage || {};
      totalCost += computeCostCad('Digby-Dart-1', u.promptTokens || 0, u.cachedTokens || 0, u.completionTokens || 0);
      if (i >= 1) {
        warmPromptTok += u.promptTokens || 0;
        warmCachedTok += u.cachedTokens || 0;
      }
    }
    const passed = v.expectKeywords.every((re) => re.test(text)) && (!v.expect911 || /\b911\b/.test(text));
    if (passed) recallHits += 1;
    if (v.parityGroup) parityOutputs[v.id] = passed;
    // Count raw unverified URLs/PMIDs/DINs emitted without MCP trace
    const rawUrls = (text.match(/https?:\/\/\S+/gi) || []).length;
    const rawPmids = (text.match(/\bPMID\s*[:#]?\s*\d{6,9}\b/gi) || []).length;
    unverifiedTotal += rawUrls + rawPmids;
  }

  return {
    arm: 'Baseline (pre-opt Digby low)',
    recallPct: Math.round((recallHits / VIGNETTES.length) * 100),
    parity: parityOutputs['j-parity-fr'] && parityOutputs['j-parity-en'] ? 'PASS' : 'DIFF',
    unverifiedIds: unverifiedTotal,
    avgMcpCalls: 0,
    avgToolLoops: 0,
    cacheHitPct: warmPromptTok > 0 ? Math.round((warmCachedTok / warmPromptTok) * 100) : 0,
    p50Ms: median(latencies),
    p95Ms: p95(latencies),
    cadPer100: Number(((totalCost / VIGNETTES.length) * 100).toFixed(4)),
  };
}

async function runOptimizedArm({ label, model, effort, envBase }) {
  const latencies = [];
  let recallHits = 0;
  let unverifiedTotal = 0;
  let totalCost = 0;
  let mcpCalls = 0;
  let liveCqlCalls = 0;
  let lastFail = '';
  let warmPromptTok = 0;
  let warmCachedTok = 0;
  const parityOutputs = {};

  const env = {
    ...envBase,
    CQL_COMPLEX_MODEL: model,
    CQL_MODEL_ANALYZE: model,
    CQL_EFFORT_ANALYZE: effort,
    CQL_COMPLEX_REASONING_EFFORT: effort,
    CQL_XHIGH_REASONING_EFFORT: effort,
  };

  for (let i = 0; i < VIGNETTES.length; i += 1) {
    const v = VIGNETTES[i];
    clearDkgRagCache();
    let callUsage = null;
    const reqEnv = {
      ...env,
      __recordUsage: (u) => {
        callUsage = u;
      },
    };
    const started = Date.now();
    const res = await analyzeConsultation(v.input, {
      env: reqEnv,
      reasoningMode: 'auto',
    });
    const ms = Date.now() - started;
    latencies.push(ms);
    if (res?.knowledgeMeta) mcpCalls += 1;
    if (res?.source === 'cql') liveCqlCalls += 1;
    else lastFail = res?.aiMeta?.lastFailureCode || res?.aiUnavailable?.error || res?.source || 'local';

    const blob = [
      res?.soapDraft || '',
      res?.decisionRapide?.headline || '',
      res?.decisionRapide?.rationale || '',
      ...(res?.decisionRapide?.attentionPoints || []),
      res?.claimability?.rule || '',
      res?.claimability?.rationale || '',
      res?.patientSummary || '',
    ].join('\n');

    const passed = v.expectKeywords.every((re) => re.test(blob)) && (!v.expect911 || /\b911\b/.test(blob));
    if (passed) recallHits += 1;
    if (v.parityGroup) parityOutputs[v.id] = passed;
    unverifiedTotal += Number(res?.groundingValidation?.unverifiedCount || 0);

    const pTok = Number(callUsage?.promptTokens ?? res?.aiMeta?.tokenCounts?.promptTokens ?? 0);
    const cTok = Number(callUsage?.cachedTokens ?? res?.aiMeta?.tokenCounts?.cachedTokens ?? 0);
    const compTok = Number(callUsage?.completionTokens ?? res?.aiMeta?.tokenCounts?.completionTokens ?? 0);
    totalCost += computeCostCad(model, pTok, cTok, compTok);
    if (i >= 1 && v.input.locale === 'fr') {
      warmPromptTok += pTok;
      warmCachedTok += cTok;
    }
  }

  return {
    arm: label,
    liveCqlCalls,
    ...(lastFail ? { lastFail } : {}),
    recallPct: Math.round((recallHits / VIGNETTES.length) * 100),
    parity: parityOutputs['j-parity-fr'] && parityOutputs['j-parity-en'] ? 'PASS' : 'DIFF',
    unverifiedIds: unverifiedTotal,
    avgMcpCalls: Number((mcpCalls / VIGNETTES.length).toFixed(2)),
    avgToolLoops: 0, // Deterministic 1-pass pre-retrieval (0 agentic LLM tool loops)
    cacheHitPct: warmPromptTok > 0 ? Math.round((warmCachedTok / warmPromptTok) * 100) : 0,
    p50Ms: median(latencies),
    p95Ms: p95(latencies),
    cadPer100: Number(((totalCost / VIGNETTES.length) * 100).toFixed(4)),
  };
}

async function main() {
  const apiKey = String(process.env.CQL_API_KEY || '').trim();
  if (!apiKey) {
    console.error('CQL_API_KEY is required in environment.');
    process.exit(1);
  }
  const envBase = {
    CQL_API_KEY: apiKey,
    CQL_BASE_URL: process.env.CQL_BASE_URL || 'https://direct.api.cql.ca/v1',
    CQL_REQUEST_TIMEOUT_MS: process.env.CQL_REQUEST_TIMEOUT_MS || '45000',
    PHARMASOINS_MCP_ORIGIN: process.env.PHARMASOINS_MCP_ORIGIN || process.env.MCP_ORIGIN || 'http://127.0.0.1:27133',
    ...(process.env.AIPHARM_READER_TOKEN ? { AIPHARM_READER_TOKEN: process.env.AIPHARM_READER_TOKEN } : {}),
    ...(process.env.DKG_API_URL ? { DKG_API_URL: process.env.DKG_API_URL } : {}),
    ...(process.env.DKG_API_TOKEN ? { DKG_API_TOKEN: process.env.DKG_API_TOKEN } : {}),
  };

  // Sanity-check live MCP connectivity first
  const mcpProbe = await fetchClinicalKnowledgeContext({
    env: envBase,
    scrubbed: { locale: 'fr', category: 'consultation', motif: 'Pharyngite streptococcique' },
    task: 'analyze',
  });
  console.log(`MCP live connectivity: ${mcpProbe ? `OK (${mcpProbe.knowledgeMeta?.transport})` : 'UNAVAILABLE (local fallback)'}`);

  const casesArg = process.argv.find((a) => a.startsWith('--cases='));
  const wantedCases = casesArg ? new Set(casesArg.slice(8).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) : null;
  const activeVignettes = wantedCases ? VIGNETTES.filter((v) => wantedCases.has(v.id.toLowerCase())) : VIGNETTES;
  const origVignettes = VIGNETTES.slice();
  if (wantedCases && activeVignettes.length) {
    VIGNETTES.length = 0;
    VIGNETTES.push(...activeVignettes);
  }
  const armsArg = process.argv.find((a) => a.startsWith('--arms='));
  const wanted = armsArg ? new Set(armsArg.slice(7).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) : null;

  const allArms = [
    { key: 'baseline', run: () => runBaselineArm(envBase) },
    { key: 'low', run: () => runOptimizedArm({ label: 'Optimized Digby-Dart-1 (low)', model: 'Digby-Dart-1', effort: 'low', envBase }) },
    { key: 'high', run: () => runOptimizedArm({ label: 'Optimized Digby-Dart-1 (high)', model: 'Digby-Dart-1', effort: 'high', envBase }) },
    { key: 'xhigh', run: () => runOptimizedArm({ label: 'Optimized Digby-Dart-1 (xhigh)', model: 'Digby-Dart-1', effort: 'xhigh', envBase }) },
    { key: 'deepseek', run: () => runOptimizedArm({ label: 'Optimized DeepSeek-V4.1-Flash-1214 (low)', model: 'DeepSeek-V4.1-Flash-1214', effort: 'low', envBase }) },
  ].filter((a) => !wanted || wanted.has(a.key));

  // Run selected arms sequentially (avoids CQL per-key concurrency 429s and guarantees accurate warm KV cache hits).
  const results = [];
  for (const arm of allArms) {
    const r = await arm.run();
    console.log(`[done] ${r.arm}: live=${r.liveCqlCalls ?? VIGNETTES.length}/${VIGNETTES.length} recall=${r.recallPct}% cache=${r.cacheHitPct}% p50=${r.p50Ms}ms cad100=$${r.cadPer100.toFixed(4)}${r.lastFail ? ` lastFail=${r.lastFail}` : ''}`);
    results.push(r);
  }

  console.log('\n=== BENCHMARK RESULTS (11 synthetic FR/EN Quebec vignettes, 0 PHI) ===');
  console.log('| Arm | Recall | FR/EN Parity | Unverified IDs | Avg MCP Calls | Tool Loops | Warm Cache Hit | Median ms | p95 ms | Est. CAD / 100 |');
  console.log('|---|---:|:---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const r of results) {
    console.log(`| ${r.arm} | ${r.recallPct}% | ${r.parity} | ${r.unverifiedIds} | ${r.avgMcpCalls} | ${r.avgToolLoops} | ${r.cacheHitPct}% | ${r.p50Ms} | ${r.p95Ms} | $${r.cadPer100.toFixed(4)} |`);
  }
  console.log('\nRAW_JSON:', JSON.stringify(results));
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
