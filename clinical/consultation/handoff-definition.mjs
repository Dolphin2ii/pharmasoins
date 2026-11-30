import { CATALOG } from './i18n.mjs';
import { INTAKE_COPY } from './intake-copy.mjs';
import { CONSULTATION_QUESTIONS, LOCALES, PRIVATE_FIELDS, normalizeEmail, normalizePostalCode, normalizeText, validIsoDate } from './schema.mjs';
import { deriveRamq, normalizeRamq } from '../shared/ramq.mjs';
import { PL67_INTENTS } from './pl67.mjs';

export { LOCALES };

const IDENTITY = [
  ...['fullName', 'phone', 'ramq', 'dateOfBirth', 'address', 'postalCode', 'allergies', 'pregnant', 'breastfeeding', 'limitations']
    .map((id) => ({ id, ...PRIVATE_FIELDS[id] })),
  { id: 'email', kind: 'text', max: 254 },
];
const IDENTITY_REQUIRED = new Set(['fullName', 'phone', 'ramq']);
const IDENTITY_HINTS = {
  fr: {
    phone: 'Pour vous joindre au besoin.',
    ramq: 'Quatre lettres, puis huit chiffres, comme sur votre carte.',
    dateOfBirth: 'Format : AAAA-MM-JJ.',
    address: 'Votre pharmacien peut compléter votre dossier.',
    postalCode: 'Format : A1A 1A1.',
    allergies: 'Médicaments, aliments ou autres. Écrivez « Aucune » s’il n’y en a pas.',
  },
  en: {
    phone: 'To reach you if needed.',
    ramq: 'Four letters, then eight digits, as on your card.',
    dateOfBirth: 'Format: YYYY-MM-DD.',
    address: 'Your pharmacist can complete your file.',
    postalCode: 'Format: A1A 1A1.',
    allergies: 'Medications, foods or other. Write “None” if there are none.',
  },
  vi: {
    phone: 'Để liên hệ khi cần.', ramq: 'Bốn chữ cái rồi tám chữ số, như trên thẻ của bạn.',
    dateOfBirth: 'Định dạng: YYYY-MM-DD.', address: 'Dược sĩ có thể hoàn thiện hồ sơ của bạn.',
    postalCode: 'Định dạng: A1A 1A1.', allergies: 'Thuốc, thực phẩm hoặc khác. Ghi « Không có » nếu không có.',
  },
  es: {
    phone: 'Para comunicarnos con usted si es necesario.', ramq: 'Cuatro letras y luego ocho dígitos, como en su tarjeta.',
    dateOfBirth: 'Formato: AAAA-MM-DD.', address: 'Su farmacéutico puede completar su expediente.',
    postalCode: 'Formato: A1A 1A1.', allergies: 'Medicamentos, alimentos u otros. Escriba «Ninguna» si no hay.',
  },
  el: {
    phone: 'Για να επικοινωνήσουμε μαζί σας αν χρειαστεί.', ramq: 'Τέσσερα γράμματα και οκτώ ψηφία, όπως στην κάρτα σας.',
    dateOfBirth: 'Μορφή: YYYY-MM-DD.', address: 'Ο φαρμακοποιός σας μπορεί να συμπληρώσει τον φάκελό σας.',
    postalCode: 'Μορφή: A1A 1A1.', allergies: 'Φάρμακα, τρόφιμα ή άλλα. Γράψτε «Κανένα» αν δεν υπάρχουν.',
  },
  it: {
    phone: 'Per contattarla se necessario.', ramq: 'Quattro lettere e poi otto cifre, come sulla sua tessera.',
    dateOfBirth: 'Formato: AAAA-MM-DD.', address: 'Il suo farmacista può completare il suo fascicolo.',
    postalCode: 'Formato: A1A 1A1.', allergies: 'Farmaci, alimenti o altro. Scriva «Nessuna» se non ci sono.',
  },
  'zh-Hans': {
    phone: '以便需要时联系您。', ramq: '四个字母加八位数字，与卡上一致。',
    dateOfBirth: '格式：YYYY-MM-DD。', address: '您的药剂师可以补全您的档案。',
    postalCode: '格式：A1A 1A1。', allergies: '药物、食物或其他。如无，请写“无”。',
  },
  'zh-Hant': {
    phone: '以便需要時聯絡您。', ramq: '四個字母加八位數字，與卡上一致。',
    dateOfBirth: '格式：YYYY-MM-DD。', address: '您的藥師可以補全您的檔案。',
    postalCode: '格式：A1A 1A1。', allergies: '藥物、食物或其他。如無，請寫「無」。',
  },
};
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

export function normalizeHandoff(body) {
  const keys = ['locale', 'intent', 'storageConsent', 'shareConsent', 'answers', 'identity', 'attempt'];
  if (!record(body) || !Object.keys(body).every((key) => keys.includes(key))
      || !LOCALES.includes(body.locale) || body.storageConsent !== true || body.shareConsent !== true
      || (body.intent !== null && !PL67_INTENTS.includes(body.intent))) return null;
  const answers = normalizeLayer(CONSULTATION_QUESTIONS, body.answers, 'reason');
  const identity = normalizeLayer(IDENTITY, body.identity, 'fullName');
  if (!answers || !identity || !identity.phone || !validIsoDate(identity.dateOfBirth)) return null;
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
    locale: body.locale, intent: body.intent, storageConsent: true, shareConsent: true, answers, identity,
  };
}
