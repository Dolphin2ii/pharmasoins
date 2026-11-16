// Synthetic-only consultation questionnaire. Two layers: a private layer that never leaves the
// server except to the authenticated pharmacist, and the consultation layer that is the assistant's
// territory and appears in the case summary. Codes, never labels, are stored.
export const LOCALES = ['fr', 'en', 'vi', 'zh-Hans', 'zh-Hant', 'es', 'el', 'it'];
export const AUTHORED_LOCALES = ['fr', 'en'];
export const SCHEMA_VERSION = 'consultation-v1';
export const STATUSES = ['draft', 'interviewing', 'submitted', 'booked', 'completed', 'cancelled'];
// The only red-flag values a provider turn may return. Codes are stored; the server renders the
// localized label, so no model-authored prose can reach the summary, the transcript or the print.
export const RED_FLAG_CODES = Object.freeze([
  'chest-pain', 'dyspnea', 'neuro-deficit', 'severe-bleeding', 'anaphylaxis',
  'suicidal-ideation', 'severe-abdominal-pain', 'infant-fever', 'suspected-overdose',
  'pregnancy-emergency', 'other-urgent',
]);
export function isRedFlagCode(value) {
  return typeof value === 'string' && RED_FLAG_CODES.includes(value);
}
export const STATUS_LABELS = {
  draft: 'draft', interviewing: 'interviewing', submitted: 'submitted',
  booked: 'booked', completed: 'completed', cancelled: 'cancelled',
};

const ENUM = (...values) => ({ kind: 'enum', values });
const TEXT = (max) => ({ kind: 'text', max });
const NUMBER = (min, max) => ({ kind: 'number', min, max });

// Private layer. Server-side only: never in a conversation, an assistant payload, a summary, a
// notification or a print/PDF export. The assistant receives presence booleans only.
export const PRIVATE_FIELDS = {
  fullName: TEXT(120),
  dateOfBirth: TEXT(10),
  ramq: TEXT(14),
  sex: ENUM('female', 'male', 'other', 'undisclosed'),
  address: TEXT(300),
  phone: TEXT(40),
  phoneAlt: TEXT(40),
  insurer: TEXT(120),
  weightKg: NUMBER(0, 400),
  heightCm: NUMBER(0, 300),
  allergies: TEXT(1000),
  pregnant: ENUM('yes', 'no', 'not-applicable', 'undisclosed'),
  breastfeeding: ENUM('yes', 'no', 'not-applicable', 'undisclosed'),
  physician: TEXT(120),
  emergencyContact: TEXT(200),
  limitations: TEXT(1000),
};
export const PRIVATE_REQUIRED = ['fullName'];

// Consultation layer, following the OPQ forms summarised in the plan.
export const CONSULTATION_QUESTIONS = [
  { id: 'reason', ...TEXT(1000), required: true },
  { id: 'forSelf', ...ENUM('self', 'other') },
  { id: 'alreadyConsulted', ...ENUM('yes', 'no', 'unknown') },
  { id: 'familyDoctorAware', ...ENUM('yes', 'no', 'unknown') },
  { id: 'product', ...TEXT(300) },
  { id: 'productRecommendedBy', ...TEXT(200) },
  { id: 'onset', ...TEXT(200) },
  { id: 'course', ...ENUM('sudden', 'progressive', 'unknown') },
  { id: 'location', ...TEXT(200) },
  { id: 'quality', ...TEXT(200) },
  { id: 'intensity', ...NUMBER(0, 10) },
  { id: 'onsetCircumstances', ...TEXT(300) },
  { id: 'aggravating', ...TEXT(300) },
  { id: 'relieving', ...TEXT(300) },
  { id: 'associated', ...TEXT(1000) },
  { id: 'labs', ...TEXT(500) },
  { id: 'tried', ...TEXT(1000) },
  { id: 'preferences', ...TEXT(300) },
  { id: 'clsc', ...TEXT(300) },
  { id: 'support', ...TEXT(300) },
  { id: 'other', ...TEXT(1000) },
];
const QUESTION_IDS = CONSULTATION_QUESTIONS.map((question) => question.id);
const BY_ID = new Map(CONSULTATION_QUESTIONS.map((question) => [question.id, question]));

// Static question sequence used when no provider is configured, and as the retry fallback.
export const STATIC_QUESTION_ORDER = [
  'reason', 'forSelf', 'onset', 'course', 'alreadyConsulted', 'familyDoctorAware',
  'location', 'quality', 'intensity', 'onsetCircumstances', 'aggravating', 'relieving',
  'associated', 'product', 'productRecommendedBy', 'tried', 'labs', 'preferences',
  'clsc', 'support',
];

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.normalize('NFC').trim().toLowerCase();
  if (!normalized || normalized.length > 254 || !EMAIL.test(normalized) || CONTROL.test(normalized)) return null;
  return normalized;
}

export function normalizeText(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!text) return '';
  if (text.length > max || CONTROL.test(text)) return null;
  return text;
}

function validateField(definition, value) {
  if (definition.kind === 'enum') {
    return typeof value === 'string' && definition.values.includes(value) ? value : undefined;
  }
  if (definition.kind === 'number') {
    if (value === null || value === '') return undefined;
    const number = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(number) || number < definition.min || number > definition.max) return undefined;
    return number;
  }
  if (value === null || value === '') return undefined;
  return normalizeText(value, definition.max) ?? undefined;
}

function normalizeLayer(input, fields, { rejectUnknown }) {
  if (input === undefined || input === null) return { ok: true, answers: {} };
  if (typeof input !== 'object' || Array.isArray(input)) return { ok: false, code: 'invalid-answers' };
  const answers = {};
  for (const [key, value] of Object.entries(input)) {
    const definition = fields[key];
    if (!definition) {
      if (rejectUnknown) return { ok: false, code: 'unknown-field' };
      continue;
    }
    const validated = validateField(definition, value);
    if (validated === undefined) {
      if (value === undefined || value === null || value === '') continue;
      return { ok: false, code: 'invalid-answer' };
    }
    answers[key] = validated;
  }
  return { ok: true, answers };
}

// Draft saves accept partial layers; submission requires the documented required fields.
export function normalizePrivateAnswers(input, { requireComplete = false } = {}) {
  const result = normalizeLayer(input, PRIVATE_FIELDS, { rejectUnknown: true });
  if (!result.ok) return result;
  if (requireComplete) {
    for (const key of PRIVATE_REQUIRED) {
      if (!result.answers[key]) return { ok: false, code: 'private-layer-incomplete' };
    }
  }
  return result;
}

export function normalizeConsultationAnswers(input, { requireComplete = false } = {}) {
  const result = normalizeLayer(input, Object.fromEntries(BY_ID), { rejectUnknown: true });
  if (!result.ok) return result;
  if (requireComplete) {
    for (const question of CONSULTATION_QUESTIONS) {
      if (question.required && !result.answers[question.id]) return { ok: false, code: 'consultation-incomplete' };
    }
  }
  return result;
}

// Presence flags are the only private-layer information the assistant ever receives.
export function presenceFlags(privateAnswers = {}) {
  const flags = {};
  for (const key of Object.keys(PRIVATE_FIELDS)) flags[`has${key[0].toUpperCase()}${key.slice(1)}`] = Boolean(privateAnswers[key]);
  return flags;
}

export function questionDefinition(id) {
  return BY_ID.get(id) ?? null;
}

export function missingQuestions(publicAnswers = {}) {
  return QUESTION_IDS.filter((id) => publicAnswers[id] === undefined || publicAnswers[id] === '');
}

function timeline(answers) {
  const parts = [];
  if (answers.onset) parts.push(answers.onset);
  if (answers.course) parts.push(answers.course);
  return parts.join(' — ');
}

// Server-assembled summary. Free text comes from the consultation layer only; the private layer is
// never read here.
export function buildSummary(publicAnswers = {}, { redFlags = [], locale = 'fr' } = {}) {
  // Codes only, so legacy free text (or a bug) can never land in the summary; labels are rendered
  // by the display surface.
  const flags = Array.isArray(redFlags) ? redFlags.filter(isRedFlagCode).slice(0, 20) : [];
  return {
    locale,
    reason: publicAnswers.reason ?? '',
    timeline: timeline(publicAnswers),
    redFlags: flags,
    relevantHistory: [publicAnswers.alreadyConsulted, publicAnswers.familyDoctorAware, publicAnswers.labs]
      .filter((value) => typeof value === 'string' && value),
    productsTried: [publicAnswers.product, publicAnswers.tried]
      .filter((value) => typeof value === 'string' && value),
    adherence: publicAnswers.tried ?? '',
    preferences: publicAnswers.preferences ?? '',
    socialContext: [publicAnswers.clsc, publicAnswers.support].filter((value) => typeof value === 'string' && value).join(' — '),
    missing: missingQuestions(publicAnswers),
    patientClosing: publicAnswers.other ?? '',
    unverified: true,
  };
}

export function isLocale(value) {
  return typeof value === 'string' && LOCALES.includes(value);
}
