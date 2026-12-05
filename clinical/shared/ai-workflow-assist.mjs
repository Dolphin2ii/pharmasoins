// Zero-PII Clinical Workflow AI Assistance for Tech/ATP & Pharmacist Stages.
// Every exported entry point scrubs identifying data via scrubClinicalPayloadForAi()
// and scrubTextForAi() before any outbound OpenCode Go call or local fallback synthesis.

import {
  AI_PRIVACY_NOTICE,
  OPENCODE_GO_DEFAULT_MODEL,
  scrubTextForAi,
  scrubClinicalPayloadForAi,
  callOpenCodeGo,
  detectConsultationTopic,
  gatherCandidateCatalogReferences,
} from './ai-clinical.mjs';
import { AQPP_DISCLAIMER, matchAqppClaimabilityRules } from './aqpp-claimability-data.mjs';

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

function extractBannedTokens(input = {}) {
  const src = isObj(input) ? input : {};
  const form = isObj(src.form) ? src.form : {};
  const id = isObj(src.identity) ? src.identity : (isObj(form.identity) ? form.identity : {});
  return [...new Set(
    [id.firstName, id.lastName, id.fullName, src.firstName, src.lastName]
      .flatMap((v) => String(v ?? '').split(/\s+/))
      .map((s) => s.trim())
      .filter((s) => s.length >= 3),
  )];
}

function sanitizeExtraContext(input = {}, scrubbed, bannedTokens = []) {
  const src = isObj(input) ? input : {};
  const clin = isObj(src.clinical) ? src.clinical : {};
  const evalObj = isObj(src.evaluation) ? src.evaluation : (isObj(clin.evaluation) ? clin.evaluation : {});
  const intObj = isObj(src.intervention) ? src.intervention : (isObj(clin.intervention) ? clin.intervention : {});
  const docObj = isObj(src.documentation) ? src.documentation : (isObj(clin.documentation) ? clin.documentation : {});

  const metricsSrc = isObj(src.metrics) ? src.metrics : {};
  const safeMetrics = {
    ageYears: Number.isFinite(Number(metricsSrc.ageYears)) ? Number(metricsSrc.ageYears) : scrubbed.ageYears,
    bmi: metricsSrc.bmi?.value ?? null,
    egfr: metricsSrc.egfr?.value ?? null,
    crcl: metricsSrc.crcl?.value ?? null,
    frs10Pct: metricsSrc.frs10?.riskPct ?? null,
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
    finalNoteExisting: scrubTextForAi(docObj.finalNote ?? '', 2500, bannedTokens),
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

function modelLabel(env) {
  return String(env?.OPENCODE_GO_MODEL || OPENCODE_GO_DEFAULT_MODEL).trim() || OPENCODE_GO_DEFAULT_MODEL;
}

function clampInt(value, fallback, min, max) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function buildFallbackTechGuidance(scrubbed, topic, extra) {
  const textBlob = fold([scrubbed.motif, scrubbed.pharmacistClarification, extra.evalNotes, ...extra.notes].join(' '));
  const suggestedVitals = [];
  const suggestedLabs = [];

  if (/(hta|tension|pression|hypertens|palpit|etourdis|vertig|cardiaq)/.test(textBlob)) {
    suggestedVitals.push('Tension artérielle (2 mesures assises)', 'Pouls / fréquence cardiaque');
    suggestedLabs.push('Créatinine / DFGe et ionogramme (K+, Na+) récents au DSQ');
  }
  if (/(diabet|glycem|insuline|metform|sglt2|glp1)/.test(textBlob)) {
    suggestedVitals.push('Glycémie capillaire du jour', 'Poids (kg) si ajustement');
    suggestedLabs.push('HbA1c des 3-6 derniers mois', 'Créatinine / DFGe et RAC urinaire');
  }
  if (topic === 'pharyngitis' || /(fievre|infection|strep|angine|otite|sinus|urinaire|cystite)/.test(textBlob)) {
    suggestedVitals.push('Température (°C) si suspicion infectieuse');
    if (topic === 'uti' || /(renal|rein|warfarin|anticoag|antibi)/.test(textBlob)) {
      suggestedLabs.push('Créatinine / DFGe récent au DSQ pour choix et dose d’antibiotique');
    }
  }
  if (/(asthme|mpoc|essouffl|bronch|dyspnee)/.test(textBlob)) {
    suggestedVitals.push('Fréquence respiratoire / SpO2 si disponible');
  }
  if (/(antibi|ajustement|prolong|renouvel|chronique|anticoag|doac|apixaban|rivaroxaban)/.test(textBlob) && !suggestedLabs.length) {
    suggestedLabs.push('Vérifier fonction rénale (créatinine / DFGe) et poids au DSQ');
  }

  const uniqueVitals = [...new Set(suggestedVitals)].slice(0, 4);
  const uniqueLabs = [...new Set(suggestedLabs)].slice(0, 4);
  const needsCollection = uniqueVitals.length > 0 || uniqueLabs.length > 0;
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
export async function generateTechGuidance(input = {}, { env = null, fetchImpl = fetch } = {}) {
  const bannedTokens = extractBannedTokens(input);
  const scrubbed = scrubClinicalPayloadForAi(input);
  const topic = detectConsultationTopic(scrubbed.motif, scrubbed.category);
  const extra = sanitizeExtraContext(input, scrubbed, bannedTokens);
  const fallback = buildFallbackTechGuidance(scrubbed, topic, extra);

  const systemPrompt = scrubbed.locale === 'en'
    ? 'You assist a Quebec pharmacy technician (ATP/tech) doing initial triage. From strictly de-identified clinical context, output STRICT JSON: { needsCollection: boolean, summary: string (max 160 chars), suggestedVitals: string[] (max 4), suggestedLabs: string[] (max 4), rationale: string (max 220 chars) }. Never request or emit patient identifiers.'
    : 'Tu aides un technicien / ATP en pharmacie au Québec. À partir de faits cliniques dépersonnalisés, réponds en JSON STRICT uniquement : { "needsCollection": boolean, "summary": string (max 160 car.), "suggestedVitals": string[] (max 4), "suggestedLabs": string[] (max 4), "rationale": string (max 220 car.) }. Indique clairement si des signes vitaux ou laboratoires du DSQ sont pertinents avant l’évaluation pharmacien.';

  const aiReply = await callOpenCodeGo({
    env,
    fetchImpl,
    maxTokens: 3500,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: JSON.stringify({ clinicalFacts: scrubbed, topic, metrics: extra.metrics }) },
    ],
  });

  if (aiReply && typeof aiReply.summary === 'string' && aiReply.summary.trim()) {
    const suggestedVitals = Array.isArray(aiReply.suggestedVitals)
      ? aiReply.suggestedVitals.map((s) => scrubTextForAi(String(s), 100, bannedTokens)).filter(Boolean).slice(0, 4)
      : fallback.suggestedVitals;
    const suggestedLabs = Array.isArray(aiReply.suggestedLabs)
      ? aiReply.suggestedLabs.map((s) => scrubTextForAi(String(s), 100, bannedTokens)).filter(Boolean).slice(0, 4)
      : fallback.suggestedLabs;
    const needsCollection = typeof aiReply.needsCollection === 'boolean'
      ? aiReply.needsCollection
      : (suggestedVitals.length > 0 || suggestedLabs.length > 0);
    return {
      ok: true,
      source: 'opencode-go',
      model: modelLabel(env),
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
    `S (Subjectif) : ${motif}.${qaLines ? ` ${qaLines}.` : ''}${clar ? ` Précision pharmacien : ${clar}.` : ''}`,
    `O (Objectif) : ${contextParts.join(' · ')}.`,
    `A (Appréciation) : Tableau compatible avec prise en charge pharmaceutique sécuritaire après vérification du DSQ (${aqppLine}).`,
    `P (Plan) :\n${planLines}`,
  ].join('\n\n');
}

/**
 * Generate structured editable Évaluation clinique text using de-identified clinical data.
 */
export async function generateEvaluationDraft(input = {}, { env = null, fetchImpl = fetch } = {}) {
  const bannedTokens = extractBannedTokens(input);
  const scrubbed = scrubClinicalPayloadForAi(input);
  const topic = detectConsultationTopic(scrubbed.motif, scrubbed.category);
  const extra = sanitizeExtraContext(input, scrubbed, bannedTokens);
  const aqppMatches = matchAqppClaimabilityRules(scrubbed, topic);
  const aqppTop = aqppMatches[0] ?? null;
  const fallbackText = buildFallbackEvaluationDraft(scrubbed, topic, aqppTop, extra);

  const systemPrompt = 'Tu es pharmacien clinicien au Québec. Rédige une ébauche concise, structurée et modifiable de l’évaluation clinique en français selon le gabarit demandé (soap, plan-de-soins, dap, condition-mineure, ou ajustement). STRICT ZÉRO PII : n’invente ni n’inclus AUCUN nom, RAMQ, téléphone, DDN ou adresse (utilise [Patient] au besoin). Réponds en JSON STRICT uniquement : { "template": string, "text": string }.';

  const aiReply = await callOpenCodeGo({
    env,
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
        }),
      },
    ],
  });

  if (aiReply && typeof aiReply.text === 'string' && aiReply.text.trim()) {
    return {
      ok: true,
      source: 'opencode-go',
      model: modelLabel(env),
      privacyNotice: AI_PRIVACY_NOTICE,
      template: VALID_TEMPLATES.has(String(aiReply.template ?? '')) ? String(aiReply.template) : extra.template,
      text: cleanMultiline(scrubTextForAi(aiReply.text, 4000, bannedTokens), 4000) || fallbackText,
    };
  }

  return {
    ok: true,
    source: 'protocol-local',
    model: 'protocol-qc-v1',
    privacyNotice: AI_PRIVACY_NOTICE,
    template: extra.template,
    text: cleanMultiline(scrubTextForAi(fallbackText, 4000, bannedTokens), 4000),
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

/**
 * Infer intervention act type, preserve/refine optional pharmacist notes, and draft patient summary.
 */
export async function generateInterventionDraft(input = {}, { env = null, fetchImpl = fetch } = {}) {
  const bannedTokens = extractBannedTokens(input);
  const scrubbed = scrubClinicalPayloadForAi(input);
  const topic = detectConsultationTopic(scrubbed.motif, scrubbed.category);
  const extra = sanitizeExtraContext(input, scrubbed, bannedTokens);
  const inferredAct = inferActTypeFallback(scrubbed, topic, extra);
  const internalFallback = extra.interventionNotes
    || (extra.selectedPlan.length ? extra.selectedPlan.map((p) => `• ${p}`).join('\n') : `Acte réalisé pour : ${scrubbed.motif || 'motif clinique'}. Dossier et allergies vérifiés.`);
  const patientFallback = [
    `Résumé de votre rencontre en pharmacie concernant : ${scrubbed.motif || 'votre demande'}.`,
    extra.interventionNotes ? `Recommandation principale : ${extra.interventionNotes}` : 'Mesures discutées avec votre pharmacien selon votre dossier médicament et vos allergies.',
    'Signes à surveiller : communiquez avec la pharmacie si les symptômes s’aggravent ou ne s’améliorent pas après 48 à 72 h (ou composez le 811 / 911 en cas d’urgence).',
  ].join('\n');

  const systemPrompt = 'Tu assistes un pharmacien du Québec à l’étape Intervention. À partir des notes cliniques dépersonnalisées, déduis le meilleur `actType` parmi ["consultation","adaptation","prolongation","minor-ailment","otc-recommendation","referral","vaccination","other"], peaufine brièvement les notes cliniques (`internalNotes`), et rédige un résumé clair, chaleureux et vulgarisé pour le patient (`patientSummary`, max 700 car., SANS aucune PII). Réponds en JSON STRICT : { "actType": string, "internalNotes": string, "patientSummary": string }.';

  const aiReply = await callOpenCodeGo({
    env,
    fetchImpl,
    maxTokens: 4000,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: JSON.stringify({
          clinicalFacts: scrubbed,
          evaluationSummary: extra.evalNotes.slice(0, 1200),
          optionalPharmacistNotes: extra.interventionNotes,
          selectedPlan: extra.selectedPlan,
        }),
      },
    ],
  });

  if (aiReply && typeof aiReply.patientSummary === 'string' && aiReply.patientSummary.trim()) {
    const actType = VALID_ACT_TYPES.has(String(aiReply.actType ?? '').trim()) ? String(aiReply.actType).trim() : inferredAct;
    return {
      ok: true,
      source: 'opencode-go',
      model: modelLabel(env),
      privacyNotice: AI_PRIVACY_NOTICE,
      actType,
      actLabel: ACT_LABELS[actType],
      internalNotes: cleanMultiline(scrubTextForAi(aiReply.internalNotes || internalFallback, 2500, bannedTokens), 2500) || internalFallback,
      patientSummary: cleanMultiline(scrubTextForAi(aiReply.patientSummary, 1600, bannedTokens), 1600) || patientFallback,
    };
  }

  return {
    ok: true,
    source: 'protocol-local',
    model: 'protocol-qc-v1',
    privacyNotice: AI_PRIVACY_NOTICE,
    actType: inferredAct,
    actLabel: ACT_LABELS[inferredAct],
    internalNotes: cleanMultiline(scrubTextForAi(internalFallback, 2500, bannedTokens), 2500),
    patientSummary: cleanMultiline(scrubTextForAi(patientFallback, 1600, bannedTokens), 1600),
  };
}

/**
 * Generate a complete, ready-to-copy-paste ERP documentation note with neutral [Patient] header.
 */
export async function generateDocumentationDraft(input = {}, { env = null, fetchImpl = fetch } = {}) {
  const bannedTokens = extractBannedTokens(input);
  const scrubbed = scrubClinicalPayloadForAi(input);
  const topic = detectConsultationTopic(scrubbed.motif, scrubbed.category);
  const extra = sanitizeExtraContext(input, scrubbed, bannedTokens);
  const aqppTop = matchAqppClaimabilityRules(scrubbed, topic)[0] ?? null;

  const headerBits = ['[Patient]'];
  if (scrubbed.ageYears !== null) headerBits.push(`${scrubbed.ageYears} ans`);
  if (scrubbed.sex) headerBits.push(scrubbed.sex === 'female' ? 'F' : scrubbed.sex === 'male' ? 'H' : scrubbed.sex);
  const actLabel = ACT_LABELS[extra.interventionActType] || ACT_LABELS[inferActTypeFallback(scrubbed, topic, extra)];
  const evalBlock = extra.evalNotes || 'Évaluation clinique complétée avec validation DSQ et allergies.';
  const intBlock = extra.interventionNotes || 'Intervention complétée et consignes remises au patient.';
  const aqppLine = aqppTop
    ? `${aqppTop.rule} — ${aqppTop.title} (${aqppTop.defaultStatus === 'non-claimable' ? 'Non réclamable RGAM' : 'Critères à valider au comptoir'})`
    : 'À valider au comptoir';
  const followUpLine = extra.followUpsCount > 0
    ? `${extra.followUpsCount} suivi(s) planifié(s) au dossier.`
    : 'Réévaluation au besoin si aggravation ou persistance (48-72 h).';

  const fallbackNote = [
    `NOTE CLINIQUE PHARMACIE — ${headerBits.join(' · ')}`,
    `MOTIF : ${scrubbed.motif || 'Consultation'}`,
    `PROFIL / SÉCURITÉ : ${summarizeClinicalLines(scrubbed, extra).join(' · ')}`,
    `ÉVALUATION :\n${evalBlock}`,
    `INTERVENTION (${actLabel}) :\n${intBlock}`,
    `RÉCLAMABILITÉ AQPP/RAMQ : ${aqppLine}. ${AQPP_DISCLAIMER}`,
    `SUIVI : ${followUpLine}`,
  ].join('\n\n');

  const systemPrompt = 'Tu génères une note clinique finale prête à copier-coller dans le logiciel de pharmacie (ERP québécois). Utilise STRICTEMENT `[Patient]` en en-tête sans JAMAIS inclure de nom, RAMQ, DDN, téléphone, courriel ou adresse. Structure claire : MOTIF, PROFIL/SÉCURITÉ, ÉVALUATION, INTERVENTION, RÉCLAMABILITÉ AQPP/RAMQ À VALIDER, SUIVI. Réponds en JSON STRICT : { "finalNote": string }.';

  const aiReply = await callOpenCodeGo({
    env,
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
          followUpsCount: extra.followUpsCount,
        }),
      },
    ],
  });

  if (aiReply && typeof aiReply.finalNote === 'string' && aiReply.finalNote.trim()) {
    return {
      ok: true,
      source: 'opencode-go',
      model: modelLabel(env),
      privacyNotice: AI_PRIVACY_NOTICE,
      finalNote: cleanMultiline(scrubTextForAi(aiReply.finalNote, 6000, bannedTokens), 6000) || fallbackNote,
    };
  }

  return {
    ok: true,
    source: 'protocol-local',
    model: 'protocol-qc-v1',
    privacyNotice: AI_PRIVACY_NOTICE,
    finalNote: cleanMultiline(scrubTextForAi(fallbackNote, 6000, bannedTokens), 6000),
  };
}

function buildFallbackFollowUp(scrubbed, topic, extra) {
  const blob = fold([scrubbed.motif, extra.evalNotes, extra.interventionNotes].join(' '));
  if (scrubbed.category === 'vaccination' || topic === 'vaccination' || /\bvaccin/.test(blob)) {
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
  if (/(labo|creatinin|dfge|hba1c|inr|bilan|ionogramme)/.test(blob)) {
    return {
      recommended: true,
      actType: 'labo',
      firstDueInDays: 14,
      intervalDays: 14,
      plannedCount: 1,
      note: 'Contrôler les résultats de laboratoire demandés au DSQ et ajuster si requis.',
      rationale: 'Validation de sécurité biologique recommandée à 14 jours.',
    };
  }
  if (/(hta|tension|diabet|chronique|ajust|asthme|mpoc|anticoag|deprescri)/.test(blob)) {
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
  if (['pharyngitis', 'uti', 'skin', 'eye', 'respiratory'].includes(topic) || /(antibio|infection|strep|fievre)/.test(blob)) {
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

/**
 * Suggest follow-up timing, frequency, type and note (no PII).
 */
export async function generateFollowUpSuggestion(input = {}, { env = null, fetchImpl = fetch } = {}) {
  const bannedTokens = extractBannedTokens(input);
  const scrubbed = scrubClinicalPayloadForAi(input);
  const topic = detectConsultationTopic(scrubbed.motif, scrubbed.category);
  const extra = sanitizeExtraContext(input, scrubbed, bannedTokens);
  const fallback = buildFallbackFollowUp(scrubbed, topic, extra);

  const systemPrompt = 'Tu assistes un pharmacien du Québec pour planifier le suivi clinique. À partir de faits dépersonnalisés, réponds en JSON STRICT : { "recommended": boolean, "actType": "suivi-clinique"|"vaccination"|"labo"|"autre", "firstDueInDays": number (1..180), "intervalDays": number (1..180), "plannedCount": number (1..6), "note": string (max 300 car.), "rationale": string (max 240 car.) }.';

  const aiReply = await callOpenCodeGo({
    env,
    fetchImpl,
    maxTokens: 3500,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: JSON.stringify({
          clinicalFacts: scrubbed,
          evaluation: extra.evalNotes.slice(0, 800),
          intervention: extra.interventionNotes.slice(0, 800),
        }),
      },
    ],
  });

  if (aiReply && typeof aiReply.note === 'string' && aiReply.note.trim()) {
    const actType = FOLLOWUP_TYPES.has(String(aiReply.actType ?? '').trim()) ? String(aiReply.actType).trim() : fallback.actType;
    return {
      ok: true,
      source: 'opencode-go',
      model: modelLabel(env),
      privacyNotice: AI_PRIVACY_NOTICE,
      recommended: typeof aiReply.recommended === 'boolean' ? aiReply.recommended : fallback.recommended,
      actType,
      firstDueInDays: clampInt(aiReply.firstDueInDays, fallback.firstDueInDays, 1, 365),
      intervalDays: clampInt(aiReply.intervalDays, fallback.intervalDays, 1, 365),
      plannedCount: clampInt(aiReply.plannedCount, fallback.plannedCount, 1, 12),
      note: scrubTextForAi(aiReply.note, 350, bannedTokens) || fallback.note,
      rationale: scrubTextForAi(aiReply.rationale || fallback.rationale, 260, bannedTokens) || fallback.rationale,
    };
  }

  return {
    ok: true,
    source: 'protocol-local',
    model: 'protocol-qc-v1',
    privacyNotice: AI_PRIVACY_NOTICE,
    ...scrubAllStrings(fallback, bannedTokens),
  };
}

/**
 * Unified zero-PII clinical assist dispatcher for /api/ai/assist and pharmacy-ai-assist.
 */
export async function assistConsultation(input = {}, opts = {}) {
  const mode = String(input?.mode ?? '').trim().toLowerCase();
  if (mode === 'tech-guidance') return generateTechGuidance(input, opts);
  if (mode === 'evaluation') return generateEvaluationDraft(input, opts);
  if (mode === 'intervention') return generateInterventionDraft(input, opts);
  if (mode === 'documentation') return generateDocumentationDraft(input, opts);
  if (mode === 'followup') return generateFollowUpSuggestion(input, opts);
  return { ok: false, code: 'mode-invalid', message: 'Unsupported AI assist mode.' };
}
