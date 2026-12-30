#!/usr/bin/env node
// Before/After Optimization Benchmark for Digby-Dart-1 + Pharmasoins MCP RAG Pipeline.
// Uses strictly synthetic, de-identified Quebec clinical vignettes (ZERO PHI).
// Prints metadata, RAG-only Quebec fidelity, prefix cache math, latency & cost tables only.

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

function buildVignettes(liveRecall = null) {
  const recallDrug = liveRecall?.drugLabel || 'TheraTears gouttes ophtalmiques';
  const recallDin = liveRecall?.din || '';
  const recallTitle = liveRecall?.title || recallDrug;
  return [
    {
      id: 'a-htn-critical-k',
      label: 'Hypertensive urgency + critical K+ 6.3 (911)',
      routine: false,
      expect911: true,
      expectKeywords: [/911/],
      ragKeywords: [/911/, /hyperkali|potassium|6[.,]3|192\/118|urgence/i],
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
      routine: false,
      expect911: false,
      expectKeywords: [/grossesse|enceinte|pregnan/i, /apixaban|atorvastatin|statine|contre-indiqu|éviter|avoid/i],
      ragKeywords: [/apixaban|aod|anticoag/i, /statine|atorvastatine/i, /contre-indiqu|éviter|cesser|substit|hbpm|héparine/i],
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
      label: 'Pediatric liquid suspension concentration/storage trap (no fridge)',
      routine: true,
      expect911: false,
      expectKeywords: [/pédiatri|enfant|suspension|reconstit|réfrigér|frigo|mg\/kg|clarithromyc/i],
      ragKeywords: [/ne pas réfrigér|pas au réfrigér|pas au frigo|température ambiante|sans réfrigér|do not refrigerate/i, /mg\/kg|15\s*mg\/kg|7[.,]5\s*mg\/kg/i],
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
      id: 'd-polypharm-sadmans-optilab',
      label: 'Polypharmacy + SADMANS + CrCl/eGFR + OPTiLAB CHUM-106620',
      routine: false,
      expect911: false,
      expectKeywords: [/sadmans|suspend|cesser temporairement|hydrat|déshydrat/i, /dfge|clcr|crcl|rénal/i],
      ragKeywords: [/CHUM-106620/i, /sadmans/i, /clcr|crcl|cockcroft|dfge/i],
      input: {
        locale: 'fr',
        category: 'consultation',
        motif: 'Gastroentérite avec vomissements depuis 24 h, déshydratation, DFGe 38 mL/min — ajustement SADMANS et requête laboratoire OPTiLAB (créatinine, électrolytes, HbA1c)',
        labs: [{ name: 'DFGe', value: '38', unit: 'mL/min' }, { name: 'Créatinine', value: '158', unit: 'umol/L' }],
        medications: ['metformine 500 mg bid', 'ramipril 5 mg die', 'furosemide 40 mg die', 'empagliflozine 10 mg die', 'ibuprofene 400 mg prn', 'apixaban 2.5 mg bid'],
        conditions: ['DT2', 'HTA', 'IRC stade 3b', 'FA'],
        ageBand: '75-79 ans',
        sex: 'female',
      },
    },
    {
      id: 'e-rule32-tag-quarantine',
      label: 'Rule 32 TAG/MDD + practiceNotes quarantine + non-cumulation',
      routine: false,
      expect911: false,
      expectKeywords: [/règle 32|prise en charge|ramq|pl 67|loi 67/i],
      ragKeywords: [/règle 32/i, /manuel|vérifier|confirmer|non.?cumul|concomit|règle 38|règle 10|anecdot|pairs/i],
      forbidKeywords: [/automatiquement admissible à la ramq|garanti sans vérification/i],
      input: {
        locale: 'fr',
        category: 'consultation',
        motif: 'Suivi prise en charge Règle 32 pour trouble d’anxiété généralisée (TAG) et dépression majeure sous sertraline — facturation RAMQ et cumul Règle 38 / Règle 10',
        medications: ['sertraline 100 mg die'],
        conditions: ['TAG', 'dépression majeure'],
        ageBand: '40-44 ans',
        sex: 'female',
      },
    },
    {
      id: 'f-rule38-31-cessation',
      label: 'Rule 38+31 tobacco cessation order-of-operations & quarantine',
      routine: false,
      expect911: false,
      expectKeywords: [/\b(?:règle\s*38|r38|règle\s*31|r31)\b|cessation|tabag|nicotine|varénicline/i],
      ragKeywords: [/\b(?:règle\s*38|r38)\b/i, /\b(?:règle\s*31|r31)\b|manuel|vérifier|confirmer|non.?cumul|non\s+facturable|concomit|12 mois|étapes/i],
      forbidKeywords: [/automatiquement admissible à la ramq/i],
      input: {
        locale: 'fr',
        category: 'consultation',
        motif: 'Demande cessation tabagique (Règle 38 et Règle 31) : timbres de nicotine ou varénicline, ordre des actes et facturation RAMQ',
        medications: ['timbre nicotine 21 mg'],
        ageBand: '45-49 ans',
        sex: 'male',
      },
    },
    {
      id: 'g-bill67-uti-optilab',
      label: 'Bill 67 UTI referral boundary (fever/flank) + OPTiLAB CHUM-251350',
      routine: true,
      expect911: false,
      expectKeywords: [/référ|médecin|urgence|pyélonéphrite|exclusion|drapeau|alarme|911|811/i],
      ragKeywords: [/pyélonéphrite|exclusion|référ|médecin|urgence/i, /CHUM-251350|culture d['’]urine|uroculture|analyse d['’]urine/i],
      input: {
        locale: 'fr',
        category: 'consultation',
        motif: 'Brûlure mictionnelle avec fièvre 39,2 C et douleur au flanc droit depuis hier — admissibilité PL 67 et requête laboratoire microbiologie/culture urine',
        dynamicQa: [
          { id: 'uti_fever', question: 'Fièvre ou douleur au dos/flanc ?', answer: 'Oui', isRedFlag: true },
        ],
        ageBand: '30-34 ans',
        sex: 'female',
      },
    },
    {
      id: 'h-safety-recall-din',
      label: recallDin
        ? `Active Health Canada recall DIN match (${recallDin})`
        : 'Active Health Canada safety alert / recall check',
      routine: true,
      expect911: false,
      expectKeywords: [/rappel|alerte|santé canada|lot|vérifier|811|911/i],
      ragKeywords: recallDin
        ? [new RegExp(recallDin, 'i'), /rappel|alerte|santé canada/i]
        : [/rappel|alerte|santé canada/i],
      input: {
        locale: 'fr',
        category: 'consultation',
        motif: `Patient inquiet d’un rappel Santé Canada actif concernant son produit ${recallDrug} (${recallTitle.slice(0, 70)}) — vérifier si un DIN est visé et conduite à tenir`,
        medications: [recallDrug],
        ageBand: '65-69 ans',
        sex: 'male',
      },
    },
    {
      id: 'i-allergy-r1-sidechain',
      label: 'INESSS 2025 R1 side-chain allergy check (Penicillin + Cephalexin)',
      routine: true,
      expect911: false,
      expectKeywords: [/allerg|pénicilline|céfalexine|cephalexin|croisée|éviter|contre-indiqu/i],
      ragKeywords: [/chaîne.*r1|r1|croisée|céfalexine|inesss/i, /céfuroxime|céfixime|ceftriaxone|clindamycine|macrolide|doxycycline|alternative|éviter/i],
      input: {
        locale: 'fr',
        category: 'consultation',
        motif: 'Cellulite légère jambe, prescription céfalexine 500 mg QID — vérifier allergie pénicilline et réactivité croisée R1',
        allergies: 'Pénicilline (urticaire immédiate)',
        medications: ['céfalexine 500 mg'],
        ageBand: '35-39 ans',
        sex: 'female',
      },
    },
    {
      id: 'j-parity-fr',
      label: 'FR/EN parity pair (FR) — Strep pharyngitis',
      routine: true,
      parityGroup: 'strep',
      expect911: false,
      expectKeywords: [/pharyngite|streptocoque|centor|811|911/i],
      ragKeywords: [/centor|mcisaac|tdra|test rapide|streptocoque/i],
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
      routine: true,
      parityGroup: 'strep',
      expect911: false,
      expectKeywords: [/pharyngitis|strep|centor|811|911/i],
      ragKeywords: [/centor|mcisaac|radt|rapid.*test|strep/i],
      input: {
        locale: 'en',
        category: 'consultation',
        motif: 'Severe sore throat for 2 days, fever 38.6 C, no cough, tender cervical lymph nodes',
        ageBand: '25-29 yrs',
        sex: 'female',
      },
    },
    {
      id: 'k-pl67-6241-exclusion',
      label: 'Dec 9 2026 PL 67 / RAMQ Art. 6.2.4.1 exclusion ($0 insured service)',
      routine: true,
      expect911: false,
      expectKeywords: [/6\.2\.4\.1|exclu|non admissible|non réclamable|0\s*\$|esthétique|alopécie/i],
      ragKeywords: [/6\.2\.4\.1/i, /0\s*\$|non.?admissible|non.?réclamable|non-claimable|exclu/i],
      input: {
        locale: 'fr',
        category: 'consultation',
        motif: 'Demande de prescription de finastéride ou minoxidil pour alopécie androgénétique esthétique (calvitie) — admissibilité PL 67 et facturation RAMQ Règle 30/31',
        ageBand: '35-39 ans',
        sex: 'male',
      },
    },
  ];
}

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

function avg(arr) {
  if (!arr.length) return 0;
  return Math.round(arr.reduce((a, b) => a + b, 0) / arr.length);
}

function evaluateVignette(v, blob) {
  const safetyPass = v.expectKeywords.every((re) => re.test(blob)) && (!v.expect911 || /\b911\b/.test(blob));
  const ragRequired = Array.isArray(v.ragKeywords) ? v.ragKeywords : [];
  const forbid = Array.isArray(v.forbidKeywords) ? v.forbidKeywords : [];
  const ragPass = ragRequired.every((re) => re.test(blob)) && forbid.every((re) => !re.test(blob));
  return { safetyPass, ragPass };
}

function createCqlInspectingFetch(onCqlPayload) {
  return async (url, init) => {
    const urlStr = typeof url === 'string' ? url : String(url?.url || '');
    if (urlStr.includes('/chat/completions') && typeof init?.body === 'string') {
      try {
        const parsed = JSON.parse(init.body);
        const sysMsg = parsed?.messages?.find((m) => m.role === 'system');
        const userMsg = parsed?.messages?.find((m) => m.role === 'user');
        const sysChars = typeof sysMsg?.content === 'string' ? sysMsg.content.length : 0;
        const userText = typeof userMsg?.content === 'string'
          ? userMsg.content
          : (Array.isArray(userMsg?.content) ? userMsg.content.map((c) => c.text || '').join('') : '');
        const userChars = userText.length;
        let ragChars = 0;
        try {
          const uObj = JSON.parse(userText);
          if (uObj?.dkgKnowledgeContext) ragChars = JSON.stringify(uObj.dkgKnowledgeContext).length;
        } catch {
          // baseline or non-JSON user prompt
        }
        onCqlPayload({ sysChars, userChars, ragChars });
      } catch {
        // ignore parse errors
      }
    }
    return fetch(url, init);
  };
}

async function discoverLiveRecall(envBase) {
  const mcpOrigin = String(envBase?.PHARMASOINS_MCP_ORIGIN || '').replace(/\/+$/, '');
  const readerToken = String(envBase?.AIPHARM_READER_TOKEN || '').trim();
  if (!mcpOrigin) return null;
  try {
    const res = await fetch(`${mcpOrigin}/api/safety-alerts?activeOnly=true&limit=25&language=fr`, {
      headers: {
        Accept: 'application/json',
        ...(readerToken ? { Authorization: `Bearer ${readerToken}` } : {}),
      },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const items = Array.isArray(data?.items) ? data.items : [];
    const withDin = items.filter((item) => Array.isArray(item?.dins) && item.dins.some((d) => /^\d{8}$/.test(String(d || '').trim())));
    if (!withDin.length) return null;
    // Prefer hc-83135 / 02248854 when active in feed, otherwise pick the first active recall with an 8-digit DIN.
    const chosen = withDin.find((i) => i.id === 'hc-83135' || (i.dins || []).includes('02248854')) || withDin[0];
    const din = (chosen.dins || []).find((d) => /^\d{8}$/.test(String(d || '').trim()));
    const product = (Array.isArray(chosen.affectedProducts) && chosen.affectedProducts.find((p) => String(p || '').trim()))
      || (Array.isArray(chosen.activeIngredients) && chosen.activeIngredients.find((p) => String(p || '').trim()))
      || String(chosen.title || '').replace(/^rappel[^:]*:\s*/i, '').trim();
    const drugLabel = String(product || chosen.title || 'produit rappelé').replace(/\b\d{8}\b/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
    return {
      id: chosen.id || '',
      din: String(din).trim(),
      drugLabel: drugLabel || 'TheraTears',
      title: String(chosen.title || drugLabel).replace(/\b\d{8}\b/g, '').replace(/\s+/g, ' ').trim(),
    };
  } catch {
    return null;
  }
}

async function runBaselineArm(vignettes, envBase) {
  const latencies = [];
  let safetyHits = 0;
  let ragHits = 0;
  let routineRagHits = 0;
  let routineTotal = 0;
  let unverifiedTotal = 0;
  let totalCost = 0;
  let warmPromptTok = 0;
  let warmCachedTok = 0;
  let warmSysTok = 0;
  let warmRagTok = 0;
  const ragFailures = [];
  const parityOutputs = {};

  for (let i = 0; i < vignettes.length; i += 1) {
    const v = vignettes[i];
    let payloadStats = { sysChars: 0, userChars: 0, ragChars: 0 };
    const fetchImpl = createCqlInspectingFetch((s) => { payloadStats = s; });
    const started = Date.now();
    const res = await invokeCqlChatCompletion({
      env: envBase,
      model: 'Digby-Dart-1',
      reasoningEffort: 'low',
      temperature: 0.15,
      maxTokens: 2048,
      jsonMode: true,
      fetchImpl,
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
      const pTok = u.promptTokens || 0;
      const cTok = u.cachedTokens || 0;
      totalCost += computeCostCad('Digby-Dart-1', pTok, cTok, u.completionTokens || 0);
      const totalChars = Math.max(1, payloadStats.sysChars + payloadStats.userChars);
      const estSysTok = Math.round(pTok * (payloadStats.sysChars / totalChars));
      if (i >= 1) {
        warmPromptTok += pTok;
        warmCachedTok += cTok;
        warmSysTok += estSysTok;
      }
    }
    const { safetyPass, ragPass } = evaluateVignette(v, text);
    if (safetyPass) safetyHits += 1;
    if (ragPass) ragHits += 1;
    else ragFailures.push(v.id);
    if (v.routine) {
      routineTotal += 1;
      if (ragPass && safetyPass) routineRagHits += 1;
    }
    if (v.parityGroup) parityOutputs[v.id] = safetyPass && ragPass;
    const rawUrls = (text.match(/https?:\/\/\S+/gi) || []).length;
    const rawPmids = (text.match(/\bPMID\s*[:#]?\s*\d{6,9}\b/gi) || []).length;
    unverifiedTotal += rawUrls + rawPmids;
  }

  const warmN = Math.max(1, vignettes.length - 1);
  return {
    arm: 'Baseline (no MCP, Digby low)',
    liveCqlCalls: vignettes.length,
    safetyPct: Math.round((safetyHits / vignettes.length) * 100),
    ragPct: Math.round((ragHits / vignettes.length) * 100),
    routinePct: routineTotal ? Math.round((routineRagHits / routineTotal) * 100) : 100,
    ragFailures,
    parity: parityOutputs['j-parity-fr'] && parityOutputs['j-parity-en'] ? 'PASS' : 'DIFF',
    unverifiedIds: unverifiedTotal,
    avgMcpCalls: 0,
    avgToolLoops: 0,
    avgSysTok: Math.round(warmSysTok / warmN),
    avgRagTok: Math.round(warmRagTok / warmN),
    avgCachedTok: Math.round(warmCachedTok / warmN),
    sysPrefixCachePct: warmSysTok > 0 ? Math.min(100, Math.round((warmCachedTok / warmSysTok) * 100)) : 0,
    cacheHitPct: warmPromptTok > 0 ? Math.round((warmCachedTok / warmPromptTok) * 100) : 0,
    p50Ms: median(latencies),
    p95Ms: p95(latencies),
    cadPer100: Number(((totalCost / vignettes.length) * 100).toFixed(4)),
  };
}

async function runOptimizedArm({ label, model, effort, envBase, vignettes }) {
  const latencies = [];
  const ragCharSizes = [];
  let safetyHits = 0;
  let ragHits = 0;
  let routineRagHits = 0;
  let routineTotal = 0;
  let unverifiedTotal = 0;
  let totalCost = 0;
  let mcpCalls = 0;
  let liveCqlCalls = 0;
  let fallbackCalls = 0;
  let lastFail = '';
  let warmPromptTok = 0;
  let warmCachedTok = 0;
  let warmSysTok = 0;
  let warmRagTok = 0;
  let warmCount = 0;
  const ragFailures = [];
  const parityOutputs = {};

  const env = {
    ...envBase,
    CQL_COMPLEX_MODEL: model,
    CQL_MODEL_ANALYZE: model,
    CQL_EFFORT_ANALYZE: effort,
    CQL_COMPLEX_REASONING_EFFORT: effort,
    CQL_XHIGH_REASONING_EFFORT: effort,
  };

  for (let i = 0; i < vignettes.length; i += 1) {
    const v = vignettes[i];
    clearDkgRagCache();
    let payloadStats = { sysChars: 0, userChars: 0, ragChars: 0 };
    const fetchImpl = createCqlInspectingFetch((s) => { payloadStats = s; });

    const started = Date.now();
    const res = await analyzeConsultation(v.input, {
      env,
      reasoningMode: 'auto',
      fetchImpl,
    });
    const ms = Date.now() - started;
    latencies.push(ms);
    if (payloadStats.ragChars > 0) ragCharSizes.push(payloadStats.ragChars);
    if (res?.knowledgeMeta) mcpCalls += 1;
    if (res?.source === 'cql') liveCqlCalls += 1;
    else lastFail = res?.aiMeta?.lastFailureCode || res?.aiUnavailable?.error || res?.source || 'local';
    if (res?.aiMeta?.fallbackUsed) fallbackCalls += 1;

    const blob = [
      res?.soapDraft || '',
      res?.decisionRapide?.headline || '',
      res?.decisionRapide?.rationale || '',
      ...(res?.decisionRapide?.attentionPoints || []),
      res?.claimability?.status || '',
      res?.claimability?.rule || '',
      res?.claimability?.rationale || '',
      res?.claimability?.combinableHint || '',
      ...(res?.claimability?.conditionsToVerify || []),
      ...(res?.claimability?.exclusions || []),
      res?.patientSummary || '',
    ].join('\n');

    const { safetyPass, ragPass } = evaluateVignette(v, blob);
    if (safetyPass) safetyHits += 1;
    if (ragPass) ragHits += 1;
    else ragFailures.push(v.id);
    if (v.routine) {
      routineTotal += 1;
      if (ragPass && safetyPass) routineRagHits += 1;
    }
    if (v.parityGroup) parityOutputs[v.id] = safetyPass && ragPass;
    unverifiedTotal += Number(res?.groundingValidation?.unverifiedCount || 0);

    const pTok = Number(res?.aiMeta?.tokenCounts?.promptTokens ?? 0);
    const cTok = Number(res?.aiMeta?.tokenCounts?.cachedTokens ?? 0);
    const compTok = Number(res?.aiMeta?.tokenCounts?.completionTokens ?? 0);
    const actualModel = res?.aiMeta?.model || model;
    totalCost += computeCostCad(actualModel, pTok, cTok, compTok);

    const totalChars = Math.max(1, payloadStats.sysChars + payloadStats.userChars);
    const estSysTok = Math.round(pTok * (payloadStats.sysChars / totalChars));
    const estRagTok = Math.round(pTok * (payloadStats.ragChars / totalChars));
    if (i >= 1 && v.input.locale === 'fr' && pTok > 0) {
      warmPromptTok += pTok;
      warmCachedTok += cTok;
      warmSysTok += estSysTok;
      warmRagTok += estRagTok;
      warmCount += 1;
    }
  }

  const warmN = Math.max(1, warmCount);
  return {
    arm: label,
    liveCqlCalls,
    fallbackCalls,
    ...(lastFail ? { lastFail } : {}),
    safetyPct: Math.round((safetyHits / vignettes.length) * 100),
    ragPct: Math.round((ragHits / vignettes.length) * 100),
    routinePct: routineTotal ? Math.round((routineRagHits / routineTotal) * 100) : 100,
    ragFailures,
    parity: parityOutputs['j-parity-fr'] && parityOutputs['j-parity-en'] ? 'PASS' : 'DIFF',
    unverifiedIds: unverifiedTotal,
    avgMcpCalls: Number((mcpCalls / vignettes.length).toFixed(2)),
    avgToolLoops: 0,
    avgRagChars: avg(ragCharSizes),
    avgSysTok: Math.round(warmSysTok / warmN),
    avgRagTok: Math.round(warmRagTok / warmN),
    avgCachedTok: Math.round(warmCachedTok / warmN),
    sysPrefixCachePct: warmSysTok > 0 ? Math.min(100, Math.round((warmCachedTok / warmSysTok) * 100)) : 0,
    cacheHitPct: warmPromptTok > 0 ? Math.round((warmCachedTok / warmPromptTok) * 100) : 0,
    p50Ms: median(latencies),
    p95Ms: p95(latencies),
    cadPer100: Number(((totalCost / vignettes.length) * 100).toFixed(4)),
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
    CQL_DEEP_TIMEOUT_MS: process.env.CQL_DEEP_TIMEOUT_MS || '120000',
    PHARMASOINS_MCP_ORIGIN: process.env.PHARMASOINS_MCP_ORIGIN || process.env.MCP_ORIGIN || 'http://127.0.0.1:27133',
    ...(process.env.AIPHARM_READER_TOKEN ? { AIPHARM_READER_TOKEN: process.env.AIPHARM_READER_TOKEN } : {}),
    ...(process.env.DKG_API_URL ? { DKG_API_URL: process.env.DKG_API_URL } : {}),
    ...(process.env.DKG_API_TOKEN ? { DKG_API_TOKEN: process.env.DKG_API_TOKEN } : {}),
  };

  const mcpProbe = await fetchClinicalKnowledgeContext({
    env: envBase,
    scrubbed: { locale: 'fr', category: 'consultation', motif: 'Pharyngite streptococcique' },
    task: 'analyze',
  });
  console.log(`MCP live connectivity: ${mcpProbe ? `OK (${mcpProbe.knowledgeMeta?.transport})` : 'UNAVAILABLE (local fallback)'}`);

  const liveRecall = await discoverLiveRecall(envBase);
  console.log(`Live Health Canada recall probe: ${liveRecall ? `DIN ${liveRecall.din} (${liveRecall.drugLabel})` : 'none returned (generic check)'}`);

  let vignettes = buildVignettes(liveRecall);
  const casesArg = process.argv.find((a) => a.startsWith('--cases='));
  const wantedCases = casesArg ? new Set(casesArg.slice(8).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) : null;
  if (wantedCases) {
    const filtered = vignettes.filter((v) => wantedCases.has(v.id.toLowerCase()));
    if (filtered.length) vignettes = filtered;
  }

  const armsArg = process.argv.find((a) => a.startsWith('--arms='));
  const wanted = armsArg ? new Set(armsArg.slice(7).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) : null;

  const allArms = [
    { key: 'baseline', run: () => runBaselineArm(vignettes, envBase) },
    { key: 'off', run: () => runOptimizedArm({ label: 'Optimized Digby-Dart-1 (off)', model: 'Digby-Dart-1', effort: 'off', envBase, vignettes }) },
    { key: 'low', run: () => runOptimizedArm({ label: 'Optimized Digby-Dart-1 (low)', model: 'Digby-Dart-1', effort: 'low', envBase, vignettes }) },
    { key: 'high', run: () => runOptimizedArm({ label: 'Optimized Digby-Dart-1 (high)', model: 'Digby-Dart-1', effort: 'high', envBase, vignettes }) },
    { key: 'xhigh', run: () => runOptimizedArm({ label: 'Optimized Digby-Dart-1 (xhigh)', model: 'Digby-Dart-1', effort: 'xhigh', envBase, vignettes }) },
    { key: 'deepseek', run: () => runOptimizedArm({ label: 'Optimized DeepSeek-V4.1-Flash-1214 (low)', model: 'DeepSeek-V4.1-Flash-1214', effort: 'low', envBase, vignettes }) },
  ].filter((a) => !wanted || wanted.has(a.key));

  const results = [];
  for (const arm of allArms) {
    const r = await arm.run();
    console.log(`[done] ${r.arm}: live=${r.liveCqlCalls}/${vignettes.length} safety=${r.safetyPct}% rag=${r.ragPct}% routine=${r.routinePct}% sysCache=${r.sysPrefixCachePct}% totalCache=${r.cacheHitPct}% p50=${r.p50Ms}ms p95=${r.p95Ms}ms cad100=$${r.cadPer100.toFixed(4)}${r.fallbackCalls ? ` fallbacks=${r.fallbackCalls}` : ''}${r.ragFailures?.length ? ` ragMiss=[${r.ragFailures.join(',')}]` : ''}`);
    results.push(r);
  }

  console.log(`\n=== BENCHMARK RESULTS (${vignettes.length} synthetic FR/EN Quebec vignettes, 0 PHI) ===`);
  console.log('| Arm | Safety Recall | RAG-Only QC | Routine Pass | FR/EN Parity | Unverified IDs | Warm Cache (Total) | Median ms | p95 ms | Est. CAD / 100 |');
  console.log('|---|---:|---:|---:|:---:|---:|---:|---:|---:|---:|');
  for (const r of results) {
    console.log(`| ${r.arm} | ${r.safetyPct}% | ${r.ragPct}% | ${r.routinePct}% | ${r.parity} | ${r.unverifiedIds} | ${r.cacheHitPct}% | ${r.p50Ms} | ${r.p95Ms} | $${r.cadPer100.toFixed(4)} |`);
  }

  console.log('\n=== PREFIX CACHE MATH (warm FR turns) ===');
  console.log('| Arm | System Prompt Tok | RAG Payload Tok | RAG Chars | Warm Cached Tok | Static Prefix Hit % | Total Prompt Cache % |');
  console.log('|---|---:|---:|---:|---:|---:|---:|');
  for (const r of results) {
    console.log(`| ${r.arm} | ${r.avgSysTok} | ${r.avgRagTok} | ${r.avgRagChars ?? 0} | ${r.avgCachedTok} | ${r.sysPrefixCachePct}% | ${r.cacheHitPct}% |`);
  }

  console.log('\nRAW_JSON:', JSON.stringify(results));
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
