import { CATALOG } from './i18n.mjs';
import { INTAKE_COPY } from './intake-copy.mjs';
import { CONSULTATION_QUESTIONS, LOCALES, PRIVATE_FIELDS, normalizeEmail, normalizePostalCode, normalizeText, validIsoDate } from './schema.mjs';
import { deriveRamq, normalizeRamq } from '../shared/ramq.mjs';
import { PL67_INTENTS } from './pl67.mjs';

export { LOCALES };

const IDENTITY = [
  ...['firstName', 'lastName', 'phone', 'ramq', 'dateOfBirth', 'address', 'postalCode', 'allergies', 'pregnant', 'dueDate', 'breastfeeding']
    .map((id) => ({ id, ...PRIVATE_FIELDS[id] })),
  { id: 'email', kind: 'text', max: 254 },
];
const IDENTITY_REQUIRED = new Set(['firstName', 'lastName', 'phone', 'ramq']);
const IDENTITY_HINTS = {};
const CATEGORY = {
  fr: 'Catégorie de consultation (facultative)', en: 'Consultation category (optional)',
  vi: 'Danh mục tư vấn (không bắt buộc)', es: 'Categoría de consulta (opcional)',
  el: 'Κατηγορία συμβουλευτικής (προαιρετική)', it: 'Categoria della consulenza (facoltativa)',
  'zh-Hans': '咨询类别（选填）', 'zh-Hant': '諮詢類別（選填）',
};

export function standaloneDefinition(locale) {
  const copy = INTAKE_COPY[locale];
  const catalog = CATALOG[locale];
  const localize = (field, label, hint) => ({
    ...field, label, hint,
    values: field.values?.map((value) => ({
      value, label: catalog.enum?.[field.id]?.[value] ?? value,
    })),
  });
  return {
    copy,
    identityLabels: {
      sex: catalog.fields.sex, dateOfBirth: catalog.fields.dateOfBirth,
      sexFemale: catalog.enum?.sex?.female ?? 'Female', sexMale: catalog.enum?.sex?.male ?? 'Male',
    },
    fullNameLabel: catalog.fields.fullName ?? catalog.privateLabels?.fullName ?? 'Nom complet',
    identity: IDENTITY.map((field) => ({
      ...localize(field, field.id === 'email' ? catalog.auth.email : catalog.fields[field.id],
        IDENTITY_HINTS[locale]?.[field.id] ?? ''),
      required: IDENTITY_REQUIRED.has(field.id),
    })),
    questions: CONSULTATION_QUESTIONS.map((field) => localize(field, catalog.questions[field.id].q, catalog.questions[field.id].hint)),
    intent: {
      label: CATEGORY[locale],
      values: PL67_INTENTS.map((value) => ({ value, label: copy.intent.values[value] })),
    },
  };
}

export function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeLayer(fields, answers, required) {
  if (!record(answers)) return null;
  const normalized = {};
  for (const [id, value] of Object.entries(answers)) {
    const field = fields.find((item) => item.id === id);
    if (!field) return null;
    if (field.kind === 'enum' && !field.values.includes(value)) return null;
    if (field.kind === 'number' && (!Number.isInteger(value) || value < field.min || value > field.max)) return null;
    if (field.kind === 'text') {
      const cleaned = id === 'email' ? normalizeEmail(value) : normalizeText(value, field.max);
      if (cleaned === null) return null;
      if (cleaned) normalized[id] = cleaned;
    } else {
      normalized[id] = value;
    }
  }
  if (!normalized[required]) return null;
  return Object.fromEntries(Object.entries(normalized).sort(([a], [b]) => a.localeCompare(b)));
}

export function normalizeHandoff(body, { retainLegacy = false } = {}) {
  const keys = ['locale', 'intent', 'storageConsent', 'answers', 'identity', 'attempt'];
  // Retained cases created before S5A can still carry the removed shareConsent flag. Accept it only
  // while renewing that exact stored payload; new intake keeps the strict key list.
  if (!record(body) || !Object.keys(body).every((key) => keys.includes(key) || (retainLegacy && key === 'shareConsent'))
      || !LOCALES.includes(body.locale) || body.storageConsent !== true
      || (body.intent !== null && !PL67_INTENTS.includes(body.intent))) return null;
  const answers = normalizeLayer(CONSULTATION_QUESTIONS, body.answers, 'reason');
  if (!record(body.identity)) return null;
  // Legacy single-field names are split for older cases; the form now sends firstName/lastName.
  const raw = { ...body.identity };
  if (!raw.firstName && !raw.lastName && typeof raw.fullName === 'string') {
    const parts = (normalizeText(raw.fullName, 120) ?? '').split(/\s+/).filter(Boolean);
    raw.firstName = parts.shift() ?? '';
    raw.lastName = parts.join(' ');
  }
  const allowed = new Set(IDENTITY.map((field) => field.id));
  const filtered = Object.fromEntries(Object.entries(raw).filter(([key]) => allowed.has(key)));
  const identity = normalizeLayer(IDENTITY, filtered, 'firstName');
  if (!answers || !identity || !identity.lastName || !identity.phone) return null;
  identity.fullName = normalizeText(`${identity.firstName} ${identity.lastName}`, 120);
  if (!identity.fullName) return null;
  if (!validIsoDate(identity.dateOfBirth)) return null;
  if (identity.pregnant === 'yes') {
    // New intake must give a due date. A retained legacy case may predate the field, so renewal keeps
    // the pregnancy answer without inventing a date; an invalid stored date is dropped, never kept.
    if (!validIsoDate(identity.dueDate)) {
      if (!retainLegacy) return null;
      delete identity.dueDate;
    }
  } else {
    delete identity.dueDate;
  }
  const ramq = identity.ramq ? normalizeRamq(identity.ramq) : null;
  if (identity.ramq && !ramq) return null;
  if (ramq) {
    const derived = deriveRamq(ramq);
    if (!derived.ok) return null;
    if (derived.dob && identity.dateOfBirth !== derived.dob) return null;
    if (derived.ambiguous && !derived.centuryCandidates.includes(identity.dateOfBirth)) return null;
    identity.ramq = ramq;
  }
  if (identity.postalCode !== undefined) {
    const postalCode = normalizePostalCode(identity.postalCode);
    if (!postalCode) return null;
    identity.postalCode = postalCode;
  }
  // Without a RAMQ card the birth date, street address and postal code are the identity minimum.
  if (!ramq && !(identity.address && identity.postalCode)) return null;
  return {
    locale: body.locale, intent: body.intent, storageConsent: true, answers, identity,
  };
}
