// Zero-PII Clinical Workflow AI Assistance for Tech/ATP & Pharmacist Stages.
// Every exported entry point scrubs identifying data via scrubClinicalPayloadForAi()
// and scrubTextForAi() before any outbound OpenCode Go call or local fallback synthesis.

import {
  AI_PRIVACY_NOTICE,
  OPENCODE_GO_DEFAULT_MODEL,
  scrubTextForAi,
  scrubClinicalPayloadForAi,
  extractBannedTokens,
  sanitizeImages,
  parseClinicalTextOffline,
  computeClinicalReasoningEffort,
  invokeClinicalAi,
  localAiMeta,
  detectConsultationTopic,
  gatherCandidateCatalogReferences,
} from './ai-clinical.mjs';
import {
  AQPP_DISCLAIMER,
  buildCompactDecisionTreeGuidance,
  matchAqppClaimabilityRules,
} from './aqpp-claimability-data.mjs';
import { SUPPORTED_LOCALES, translateProtocolQaItem } from './cou-questions-i18n.mjs';
import { fetchClinicalKnowledgeContext } from './dkg-rag.mjs';

export { parseClinicalTextOffline, sanitizeImages };

const VALID_TEMPLATES = new Set(['soap', 'plan-de-soins', 'dap', 'condition-mineure', 'ajustement']);
const ACT_LABELS = {
  consultation: 'Consultation pharmacien',
  adaptation: 'Ajustement / modification de thérapie',
  prolongation: 'Prolongation d’ordonnance',
  'minor-ailment': 'Condition mineure / prophylaxie',
  'otc-recommendation': 'Recommandation MVL / mesures non pharm.',
  referral: 'Orientation / référence médicale',
  vaccination: 'Évaluation / administration vaccinale',
  other: 'Autre acte clinique',
};
const VALID_ACT_TYPES = new Set(Object.keys(ACT_LABELS));
const FOLLOWUP_TYPES = new Set(['suivi-clinique', 'vaccination', 'labo', 'autre']);

function isObj(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function strictFiniteNum(val, { positive = false, min = -Infinity, max = Infinity } = {}) {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'string' && !val.trim()) return null;
  const n = Number(typeof val === 'string' ? val.replace(',', '.') : val);
  if (!Number.isFinite(n)) return null;
  if (positive && n <= 0) return null;
  if (n < min || n > max) return null;
  return n;
}

function cleanLine(val, max = 300) {
  return String(val ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanMultiline(val, max = 4500) {
  return String(val ?? '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

function fold(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

// Scrub identifiers on each line while preserving the clinical note's line breaks.
function scrubMultilineText(value, max = 4500, bannedTokens = []) {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => scrubTextForAi(line, max, bannedTokens))
    .join('\n')
    .slice(0, max);
}

function sanitizeExtraContext(input = {}, scrubbed, bannedTokens = []) {
  const src = isObj(input) ? input : {};
  const clin = isObj(src.clinical) ? src.clinical : {};
  const evalObj = isObj(src.evaluation) ? src.evaluation : (isObj(clin.evaluation) ? clin.evaluation : {});
  const intObj = isObj(src.intervention) ? src.intervention : (isObj(clin.intervention) ? clin.intervention : {});
  const docObj = isObj(src.documentation) ? src.documentation : (isObj(clin.documentation) ? clin.documentation : {});

  const metricsSrc = isObj(src.metrics) ? src.metrics : {};
  const safeMetrics = {
    ageYears: strictFiniteNum(metricsSrc.ageYears ?? metricsSrc.age, { min: 0, max: 120 }) ?? scrubbed.ageYears,
    bmi: strictFiniteNum(metricsSrc.bmi?.value ?? metricsSrc.bmi, { min: 5, max: 120 }),
    egfr: strictFiniteNum(
      metricsSrc.egfrCkdEpi?.value ?? metricsSrc.dfge?.value ?? metricsSrc.egfr?.value ?? metricsSrc.egfr,
      { min: 1, max: 250 },
    ),
    crcl: strictFiniteNum(metricsSrc.clcr?.value ?? metricsSrc.crcl?.value ?? metricsSrc.crcl, { min: 1, max: 300 }),
    frs10Pct: strictFiniteNum(
      metricsSrc.frs?.score ?? metricsSrc.frs10?.riskPct ?? metricsSrc.frs10Pct,
      { min: 0, max: 100 },
    ),
  };

  const notesArr = Array.isArray(src.notes)
    ? src.notes.slice(-6).map((n) => scrubTextForAi(n?.text ?? n, 300, bannedTokens)).filter(Boolean)
    : [];

  return {
    template: VALID_TEMPLATES.has(String(src.template ?? '').trim()) ? String(src.template).trim() : 'soap',
    evalNotes: scrubTextForAi(src.evalNotes ?? evalObj.assessment ?? '', 2500, bannedTokens),
    conditionsText: scrubTextForAi(src.conditions ?? evalObj.conditions ?? '', 800, bannedTokens),
    medsText: scrubTextForAi(src.meds ?? evalObj.meds ?? '', 800, bannedTokens),
    interventionNotes: scrubTextForAi(src.interventionNotes ?? intObj.summary ?? '', 2000, bannedTokens),
    interventionPatientSummary: scrubTextForAi(intObj.patientSummary ?? '', 1200, bannedTokens),
    interventionActType: cleanLine(src.actType ?? intObj.actType ?? '', 60),
    selectedPlan: Array.isArray(src.selectedPlan)
      ? src.selectedPlan.slice(0, 8).map((p) => scrubTextForAi(p?.label ?? p, 160, bannedTokens)).filter(Boolean)
      : [],
    decisionHeadline: scrubTextForAi(src.decisionHeadline ?? '', 160, bannedTokens),
    finalNoteExisting: scrubMultilineText(
      src.finalNoteExisting ?? src.finalizedNote ?? src.finalNote ?? docObj.finalNote ?? intObj.finalizedNote ?? '',
      4000,
      bannedTokens,
    ),
    notes: notesArr,
    metrics: safeMetrics,
    followUpsCount: Array.isArray(src.followUps) ? src.followUps.length : 0,
  };
}

function scrubAllStrings(obj, bannedTokens = []) {
  if (typeof obj === 'string') return scrubTextForAi(obj, 4500, bannedTokens);
  if (Array.isArray(obj)) return obj.map((v) => scrubAllStrings(v, bannedTokens));
  if (isObj(obj)) {
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k] = scrubAllStrings(v, bannedTokens);
    return out;
  }
  return obj;
}

function clampInt(value, fallback, min, max) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function compactGuidanceItem(value, max = 100) {
  const text = cleanLine(value, max);
  return text.replace(/^\s*(?:signes?\s+vitaux?|signe\s+vital|labo(?:ratoire)?(?:\s+dsq)?|labo\s+dsq)\s*[:\-–—]\s*/i, '');
}

function buildFallbackTechGuidance(scrubbed, topic, extra) {
  const textBlob = fold([scrubbed.motif, scrubbed.pharmacistClarification, extra.evalNotes, ...extra.notes].join(' '));
  const suggestedVitals = [];
  const suggestedLabs = [];
  const hasCardioRisk = /(hta|tension|pression|hypertens|palpit|etourdis|vertig|cardiaq|dyslipid|cholesterol)/.test(textBlob);
  const hasDiabetes = /(diabet|glycem|insuline|metform|sglt2|glp1|hba1c)/.test(textBlob);

  if (hasCardioRisk) {
    suggestedVitals.push('Tension artérielle assise (2 mesures)', 'Pouls / FC', 'Poids', 'Tour de taille');
    suggestedLabs.push('Créatinine / DFGe', 'Électrolytes (Na, K)', 'Glycémie / HbA1c', 'Bilan lipidique');
  }
  if (hasDiabetes) {
    suggestedVitals.push('Glycémie capillaire', 'Poids', 'Tour de taille');
    suggestedLabs.push('HbA1c', 'Créatinine / DFGe', 'RAC urinaire', 'Bilan lipidique');
  }
  if (topic === 'pharyngitis' || /(fievre|infection|strep|angine|otite|sinus|urinaire|cystite)/.test(textBlob)) {
    suggestedVitals.push('Température (°C)');
    if (topic === 'uti' || /(renal|rein|warfarin|anticoag|antibi)/.test(textBlob)) {
      suggestedLabs.push('Créatinine / DFGe');
    }
  }
  if (/(asthme|mpoc|essouffl|bronch|dyspnee)/.test(textBlob)) {
    suggestedVitals.push('Fréquence respiratoire / SpO2');
  }
  if (/(antibi|ajustement|prolong|renouvel|chronique|anticoag|doac|apixaban|rivaroxaban)/.test(textBlob) && !suggestedLabs.length) {
    suggestedLabs.push('Créatinine / DFGe');
  }

  const uniqueVitals = [...new Set(suggestedVitals.map((v) => compactGuidanceItem(v)))].filter(Boolean).slice(0, 4);
  const uniqueLabs = [...new Set(suggestedLabs.map((l) => compactGuidanceItem(l)))].filter(Boolean).slice(0, 4);
  const needsCollection = uniqueVitals.length > 0 || uniqueLabs.length > 0;

  if (scrubbed.category === 'nouveau-dossier' && !needsCollection) {
    const isEn = scrubbed.locale === 'en';
    return {
      needsCollection: false,
      summary: isEn
        ? 'New patient file: Tech/ATP confirms file opening, allergies, prior pharmacy transfer and DSQ profile; no vitals or labs needed.'
        : 'Nouveau dossier : Tech/ATP valide ouverture, allergies, transfert de pharmacie et profil DSQ ; aucun signe vital ni bilan requis.',
      suggestedVitals: [],
      suggestedLabs: [],
      rationale: isEn
        ? 'No acute clinical concern or red flag: administrative and global-profile verification only.'
        : 'Aucun motif clinique aigu ni drapeau rouge : vérification administrative et du profil global seulement.',
    };
  }

  const summary = needsCollection
    ? `Collecte ciblée recommandée avant validation pharmacien (${[...uniqueVitals, ...uniqueLabs].slice(0, 3).join(' ; ')}).`
    : 'Aucun signe vital ni bilan de laboratoire indispensable d’emblée : valider allergies, poids au besoin et DSQ avant transfert au pharmacien.';
  const rationale = needsCollection
    ? 'Ces paramètres orientent rapidement le triage, l’ajustement sécuritaire selon la fonction rénale et l’évaluation du pharmacien.'
    : 'Motif courant ou préventif ne requérant pas de mesure technique systématique sans drapeau rouge.';

  return { needsCollection, summary, suggestedVitals: uniqueVitals, suggestedLabs: uniqueLabs, rationale };
}

/**
 * Guide Tech/ATP on whether vitals or labs should be collected before pharmacist handoff.
 */
export async function generateTechGuidance(input = {}, { env = null, userAi = null, fetchImpl = fetch } = {}) {
  const bannedTokens = extractBannedTokens(input);
  const scrubbed = scrubClinicalPayloadForAi(input);
  const topic = detectConsultationTopic(scrubbed.motif, scrubbed.category);
  const extra = sanitizeExtraContext(input, scrubbed, bannedTokens);
  const fallback = buildFallbackTechGuidance(scrubbed, topic, extra);

  const systemPrompt = scrubbed.locale === 'en'
    ? 'You assist a Quebec pharmacy technician (ATP/tech) doing initial triage. From strictly de-identified clinical context, output STRICT JSON: { needsCollection: boolean, summary: string (max 160 chars), suggestedVitals: string[] (max 4), suggestedLabs: string[] (max 4), rationale: string (max 220 chars) }. Never request or emit patient identifiers.'
    : 'Tu aides un technicien / ATP en pharmacie au Québec. À partir de faits cliniques dépersonnalisés, réponds en JSON STRICT uniquement : { "needsCollection": boolean, "summary": string (max 160 car.), "suggestedVitals": string[] (max 4), "suggestedLabs": string[] (max 4), "rationale": string (max 220 car.) }. Indique clairement si des signes vitaux ou laboratoires du DSQ sont pertinents avant l’évaluation pharmacien.';

  const effortRes = computeClinicalReasoningEffort({
    task: 'tech-guidance',
    scrubbed,
    extra,
    userPreference: userAi?.reasoningMode,
  });
  const aiRes = await invokeClinicalAi({
    env,
    userAi,
    task: 'tech-guidance',
    reasoningEffort: effortRes.effort,
    reasoningReasons: effortRes.reasons,
    fetchImpl,
    maxTokens: 3500,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: JSON.stringify({ clinicalFacts: scrubbed, topic, metrics: extra.metrics }) },
    ],
  });
  const aiReply = aiRes?.data ?? null;

  if (aiReply && typeof aiReply.summary === 'string' && aiReply.summary.trim()) {
    const suggestedVitals = Array.isArray(aiReply.suggestedVitals)
      ? aiReply.suggestedVitals.map((s) => compactGuidanceItem(scrubTextForAi(String(s), 100, bannedTokens))).filter(Boolean).slice(0, 4)
      : fallback.suggestedVitals;
    const suggestedLabs = Array.isArray(aiReply.suggestedLabs)
      ? aiReply.suggestedLabs.map((s) => compactGuidanceItem(scrubTextForAi(String(s), 100, bannedTokens))).filter(Boolean).slice(0, 4)
      : fallback.suggestedLabs;
    const needsCollection = typeof aiReply.needsCollection === 'boolean'
      ? aiReply.needsCollection
      : (suggestedVitals.length > 0 || suggestedLabs.length > 0);
    return {
      ok: true,
      source: aiRes.source,
      model: aiRes.model,
      aiMeta: aiRes.aiMeta,
      privacyNotice: AI_PRIVACY_NOTICE,
      needsCollection,
      summary: scrubTextForAi(aiReply.summary, 180, bannedTokens) || fallback.summary,
      suggestedVitals,
      suggestedLabs,
      rationale: scrubTextForAi(aiReply.rationale || fallback.rationale, 240, bannedTokens) || fallback.rationale,
    };
  }

  return {
    ok: true,
    source: 'protocol-local',
    model: 'protocol-qc-v1',
    aiMeta: localAiMeta(effortRes, aiRes?.aiMeta),
    privacyNotice: AI_PRIVACY_NOTICE,
    ...scrubAllStrings(fallback, bannedTokens),
  };
}

function summarizeClinicalLines(scrubbed, extra) {
  const bits = [];
  if (scrubbed.ageYears !== null) bits.push(`${scrubbed.ageYears} ans`);
  if (scrubbed.sex) bits.push(scrubbed.sex === 'female' ? 'F' : scrubbed.sex === 'male' ? 'H' : scrubbed.sex);
  if (scrubbed.weightKg) bits.push(`${scrubbed.weightKg} kg`);
  if (scrubbed.allergies) bits.push(`Allergies : ${scrubbed.allergies}`);
  else bits.push('Allergies : à valider au dossier');
  if (extra.metrics?.egfr) bits.push(`DFGe : ${extra.metrics.egfr} mL/min/1,73 m²`);
  if (extra.metrics?.crcl) bits.push(`ClCr : ${extra.metrics.crcl} mL/min`);
  if (extra.metrics?.frs10Pct !== null && extra.metrics?.frs10Pct !== undefined) bits.push(`FRS 10 ans : ${extra.metrics.frs10Pct} %`);
  const vitalsStr = scrubbed.vitals.map((v) => (
    v.sbp ? `TA ${v.sbp}/${v.dbp ?? '?'}` : v.glucose ? `Glycémie ${v.glucose} mmol/L` : v.kind
  )).filter(Boolean).join(', ');
  if (vitalsStr) bits.push(`Signes vitaux : ${vitalsStr}`);
  const labsStr = scrubbed.labs.map((l) => `${l.name} ${l.value}${l.unit ? ` ${l.unit}` : ''}`).slice(0, 4).join(', ');
  if (labsStr) bits.push(`Labos : ${labsStr}`);
  return bits;
}

const SOAP_CANONICAL_LABELS = {
  S: 'S — Subjectif :',
  O: 'O — Objectif :',
  A: 'A — Analyse :',
  P: 'P — Plan d’intervention :',
};

function soapKeyForLabel(label) {
  const f = fold(label).replace(/\s+/g, ' ').trim();
  if (/^(subjectif|subjective)$/.test(f)) return 'S';
  if (/^(objectif|objective)$/.test(f)) return 'O';
  if (/^(analyse|analysis|appreciation|assessment|evaluation)$/.test(f)) return 'A';
  if (/^plan(?:\s+d['’]?\s*intervention)?$/.test(f)) return 'P';
  return '';
}

/**
 * Deterministic SOAP post-processor. Extracts any inline S/O/A/P markers and
 * always re-emits clean, line-separated section headers instead of a wall of text.
 */
export function formatStructuredClinicalNote(text, template = 'soap') {
  const raw = cleanMultiline(text, 4500);
  if (!raw) return '';
  if (template !== 'soap') return raw;

  let working = raw;
  const markerRe = /\b([SOAP])\b[ \t]*(?:[—–\-:(]+[ \t]*)?(Subjectif|Subjective|Objectif|Objective|Analyse|Analysis|Appr[ée]ciation|Appreciation|Assessment|[ÉE]valuation|Evaluation|Plan[ \t]+d['’]?[ \t]*intervention|Plan)\b[ \t)—–\-:]*/gi;
  working = working.replace(markerRe, (_m, letter, label) => `\n@@${soapKeyForLabel(label) || String(letter).toUpperCase()}@@\n`);

  if (!/@@[SOAP]@@/.test(working)) {
    const labelOnlyRe = /\b(Subjectif|Subjective|Objectif|Objective|Analyse|Analysis|Appr[ée]ciation|Appreciation|Assessment|[ÉE]valuation|Evaluation|Plan[ \t]+d['’]?[ \t]*intervention|Plan)\b\s*[:—–-]\s*/gi;
    working = working.replace(labelOnlyRe, (_m, label) => `\n@@${soapKeyForLabel(label) || 'S'}@@\n`);
  }
  if (!/@@[SOAP]@@/.test(working)) {
    working = working.replace(/(?:^|\n)\s*([SOAP])\s*[:—–-]\s*/g, (_m, letter) => `\n@@${String(letter).toUpperCase()}@@\n`);
  }

  const parts = working.split(/@@([SOAP])@@/);
  const map = new Map();
  const order = [];
  const preamble = cleanMultiline(parts[0] || '', 1200);
  for (let i = 1; i < parts.length; i += 2) {
    const key = parts[i];
    const content = cleanMultiline(parts[i + 1] || '', 3000);
    if (!map.has(key)) {
      map.set(key, content);
      order.push(key);
    } else {
      map.set(key, cleanMultiline(`${map.get(key)}\n${content}`, 3000));
    }
  }
  if (!order.length) return raw;
  if (preamble) {
    const first = order[0];
    map.set(first, cleanMultiline(`${preamble}\n${map.get(first)}`, 3000));
  }
  return order.map((key) => `${SOAP_CANONICAL_LABELS[key]}\n${map.get(key).trim()}`).join('\n\n');
}

function countSoapSections(text) {
  return (String(text ?? '').match(/^(?:S|O|A|P) — /gm) || []).length;
}

function buildFallbackEvaluationDraft(scrubbed, topic, aqppTop, extra) {
  const template = extra.template;
  const motif = scrubbed.motif || 'Consultation clinique';
  const contextParts = summarizeClinicalLines(scrubbed, extra);
  const qaLines = scrubbed.dynamicQa.slice(0, 4).map((q) => `${q.question} -> ${q.answer}`).join(' ; ');
  const clar = [scrubbed.pharmacistClarification, extra.conditionsText, extra.medsText].filter(Boolean).join(' · ');
  const planLines = extra.selectedPlan.length
    ? extra.selectedPlan.map((p) => `- ${p}`).join('\n')
    : '- Valider DSQ, allergies et innocuité\n- Option retenue + enseignement patient et drapeaux rouges (48-72 h)';
  const aqppLine = aqppTop ? `${aqppTop.rule} — ${aqppTop.title} (critères à valider au comptoir)` : 'Évaluation clinique en pharmacie';

  if (template === 'plan-de-soins') {
    return [
      `PROBLÈME / BESOIN : ${motif}${clar ? ` (${clar})` : ''}`,
      `DONNÉES OBJECTIVÉES : ${contextParts.join(' · ')}${qaLines ? `\nQuestions ciblées : ${qaLines}` : ''}`,
      `OBJECTIF THÉRAPEUTIQUE : Soulager ou stabiliser de façon sécuritaire sans signaux d’alarme.`,
      `PLAN DE SOINS :\n${planLines}`,
      `SUIVI / ENCADREMENT : Réévaluation si aggravation ou absence d’amélioration dans 48-72 h. (${aqppLine})`,
    ].join('\n\n');
  }
  if (template === 'dap') {
    return [
      `D — DONNÉES : ${motif}. ${contextParts.join(' · ')}.${qaLines ? ` Collecte : ${qaLines}.` : ''}${clar ? ` Précision : ${clar}.` : ''}`,
      `A — ANALYSE : Évaluation clinique en pharmacie (${topic}). Vérification DSQ, contre-indications et admissibilité (${aqppLine}).`,
      `P — PLAN :\n${planLines}`,
    ].join('\n\n');
  }
  if (template === 'condition-mineure') {
    return [
      `CONDITION MINEURE ÉVALUÉE : ${motif}`,
      `CRITÈRES CLINIQUES & SÉCURITÉ : ${contextParts.join(' · ')}${qaLines ? `\nRéponses ciblées : ${qaLines}` : ''}${clar ? `\nPrécisions : ${clar}` : ''}`,
      `CONDUITE (INESSS / PL 31 / PL 67) :\n${planLines}`,
      `ENCADREMENT : ${aqppLine}. Signes de réorientation remis.`,
    ].join('\n\n');
  }
  if (template === 'ajustement') {
    return [
      `AJUSTEMENT THÉRAPEUTIQUE : ${motif}`,
      `PROFIL & FONCTION RÉNO-HÉPATIQUE : ${contextParts.join(' · ')}${clar ? `\nContexte : ${clar}` : ''}`,
      `MODIFICATION PROPOSÉE & JUSTIFICATION :\n${planLines}`,
      `SURVEILLANCE & COMMUNICATION : Suivi efficacité/tolérance planifié. (${aqppLine})`,
    ].join('\n\n');
  }
  return [
    `S — Subjectif :\n${motif}.${qaLines ? ` ${qaLines}.` : ''}${clar ? ` Précision pharmacien : ${clar}.` : ''}`,
    `O — Objectif :\n${contextParts.join(' · ')}.`,
    `A — Analyse :\nTableau compatible avec prise en charge pharmaceutique sécuritaire après vérification du DSQ (${aqppLine}).`,
    `P — Plan d’intervention :\n${planLines}`,
  ].join('\n\n');
}

function buildPatientSummaryFallback(scrubbed, extra) {
  const planText = extra.selectedPlan.length
    ? extra.selectedPlan.join(' ; ')
    : (extra.interventionNotes ? 'les mesures convenues avec votre pharmacien' : 'les mesures discutées avec votre pharmacien');
  return simplifyPatientLanguage([
    `Voici le résumé de votre rencontre en pharmacie au sujet de : ${scrubbed.motif || 'votre demande'}.`,
    `Ce qui a été décidé : ${planText}.`,
    'Ce que vous devez faire : suivez les indications remises et prenez vos médicaments comme convenu avec votre pharmacien.',
    'Quand nous rappeler : si les symptômes s’aggravent, ne s’améliorent pas après 48 à 72 h, ou en cas d’urgence composez le 811 ou le 911.',
  ].join('\n'));
}

function buildDkgExtraContext(scrubbed, extra) {
  return {
    conditionsText: [extra.conditionsText, ...(scrubbed.conditions || [])].filter(Boolean).join(', '),
    medsText: extra.medsText,
    evalNotes: extra.evalNotes,
    interventionNotes: extra.interventionNotes,
  };
}

/**
 * Generate structured editable Évaluation clinique text plus plain-language patientSummary using de-identified clinical data.
 */
export async function generateEvaluationDraft(input = {}, { env = null, userAi = null, fetchImpl = fetch } = {}) {
  const bannedTokens = extractBannedTokens(input);
  const scrubbed = scrubClinicalPayloadForAi(input);
  const topic = detectConsultationTopic(scrubbed.motif, scrubbed.category);
  const extra = sanitizeExtraContext(input, scrubbed, bannedTokens);
  const aqppMatches = matchAqppClaimabilityRules(scrubbed, topic);
  const aqppTop = aqppMatches[0] ?? null;
  const pl67DecisionGuidance = aqppTop
    ? {
        rule: aqppTop.rule,
        title: aqppTop.title,
        coverageRegime: aqppTop.coverageRegime || '',
        decisionTreeId: aqppTop.decisionTreeId || '',
        decisionSteps: (aqppTop.decisionSteps ?? []).slice(0, 4),
        exclusions: (aqppTop.exclusions ?? []).slice(0, 3),
        trees: buildCompactDecisionTreeGuidance([aqppTop.decisionTreeId || aqppTop.rule]),
      }
    : null;
  const fallbackText = buildFallbackEvaluationDraft(scrubbed, topic, aqppTop, extra);
  const inferredAct = inferActTypeFallback(scrubbed, topic, extra);
  const patientFallback = buildPatientSummaryFallback(scrubbed, extra);
  const dkgContext = await fetchClinicalKnowledgeContext({
    env,
    scrubbed,
    extra: buildDkgExtraContext(scrubbed, extra),
    task: 'evaluation',
    fetchImpl,
  });

  const baseSystemPrompt = 'Tu es pharmacien clinicien au Québec. Rédige (1) une ébauche concise, structurée et modifiable de la note clinique en français selon le gabarit demandé (par défaut `soap`, ou `plan-de-soins`, `dap`, `condition-mineure`, `ajustement`), ET (2) un résumé patient (`patientSummary`) simple, chaleureux et sans jargon latin/abréviations (ce qui a été décidé, quoi faire/prendre, quand reconsulter ou appeler le 811/911), ainsi que le meilleur `actType` parmi ["consultation","adaptation","prolongation","minor-ailment","otc-recommendation","referral","vaccination","other"]. Pour le gabarit SOAP, sépare OBLIGATOIREMENT les sections par des sauts de ligne avec les en-têtes exacts « S — Subjectif : », « O — Objectif : », « A — Analyse : » et « P — Plan d’intervention : »; n’écris jamais un paragraphe unique. Intègre proprement biométrie, signes vitaux, laboratoires (dont DFGe/IMC/FRS), médicaments et précisions du pharmacien. STRICT ZÉRO PII : n’invente ni n’inclus AUCUN nom, RAMQ, téléphone, DDN ou adresse (utilise [Patient] au besoin). Réponds en JSON STRICT uniquement : { "template": string, "text": string, "patientSummary": string, "actType": string }.';
  const systemPrompt = dkgContext?.promptBlock
    ? `${baseSystemPrompt} Lorsque \`dkgKnowledgeContext\` est fourni, appuie l’analyse clinique et le plan sur les protocoles DKG Pharmasoins pertinents sans inclure de PII.`
    : baseSystemPrompt;

  const effortRes = computeClinicalReasoningEffort({
    task: 'evaluation',
    scrubbed,
    extra,
    aqppCandidates: aqppMatches,
    userPreference: userAi?.reasoningMode,
  });
  const aiRes = await invokeClinicalAi({
    env,
    userAi,
    task: 'evaluation',
    reasoningEffort: effortRes.effort,
    reasoningReasons: effortRes.reasons,
    fetchImpl,
    maxTokens: 4000,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: JSON.stringify({
          template: extra.template,
          clinicalFacts: scrubbed,
          metrics: extra.metrics,
          selectedPlan: extra.selectedPlan,
          aqppRule: aqppTop ? { rule: aqppTop.rule, title: aqppTop.title } : null,
          ...(pl67DecisionGuidance ? { pl67DecisionGuidance } : {}),
          ...(dkgContext?.promptBlock ? { dkgKnowledgeContext: dkgContext.promptBlock } : {}),
        }),
      },
    ],
  });
  const aiReply = aiRes?.data ?? null;

  if (aiReply && typeof aiReply.text === 'string' && aiReply.text.trim()) {
    const resolvedTemplate = VALID_TEMPLATES.has(String(aiReply.template ?? '')) ? String(aiReply.template) : extra.template;
    const scrubbedText = cleanMultiline(scrubMultilineText(aiReply.text, 4000, bannedTokens), 4000);
    let formatted = formatStructuredClinicalNote(scrubbedText, resolvedTemplate);
    if (resolvedTemplate === 'soap' && countSoapSections(formatted) < 2) {
      formatted = formatStructuredClinicalNote(fallbackText, 'soap');
    }
    const actType = VALID_ACT_TYPES.has(String(aiReply.actType ?? '').trim()) ? String(aiReply.actType).trim() : inferredAct;
    const rawPatient = typeof aiReply.patientSummary === 'string' && aiReply.patientSummary.trim()
      ? simplifyPatientLanguage(scrubTextForAi(aiReply.patientSummary, 1600, bannedTokens))
      : patientFallback;
    return {
      ok: true,
      source: aiRes.source,
      model: aiRes.model,
      aiMeta: aiRes.aiMeta,
      privacyNotice: AI_PRIVACY_NOTICE,
      template: resolvedTemplate,
      actType,
      actLabel: ACT_LABELS[actType],
      text: formatted || fallbackText,
      patientSummary: rawPatient || patientFallback,
      ...(dkgContext?.knowledgeMeta ? { knowledgeMeta: dkgContext.knowledgeMeta } : {}),
    };
  }

  return {
    ok: true,
    source: 'protocol-local',
    model: 'protocol-qc-v1',
    aiMeta: localAiMeta(effortRes, aiRes?.aiMeta),
    privacyNotice: AI_PRIVACY_NOTICE,
    template: extra.template,
    actType: inferredAct,
    actLabel: ACT_LABELS[inferredAct],
    text: formatStructuredClinicalNote(cleanMultiline(scrubMultilineText(fallbackText, 4000, bannedTokens), 4000), extra.template),
    patientSummary: scrubTextForAi(patientFallback, 1600, bannedTokens) || patientFallback,
    ...(dkgContext?.knowledgeMeta ? { knowledgeMeta: dkgContext.knowledgeMeta } : {}),
  };
}

function inferActTypeFallback(scrubbed, topic, extra) {
  const blob = fold([scrubbed.motif, extra.evalNotes, extra.interventionNotes, scrubbed.pharmacistClarification].join(' '));
  if (scrubbed.category === 'vaccination' || topic === 'vaccination' || /\bvaccin/.test(blob)) return 'vaccination';
  if (/(urgenc|911|refer.*medecin|orientation medical|consulter un medecin)/.test(blob)) return 'referral';
  if (/(prolong|renouvel|depannage)/.test(blob)) return 'prolongation';
  if (/(ajust|dosage|posologie|substitu|cible|titre|deprescri)/.test(blob)) return 'adaptation';
  if (['pharyngitis', 'uti', 'eye', 'skin'].includes(topic) || /(prescription|antibio|strep|radt|condition mineure|pl 31)/.test(blob)) {
    return 'minor-ailment';
  }
  if (/(mvl|sans ordonnance|conseil.*mvl|otc|hydratation)/.test(blob)) return 'otc-recommendation';
  return 'consultation';
}

function simplifyPatientLanguage(text) {
  return cleanMultiline(text, 1600)
    .replace(/\bPRN\b/gi, 'au besoin')
    .replace(/\bBID\b/gi, 'deux fois par jour')
    .replace(/\bTID\b/gi, 'trois fois par jour')
    .replace(/\bQID\b/gi, 'quatre fois par jour')
    .replace(/\bQD\b/gi, 'une fois par jour')
    .replace(/\bPO\b/gi, 'par la bouche')
    .replace(/\bSC\b/gi, 'sous la peau')
    .replace(/\bIM\b/gi, 'dans le muscle')
    .replace(/\bHTA\b/gi, 'tension artérielle')
    .replace(/\bHbA1c\b/gi, 'sucre moyen')
    .replace(/\bDFGe\b/gi, 'fonction des reins')
    .replace(/\bIMC\b/gi, 'poids santé')
    .replace(/\bFRS\b/gi, 'risque cardiaque');
}

function buildFallbackFinalizedNote(scrubbed, topic, extra, aqppTop) {
  const baseNote = extra.finalNoteExisting
    || buildFallbackEvaluationDraft(scrubbed, topic, aqppTop, extra);
  const combined = extra.interventionNotes && !baseNote.includes(extra.interventionNotes)
    ? `${baseNote}\n- Intervention : ${extra.interventionNotes}`
    : baseNote;
  return formatStructuredClinicalNote(combined, extra.template);
}

/**
 * Infer intervention act type, polish the structured SOAP note, preserve optional
 * pharmacist notes, and draft a plain-language patient summary.
 */
export async function generateInterventionDraft(input = {}, { env = null, userAi = null, fetchImpl = fetch } = {}) {
  const bannedTokens = extractBannedTokens(input);
  const scrubbed = scrubClinicalPayloadForAi(input);
  const topic = detectConsultationTopic(scrubbed.motif, scrubbed.category);
  const extra = sanitizeExtraContext(input, scrubbed, bannedTokens);
  const inferredAct = inferActTypeFallback(scrubbed, topic, extra);
  const aqppMatches = matchAqppClaimabilityRules(scrubbed, topic);
  const aqppTop = aqppMatches[0] ?? null;
  const internalFallback = extra.interventionNotes
    || (extra.selectedPlan.length ? extra.selectedPlan.map((p) => `• ${p}`).join('\n') : `Acte réalisé pour : ${scrubbed.motif || 'motif clinique'}. Dossier et allergies vérifiés.`);
  const finalizedFallback = buildFallbackFinalizedNote(scrubbed, topic, extra, aqppTop);
  const patientFallback = buildPatientSummaryFallback(scrubbed, extra);
  const dkgContext = await fetchClinicalKnowledgeContext({
    env,
    scrubbed,
    extra: buildDkgExtraContext(scrubbed, extra),
    task: 'intervention',
    fetchImpl,
  });

  const baseSystemPrompt = 'Tu assistes un pharmacien du Québec à l’étape Intervention. À partir des notes cliniques dépersonnalisées et du brouillon SOAP, (1) finalise la note clinique (`finalizedNote`) selon le gabarit demandé (par défaut SOAP avec les sections « S — Subjectif : », « O — Objectif : », « A — Analyse : » et « P — Plan d’intervention : »), et (2) rédige un résumé patient (`patientSummary`) simple, chaleureux et sans jargon latin/ERP : ce qui a été décidé, ce qu’il doit prendre ou ajuster, et les signes d’alerte. Déduis aussi le meilleur `actType` parmi ["consultation","adaptation","prolongation","minor-ailment","otc-recommendation","referral","vaccination","other"]. SANS aucune PII. Réponds en JSON STRICT : { "actType": string, "finalizedNote": string, "internalNotes": string, "patientSummary": string }.';
  const systemPrompt = dkgContext?.promptBlock
    ? `${baseSystemPrompt} Lorsque \`dkgKnowledgeContext\` est fourni, appuie la note finalisée et les consignes patient sur les protocoles DKG Pharmasoins pertinents sans inclure de PII.`
    : baseSystemPrompt;

  const effortRes = computeClinicalReasoningEffort({
    task: 'intervention',
    scrubbed,
    extra,
    aqppCandidates: aqppMatches,
    userPreference: userAi?.reasoningMode,
  });
  const aiRes = await invokeClinicalAi({
    env,
    userAi,
    task: 'intervention',
    reasoningEffort: effortRes.effort,
    reasoningReasons: effortRes.reasons,
    fetchImpl,
    maxTokens: 4000,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: JSON.stringify({
          clinicalFacts: scrubbed,
          evaluationSummary: extra.evalNotes.slice(0, 1200),
          existingNote: extra.finalNoteExisting.slice(0, 1600),
          optionalPharmacistNotes: extra.interventionNotes,
          selectedPlan: extra.selectedPlan,
          ...(dkgContext?.promptBlock ? { dkgKnowledgeContext: dkgContext.promptBlock } : {}),
        }),
      },
    ],
  });
  const aiReply = aiRes?.data ?? null;

  const hasAiReply = Boolean(aiReply) && ['patientSummary', 'finalizedNote', 'internalNotes']
    .some((key) => typeof aiReply[key] === 'string' && aiReply[key].trim());
  if (hasAiReply) {
    const actType = VALID_ACT_TYPES.has(String(aiReply.actType ?? '').trim()) ? String(aiReply.actType).trim() : inferredAct;
    let finalizedNote = formatStructuredClinicalNote(
      scrubMultilineText(aiReply.finalizedNote || finalizedFallback, 4000, bannedTokens),
      extra.template,
    );
    if (extra.template === 'soap' && countSoapSections(finalizedNote) < 2) {
      finalizedNote = formatStructuredClinicalNote(finalizedFallback, 'soap');
    }
    return {
      ok: true,
      source: aiRes.source,
      model: aiRes.model,
      aiMeta: aiRes.aiMeta,
      privacyNotice: AI_PRIVACY_NOTICE,
      actType,
      actLabel: ACT_LABELS[actType],
      finalizedNote: finalizedNote || finalizedFallback,
      internalNotes: cleanMultiline(scrubTextForAi(aiReply.internalNotes || internalFallback, 2500, bannedTokens), 2500) || internalFallback,
      patientSummary: simplifyPatientLanguage(scrubTextForAi(aiReply.patientSummary || patientFallback, 1600, bannedTokens)) || patientFallback,
      ...(dkgContext?.knowledgeMeta ? { knowledgeMeta: dkgContext.knowledgeMeta } : {}),
    };
  }

  return {
    ok: true,
    source: 'protocol-local',
    model: 'protocol-qc-v1',
    aiMeta: localAiMeta(effortRes, aiRes?.aiMeta),
    privacyNotice: AI_PRIVACY_NOTICE,
    actType: inferredAct,
    actLabel: ACT_LABELS[inferredAct],
    finalizedNote: finalizedFallback,
    internalNotes: cleanMultiline(scrubTextForAi(internalFallback, 2500, bannedTokens), 2500),
    patientSummary: simplifyPatientLanguage(scrubTextForAi(patientFallback, 1600, bannedTokens)),
    ...(dkgContext?.knowledgeMeta ? { knowledgeMeta: dkgContext.knowledgeMeta } : {}),
  };
}

/**
 * Generate a complete, ready-to-copy-paste ERP documentation note with neutral [Patient] header.
 */
export async function generateDocumentationDraft(input = {}, { env = null, userAi = null, fetchImpl = fetch } = {}) {
  const bannedTokens = extractBannedTokens(input);
  const scrubbed = scrubClinicalPayloadForAi(input);
  const topic = detectConsultationTopic(scrubbed.motif, scrubbed.category);
  const extra = sanitizeExtraContext(input, scrubbed, bannedTokens);
  const aqppTop = matchAqppClaimabilityRules(scrubbed, topic)[0] ?? null;
  const dkgContext = await fetchClinicalKnowledgeContext({ env, scrubbed, extra, task: 'documentation', fetchImpl });

  const headerBits = ['[Patient]'];
  if (scrubbed.ageYears !== null) headerBits.push(`${scrubbed.ageYears} ans`);
  if (scrubbed.sex) headerBits.push(scrubbed.sex === 'female' ? 'F' : scrubbed.sex === 'male' ? 'H' : scrubbed.sex);
  const actLabel = ACT_LABELS[extra.interventionActType] || ACT_LABELS[inferActTypeFallback(scrubbed, topic, extra)];
  const evalBlock = extra.evalNotes || 'Évaluation clinique complétée avec validation DSQ et allergies.';
  const intBlock = extra.interventionNotes || 'Intervention complétée et consignes remises au patient.';
  const aqppLine = aqppTop
    ? `${aqppTop.rule} — ${aqppTop.title} (${aqppTop.defaultStatus === 'non-claimable' ? 'Non admissible à la facturation (service assuré à 0 $ si applicable)' : 'Critères à valider au comptoir'})`
    : 'À valider au comptoir';
  const pl67DecisionGuidance = aqppTop
    ? {
        rule: aqppTop.rule,
        title: aqppTop.title,
        defaultStatus: aqppTop.defaultStatus,
        coverageRegime: aqppTop.coverageRegime || '',
        decisionTreeId: aqppTop.decisionTreeId || '',
        decisionSteps: (aqppTop.decisionSteps ?? []).slice(0, 4),
        exclusions: (aqppTop.exclusions ?? []).slice(0, 3),
      }
    : null;
  const followUpLine = extra.followUpsCount > 0
    ? `${extra.followUpsCount} suivi(s) planifié(s) au dossier.`
    : 'Réévaluation au besoin si aggravation ou persistance (48-72 h).';

  const fallbackNote = [
    `NOTE CLINIQUE PHARMACIE — ${headerBits.join(' · ')}`,
    `MOTIF : ${scrubbed.motif || 'Consultation'}`,
    `PROFIL / SÉCURITÉ : ${summarizeClinicalLines(scrubbed, extra).join(' · ')}`,
    `ÉVALUATION :\n${evalBlock}`,
    `INTERVENTION (${actLabel}) :\n${intBlock}`,
    `RÉCLAMABILITÉ PL 67 / RAMQ : ${aqppLine}. ${AQPP_DISCLAIMER}`,
    `SUIVI : ${followUpLine}`,
  ].join('\n\n');

  const baseDocPrompt = 'Tu génères une note clinique finale prête à copier-coller dans le logiciel de pharmacie (ERP québécois). Utilise STRICTEMENT `[Patient]` en en-tête sans JAMAIS inclure de nom, RAMQ, DDN, téléphone, courriel ou adresse. Structure claire : MOTIF, PROFIL/SÉCURITÉ, ÉVALUATION, INTERVENTION, RÉCLAMABILITÉ PL 67 / RAMQ À VALIDER, SUIVI. Réponds en JSON STRICT : { "finalNote": string }.';
  const systemPrompt = dkgContext?.promptBlock
    ? `${baseDocPrompt} Lorsque \`dkgKnowledgeContext\` est fourni, appuie la documentation requise et les critères de suivi ou de réclamabilité PL 67 sur les protocoles et arbres fournis.`
    : baseDocPrompt;

  const aiRes = await invokeClinicalAi({
    env,
    userAi,
    task: 'documentation',
    reasoningEffort: 'low',
    fetchImpl,
    maxTokens: 4500,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: JSON.stringify({
          clinicalFacts: scrubbed,
          metrics: extra.metrics,
          evaluation: evalBlock,
          intervention: { actLabel, notes: intBlock, patientSummary: extra.interventionPatientSummary },
          aqppTop: aqppTop ? { rule: aqppTop.rule, title: aqppTop.title, defaultStatus: aqppTop.defaultStatus } : null,
          ...(pl67DecisionGuidance ? { pl67DecisionGuidance } : {}),
          ...(dkgContext?.promptBlock ? { dkgKnowledgeContext: dkgContext.promptBlock } : {}),
          followUpsCount: extra.followUpsCount,
        }),
      },
    ],
  });
  const aiReply = aiRes?.data ?? null;

  if (aiReply && typeof aiReply.finalNote === 'string' && aiReply.finalNote.trim()) {
    return {
      ok: true,
      source: aiRes.source,
      model: aiRes.model,
      aiMeta: aiRes.aiMeta,
      privacyNotice: AI_PRIVACY_NOTICE,
      ...(dkgContext?.knowledgeMeta ? { knowledgeMeta: dkgContext.knowledgeMeta } : {}),
      finalNote: cleanMultiline(scrubTextForAi(aiReply.finalNote, 6000, bannedTokens), 6000) || fallbackNote,
    };
  }

  return {
    ok: true,
    source: 'protocol-local',
    model: 'protocol-qc-v1',
    aiMeta: localAiMeta(null, aiRes?.aiMeta),
    privacyNotice: AI_PRIVACY_NOTICE,
    ...(dkgContext?.knowledgeMeta ? { knowledgeMeta: dkgContext.knowledgeMeta } : {}),
    finalNote: cleanMultiline(scrubTextForAi(fallbackNote, 6000, bannedTokens), 6000),
  };
}

const FOLLOWUP_NEGATION_RE = /\b(?:aucun(?:e)?\s+suivi|pas\s+de\s+suivi|sans\s+suivi|aucun(?:e)?\s+controle|no\s+follow[\s-]?up|none\s+needed|not?\s+needed)\b/i;

function followUpTokenNumber(token) {
  const value = String(token ?? '').trim();
  if (/^un[e]?$/i.test(value)) return 1;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function followUpHasCadence(text) {
  const f = fold(text);
  return /\b(?:demain|jour|jours|semaine|semaines|mois|mensuel|mensuelle|chaque|tous\s+les|toutes\s+les|aux|dans|tomorrow|day|days|week|weeks|month|months|every|in)\b/.test(f)
    || /\b\d+\s*(?:j|sem|mois|w|d)\b/.test(f);
}

function followUpHasAct(text) {
  return /\b(?:suivi|prise\s+de\s+sang|labo|vaccin|tension|ta|creatinin|dfge|inr|rin|hba1c|tsh|bilan|blood|test|monitor|pressure|controle)\b/.test(fold(text));
}

/**
 * Split a free-text follow-up request into distinct cadence clauses. Hard separators
 * (`;`, newline) always split; comma / `et` / `and` split only when both sides carry
 * their own follow-up cadence, so "prise de sang et bilan dans 8 semaines" stays one item.
 */
function splitFollowUpClauses(text) {
  const clauses = [];
  for (const segment of String(text ?? '').split(/[;\n]+/)) {
    const parts = segment.split(/,|\bet\b|\band\b/i).map((p) => cleanLine(p, 300)).filter(Boolean);
    let current = '';
    for (const part of parts) {
      if (!current) {
        current = part;
      } else if (followUpHasCadence(part) && followUpHasCadence(current)) {
        clauses.push(current);
        current = part;
      } else {
        current = `${current} ${part}`;
      }
    }
    if (current) clauses.push(current);
  }
  return clauses.filter(Boolean);
}

function followUpPlannedCount(text) {
  const f = fold(text);
  const patterns = [
    /\bpour\s+(\d{1,2})\s*(?:reprises?|fois|times)\b/,
    /\b(\d{1,2})\s*(?:reprises?|fois|times)\b/,
    /\bx\s*(\d{1,2})\b/,
  ];
  for (const re of patterns) {
    const m = re.exec(f);
    if (!m) continue;
    const n = Number(m[1]);
    if (Number.isFinite(n)) return Math.max(1, Math.min(12, Math.round(n)));
  }
  return 1;
}

function followUpActTypeFor(text) {
  const f = fold(text);
  if (/(?:prise\s+de\s+sang|labo|creatinin|dfge|inr|\brin\b|hba1c|tsh|bilan)/.test(f)) return 'labo';
  if (/vaccin/.test(f)) return 'vaccination';
  return 'suivi-clinique';
}

function formatFollowUpDelay(days) {
  if (days === 1) return 'demain';
  if (days % 30 === 0) return `dans ${days / 30} mois`;
  if (days % 7 === 0) return `dans ${days / 7} semaines`;
  return `dans ${days} jours`;
}

function parseFollowUpCadenceDays(clause) {
  const f = fold(clause);

  if (/\b(?:demain|tomorrow)\b/.test(f)) return 1;

  let m = /\b(?:aux|chaque|tous\s+les|toutes\s+les|every)\s*(?:(\d{1,2})\s*)?semaines?\b/.exec(f);
  if (m) {
    const weeks = m[1] ? Number(m[1]) : 1;
    if (Number.isFinite(weeks) && weeks > 0) return weeks * 7;
  }

  m = /\b(?:dans\s+)?(\d{1,2}|une?)\s*semaines?\b/.exec(f);
  if (m) {
    const weeks = followUpTokenNumber(m[1]);
    if (weeks !== null && weeks > 0) return weeks * 7;
  }
  if (/\b(?:chaque\s+semaine|toutes?\s+les\s+semaines?|every\s+week|weekly)\b/.test(f)) return 7;

  m = /\b(?:aux|chaque|tous\s+les|toutes\s+les|every)\s*(?:(\d{1,2})\s*)?mois\b/.exec(f);
  if (m) {
    const months = m[1] ? Number(m[1]) : 1;
    if (Number.isFinite(months) && months > 0) return months * 30;
  }

  m = /\b(?:dans\s+)?(\d{1,2}|une?)\s*mois\b/.exec(f);
  if (m) {
    const months = followUpTokenNumber(m[1]);
    if (months !== null && months > 0) return months * 30;
  }
  if (/\b(?:mensuel(?:le)?|monthly|every\s+month|chaque\s+mois)\b/.test(f)) return 30;

  m = /\b(?:dans\s+)?(\d{1,3}|un|une)\s*(?:jours?|j)\b/.exec(f);
  if (m) {
    const days = followUpTokenNumber(m[1]);
    if (days !== null && days > 0) return days;
  }

  return null;
}

/**
 * Deterministic French/English follow-up request parser (offline, zero API key).
 * Returns both backward-compatible top-level fields (from items[0]) and the full
 * `items` array used by the UI and tests.
 */
export function parseNaturalFollowUpText(text, scrubbed = {}) {
  const isEn = scrubbed?.locale === 'en';
  const source = cleanLine(text, 600);
  if (!source) {
    return {
      ok: true,
      recommended: false,
      actType: 'suivi-clinique',
      firstDueInDays: 0,
      intervalDays: 0,
      plannedCount: 0,
      note: isEn ? 'No follow-up planned.' : 'Aucun suivi planifié.',
      rationale: isEn ? 'No follow-up request was provided.' : 'Aucune demande de suivi fournie.',
      items: [],
      negated: false,
    };
  }

  if (FOLLOWUP_NEGATION_RE.test(fold(source))) {
    return {
      ok: true,
      recommended: false,
      actType: 'suivi-clinique',
      firstDueInDays: 0,
      intervalDays: 0,
      plannedCount: 0,
      note: isEn ? 'No follow-up planned.' : 'Aucun suivi planifié.',
      rationale: isEn
        ? 'The pharmacist indicated that no follow-up is required.'
        : 'Le pharmacien a indiqué qu’aucun suivi n’est requis.',
      items: [],
      negated: true,
    };
  }

  const items = [];
  for (const clause of splitFollowUpClauses(source)) {
    if (items.length >= 4) break;
    const days = parseFollowUpCadenceDays(clause);
    if (!days) continue;
    const actType = followUpActTypeFor(clause);
    const plannedCount = followUpPlannedCount(clause);
    const delay = formatFollowUpDelay(days);
    const repeats = plannedCount > 1
      ? (isEn ? ` — ${plannedCount} occurrences, every ${days} days` : ` — ${plannedCount} reprises, intervalle ${days} jours`)
      : '';
    const label = actType === 'labo'
      ? (isEn ? 'Blood test / laboratory' : 'Prise de sang / laboratoire')
      : actType === 'vaccination'
        ? (isEn ? 'Vaccination follow-up' : 'Suivi vaccinal')
        : (isEn ? 'Clinical follow-up' : 'Suivi clinique');
    const note = actType === 'labo'
      ? (isEn ? `Blood test / laboratory ${delay}${repeats}.` : `Prise de sang / laboratoire ${delay}${repeats}.`)
      : actType === 'vaccination'
        ? (isEn ? `Vaccination follow-up ${delay}${repeats}.` : `Suivi vaccinal ${delay}${repeats}.`)
        : (isEn ? `Clinical follow-up ${delay}${repeats}.` : `Suivi clinique ${delay}${repeats}.`);
    items.push({
      label: cleanLine(label, 120),
      note: cleanLine(note, 300),
      actType,
      firstDueInDays: days,
      intervalDays: days,
      plannedCount,
    });
  }

  const first = items[0] ?? null;
  const note = items.length
    ? cleanLine(items.map((item) => item.note).join(' ; '), 300)
    : (isEn
        ? 'No precise follow-up cadence detected.'
        : 'Aucune cadence de suivi précise détectée.');
  const rationale = items.length
    ? cleanLine(isEn
        ? `Follow-up planned from the pharmacist request (${items.length} item${items.length > 1 ? 's' : ''}).`
        : `Suivi planifié selon la demande du pharmacien (${items.length} élément${items.length > 1 ? 's' : ''}).`, 240)
    : cleanLine(isEn
        ? 'The request did not contain a recognisable follow-up delay or interval.'
        : 'La demande ne contient aucun délai ou intervalle de suivi reconnaissable.', 240);

  return {
    ok: true,
    recommended: items.length > 0,
    actType: first?.actType ?? 'suivi-clinique',
    firstDueInDays: first?.firstDueInDays ?? 0,
    intervalDays: first?.intervalDays ?? 0,
    plannedCount: first?.plannedCount ?? 0,
    note,
    rationale,
    items,
    negated: false,
  };
}

function buildFallbackFollowUp(scrubbed, topic, extra) {
  const labsBlob = fold(scrubbed.labs.map((l) => `${l.name} ${l.value} ${l.unit}`).join(' '));
  const vitalsBlob = fold(scrubbed.vitals.map((v) => [v.kind, v.sbp, v.dbp, v.pulse, v.glucose].filter(Boolean).join(' ')).join(' '));
  const blob = fold([scrubbed.motif, extra.evalNotes, extra.interventionNotes, extra.finalNoteExisting, ...extra.notes].join(' '));
  const combined = `${blob} ${labsBlob} ${vitalsBlob}`;
  if (scrubbed.category === 'vaccination' || topic === 'vaccination' || /\bvaccin/.test(combined)) {
    return {
      recommended: true,
      actType: 'vaccination',
      firstDueInDays: 28,
      intervalDays: 28,
      plannedCount: 1,
      note: 'Vérifier tolérance post-vaccinale ou rappel de dose selon le PIQ.',
      rationale: 'Suivi standard post-immunisation / calendrier vaccinal PIQ.',
    };
  }
  if (/(labo|creatinin|dfge|egfr|clairance|clcr|ionogramme|potassium|sodium|electrolyte|hba1c|inr|bilan)/.test(combined)) {
    return {
      recommended: true,
      actType: 'labo',
      firstDueInDays: 14,
      intervalDays: 14,
      plannedCount: 1,
      note: 'Contrôler les résultats de laboratoire demandés au DSQ et ajuster si requis.',
      rationale: 'Validation de sécurité biologique (rein/électrolytes ou cible) recommandée à 14 jours.',
    };
  }
  if (/(hta|tension|diabet|chronique|ajust|asthme|mpoc|anticoag|deprescri|dyslipid|hypothyroid|migraine)/.test(combined)) {
    return {
      recommended: true,
      actType: 'suivi-clinique',
      firstDueInDays: 14,
      intervalDays: 14,
      plannedCount: 2,
      note: 'Vérifier tolérance, adhésion et atteinte des cibles après prise en charge / ajustement.',
      rationale: 'Suivi structuré recommandé aux 2 semaines pour maladie chronique ou ajustement.',
    };
  }
  if (['pharyngitis', 'uti', 'skin', 'eye', 'respiratory'].includes(topic) || /(antibio|infection|strep|fievre)/.test(combined)) {
    return {
      recommended: true,
      actType: 'suivi-clinique',
      firstDueInDays: 3,
      intervalDays: 7,
      plannedCount: 1,
      note: 'Vérifier régression des symptômes à 48-72 h et absence de signe d’aggravation.',
      rationale: 'Réévaluation recommandée à 72 heures pour condition aiguë ou infection mineure.',
    };
  }
  return {
    recommended: false,
    actType: 'suivi-clinique',
    firstDueInDays: 7,
    intervalDays: 7,
    plannedCount: 1,
    note: 'Contrôle PRN si les symptômes persistent au-delà de 7 jours.',
    rationale: 'Situation stable ou bénigne ne requérant qu’un suivi conditionnel au besoin.',
  };
}

function normalizeFollowUpItems(rawItems, bannedTokens = []) {
  if (!Array.isArray(rawItems)) return [];
  const out = [];
  for (const raw of rawItems.slice(0, 4)) {
    if (!isObj(raw)) continue;
    const actType = FOLLOWUP_TYPES.has(String(raw.actType ?? '').trim())
      ? String(raw.actType).trim()
      : 'suivi-clinique';
    const label = scrubTextForAi(raw.label ?? '', 120, bannedTokens);
    const note = scrubTextForAi(raw.note ?? '', 300, bannedTokens);
    if (!label && !note) continue;
    out.push({
      label: label || note,
      note: note || label,
      actType,
      firstDueInDays: clampInt(raw.firstDueInDays, 7, 1, 365),
      intervalDays: clampInt(raw.intervalDays, 7, 1, 365),
      plannedCount: clampInt(raw.plannedCount, 1, 1, 12),
    });
  }
  return out;
}

function fallbackFollowUpItem(result) {
  if (!result?.recommended) return [];
  return [{
    label: result.actType === 'labo'
      ? 'Prise de sang / laboratoire'
      : result.actType === 'vaccination'
        ? 'Suivi vaccinal'
        : 'Suivi clinique',
    note: result.note,
    actType: result.actType,
    firstDueInDays: result.firstDueInDays,
    intervalDays: result.intervalDays,
    plannedCount: result.plannedCount,
  }];
}

/**
 * Suggest follow-up timing, frequency, type and note (no PII).
 * A `naturalRequest` (free-text pharmacist instruction) is parsed deterministically
 * offline, and the same instruction is forwarded to the LLM which may return `items`.
 */
export async function generateFollowUpSuggestion(input = {}, { env = null, userAi = null, fetchImpl = fetch } = {}) {
  const bannedTokens = extractBannedTokens(input);
  const scrubbed = scrubClinicalPayloadForAi(input);
  const topic = detectConsultationTopic(scrubbed.motif, scrubbed.category);
  const extra = sanitizeExtraContext(input, scrubbed, bannedTokens);
  const rawNaturalRequest = cleanLine(
    input?.naturalRequest ?? input?.followUpRequest ?? input?.clinical?.naturalRequest ?? '',
    600,
  );
  const naturalRequest = rawNaturalRequest ? scrubTextForAi(rawNaturalRequest, 600, bannedTokens) : '';
  const parsedNatural = naturalRequest ? parseNaturalFollowUpText(naturalRequest, scrubbed) : null;
  const naturalHandled = Boolean(parsedNatural && (parsedNatural.negated || parsedNatural.items.length));
  if (parsedNatural?.negated === true) {
    return {
      ok: true,
      source: 'protocol-local',
      model: 'protocol-qc-v1',
      aiMeta: localAiMeta(null),
      privacyNotice: AI_PRIVACY_NOTICE,
      ...scrubAllStrings(parsedNatural, bannedTokens),
    };
  }
  const fallback = naturalHandled ? parsedNatural : buildFallbackFollowUp(scrubbed, topic, extra);
  const dkgContext = await fetchClinicalKnowledgeContext({ env, scrubbed, extra, task: 'followup', fetchImpl });

  let systemPrompt = 'Tu assistes un pharmacien du Québec pour planifier le suivi clinique. À partir de la note SOAP finalisée, de l’intervention, des laboratoires et des signes vitaux dépersonnalisés, déduis le type d’acte de suivi, le délai et la fréquence. Réponds en JSON STRICT : { "recommended": boolean, "actType": "suivi-clinique"|"vaccination"|"labo"|"autre", "firstDueInDays": number (1..180), "intervalDays": number (1..180), "plannedCount": number (1..6), "note": string (max 300 car.), "rationale": string (max 240 car.), "items": [{ "label": string, "note": string, "actType": "suivi-clinique"|"vaccination"|"labo"|"autre", "firstDueInDays": number (1..180), "intervalDays": number (1..180), "plannedCount": number (1..6) }] }.';
  if (naturalRequest) {
    systemPrompt += ' Respecte la demande naturelle du pharmacien (`naturalRequest`) : chaque cadence distincte devient un élément de `items` (max 4), sans fusionner deux suivis différents. Une négation explicite (aucun suivi / pas de suivi / no follow-up) doit donner recommended: false et items: [].';
  }
  if (dkgContext?.promptBlock) {
    systemPrompt += ' Lorsque `dkgKnowledgeContext` est présent, appuie les délais et critères de suivi sur `followUpPlan` et les drapeaux rouges des protocoles fournis.';
  }

  const aiRes = await invokeClinicalAi({
    env,
    userAi,
    task: 'followup',
    reasoningEffort: 'low',
    fetchImpl,
    maxTokens: 3500,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: JSON.stringify({
          clinicalFacts: scrubbed,
          finalizedNote: (extra.finalNoteExisting || extra.evalNotes).slice(0, 1200),
          evaluation: extra.evalNotes.slice(0, 800),
          intervention: extra.interventionNotes.slice(0, 800),
          labs: scrubbed.labs,
          vitals: scrubbed.vitals,
          ...(naturalRequest ? { naturalRequest } : {}),
          ...(dkgContext?.promptBlock ? { dkgKnowledgeContext: dkgContext.promptBlock } : {}),
        }),
      },
    ],
  });
  const aiReply = aiRes?.data ?? null;

  const aiItems = normalizeFollowUpItems(aiReply?.items, bannedTokens);
  const aiHasSingleReply = !naturalHandled && typeof aiReply?.note === 'string' && aiReply.note.trim();
  if (aiReply && (aiItems.length || aiHasSingleReply)) {
    const first = aiItems[0] ?? null;
    const actType = first?.actType ?? (FOLLOWUP_TYPES.has(String(aiReply.actType ?? '').trim())
      ? String(aiReply.actType).trim()
      : fallback.actType);
    const recommended = typeof aiReply.recommended === 'boolean'
      ? aiReply.recommended
      : (aiItems.length ? true : fallback.recommended);
    const note = scrubTextForAi(aiReply.note, 350, bannedTokens)
      || (aiItems.length ? cleanLine(aiItems.map((item) => item.note).join(' ; '), 300) : '')
      || fallback.note;
    return {
      ok: true,
      source: aiRes.source,
      model: aiRes.model,
      aiMeta: aiRes.aiMeta,
      privacyNotice: AI_PRIVACY_NOTICE,
      ...(dkgContext?.knowledgeMeta ? { knowledgeMeta: dkgContext.knowledgeMeta } : {}),
      recommended,
      actType,
      firstDueInDays: first?.firstDueInDays ?? clampInt(aiReply.firstDueInDays, fallback.firstDueInDays, 1, 365),
      intervalDays: first?.intervalDays ?? clampInt(aiReply.intervalDays, fallback.intervalDays, 1, 365),
      plannedCount: first?.plannedCount ?? clampInt(aiReply.plannedCount, fallback.plannedCount, 1, 12),
      note,
      rationale: scrubTextForAi(aiReply.rationale || fallback.rationale, 260, bannedTokens) || fallback.rationale,
      items: aiItems.length ? aiItems : (recommended ? fallbackFollowUpItem({ ...fallback, recommended, note, actType }) : []),
    };
  }

  if (naturalHandled) {
    return {
      ok: true,
      source: 'protocol-local',
      model: 'protocol-qc-v1',
      aiMeta: localAiMeta(null, aiRes?.aiMeta),
      privacyNotice: AI_PRIVACY_NOTICE,
      ...(dkgContext?.knowledgeMeta ? { knowledgeMeta: dkgContext.knowledgeMeta } : {}),
      ...scrubAllStrings(parsedNatural, bannedTokens),
    };
  }

  const local = scrubAllStrings(fallback, bannedTokens);
  return {
    ok: true,
    source: 'protocol-local',
    model: 'protocol-qc-v1',
    aiMeta: localAiMeta(null, aiRes?.aiMeta),
    privacyNotice: AI_PRIVACY_NOTICE,
    ...(dkgContext?.knowledgeMeta ? { knowledgeMeta: dkgContext.knowledgeMeta } : {}),
    ...local,
    items: fallbackFollowUpItem(local),
  };
}

const TRANSLATION_TEXT_KEYS = ['allergies', 'intolerances', 'onset', 'location', 'quality', 'associated', 'tried', 'other', 'product'];
const NEGATIVE_ONLY_RE = /^(?:non|no|none|nil|n\/a|na|aucun[e]?|rien(?:\s+à\s+signaler)?|sans objet|unknown|inconnu[e]?|non connu[e]?|à valider|a valider|à vérifier|a verifier|sin datos|ninguno|ninguna|nessun[oa]?|όχι|κανένα|κανενα|không|khong|无|無|没有|沒有|não|nao|keine|non renseigné[e]?|non renseigne|aucune? allergie[s]?|aucune? intolérance[s]?|pas d'?allergie[s]?|no allerg(?:y|ies)|no known allergies|nkda|sin alergias|nessuna allergia|无过敏|無過敏|—|-|\.+)[\s.,;:!?…-]*$/i;

function isNegativeOnlyText(value) {
  const text = cleanLine(value, 220);
  if (!text) return true;
  return NEGATIVE_ONLY_RE.test(text);
}

function sanitizeTranslationDynamicQa(list, bannedTokens = []) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list.slice(0, 40)) {
    if (!isObj(item)) continue;
    const question = scrubTextForAi(item.question ?? item.label ?? '', 300, bannedTokens);
    const rawAnswer = Array.isArray(item.answer) ? item.answer.join(', ') : String(item.answer ?? '');
    const answer = scrubTextForAi(rawAnswer, 600, bannedTokens);
    if (!question && !answer) continue;
    const rawId = cleanLine(item.id ?? '', 64);
    const safeId = /^[a-z0-9_.-]{1,64}$/i.test(rawId)
      && !/^[A-Z]{4}[\s-]?\d{4}[\s-]?\d{4}$/i.test(rawId)
      && scrubTextForAi(rawId, 64, bannedTokens) === rawId
      ? rawId
      : `q${out.length + 1}`;
    out.push({
      id: safeId,
      group: cleanLine(item.group ?? 'clinical', 32) || 'clinical',
      question,
      answer: answer || '—',
      isRedFlag: Boolean(item.isRedFlag),
    });
  }
  return out;
}

function sanitizeTranslationTexts(input, bannedTokens = []) {
  const src = isObj(input) ? input : {};
  const out = {};
  for (const key of TRANSLATION_TEXT_KEYS) {
    out[key] = scrubTextForAi(
      src[key] ?? '',
      key === 'allergies' || key === 'intolerances' ? 400 : 800,
      bannedTokens,
    );
  }
  return out;
}

function localProtocolTranslate(item, targetLocale) {
  try {
    const result = translateProtocolQaItem(item, targetLocale);
    if (!isObj(result)) return null;
    return {
      question: typeof result.question === 'string' ? cleanLine(result.question, 300) : '',
      answer: typeof result.answer === 'string' ? cleanLine(result.answer, 600) : '',
      matchedQuestion: Boolean(result.matchedQuestion),
      matchedAnswer: Boolean(result.matchedAnswer),
    };
  } catch {
    return null;
  }
}

/**
 * Translate a pharmacy clinical summary into English or French without ever sending PII.
 * Prefers exact local protocol translations and only calls OpenCode Go for genuine free text.
 */
export async function translateClinicalSummary(input = {}, { env = null, userAi = null, fetchImpl = fetch } = {}) {
  const src = isObj(input) ? input : {};
  const bannedTokens = extractBannedTokens(src);
  const rawLocale = String(src.sourceLocale ?? src.locale ?? 'fr').trim();
  const sourceLocale = SUPPORTED_LOCALES.includes(rawLocale) ? rawLocale : 'fr';
  const targetLocale = src.targetLocale === 'en' ? 'en' : 'fr';

  const motif = scrubTextForAi(src.motif ?? '', 1000, bannedTokens);
  const dynamicQa = sanitizeTranslationDynamicQa(src.dynamicQa, bannedTokens);
  const clinicalTexts = sanitizeTranslationTexts(src.clinicalTexts, bannedTokens);

  const base = {
    ok: true,
    translated: false,
    source: 'noop',
    model: null,
    sourceLocale,
    targetLocale,
    privacyNotice: AI_PRIVACY_NOTICE,
    motif,
    dynamicQa,
    clinicalTexts,
  };

  const hasAnyText = Boolean(motif)
    || dynamicQa.some((q) => Boolean(q.question) || (q.answer && q.answer !== '—'))
    || TRANSLATION_TEXT_KEYS.some((key) => Boolean(clinicalTexts[key]));

  if (sourceLocale === targetLocale || !hasAnyText) return base;

  const qaResults = dynamicQa.map((item) => {
    const local = localProtocolTranslate(item, targetLocale);
    const questionMatched = !item.question || Boolean(local?.matchedQuestion);
    const answerNeedsTranslation = Boolean(item.answer && item.answer !== '—');
    const answerMatched = !answerNeedsTranslation || Boolean(local?.matchedAnswer);
    return {
      item,
      local,
      questionMatched,
      answerMatched,
      translatedQuestion: questionMatched && local?.question ? local.question : item.question,
      translatedAnswer: answerMatched && local?.answer ? local.answer : item.answer,
    };
  });

  const motifLocal = motif ? localProtocolTranslate({ id: 'motif', question: motif, answer: '' }, targetLocale) : null;
  const motifMatched = !motif || Boolean(motifLocal?.matchedQuestion);
  const translatedMotif = motifMatched && motifLocal?.question ? motifLocal.question : motif;

  const allQaMatched = qaResults.every((r) => r.questionMatched && r.answerMatched);
  const textsAllLocal = TRANSLATION_TEXT_KEYS.every((key) => !clinicalTexts[key] || isNegativeOnlyText(clinicalTexts[key]));
  const anyProtocolMatched = Boolean((motif && motifMatched) || qaResults.some((r) => r.questionMatched || r.answerMatched));

  const localQa = qaResults.map((r) => ({
    ...r.item,
    question: scrubTextForAi(r.translatedQuestion, 300, bannedTokens),
    answer: scrubTextForAi(r.translatedAnswer, 600, bannedTokens) || r.translatedAnswer,
  }));

  if (motifMatched && allQaMatched && textsAllLocal) {
    return {
      ...base,
      translated: true,
      source: 'protocol-local',
      aiMeta: localAiMeta(null),
      motif: scrubTextForAi(translatedMotif, 1000, bannedTokens),
      dynamicQa: localQa,
    };
  }

  const fallback = {
    ...base,
    translated: anyProtocolMatched,
    source: anyProtocolMatched ? 'protocol-local' : 'noop',
    aiMeta: localAiMeta(null),
    motif: scrubTextForAi(translatedMotif, 1000, bannedTokens),
    dynamicQa: localQa,
  };

  const remainingQa = qaResults
    .map((r, index) => ({ r, index }))
    .filter(({ r }) => !(r.questionMatched && r.answerMatched))
    .map(({ r, index }) => ({ index, id: r.item.id, question: r.item.question, answer: r.item.answer }));
  const remainingTexts = {};
  for (const key of TRANSLATION_TEXT_KEYS) {
    if (clinicalTexts[key] && !isNegativeOnlyText(clinicalTexts[key])) remainingTexts[key] = clinicalTexts[key];
  }
  const remainingMotif = motifMatched ? '' : motif;
  if (!remainingMotif && !remainingQa.length && !Object.keys(remainingTexts).length) return fallback;

  try {
    const targetLanguage = targetLocale === 'en' ? 'English' : 'French (Quebec)';
    const systemPrompt = `You are a professional medical translator for a Quebec community pharmacy. Translate ONLY the supplied clinical text into ${targetLanguage}. Respond with STRICT JSON only using this exact shape: {"motif": string, "dynamicQa": [{"index": number, "question": string, "answer": string}], "clinicalTexts": {${TRANSLATION_TEXT_KEYS.map((key) => `"${key}": string`).join(', ')}}}. Translate accurately, keep medication names, numbers, units and clinical meaning exact, and never add explanations or invent content. Never include patient identifiers.`;
    const aiRes = await invokeClinicalAi({
      env,
      userAi,
      task: 'translate',
      reasoningEffort: 'low',
      fetchImpl,
      maxTokens: 4000,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: JSON.stringify({
            sourceLocale,
            targetLocale,
            targetLanguage,
            motif: remainingMotif,
            dynamicQa: remainingQa,
            clinicalTexts: remainingTexts,
          }),
        },
      ],
    });
    const aiReply = aiRes?.data ?? null;
    if (!aiReply) return { ...fallback, aiMeta: localAiMeta(null, aiRes?.aiMeta) };

    let changed = false;
    const finalTexts = { ...clinicalTexts };
    if (isObj(aiReply.clinicalTexts)) {
      for (const key of TRANSLATION_TEXT_KEYS) {
        if (!remainingTexts[key]) continue;
        const translated = typeof aiReply.clinicalTexts[key] === 'string'
          ? scrubTextForAi(aiReply.clinicalTexts[key], 800, bannedTokens)
          : '';
        if (translated && translated !== clinicalTexts[key]) {
          finalTexts[key] = translated;
          changed = true;
        }
      }
    }

    const aiQaByIndex = new Map();
    if (Array.isArray(aiReply.dynamicQa)) {
      aiReply.dynamicQa.forEach((entry, position) => {
        if (!isObj(entry)) return;
        const idx = Number.isInteger(entry.index) ? entry.index : remainingQa[position]?.index;
        if (Number.isInteger(idx)) aiQaByIndex.set(idx, entry);
      });
    }

    const finalQa = qaResults.map((r, index) => {
      const localItem = localQa[index];
      if (r.questionMatched && r.answerMatched) return localItem;
      const ai = aiQaByIndex.get(index);
      if (!ai) return localItem;
      const question = r.questionMatched
        ? localItem.question
        : (scrubTextForAi(ai.question, 300, bannedTokens) || r.item.question);
      const answer = r.answerMatched
        ? localItem.answer
        : (scrubTextForAi(ai.answer, 600, bannedTokens) || r.item.answer);
      if (question !== r.item.question || answer !== r.item.answer) changed = true;
      return { ...r.item, question, answer };
    });

    let finalMotif = translatedMotif;
    if (remainingMotif) {
      const aiMotif = scrubTextForAi(aiReply.motif, 1000, bannedTokens);
      if (aiMotif && aiMotif !== motif) {
        finalMotif = aiMotif;
        changed = true;
      }
    }

    if (!changed) return { ...fallback, aiMeta: localAiMeta(null, aiRes?.aiMeta) };
    return {
      ...base,
      translated: true,
      source: aiRes.source,
      model: aiRes.model,
      aiMeta: aiRes.aiMeta,
      motif: scrubTextForAi(finalMotif, 1000, bannedTokens),
      dynamicQa: finalQa,
      clinicalTexts: finalTexts,
    };
  } catch {
    return fallback;
  }
}

function normalizeIngestVitals(list, date) {
  if (!Array.isArray(list)) return [];
  const kinds = new Set(['blood-pressure', 'glycemia', 'heart-rate', 'temperature']);
  const out = [];
  for (const v of list.slice(0, 12)) {
    if (!isObj(v)) continue;
    const kind = kinds.has(String(v.kind ?? '').trim()) ? String(v.kind).trim() : '';
    if (!kind) continue;
    out.push({
      kind,
      sbp: strictFiniteNum(v.sbp, { positive: true, min: 40, max: 300 }),
      dbp: strictFiniteNum(v.dbp, { positive: true, min: 20, max: 200 }),
      pulse: strictFiniteNum(v.pulse, { positive: true, min: 20, max: 250 }),
      glucose: strictFiniteNum(v.glucose, { positive: true, min: 0.5, max: 60 }),
      measuredOn: /^\d{4}-\d{2}-\d{2}$/.test(String(v.measuredOn ?? '')) ? String(v.measuredOn) : date,
      note: cleanLine(v.note || '', 120),
    });
  }
  return out;
}

function normalizeIngestLabs(list, date, bannedTokens) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const l of list.slice(0, 24)) {
    if (!isObj(l)) continue;
    const name = scrubTextForAi(l.name || '', 80, bannedTokens);
    const value = l.value !== undefined && l.value !== null ? scrubTextForAi(String(l.value), 32, bannedTokens) : '';
    if (!name || !value) continue;
    out.push({
      key: cleanLine(l.key || fold(name).replace(/[^a-z0-9]+/g, '-'), 60),
      name,
      value,
      unit: cleanLine(l.unit || '', 24),
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(l.date ?? '')) ? String(l.date) : date,
    });
  }
  return out;
}

function mergeIngestExtraction(offline, aiReply, bannedTokens, date) {
  const aiVitals = normalizeIngestVitals(aiReply?.extractedVitals, date);
  const vitals = [...offline.extractedVitals];
  for (const v of aiVitals) {
    const duplicate = vitals.some((x) => x.kind === v.kind && x.measuredOn === v.measuredOn
      && x.sbp === v.sbp && x.dbp === v.dbp && x.pulse === v.pulse && x.glucose === v.glucose);
    if (!duplicate) vitals.push(v);
  }

  const aiLabs = normalizeIngestLabs(aiReply?.extractedLabs, date, bannedTokens);
  const labs = [...offline.extractedLabs];
  for (const l of aiLabs) {
    const duplicate = labs.some((x) => x.key === l.key && x.date === l.date);
    if (!duplicate) labs.push(l);
  }

  const aiWeight = strictFiniteNum(aiReply?.extractedBiometrics?.weightKg, { positive: true, min: 1, max: 400 });
  const aiHeight = strictFiniteNum(aiReply?.extractedBiometrics?.heightCm, { positive: true, min: 30, max: 260 });
  const weightKg = offline.extractedBiometrics.weightKg !== null
    ? offline.extractedBiometrics.weightKg
    : aiWeight;
  const heightCm = offline.extractedBiometrics.heightCm !== null
    ? offline.extractedBiometrics.heightCm
    : aiHeight;

  const aiConditions = Array.isArray(aiReply?.extractedConditions)
    ? aiReply.extractedConditions.map((c) => scrubTextForAi(String(c), 120, bannedTokens)).filter(Boolean)
    : [];
  const aiMeds = Array.isArray(aiReply?.extractedMeds)
    ? aiReply.extractedMeds.map((m) => scrubTextForAi(String(m), 120, bannedTokens)).filter(Boolean)
    : [];

  return {
    extractedVitals: vitals.slice(0, 12),
    extractedLabs: labs.slice(0, 24),
    extractedBiometrics: { weightKg, heightCm },
    extractedConditions: [...new Set([...offline.extractedConditions, ...aiConditions])].slice(0, 12),
    extractedMeds: [...new Set([...offline.extractedMeds, ...aiMeds])].slice(0, 24),
  };
}

/**
 * Ingest a tech/pharmacist clinical case (text + optional screenshots) into structured
 * vitals, labs, biometrics, conditions and medications. Zero PII, offline-safe fallback.
 */
export async function ingestClinicalData(input = {}, { env = null, userAi = null, fetchImpl = fetch } = {}) {
  const bannedTokens = extractBannedTokens(input);
  const scrubbed = scrubClinicalPayloadForAi(input);
  const rawImages = sanitizeImages(input?.images ?? input?.clinical?.images);
  const managedVisionAllowed = env?.ALLOW_MANAGED_VISION === 'true';
  const visionByokOk = Boolean(userAi || managedVisionAllowed);
  const visionConfirmed = input?.imagesDeidentifiedConfirmed === true;
  const visionAllowed = rawImages.length > 0 && visionByokOk && visionConfirmed;
  const images = visionAllowed ? rawImages : [];
  const visionBlockedFields = rawImages.length > 0 && !visionAllowed
    ? {
        visionBlocked: true,
        visionBlockedReason: !visionByokOk ? 'vision-byok-required' : 'vision-crop-confirmation-required',
      }
    : {};
  const role = String(input?.role ?? '').trim().toLowerCase() === 'pharmacist' ? 'pharmacist' : 'tech';
  const measuredDate = /^\d{4}-\d{2}-\d{2}$/.test(String(input?.measuredDate ?? ''))
    ? String(input.measuredDate)
    : new Date().toISOString().slice(0, 10);
  const src = isObj(input) ? input : {};
  const rawText = [
    src.text,
    src.pharmacistClarification,
    scrubbed.pharmacistClarification,
    scrubbed.motif,
    ...scrubbed.conditions,
    ...scrubbed.labs.map((l) => `${l.name} ${l.value} ${l.unit}`.trim()),
    ...scrubbed.vitals.map((v) => [
      v.sbp ? `TA ${v.sbp}/${v.dbp ?? '?'}` : '',
      v.pulse ? `pouls ${v.pulse}` : '',
      v.glucose ? `glycémie ${v.glucose}` : '',
    ].filter(Boolean).join(' ')),
  ].filter((v) => typeof v === 'string' && v.trim()).join('\n');
  const safeText = scrubTextForAi(rawText, 6000, bannedTokens);
  const offline = parseClinicalTextOffline(safeText, measuredDate);

  const systemPrompt = 'Tu aides un professionnel de pharmacie au Québec à structurer un dossier clinique (rôle tech ou pharmacien) à partir d’un texte dépersonnalisé et, si fournies, de captures DSQ. Réponds en JSON STRICT uniquement, SANS aucune PII : { "summaryNote": string (résumé clinique concis, zéro PII), "extractedVitals": [{ "kind": "blood-pressure"|"glycemia"|"heart-rate"|"temperature", "sbp": number|null, "dbp": number|null, "pulse": number|null, "glucose": number|null, "measuredOn": "YYYY-MM-DD", "note": string }], "extractedLabs": [{ "key": string, "name": string, "value": string, "unit": string, "date": "YYYY-MM-DD" }], "extractedBiometrics": { "weightKg": number|null, "heightCm": number|null }, "extractedConditions": string[], "extractedMeds": string[] }. Extrais tension artérielle, pouls/FC, glycémie, température, poids/taille et les laboratoires DSQ usuels (créatinine, DFGe, K+, Na+, HbA1c, glycémie à jeun, LDL, HDL, cholestérol total, triglycérides, TSH, RIN/INR, ALT, AST, hémoglobine). Convertis proprement les unités impériales en unités métriques pour `extractedBiometrics` : lb/lbs/livres -> weightKg (÷ 2,2046, 1 décimale) et pi/po/ft/in ou mètres -> heightCm (1 pi = 30,48 cm ; 1 po = 2,54 cm ; m × 100). N’invente aucune valeur absente.';
  const payload = JSON.stringify({ role, text: safeText || '—', hasImages: images.length > 0 });

  let aiRes = null;
  let aiReply = null;
  if (safeText || images.length) {
    const withImages = images.length
      ? [
          { type: 'text', text: payload },
          ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
        ]
      : payload;
    aiRes = await invokeClinicalAi({
      env,
      userAi,
      task: 'ingest-data',
      reasoningEffort: 'low',
      fetchImpl,
      maxTokens: 4000,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: withImages },
      ],
    });
    aiReply = aiRes?.data ?? null;
    // Vision unsupported / provider error: retry text-only once, but skip on timeout/rate-limit/auth/ZDR block.
    const failureCode = aiRes?.aiMeta?.lastFailureCode;
    const skipTextRetry = aiRes?.aiMeta?.zdrFallbackBlocked === true
      || failureCode === 'timeout'
      || failureCode === 'rate-limit'
      || failureCode === 'auth';
    if (!aiReply && images.length && safeText && !skipTextRetry) {
      aiRes = await invokeClinicalAi({
        env,
        userAi,
        task: 'ingest-data',
        reasoningEffort: 'low',
        fetchImpl,
        maxTokens: 4000,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: payload },
        ],
      });
      aiReply = aiRes?.data ?? null;
    }
  }

  const extraction = mergeIngestExtraction(offline, aiReply, bannedTokens, measuredDate);
  const summaryNote = scrubTextForAi(aiReply?.summaryNote || offline.summaryNote, 500, bannedTokens) || offline.summaryNote;

  return {
    ok: true,
    source: aiReply ? aiRes.source : 'protocol-local',
    model: aiReply ? aiRes.model : 'protocol-qc-v1',
    aiMeta: aiReply ? aiRes.aiMeta : localAiMeta(null, aiRes?.aiMeta),
    privacyNotice: AI_PRIVACY_NOTICE,
    ...visionBlockedFields,
    summaryNote,
    ...extraction,
  };
}

/**
 * Unified zero-PII clinical assist dispatcher for /api/ai/assist and pharmacy-ai-assist.
 */
export async function assistConsultation(input = {}, opts = {}) {
  const mode = String(input?.mode ?? '').trim().toLowerCase();
  if (mode === 'ingest-data') return ingestClinicalData(input, opts);
  if (mode === 'tech-guidance') return generateTechGuidance(input, opts);
  if (mode === 'evaluation') return generateEvaluationDraft(input, opts);
  if (mode === 'intervention') return generateInterventionDraft(input, opts);
  if (mode === 'documentation') return generateDocumentationDraft(input, opts);
  if (mode === 'followup') return generateFollowUpSuggestion(input, opts);
  if (mode === 'translate-summary') return translateClinicalSummary(input, opts);
  return { ok: false, code: 'mode-invalid', message: 'Unsupported AI assist mode.' };
}
