import { CATALOG } from './i18n.mjs';
import { INTAKE_COPY } from './intake-copy.mjs';
import { CONSULTATION_QUESTIONS, LOCALES, PRIVATE_FIELDS, normalizeEmail, normalizeText } from './schema.mjs';
import { PL67_INTENTS } from './pl67.mjs';

export { LOCALES };

const IDENTITY = [
  ...['fullName', 'phone', 'dateOfBirth', 'ramq', 'sex', 'priorFile', 'allergies', 'pregnant', 'breastfeeding', 'limitations']
    .map((id) => ({ id, ...PRIVATE_FIELDS[id] })),
  { id: 'email', kind: 'text', max: 254 },
];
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
    identity: IDENTITY.map((field) => ({
      ...localize(field, field.id === 'email' ? catalog.auth.email : catalog.fields[field.id]), required: field.id === 'fullName',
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

export function normalizeHandoff(body) {
  const keys = ['locale', 'intent', 'storageConsent', 'shareConsent', 'answers', 'identity', 'attempt'];
  if (!record(body) || !Object.keys(body).every((key) => keys.includes(key))
      || !LOCALES.includes(body.locale) || body.storageConsent !== true || body.shareConsent !== true
      || (body.intent !== null && !PL67_INTENTS.includes(body.intent))) return null;
  const answers = normalizeLayer(CONSULTATION_QUESTIONS, body.answers, 'reason');
  const identity = normalizeLayer(IDENTITY, body.identity, 'fullName');
  return answers && identity ? {
    locale: body.locale, intent: body.intent, storageConsent: true, shareConsent: true, answers, identity,
  } : null;
}
