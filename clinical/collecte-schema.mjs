// Versioned deterministic questionnaire for the synthetic test module. Question ids and answer
// codes are copied from the already-reviewed fictional patient demo (site/patient-demo.js); no
// clinical guidance, diagnosis, prescribing or new question topic is introduced here.
export const FORM_VERSION = 'collecte-test-v1';
export const NARRATIVE_MAX = 1500;
export const STATES = ['unknown', 'refused'];
export const LANGUAGES = ['fr', 'en', 'vi', 'es', 'el', 'it', 'zh-Hans', 'zh-Hant'];
export const STAFF_LANGUAGES = ['fr', 'en'];

export const QUESTIONS = Object.freeze([
  { id: 'onset', codes: ['yesterday', 'days', 'longer'] },
  { id: 'symptoms', codes: ['itch', 'redness', 'other', 'none-reported'] },
  { id: 'severity', codes: ['mild', 'moderate', 'strong'] },
  { id: 'treatments', codes: ['none-reported', 'stable', 'change'] },
  { id: 'change', codes: ['demo-change'], when: 'change', followupOf: 'treatments' },
  { id: 'allergies', codes: ['none-reported', 'reported'] },
  { id: 'expectations', codes: ['effects', 'concern', 'options', 'other'] },
].map((question) => Object.freeze({
  ...question,
  codes: Object.freeze(question.codes),
  allowed: Object.freeze([...question.codes, ...STATES]),
})));

export const QUESTION_IDS = Object.freeze(QUESTIONS.map((question) => question.id));
const BY_ID = new Map(QUESTIONS.map((question) => [question.id, question]));

export function formDefinition() {
  return {
    version: FORM_VERSION,
    questions: QUESTIONS.map((question) => ({
      id: question.id,
      codes: [...question.codes],
      states: [...STATES],
      ...(question.when ? { when: question.when, followupOf: question.followupOf } : {}),
    })),
    narrative: { max: NARRATIVE_MAX, translation: 'unavailable-manual' },
  };
}

export function normalizeAnswers(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return null;
  const answers = {};
  for (const [id, value] of Object.entries(input)) {
    const question = BY_ID.get(id);
    if (!question) return null;
    if (typeof value !== 'string' || !question.allowed.includes(value)) return null;
    answers[id] = value;
  }
  if (answers.treatments !== 'change') delete answers.change;
  if (answers.change && answers.treatments !== 'change') return null;
  return answers;
}

export function normalizeNarrative(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFC').trim();
  if (text.length > NARRATIVE_MAX) return null;
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text)) return null;
  return text;
}

export function validatePayload({ answers, narrative }, { requireAny = false } = {}) {
  const normalizedAnswers = normalizeAnswers(answers ?? {});
  if (!normalizedAnswers) return { ok: false, code: 'invalid-answers' };
  const normalizedNarrative = normalizeNarrative(narrative);
  if (normalizedNarrative === null) return { ok: false, code: 'invalid-narrative' };
  if (requireAny && Object.keys(normalizedAnswers).length === 0 && !normalizedNarrative) {
    return { ok: false, code: 'empty-submission' };
  }
  return { ok: true, answers: normalizedAnswers, narrative: normalizedNarrative };
}
