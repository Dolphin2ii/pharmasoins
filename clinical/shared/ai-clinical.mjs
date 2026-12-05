// Zero-PII Clinical AI Engine for PharmaSoins.
// Runs identically in Node.js, Cloudflare Workers, and Cloudflare Pages Functions.
// Strictly strips all identifying fields before any outbound AI request and verifies
// every clinical citation against protocols/references-catalog.json.

import { REFERENCES_CATALOG } from './references-catalog-data.mjs';
import { searchReferences } from './references-catalog.mjs';
import { AQPP_DISCLAIMER, matchAqppClaimabilityRules } from './aqpp-claimability-data.mjs';
export {
  assistConsultation,
  generateTechGuidance,
  generateEvaluationDraft,
  generateInterventionDraft,
  generateDocumentationDraft,
  generateFollowUpSuggestion,
} from './ai-workflow-assist.mjs';

export const AI_PRIVACY_NOTICE = 'Jamais envoyé à l’IA : nom, RAMQ, téléphone, courriel, adresse et photos.';
export const OPENCODE_GO_DEFAULT_BASE_URL = 'https://opencode.ai/zen/go/v1';
export const OPENCODE_GO_DEFAULT_MODEL = 'deepseek-v4.1-flash';

const CATEGORIES = new Set(['consultation', 'voyage', 'vaccination']);
const QUESTION_GROUPS = new Set(['red_flags', 'clinical', 'context', 'tried']);
const QUESTION_TYPES = new Set(['yesno', 'single', 'multi', 'text', 'scale']);
const TRIAGE_LEVELS = new Set(['pharmacy-treatable', 'further-assessment', 'medical-referral', 'emergency-911']);

const RAMQ_TEXT_RE = /\b[A-Z]{4}\s?\d{4}\s?\d{4}\b/gi;
const EMAIL_TEXT_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_TEXT_RE = /\b(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]\d{4}\b/g;
const POSTAL_TEXT_RE = /\b[ABCEGHJKLMNPRSTVXY]\d[ABCEGHJKLMNPRSTVWXYZ]\s?\d[ABCEGHJKLMNPRSTVWXYZ]\d\b/gi;

function isObj(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function cleanStr(value, max = 500) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);
}

function computeAgeYearsFromDob(dob) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dob ?? '').trim());
  if (!m) return null;
  const now = new Date();
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1900 || year > now.getUTCFullYear()) return null;
  let age = now.getUTCFullYear() - year;
  const curMonth = now.getUTCMonth() + 1;
  if (curMonth < month || (curMonth === month && now.getUTCDate() < day)) age -= 1;
  return age >= 0 && age <= 120 ? age : null;
}

export function scrubTextForAi(value, max = 1200, bannedTokens = []) {
  const cleaned = cleanStr(String(value ?? ''), max);
  if (!cleaned) return '';
  let out = cleaned
    .replace(RAMQ_TEXT_RE, '[masqué]')
    .replace(EMAIL_TEXT_RE, '[masqué]')
    .replace(PHONE_TEXT_RE, '[masqué]')
    .replace(POSTAL_TEXT_RE, '[masqué]');
  for (const token of bannedTokens) {
    if (typeof token !== 'string' || token.length < 3) continue;
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '[masqué]');
  }
  return out;
}

function normalizeCategory(raw) {
  const val = String(raw ?? '').trim().toLowerCase();
  if (CATEGORIES.has(val)) return val;
  if (val === 'travel') return 'voyage';
  if (val === 'vaccine' || val === 'prevention') return 'vaccination';
  return 'consultation';
}

function sanitizeDynamicQa(list, bannedTokens = []) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list.slice(0, 25)) {
    if (!isObj(item)) continue;
    const question = scrubTextForAi(item.question || item.label || '', 260, bannedTokens);
    const answer = scrubTextForAi(
      Array.isArray(item.answer) ? item.answer.join(', ') : String(item.answer ?? ''),
      500,
      bannedTokens,
    );
    if (!question && !answer) continue;
    out.push({
      id: cleanStr(String(item.id ?? `q${out.length + 1}`), 64) || `q${out.length + 1}`,
      group: QUESTION_GROUPS.has(item.group) ? item.group : 'clinical',
      question,
      answer: answer || '—',
      isRedFlag: Boolean(item.isRedFlag),
    });
  }
  return out;
}

function sanitizeVitals(vitals) {
  if (!Array.isArray(vitals)) return [];
  return vitals.slice(0, 12).filter(isObj).map((v) => ({
    kind: cleanStr(v.kind || '', 40),
    measuredOn: cleanStr(v.measuredOn || '', 20),
    sbp: Number.isFinite(Number(v.sbp)) ? Number(v.sbp) : null,
    dbp: Number.isFinite(Number(v.dbp)) ? Number(v.dbp) : null,
    glucose: Number.isFinite(Number(v.glucose)) ? Number(v.glucose) : null,
    unit: cleanStr(v.unit || '', 16),
  }));
}

function sanitizeLabs(labs) {
  if (!Array.isArray(labs)) return [];
  return labs.slice(0, 24).filter(isObj).map((l) => ({
    name: scrubTextForAi(l.name || l.analyte || '', 80),
    value: l.value !== undefined && l.value !== null ? scrubTextForAi(String(l.value), 32) : '',
    unit: cleanStr(l.unit || '', 24),
    date: cleanStr(l.date || '', 20),
  })).filter((l) => l.name && l.value);
}

/**
 * Strictly allowlist and scrub clinical fields for outbound AI processing.
 * Explicitly excludes names, RAMQ, DOB, phone, email, address, postal code, and photos.
 */
export function scrubClinicalPayloadForAi(input = {}) {
  const src = isObj(input) ? input : {};
  const form = isObj(src.form) ? src.form : {};
  const answers = isObj(src.answers) ? src.answers : (isObj(form.answers) ? form.answers : {});
  const identity = isObj(src.identity) ? src.identity : (isObj(form.identity) ? form.identity : {});
  const clinical = isObj(src.clinical) ? src.clinical : {};

  const locale = (src.locale ?? form.locale) === 'en' ? 'en' : 'fr';
  const category = normalizeCategory(src.category ?? answers.category ?? form.intent);
  const bannedTokens = [...new Set(
    [identity.firstName, identity.lastName, identity.fullName, src.firstName, src.lastName]
      .flatMap((v) => String(v ?? '').split(/\s+/))
      .map((s) => s.trim())
      .filter((s) => s.length >= 3),
  )];
  const motif = scrubTextForAi(
    src.motif ?? answers.reason ?? '',
    1000,
    bannedTokens,
  );
  const rawAge = Number(src.ageYears);
  const ageYears = Number.isInteger(rawAge) && rawAge >= 0 && rawAge <= 120
    ? rawAge
    : computeAgeYearsFromDob(identity.dateOfBirth);

  const sexVal = String(src.sex ?? identity.sex ?? '').toLowerCase();
  const sex = ['female', 'male', 'other'].includes(sexVal) ? sexVal : '';

  const pickClean = (val, max = 300) => {
    const cleaned = scrubTextForAi(val ?? '', max, bannedTokens);
    return cleaned || '';
  };

  return {
    locale,
    category,
    motif,
    ageYears,
    sex,
    weightKg: Number.isFinite(Number(src.weightKg ?? identity.weightKg ?? clinical.weightKg))
      ? Number(src.weightKg ?? identity.weightKg ?? clinical.weightKg) : null,
    heightCm: Number.isFinite(Number(src.heightCm ?? identity.heightCm ?? clinical.heightCm))
      ? Number(src.heightCm ?? identity.heightCm ?? clinical.heightCm) : null,
    pregnant: pickClean(src.pregnant ?? identity.pregnant, 40),
    breastfeeding: pickClean(src.breastfeeding ?? identity.breastfeeding, 40),
    allergies: pickClean(src.allergies ?? identity.allergies ?? answers.allergies, 400),
    intolerances: pickClean(src.intolerances ?? identity.intolerances ?? answers.intolerances, 400),
    smoking: pickClean(src.smoking ?? answers.smoking, 80),
    alcohol: pickClean(src.alcohol ?? answers.alcohol, 80),
    otherPharmacy: pickClean(src.otherPharmacy ?? answers.otherPharmacyDetails ?? answers.otherPharmacy, 240),
    medsChanged: pickClean(src.medsChanged ?? answers.medsChangedDetails ?? answers.medsChanged, 300),
    otcNatural: pickClean(src.otcNatural ?? answers.otcNaturalDetails ?? answers.otcNatural, 300),
    onset: pickClean(answers.onset, 120),
    course: pickClean(answers.course, 80),
    intensity: Number.isFinite(Number(answers.intensity)) ? Number(answers.intensity) : null,
    location: pickClean(answers.location, 120),
    tried: pickClean(answers.tried, 400),
    associated: pickClean(answers.associated, 400),
    dynamicQa: sanitizeDynamicQa(src.dynamicQa ?? answers.dynamicQa, bannedTokens),
    conditions: Array.isArray(clinical.conditions)
      ? clinical.conditions.slice(0, 12).map((c) => scrubTextForAi(String(c?.label ?? c ?? ''), 120, bannedTokens)).filter(Boolean)
      : [],
    vitals: sanitizeVitals(clinical.vitals ?? src.vitals),
    labs: sanitizeLabs(clinical.labs ?? src.labs),
    pharmacistClarification: scrubTextForAi(
      src.pharmacistClarification ?? clinical.pharmacistClarification ?? '',
      1500,
      bannedTokens,
    ),
  };
}

function stripJsonFences(text) {
  const raw = String(text ?? '').trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(raw);
  return match ? match[1].trim() : raw;
}

/**
 * Call OpenCode Go chat completions endpoint using DeepSeek V4.1 Flash (reasoning_effort: 'low').
 * Returns parsed JSON object or null when unconfigured / unreachable / invalid.
 */
export async function callOpenCodeGo({ env, messages, maxTokens = 4000, fetchImpl = fetch } = {}) {
  const apiKey = typeof env?.OPENCODE_GO_API_KEY === 'string' ? env.OPENCODE_GO_API_KEY.trim() : '';
  if (apiKey.length < 8) return null;
  const baseUrl = String(env?.OPENCODE_GO_BASE_URL || OPENCODE_GO_DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
  const model = String(env?.OPENCODE_GO_MODEL || OPENCODE_GO_DEFAULT_MODEL).trim() || OPENCODE_GO_DEFAULT_MODEL;
  const sessionId = typeof globalThis.crypto?.randomUUID === 'function'
    ? `ses_${globalThis.crypto.randomUUID().replace(/-/g, '')}`
    : `ses_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  try {
    const res = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        'x-opencode-session': sessionId,
      },
      body: JSON.stringify({
        model,
        reasoning_effort: 'low',
        temperature: 0.2,
        max_tokens: maxTokens,
        response_format: { type: 'json_object' },
        messages,
      }),
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(35_000) : undefined,
    });
    if (!res?.ok) return null;
    const payload = await res.json().catch(() => null);
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) return null;
    const parsed = JSON.parse(stripJsonFences(content));
    return isObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function fold(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function detectConsultationTopic(motif, category) {
  if (category === 'voyage') return 'voyage';
  if (category === 'vaccination') return 'vaccination';
  const m = fold(motif);
  if (/(gorge|pharyng|angine|amygdal|avaler|mal de gorge|sore throat|throat|strep)/.test(m)) return 'pharyngitis';
  if (/(urinaire|urine|uriner|brulure.*urin|cystite|vessie|uti|bladder|dysuri)/.test(m)) return 'uti';
  if (/(oeil|yeux|paupiere|conjonctiv|vision|lentille|eye|pink eye|conjunctiv)/.test(m)) return 'eye';
  if (/(peau|bouton|eruption|rougeur|demangeaison|eczema|zona|urticaire|psoriasis|rash|skin|itch|shingles)/.test(m)) return 'skin';
  if (/(toux|rhume|sinus|nasal|congestion|bronch|poumon|asthme|respir|cough|sinusit|flu|grippe)/.test(m)) return 'respiratory';
  if (/(ventre|estomac|nausee|vomis|diarrh|reflux|brulure.*estomac|constip|abdom|stomach|gi)/.test(m)) return 'gi';
  if (/(tete|migraine|mal de dos|dos|entorse|douleur|articulation|headache|back pain|pain)/.test(m)) return 'pain';
  return 'general';
}

function qItem(id, group, type, fr, en, extra = {}) {
  const isEn = extra.locale === 'en';
  const out = {
    id,
    group,
    type,
    label: isEn ? en : fr,
  };
  if (extra.options) out.options = extra.options.map((o) => ({ value: o.value, label: isEn ? o.en : o.fr }));
  if (extra.redFlagIf !== undefined) out.redFlagIf = extra.redFlagIf;
  if (extra.placeholder) out.placeholder = isEn ? (extra.placeholderEn || extra.placeholder) : extra.placeholder;
  return out;
}

function deterministicQuestions(topic, locale) {
  const L = { locale };
  const yns = {
    ...L,
    options: [
      { value: 'yes', fr: 'Oui', en: 'Yes' },
      { value: 'no', fr: 'Non', en: 'No' },
      { value: 'unknown', fr: 'Je ne sais pas', en: 'Not sure' },
    ],
  };

  if (topic === 'voyage') {
    return {
      topicLabel: locale === 'en' ? 'Travel Health' : 'Santé voyage',
      questions: [
        qItem('voy_destination', 'context', 'text', 'Quelle(s) destination(s) visitez-vous (pays / régions) ?', 'Which destination(s) are you visiting (countries / regions)?', { ...L, placeholder: 'ex. Mexique (Riviera Maya), Thaïlande…', placeholderEn: 'e.g. Mexico (Riviera Maya), Thailand…' }),
        qItem('voy_departure', 'context', 'text', 'Date de départ approximative et durée du séjour :', 'Approximate departure date and length of stay:', { ...L, placeholder: 'ex. 15 janv., 2 semaines', placeholderEn: 'e.g. Jan 15, 2 weeks' }),
        qItem('voy_style', 'clinical', 'multi', 'Type d’hébergement ou d’activités prévues :', 'Planned accommodation type or activities:', {
          ...L,
          options: [
            { value: 'resort', fr: 'Tout-inclus / hôtel', en: 'Resort / hotel' },
            { value: 'urban', fr: 'Séjour urbain', en: 'Urban travel' },
            { value: 'rural', fr: 'Zone rurale / sac à dos', en: 'Rural / backpacking' },
            { value: 'altitude', fr: 'Haute altitude (> 2 500 m)', en: 'High altitude (> 2,500 m)' },
            { value: 'cruise', fr: 'Croisière', en: 'Cruise' },
          ],
        }),
        qItem('voy_vaccines', 'clinical', 'multi', 'Vaccins déjà reçus par le passé (si connus) :', 'Previous travel vaccines already received (if known):', {
          ...L,
          options: [
            { value: 'hepa', fr: 'Hépatite A', en: 'Hepatitis A' },
            { value: 'hepb', fr: 'Hépatite B', en: 'Hepatitis B' },
            { value: 'typhoid', fr: 'Typhoïde', en: 'Typhoid' },
            { value: 'yellow_fever', fr: 'Fièvre jaune', en: 'Yellow fever' },
            { value: 'tetanus', fr: 'Tétanos récent (< 10 ans)', en: 'Tetanus (< 10 yrs)' },
            { value: 'unknown', fr: 'Ne sais pas', en: 'Not sure' },
          ],
        }),
        qItem('voy_malaria', 'red_flags', 'yesno', 'Avez-vous déjà eu une réaction allergique grave à un vaccin ou prenez-vous un médicament immunosuppresseur ?', 'Have you ever had a severe allergic reaction to a vaccine, or do you take immunosuppressants?', { ...yns, redFlagIf: 'yes' }),
        qItem('voy_needs', 'tried', 'text', 'Préoccupations particulières (diarrhée du voyageur, paludisme, mal d’altitude, renouvellement) :', 'Specific concerns (traveler’s diarrhea, malaria, altitude sickness, refills):', L),
      ],
    };
  }

  if (topic === 'vaccination') {
    return {
      topicLabel: locale === 'en' ? 'Vaccination' : 'Vaccination',
      questions: [
        qItem('vax_target', 'clinical', 'multi', 'Quel(s) vaccin(s) souhaitez-vous recevoir ou vérifier ?', 'Which vaccine(s) would you like to receive or review?', {
          ...L,
          options: [
            { value: 'influenza', fr: 'Grippe (influenza)', en: 'Influenza (flu)' },
            { value: 'covid', fr: 'COVID-19', en: 'COVID-19' },
            { value: 'shingles', fr: 'Zona (Shingrix)', en: 'Shingles (Shingrix)' },
            { value: 'rsv', fr: 'VRS (virus respiratoire syncytial)', en: 'RSV' },
            { value: 'pneumo', fr: 'Pneumocoque', en: 'Pneumococcal' },
            { value: 'tdap', fr: 'Tétanos / dCaT', en: 'Tetanus / Tdap' },
            { value: 'hpv', fr: 'VPH', en: 'HPV' },
            { value: 'hep', fr: 'Hépatite A / B', en: 'Hepatitis A / B' },
          ],
        }),
        qItem('vax_dose', 'context', 'single', 'S’agit-il d’une première dose ou d’un rappel ?', 'Is this a first dose or a booster / follow-up dose?', {
          ...L,
          options: [
            { value: 'first', fr: 'Première dose / nouvelle série', en: 'First dose / new series' },
            { value: 'booster', fr: 'Rappel / 2e dose', en: 'Booster / 2nd dose' },
            { value: 'unsure', fr: 'À vérifier au dossier', en: 'Need pharmacy to check' },
          ],
        }),
        qItem('vax_anaphylaxis', 'red_flags', 'yesno', 'Avez-vous déjà eu une réaction allergique grave (anaphylaxie) après un vaccin antérieur ?', 'Have you ever had a severe allergic reaction (anaphylaxis) after a prior vaccine?', { ...yns, redFlagIf: 'yes' }),
        qItem('vax_fever', 'red_flags', 'yesno', 'Avez-vous de la fièvre (> 38,0 °C) ou une infection aiguë modérée à grave aujourd’hui ?', 'Do you have a fever (> 38.0 °C) or an acute moderate-to-severe illness today?', { ...yns, redFlagIf: 'yes' }),
        qItem('vax_bleed_immune', 'clinical', 'yesno', 'Prenez-vous un anticoagulant ou un traitement affectant le système immunitaire ?', 'Do you take a blood thinner or medication affecting your immune system?', yns),
        qItem('vax_notes', 'tried', 'text', 'Autre précision (lieu de vaccination souhaité, carnet antérieur) :', 'Additional note (preferred arm/timing, prior vaccine record):', L),
      ],
    };
  }

  if (topic === 'pharyngitis') {
    return {
      topicLabel: locale === 'en' ? 'Sore throat' : 'Mal de gorge',
      questions: [
        qItem('throat_breath', 'red_flags', 'yesno', 'Avez-vous une difficulté importante à respirer ?', 'Do you have significant difficulty breathing?', { ...yns, redFlagIf: 'yes' }),
        qItem('throat_trismus', 'red_flags', 'yesno', 'Avez-vous de la difficulté à ouvrir complètement la bouche ?', 'Do you have difficulty opening your mouth fully?', { ...yns, redFlagIf: 'yes' }),
        qItem('throat_saliva', 'red_flags', 'yesno', 'Êtes-vous incapable d’avaler votre salive ou votre voix est-elle étouffée (« patate chaude ») ?', 'Are you unable to swallow saliva or is your voice muffled?', { ...yns, redFlagIf: 'yes' }),
        qItem('throat_neck', 'red_flags', 'yesno', 'Avez-vous de la difficulté à pencher la tête vers l’avant ou une raideur de la nuque ?', 'Do you have neck stiffness or difficulty bending your head forward?', { ...yns, redFlagIf: 'yes' }),
        qItem('throat_fever', 'clinical', 'yesno', 'Avez-vous fait de la fièvre (≥ 38,0 °C) ?', 'Have you had a fever (≥ 38.0 °C)?', yns),
        qItem('throat_cough', 'clinical', 'yesno', 'Avez-vous de la toux ?', 'Do you have a cough?', yns),
        qItem('throat_nodes', 'clinical', 'yesno', 'Avez-vous des ganglions sensibles ou gonflés dans le cou ?', 'Do you have tender or swollen lymph nodes in your neck?', yns),
        qItem('throat_exudate', 'clinical', 'yesno', 'Avez-vous observé des plaques blanches ou un dépôt sur les amygdales ?', 'Have you noticed white patches or exudates on your tonsils?', yns),
        qItem('throat_course', 'context', 'single', 'Comment vos symptômes évoluent-ils ?', 'How are your symptoms evolving?', {
          ...L,
          options: [
            { value: 'worsening', fr: 'En aggravation', en: 'Getting worse' },
            { value: 'stable', fr: 'Stables', en: 'Stable' },
            { value: 'improving', fr: 'En amélioration', en: 'Improving' },
          ],
        }),
        qItem('throat_tried', 'tried', 'text', 'Qu’avez-vous déjà essayé pour vous soulager (ex. pastilles, Tylenol, Advil, eau salée) ?', 'What have you already tried for relief (e.g., lozenges, Tylenol, Advil, salt water)?', L),
      ],
    };
  }

  if (topic === 'uti') {
    return {
      topicLabel: locale === 'en' ? 'Urinary symptoms' : 'Symptômes urinaires',
      questions: [
        qItem('uti_flank', 'red_flags', 'yesno', 'Avez-vous une douleur dans le bas du dos / au flanc ou une fièvre / frissons ?', 'Do you have lower back / flank pain, fever, or chills?', { ...yns, redFlagIf: 'yes' }),
        qItem('uti_blood_nausea', 'red_flags', 'yesno', 'Avez-vous des nausées/vomissements ou du sang visible dans l’urine ?', 'Do you have nausea/vomiting or visible blood in your urine?', { ...yns, redFlagIf: 'yes' }),
        qItem('uti_burn_freq', 'clinical', 'yesno', 'Ressentez-vous une brûlure en urinant ou des envies fréquentes/urgentes d’uriner ?', 'Do you have burning on urination or frequent/urgent urination?', yns),
        qItem('uti_onset', 'context', 'text', 'Depuis quand ces symptômes sont-ils présents ?', 'When did these symptoms start?', { ...L, placeholder: 'ex. depuis 24 heures', placeholderEn: 'e.g. 24 hours ago' }),
        qItem('uti_recurrence', 'context', 'single', 'Avez-vous déjà eu une infection urinaire confirmée auparavant ?', 'Have you previously had a confirmed urinary tract infection?', {
          ...L,
          options: [
            { value: 'prior_yes', fr: 'Oui, il y a plus d’un mois', en: 'Yes, over a month ago' },
            { value: 'recent', fr: 'Oui, traitée récemment (< 30 jours)', en: 'Yes, treated recently (< 30 days)' },
            { value: 'never', fr: 'Non, jamais', en: 'No, never' },
          ],
        }),
        qItem('uti_tried', 'tried', 'text', 'Qu’avez-vous déjà pris pour soulager les symptômes ?', 'What have you already tried to relieve your symptoms?', L),
      ],
    };
  }

  if (topic === 'eye') {
    return {
      topicLabel: locale === 'en' ? 'Eye / conjunctivitis' : 'Œil / conjonctivite',
      questions: [
        qItem('eye_vision_pain', 'red_flags', 'yesno', 'Avez-vous une baisse de la vision, une douleur oculaire modérée à intense ou une sensibilité marquée à la lumière ?', 'Do you have decreased vision, moderate-to-severe eye pain, or marked sensitivity to light?', { ...yns, redFlagIf: 'yes' }),
        qItem('eye_contacts', 'red_flags', 'yesno', 'Portez-vous des verres de contact ?', 'Do you wear contact lenses?', { ...yns, redFlagIf: 'yes' }),
        qItem('eye_discharge', 'clinical', 'single', 'Quel type d’écoulement observez-vous ?', 'What type of discharge do you notice?', {
          ...L,
          options: [
            { value: 'clear', fr: 'Clair / larmoiement + démangeaisons', en: 'Clear / watery + itching' },
            { value: 'purulent', fr: 'Épais / jaunâtre (paupières collées)', en: 'Thick / yellowish (crusting eyelids)' },
            { value: 'none', fr: 'Aucun écoulement', en: 'No discharge' },
          ],
        }),
        qItem('eye_laterality', 'context', 'single', 'Un seul œil ou les deux yeux sont-ils touchés ?', 'Is one eye or both eyes affected?', {
          ...L,
          options: [
            { value: 'one', fr: 'Un seul œil', en: 'One eye' },
            { value: 'both', fr: 'Les deux yeux', en: 'Both eyes' },
          ],
        }),
        qItem('eye_tried', 'tried', 'text', 'Gouttes ou compresses déjà utilisées :', 'Eye drops or compresses already used:', L),
      ],
    };
  }

  if (topic === 'skin') {
    return {
      topicLabel: locale === 'en' ? 'Skin condition' : 'Peau / éruption',
      questions: [
        qItem('skin_urgent', 'red_flags', 'yesno', 'L’éruption s’accompagne-t-elle de fièvre, d’un gonflement des lèvres/visage ou de cloques proches des yeux ?', 'Is the rash accompanied by fever, facial/lip swelling, or blisters near your eyes?', { ...yns, redFlagIf: 'yes' }),
        qItem('skin_blisters', 'clinical', 'yesno', 'Observez-vous des vésicules / petites cloques groupées douloureuses d’un seul côté du corps ?', 'Are there painful grouped blisters/vesicles on one side of the body?', yns),
        qItem('skin_itch', 'clinical', 'yesno', 'Est-ce que cela démange ou brûle ?', 'Does it itch or burn?', yns),
        qItem('skin_location', 'context', 'text', 'Où se situent les lésions et depuis combien de temps ?', 'Where is the rash located and for how long?', L),
        qItem('skin_new', 'context', 'text', 'Nouveau médicament, savon, crème ou aliment introduit récemment ?', 'Any new medication, soap, cream, or food recently started?', L),
        qItem('skin_tried', 'tried', 'text', 'Crèmes ou antihistaminiques déjà essayés :', 'Creams or antihistamines already tried:', L),
      ],
    };
  }

  if (topic === 'respiratory') {
    return {
      topicLabel: locale === 'en' ? 'Respiratory / cough' : 'Respiratoire / toux',
      questions: [
        qItem('resp_dyspnea', 'red_flags', 'yesno', 'Avez-vous un essoufflement au repos, une douleur thoracique ou des crachats avec du sang ?', 'Do you have shortness of breath at rest, chest pain, or blood when coughing?', { ...yns, redFlagIf: 'yes' }),
        qItem('resp_fever', 'clinical', 'yesno', 'Avez-vous de la fièvre depuis plus de 48 heures ?', 'Have you had a fever for more than 48 hours?', yns),
        qItem('resp_asthma', 'clinical', 'yesno', 'Avez-vous un diagnostic d’asthme, de MPOC ou utilisez-vous une pompe ?', 'Do you have asthma/COPD or use an inhaler?', yns),
        qItem('resp_duration', 'context', 'text', 'Depuis combien de jours avez-vous ces symptômes ?', 'How many days have you had these symptoms?', L),
        qItem('resp_tried', 'tried', 'text', 'Médicaments en vente libre déjà essayés (ex. décongestionnant, sirop) :', 'Over-the-counter remedies already tried:', L),
      ],
    };
  }

  if (topic === 'gi') {
    return {
      topicLabel: locale === 'en' ? 'Digestive symptoms' : 'Symptômes digestifs',
      questions: [
        qItem('gi_redflag', 'red_flags', 'yesno', 'Avez-vous du sang dans les selles/vomissements, une douleur abdominale intense ou une incapacité à garder les liquides ?', 'Do you have blood in stool/vomit, severe abdominal pain, or inability to keep fluids down?', { ...yns, redFlagIf: 'yes' }),
        qItem('gi_onset', 'context', 'text', 'Depuis quand les symptômes ont-ils commencé et quelle est leur fréquence ?', 'When did symptoms start and how frequent are they?', L),
        qItem('gi_trigger', 'clinical', 'text', 'Lien avec un repas, un antibiotique récent ou un voyage ?', 'Link to a meal, recent antibiotic, or travel?', L),
        qItem('gi_tried', 'tried', 'text', 'Solutions déjà essayées (hydratation, antiacide, etc.) :', 'What have you already tried (hydration, antacid, etc.)?', L),
      ],
    };
  }

  // General / pain fallback
  return {
    topicLabel: topic === 'pain'
      ? (locale === 'en' ? 'Pain assessment' : 'Douleur')
      : (locale === 'en' ? 'Clinical assessment' : 'Évaluation clinique'),
    questions: [
      qItem('gen_redflag', 'red_flags', 'yesno', 'Avez-vous des signes sévères ou soudains (douleur thoracique, essoufflement, confusion, faiblesse d’un côté, fièvre élevée) ?', 'Do you have severe or sudden warning signs (chest pain, shortness of breath, confusion, one-sided weakness, high fever)?', { ...yns, redFlagIf: 'yes' }),
      qItem('gen_onset', 'context', 'text', 'Depuis quand ce problème est-il apparu et comment évolue-t-il ?', 'When did this start and how is it changing?', L),
      qItem('gen_intensity', 'clinical', 'scale', 'Intensité de la gêne (0 = aucune, 10 = maximale) :', 'Discomfort intensity (0 = none, 10 = worst):', L),
      qItem('gen_associated', 'clinical', 'text', 'Autres symptômes associés ou éléments importants à signaler :', 'Other associated symptoms or helpful context:', L),
      qItem('gen_tried', 'tried', 'text', 'Qu’avez-vous déjà essayé jusqu’ici ?', 'What have you already tried so far?', L),
    ],
  };
}

function sanitizeAiQuestions(rawQuestions, locale) {
  if (!Array.isArray(rawQuestions) || rawQuestions.length < 3) return null;
  const out = [];
  for (const item of rawQuestions.slice(0, 10)) {
    if (!isObj(item)) continue;
    const label = cleanStr(item.label || item.question || '', 240);
    if (label.length < 5) continue;
    const type = QUESTION_TYPES.has(item.type) ? item.type : 'yesno';
    const group = QUESTION_GROUPS.has(item.group) ? item.group : 'clinical';
    const entry = {
      id: cleanStr(String(item.id || `ai_q_${out.length + 1}`), 48).replace(/[^a-z0-9_-]/gi, '_') || `ai_q_${out.length + 1}`,
      group,
      type,
      label,
    };
    if (type === 'yesno') {
      entry.options = [
        { value: 'yes', label: locale === 'en' ? 'Yes' : 'Oui' },
        { value: 'no', label: locale === 'en' ? 'No' : 'Non' },
        { value: 'unknown', label: locale === 'en' ? 'Not sure' : 'Je ne sais pas' },
      ];
      if (group === 'red_flags' || item.redFlagIf === 'yes') entry.redFlagIf = 'yes';
    } else if ((type === 'single' || type === 'multi') && Array.isArray(item.options) && item.options.length >= 2) {
      entry.options = item.options.slice(0, 10).map((opt, idx) => {
        if (typeof opt === 'string') return { value: `opt_${idx + 1}`, label: cleanStr(opt, 100) };
        return {
          value: cleanStr(String(opt?.value || `opt_${idx + 1}`), 48),
          label: cleanStr(String(opt?.label || opt?.value || ''), 100),
        };
      }).filter((opt) => opt.label);
      if (entry.options.length < 2) entry.type = 'text';
    }
    if (item.placeholder) entry.placeholder = cleanStr(String(item.placeholder), 120);
    out.push(entry);
  }
  return out.length >= 3 ? out : null;
}

/**
 * Generate tailored intake follow-up questions for a patient's category and motif.
 * Uses OpenCode Go DeepSeek V4.1 Flash (reasoning_effort: 'low') when OPENCODE_GO_API_KEY
 * is set, falling back deterministically to structured Quebec pharmacy protocols.
 */
export async function generateAdaptiveQuestions(input = {}, { env = null, fetchImpl = fetch } = {}) {
  const scrubbed = scrubClinicalPayloadForAi(input);
  const { locale, category, motif } = scrubbed;
  const topic = detectConsultationTopic(motif, category);
  const fallback = deterministicQuestions(topic, locale);

  const disclaimer = locale === 'en'
    ? 'Questions are for pharmacist preparation only and do not establish a diagnosis.'
    : 'Ces questions préparent l’évaluation du pharmacien et ne remplacent pas un avis clinique.';

  const systemPrompt = locale === 'en'
    ? 'You are a Quebec clinical pharmacist. Output STRICT compact JSON only with keys: topicLabel (short string) and questions (5 to 7 short focused questions). Each question item: id, group ("red_flags"|"clinical"|"context"|"tried"), label (patient-friendly), type ("yesno"|"single"|"multi"|"text"|"scale"), redFlagIf ("yes" if group==="red_flags"), options (for single/multi: [{value, label}]). Red flags first, then clinical criteria, context, tried.'
    : 'Tu es un pharmacien clinicien au Québec. Réponds UNIQUEMENT en JSON compact valide avec topicLabel (string court) et questions (5 à 7 questions courtes : id, group ("red_flags"|"clinical"|"context"|"tried"), label, type ("yesno"|"single"|"multi"|"text"|"scale"), redFlagIf ("yes" si red_flags), options ([{value, label}] pour single/multi)). Signes d’alarme d’abord, puis critères cliniques, contexte, mesures essayées.';

  const userPrompt = JSON.stringify({
    category,
    motif: motif || fallback.topicLabel,
    locale,
  });

  const aiReply = await callOpenCodeGo({
    env,
    fetchImpl,
    maxTokens: 4000,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  });

  const aiQuestions = sanitizeAiQuestions(aiReply?.questions, locale);
  if (aiQuestions) {
    return {
      ok: true,
      source: 'opencode-go',
      model: String(env?.OPENCODE_GO_MODEL || OPENCODE_GO_DEFAULT_MODEL),
      category,
      topicLabel: cleanStr(aiReply.topicLabel || fallback.topicLabel, 100) || fallback.topicLabel,
      questions: aiQuestions,
      disclaimer,
      privacyNotice: AI_PRIVACY_NOTICE,
    };
  }

  return {
    ok: true,
    source: 'protocol-local',
    model: 'protocol-qc-v1',
    category,
    topicLabel: fallback.topicLabel,
    questions: fallback.questions,
    disclaimer,
    privacyNotice: AI_PRIVACY_NOTICE,
  };
}

export function gatherCandidateCatalogReferences(scrubbed, topic) {
  const queriesByTopic = {
    pharyngitis: ['pharyngite', 'streptocoque', 'INESSS', 'gorge'],
    uti: ['infection urinaire', 'cystite', 'INESSS', 'condition mineure'],
    eye: ['conjonctivite', 'oculaire', 'INESSS'],
    skin: ['dermatite', 'zona', 'urticaire', 'peau'],
    respiratory: ['asthme', 'toux', 'MPOC', 'sinusite'],
    gi: ['diarrhee', 'reflux', 'gastro'],
    voyage: ['voyage', 'vaccin', 'paludisme', 'protocole'],
    vaccination: ['PIQ', 'immunisation', 'vaccin', 'vaccination'],
    pain: ['douleur', 'migraine', 'aines', 'INESSS'],
    general: ['INESSS', 'OPQ', 'condition mineure', 'RXVigilance'],
  };
  const terms = [
    ...(queriesByTopic[topic] ?? []),
    scrubbed.motif.split(/\s+/).filter((w) => w.length >= 4).slice(0, 3),
  ].flat();

  const seen = new Set();
  const picked = [];
  for (const term of terms) {
    const matches = searchReferences(REFERENCES_CATALOG, { query: term });
    for (const ref of matches) {
      if (seen.has(ref.id)) continue;
      seen.add(ref.id);
      picked.push(ref);
      if (picked.length >= 8) return picked;
    }
  }
  for (const ref of REFERENCES_CATALOG.references ?? []) {
    if (seen.has(ref.id)) continue;
    seen.add(ref.id);
    picked.push(ref);
    if (picked.length >= 6) break;
  }
  return picked;
}

function computeClinicalSignals(scrubbed, topic) {
  const redFlagsPresent = [];
  for (const qa of scrubbed.dynamicQa) {
    const ansFold = fold(qa.answer);
    if (qa.isRedFlag && (ansFold === 'oui' || ansFold === 'yes' || ansFold.startsWith('oui ') || ansFold.startsWith('yes '))) {
      redFlagsPresent.push(`${qa.question} (${qa.answer})`);
    }
  }

  const scores = [];
  if (topic === 'pharyngitis') {
    let centor = 0;
    const qaMap = new Map(scrubbed.dynamicQa.map((q) => [q.id, fold(q.answer)]));
    const hasYes = (id) => ['oui', 'yes'].includes(qaMap.get(id) ?? '');
    if (hasYes('throat_fever')) centor += 1;
    if (qaMap.get('throat_cough') === 'non' || qaMap.get('throat_cough') === 'no') centor += 1;
    if (hasYes('throat_nodes')) centor += 1;
    if (hasYes('throat_exudate')) centor += 1;
    let ageAdj = 0;
    if (scrubbed.ageYears !== null) {
      if (scrubbed.ageYears >= 3 && scrubbed.ageYears <= 14) ageAdj = 1;
      else if (scrubbed.ageYears >= 45) ageAdj = -1;
    }
    const mcisaac = centor + ageAdj;
    const finalScore = scrubbed.ageYears !== null ? mcisaac : centor;
    const scoreName = scrubbed.ageYears !== null ? 'Score de McIsaac (Centor ajusté âge)' : 'Score de Centor (critères cliniques)';
    scores.push({
      id: 'centor_mcisaac',
      name: scoreName,
      label: scoreName,
      score: finalScore,
      max: scrubbed.ageYears !== null ? 5 : 4,
      value: String(finalScore),
      interpretation: finalScore <= 1
        ? 'Risque très faible (< 10 %) d’infection à streptocoque du groupe A.'
        : finalScore <= 3
          ? 'Risque intermédiaire — test rapide antigénique (RADT) indiqué avant toute antibiothérapie.'
          : 'Risque élevé — test rapide streptococcique indiqué selon protocole québécois.',
    });
  }

  const attentionPoints = [...redFlagsPresent];
  if (!scrubbed.allergies || /voir dossier|non pr|unknown/i.test(scrubbed.allergies)) {
    attentionPoints.push(scrubbed.locale === 'en' ? 'Verify allergies in pharmacy profile' : 'Allergies à valider au dossier pharmacie');
  } else if (!/aucun|none|non/i.test(scrubbed.allergies)) {
    attentionPoints.push(`${scrubbed.locale === 'en' ? 'Reported allergy' : 'Allergie déclarée'} : ${scrubbed.allergies}`);
  }
  if (/oui|yes/i.test(scrubbed.pregnant)) {
    attentionPoints.push(scrubbed.locale === 'en' ? 'Pregnancy reported — check teratogenicity / PL 31 eligibility' : 'Grossesse déclarée — vérifier innocuité et encadrement');
  }
  if (/oui|yes/i.test(scrubbed.breastfeeding)) {
    attentionPoints.push(scrubbed.locale === 'en' ? 'Breastfeeding reported — check lactation compatibility' : 'Allaitement déclaré — vérifier compatibilité');
  }
  if (scrubbed.pharmacistClarification) {
    attentionPoints.push(`Précision ajoutée : ${scrubbed.pharmacistClarification}`);
  }

  return { redFlagsPresent, scores, attentionPoints: [...new Set(attentionPoints)].slice(0, 6) };
}

function verifyCatalogReferences(rawRefs, fallbackCandidates, motif) {
  const byId = new Map((REFERENCES_CATALOG.references ?? []).map((r) => [r.id, r]));
  const byUrl = new Map((REFERENCES_CATALOG.references ?? []).map((r) => [r.url, r]));
  const verified = [];
  const seen = new Set();

  if (Array.isArray(rawRefs)) {
    for (const entry of rawRefs.slice(0, 6)) {
      const refObj = (isObj(entry) && (byId.get(entry.id) || byUrl.get(entry.url)))
        || (typeof entry === 'string' && (byId.get(entry) || byUrl.get(entry)));
      if (!refObj || seen.has(refObj.id)) continue;
      seen.add(refObj.id);
      verified.push({
        id: refObj.id,
        title: refObj.title,
        authority: refObj.authority,
        url: refObj.url,
        accessType: refObj.accessType,
        whyRelevant: cleanStr(isObj(entry) ? entry.whyRelevant || '' : '', 240)
          || `Référence officielle ${refObj.authority} pertinente pour : ${motif || refObj.category}.`,
      });
    }
  }

  for (const refObj of fallbackCandidates) {
    if (verified.length >= 4) break;
    if (seen.has(refObj.id)) continue;
    seen.add(refObj.id);
    verified.push({
      id: refObj.id,
      title: refObj.title,
      authority: refObj.authority,
      url: refObj.url,
      accessType: refObj.accessType,
      whyRelevant: `Référence officielle (${refObj.authority}) issue du catalogue Boîte à outils PharmaSoins.`,
    });
  }
  return verified;
}

const TRIAGE_LABELS = {
  fr: {
    'pharmacy-treatable': 'Traitable en pharmacie',
    'further-assessment': 'Évaluation complémentaire requise',
    'medical-referral': 'Référence médicale recommandée',
    'emergency-911': 'Urgence / 911',
  },
  en: {
    'pharmacy-treatable': 'Manageable in pharmacy',
    'further-assessment': 'Further assessment needed',
    'medical-referral': 'Medical referral advised',
    'emergency-911': 'Emergency / 911',
  },
};

function deterministicAnalysis(scrubbed, topic, signals, candidateRefs, aqppCandidates = []) {
  const isEn = scrubbed.locale === 'en';
  const hasRedFlag = signals.redFlagsPresent.length > 0;
  let triage = hasRedFlag ? 'medical-referral' : 'further-assessment';
  let headline = isEn ? 'Pharmacist clinical verification recommended' : 'Validation clinique en pharmacie requise';
  let rationale = '';

  if (hasRedFlag) {
    const severeEmergency = /respirer|detresse|poitrine|thoracique|avaler.*salive|baver|confusion|anaphylax|breathing|chest pain|drooling|swallowing|syncope/i
      .test(fold(signals.redFlagsPresent.join(' ')));
    triage = severeEmergency ? 'emergency-911' : 'medical-referral';
    headline = severeEmergency
      ? (isEn ? 'Emergency red flag — refer to urgent care / 911 immediately' : 'Drapeau rouge — orientation immédiate (911 / urgence)')
      : (isEn ? 'Warning signs reported — prompt medical assessment' : 'Signaux d’alarme présents — orientation médicale');
    rationale = isEn
      ? `Patient reported ${signals.redFlagsPresent.length} red-flag sign(s). Confirm severity immediately before management.`
      : `${signals.redFlagsPresent.length} signal(aux) d’alarme signalé(s). Confirmer la sévérité avant toute prise en charge.`;
  } else if (topic === 'pharyngitis') {
    const scoreVal = Number(signals.scores[0]?.value ?? 0);
    if (scoreVal <= 1) {
      triage = 'pharmacy-treatable';
      headline = isEn ? 'Likely viral pharyngitis (low Centor score)' : 'Pharyngite aiguë probablement virale';
      rationale = isEn
        ? 'Low Centor/McIsaac score and no red flags; symptomatic relief and safety netting after profile verification.'
        : 'Score de Centor faible sans signal d’alarme : mesures de confort et validation allergies/DSQ.';
    } else {
      triage = 'further-assessment';
      headline = isEn ? 'Possible strep pharyngitis — rapid strep test indicated' : 'Pharyngite à évaluer — test streptococcique (RADT) indiqué';
      rationale = isEn
        ? 'Centor/McIsaac score supports an on-site rapid strep test under Quebec protocol before prescribing.'
        : 'Critères de Centor/McIsaac en faveur d’un test rapide antigénique (RADT) selon le protocole québécois.';
    }
  } else if (topic === 'voyage') {
    triage = 'pharmacy-treatable';
    headline = isEn ? 'Travel health pre-departure consultation' : 'Santé voyage — évaluation pré-départ';
    rationale = isEn
      ? 'Review destination risks, vaccine intervals and chemoprophylaxis eligibility against profile.'
      : 'Valider risques selon destination, carnet vaccinal et prophylaxie admissible au dossier.';
  } else if (topic === 'vaccination') {
    triage = 'pharmacy-treatable';
    headline = isEn ? 'Vaccination eligibility & PIQ screening' : 'Admissibilité vaccinale et dépistage (PIQ)';
    rationale = isEn
      ? 'Verify Quebec immunization registry, dose intervals and clinical precautions (anticoagulants, allergies).'
      : 'Vérifier registre vaccinal (PIQ), intervalles entre doses et précautions cliniques.';
  } else {
    triage = 'further-assessment';
    headline = isEn
      ? `Targeted assessment: ${scrubbed.motif || topic}`
      : `Évaluation ciblée : ${scrubbed.motif || topic}`;
    rationale = isEn
      ? 'No immediate red flags. Complete DSQ profile review, verify allergies and confirm PL 31 / PL 67 scope.'
      : 'Aucun signal d’alarme immédiat. Valider DSQ, allergies et encadrement clinique (PL 31 / PL 67).';
  }

  const factsUsed = [
    scrubbed.motif ? `Motif : ${scrubbed.motif}` : null,
    scrubbed.ageYears !== null ? `Âge : ${scrubbed.ageYears} ans` : null,
    scrubbed.sex ? `Sexe : ${scrubbed.sex}` : null,
    scrubbed.allergies ? `Allergies : ${scrubbed.allergies}` : 'Allergies : non documentées',
    ...scrubbed.dynamicQa.slice(0, 6).map((q) => `${q.question} → ${q.answer}`),
    scrubbed.pharmacistClarification ? `Note pharmacien : ${scrubbed.pharmacistClarification}` : null,
  ].filter(Boolean);

  const reasoningSteps = [
    `1. Triage sécurité : ${hasRedFlag ? 'Signal d’alarme détecté — orientation prioritaire.' : 'Aucun signal d’alarme majeur rapporté par le patient.'}`,
    signals.scores.length
      ? `2. Score clinique : ${signals.scores.map((s) => `${s.label} = ${s.value} (${s.interpretation})`).join(' ; ')}.`
      : `2. Contexte thérapeutique : profil clinique examiné pour ${scrubbed.category}.`,
    '3. Conduite clinique : croiser avec les allergies, le dossier médicament (DSQ) et les lignes directrices québécoises (INESSS / OPQ / PIQ).',
  ];

  const missingInfo = [];
  if (!scrubbed.allergies) missingInfo.push('Statut allergique confirmé au dossier pharmacie');
  if (!scrubbed.medsChanged && !scrubbed.otherPharmacy) missingInfo.push('Liste complète des médicaments actifs (DSQ)');
  if (scrubbed.ageYears === null) missingInfo.push('Âge / date de naissance pour posologie exacte');
  if (!scrubbed.dynamicQa.length) missingInfo.push('Questions cliniques ciblées complémentaires');

  const planRapide = hasRedFlag
    ? [
        { id: 'plan_1', category: 'Triage', label: 'Évaluer immédiatement les signaux d’alarme et orienter (911/urgence si confirmé)', detail: cleanStr(signals.redFlagsPresent[0] || '', 95), selected: true },
        { id: 'plan_2', category: 'Vérification', label: 'Confirmer allergies et médication active au DSQ avant tout conseil', detail: '', selected: true },
        { id: 'plan_3', category: 'Documentation', label: 'Consigner l’orientation et les consignes de retour remises', detail: '', selected: true },
      ]
    : [
        { id: 'plan_1', category: 'Évaluation', label: 'Valider profil DSQ complet, allergies et intolérances', detail: '', selected: true },
        { id: 'plan_2', category: 'Décision', label: topic === 'pharyngitis' && Number(signals.scores[0]?.value ?? 0) > 1 ? 'Réaliser le test rapide streptococcique (RADT) selon protocole INESSS' : 'Confirmer options non pharm. et pharm. (MVL ou PL 31 / PL 67)', detail: '', selected: true },
        { id: 'plan_3', category: 'Conseils', label: 'Remettre consignes, signaux d’alarme (48-72 h) et suivi requis', detail: '', selected: true },
      ];

  const patientSummaryLines = [
    scrubbed.motif ? `Motif : ${scrubbed.motif}` : null,
    scrubbed.dynamicQa.slice(0, 4).map((q) => `• ${q.question} : ${q.answer}`).join('\n') || null,
    scrubbed.tried ? `Déjà essayé : ${scrubbed.tried}` : null,
  ].filter(Boolean);

  const topAqpp = aqppCandidates[0] ?? {
    rule: 'Règle 41',
    title: 'Demande de consultation pharmacologique',
    defaultStatus: 'verify-criteria',
    conditionsToVerify: ['Vérifier l’admissibilité RGAM et l’inscription au dossier selon l’acte posé.'],
    exclusions: [],
    sourceRef: 'AQPP–MSSS',
  };
  const claimStatus = topAqpp.defaultStatus || 'verify-criteria';
  const CLAIM_LABELS = {
    'potentially-claimable': isEn ? 'Potentially claimable (AQPP/RAMQ)' : 'Potentiellement réclamable (AQPP/RAMQ)',
    'verify-criteria': isEn ? 'Criteria to verify at counter' : 'Critères à vérifier au comptoir',
    'non-claimable': isEn ? 'Generally non-claimable RGAM' : 'Généralement non réclamable RGAM',
  };

  return {
    decisionRapide: {
      triage,
      triageLabel: TRIAGE_LABELS[scrubbed.locale][triage],
      headline: cleanStr(headline, 95),
      rationale: cleanStr(rationale, 240),
      attentionPoints: signals.attentionPoints.map((x) => cleanStr(x, 120)).slice(0, 3),
      scores: signals.scores,
    },
    claimability: {
      status: claimStatus,
      statusLabel: CLAIM_LABELS[claimStatus] || CLAIM_LABELS['verify-criteria'],
      rule: topAqpp.rule,
      title: topAqpp.title,
      rationale: cleanStr(topAqpp.matchReason || `${topAqpp.rule} — ${topAqpp.title}`, 220),
      conditionsToVerify: (topAqpp.conditionsToVerify ?? []).slice(0, 4),
      exclusions: (topAqpp.exclusions ?? []).slice(0, 3),
      sourceRef: topAqpp.sourceRef || 'AQPP–MSSS',
      disclaimer: AQPP_DISCLAIMER,
    },
    patientSummary: patientSummaryLines.join('\n'),
    planRapide: planRapide.slice(0, 4).map((p) => ({
      ...p,
      label: cleanStr(p.label, 110),
      detail: cleanStr(p.detail, 100),
    })),
    explainer: {
      factsUsed,
      reasoningSteps,
      missingInfo,
      disclaimer: isEn
        ? 'Clinical decision support for Quebec pharmacists only. Never replaces professional judgment.'
        : 'Outil d’aide à la décision — le pharmacien vérifie l’applicabilité clinique au dossier complet.',
    },
    references: verifyCatalogReferences([], candidateRefs, scrubbed.motif),
  };
}

/**
 * Generate Décision rapide, Plan rapide, AQPP/RAMQ claimability RAG, verified official references
 * and transparent explainer for a pharmacist dossier. Scrubs ALL PII locally before any AI call.
 */
export async function analyzeConsultation(input = {}, { env = null, fetchImpl = fetch } = {}) {
  const scrubbed = scrubClinicalPayloadForAi(input);
  const topic = detectConsultationTopic(scrubbed.motif, scrubbed.category);
  const signals = computeClinicalSignals(scrubbed, topic);
  const candidateRefs = gatherCandidateCatalogReferences(scrubbed, topic);
  const aqppCandidates = matchAqppClaimabilityRules(scrubbed, topic);
  const fallback = deterministicAnalysis(scrubbed, topic, signals, candidateRefs, aqppCandidates);

  const catalogOptions = candidateRefs.map((r) => ({
    id: r.id,
    title: r.title,
    authority: r.authority,
    url: r.url,
    category: r.category,
  }));

  const systemPrompt = scrubbed.locale === 'en'
    ? 'You assist a Quebec community pharmacist. From de-identified clinical facts, closed `catalogCandidates` and `aqppCandidates`, output STRICT JSON ONLY: patientSummary (concise string), decisionRapide ({ triage: "pharmacy-treatable"|"further-assessment"|"medical-referral"|"emergency-911", headline (<=90 chars), rationale (1-2 crisp sentences, <=220 chars), attentionPoints (max 3 short strings) }), claimability ({ status: "potentially-claimable"|"verify-criteria"|"non-claimable", rule, title, rationale (<=200 chars), conditionsToVerify (max 3 strings) }), planRapide (3-4 short items { id, category, label (<=105 chars), detail (<=95 chars) }), explainer ({ factsUsed, reasoningSteps, missingInfo }), references ([{ id, whyRelevant }] choosing ONLY ids from catalogCandidates).'
    : 'Tu assistes un pharmacien communautaire au Québec (INESSS / OPQ / AQPP-MSSS / PL 67). Tu reçois UNIQUEMENT des faits dépersonnalisés, `catalogCandidates` (Boîte à outils) et `aqppCandidates` (règles AQPP/RAMQ). Sois TRÈS CONCIS dans Décision rapide. Réponds UNIQUEMENT en JSON valide : patientSummary (court résumé), decisionRapide ({ triage: "pharmacy-treatable"|"further-assessment"|"medical-referral"|"emergency-911", headline (max 90 car.), rationale (1-2 phrases courtes max 220 car.), attentionPoints (max 3 points brefs) }), claimability ({ status: "potentially-claimable"|"verify-criteria"|"non-claimable", rule (ex. "Règle 30"), title, rationale (max 200 car.), conditionsToVerify (max 3 conditions brèves) }), planRapide (3 à 4 actions { id, category, label (max 105 car.), detail (max 95 car.) }), explainer ({ factsUsed, reasoningSteps, missingInfo }), references ([{ id, whyRelevant }] en choisissant UNIQUEMENT des `id` de catalogCandidates).';

  const aiReply = await callOpenCodeGo({
    env,
    fetchImpl,
    maxTokens: 3200,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: JSON.stringify({
          clinicalFacts: scrubbed,
          computedSignals: signals,
          catalogCandidates: catalogOptions,
          aqppCandidates: aqppCandidates.map((r) => ({
            rule: r.rule,
            title: r.title,
            category: r.category,
            defaultStatus: r.defaultStatus,
            conditionsToVerify: r.conditionsToVerify,
            exclusions: r.exclusions,
          })),
        }),
      },
    ],
  });

  const VALID_CLAIM_STATUS = new Set(['potentially-claimable', 'verify-criteria', 'non-claimable']);
  if (aiReply && isObj(aiReply.decisionRapide)) {
    const rawTriage = String(aiReply.decisionRapide.triage ?? '').trim();
    const triage = TRIAGE_LEVELS.has(rawTriage) ? rawTriage : fallback.decisionRapide.triage;
    const planItems = Array.isArray(aiReply.planRapide) && aiReply.planRapide.length
      ? aiReply.planRapide.slice(0, 4).filter(isObj).map((p, idx) => ({
          id: cleanStr(String(p.id || `plan_${idx + 1}`), 48) || `plan_${idx + 1}`,
          category: cleanStr(String(p.category || 'Action'), 40),
          label: cleanStr(String(p.label || ''), 110),
          detail: cleanStr(String(p.detail || ''), 100),
          selected: true,
        })).filter((p) => p.label)
      : fallback.planRapide;

    const rawClaim = isObj(aiReply.claimability) ? aiReply.claimability : null;
    const matchedAqpp = rawClaim?.rule
      ? aqppCandidates.find((r) => fold(r.rule) === fold(rawClaim.rule))
      : null;
    const claimStatus = VALID_CLAIM_STATUS.has(String(rawClaim?.status ?? '').trim())
      ? String(rawClaim.status).trim()
      : (matchedAqpp?.defaultStatus || fallback.claimability.status);
    const CLAIM_LABELS_MAP = scrubbed.locale === 'en'
      ? {
          'potentially-claimable': 'Potentially claimable (AQPP/RAMQ)',
          'verify-criteria': 'Criteria to verify at counter',
          'non-claimable': 'Generally non-claimable RGAM',
        }
      : {
          'potentially-claimable': 'Potentiellement réclamable (AQPP/RAMQ)',
          'verify-criteria': 'Critères à vérifier au comptoir',
          'non-claimable': 'Généralement non réclamable RGAM',
        };

    return {
      ok: true,
      source: 'opencode-go',
      model: String(env?.OPENCODE_GO_MODEL || OPENCODE_GO_DEFAULT_MODEL),
      privacyNotice: AI_PRIVACY_NOTICE,
      patientSummary: cleanStr(String(aiReply.patientSummary || fallback.patientSummary), 1200) || fallback.patientSummary,
      decisionRapide: {
        triage,
        triageLabel: TRIAGE_LABELS[scrubbed.locale][triage],
        headline: cleanStr(String(aiReply.decisionRapide.headline || fallback.decisionRapide.headline), 95),
        rationale: cleanStr(String(aiReply.decisionRapide.rationale || fallback.decisionRapide.rationale), 240),
        attentionPoints: Array.isArray(aiReply.decisionRapide.attentionPoints)
          ? aiReply.decisionRapide.attentionPoints.map((x) => cleanStr(String(x), 120)).filter(Boolean).slice(0, 3)
          : fallback.decisionRapide.attentionPoints,
        scores: signals.scores,
      },
      claimability: {
        status: claimStatus,
        statusLabel: CLAIM_LABELS_MAP[claimStatus] || fallback.claimability.statusLabel,
        rule: cleanStr(String(rawClaim?.rule || matchedAqpp?.rule || fallback.claimability.rule), 60),
        title: cleanStr(String(rawClaim?.title || matchedAqpp?.title || fallback.claimability.title), 140),
        rationale: cleanStr(String(rawClaim?.rationale || fallback.claimability.rationale), 240),
        conditionsToVerify: Array.isArray(rawClaim?.conditionsToVerify) && rawClaim.conditionsToVerify.length
          ? rawClaim.conditionsToVerify.map((x) => cleanStr(String(x), 140)).filter(Boolean).slice(0, 4)
          : fallback.claimability.conditionsToVerify,
        exclusions: matchedAqpp?.exclusions ?? fallback.claimability.exclusions,
        sourceRef: matchedAqpp?.sourceRef || fallback.claimability.sourceRef,
        disclaimer: AQPP_DISCLAIMER,
      },
      planRapide: planItems.length ? planItems : fallback.planRapide,
      explainer: {
        factsUsed: Array.isArray(aiReply.explainer?.factsUsed) && aiReply.explainer.factsUsed.length
          ? aiReply.explainer.factsUsed.map((x) => cleanStr(String(x), 240)).filter(Boolean).slice(0, 10)
          : fallback.explainer.factsUsed,
        reasoningSteps: Array.isArray(aiReply.explainer?.reasoningSteps) && aiReply.explainer.reasoningSteps.length
          ? aiReply.explainer.reasoningSteps.map((x) => cleanStr(String(x), 320)).filter(Boolean).slice(0, 8)
          : fallback.explainer.reasoningSteps,
        missingInfo: Array.isArray(aiReply.explainer?.missingInfo)
          ? aiReply.explainer.missingInfo.map((x) => cleanStr(String(x), 220)).filter(Boolean).slice(0, 6)
          : fallback.explainer.missingInfo,
        disclaimer: fallback.explainer.disclaimer,
      },
      references: verifyCatalogReferences(aiReply.references, candidateRefs, scrubbed.motif),
    };
  }

  return {
    ok: true,
    source: 'protocol-local',
    model: 'protocol-qc-v1',
    privacyNotice: AI_PRIVACY_NOTICE,
    ...fallback,
  };
}
