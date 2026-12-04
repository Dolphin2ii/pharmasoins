// Deterministic community clinical protocol and RAMQ catalog validator/evaluator.
// Zero external imports so it runs identically in browsers and Node.js.

export const PROTOCOL_SCHEMA_VERSION = 'pharmasoins-protocol-v1';
export const RAMQ_SCHEMA_VERSION = 'pharmasoins-ramq-v1';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
const RAMQ_CODE_RE = /^[A-Z0-9_-]{1,16}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HTTPS_URL_RE = /^https:\/\/[^\s]+$/;

// Heuristic screen against accidental PII commits in public protocol JSON files.
const RAMQ_PII_RE = /\b[A-Z]{4}\d{8}\b/;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /\b(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]\d{4}\b/;

const FRAMEWORKS = new Set(['PL67', 'PL41', 'PL31', 'general']);
const PROTOCOL_STATUSES = new Set(['draft-template', 'community-proposed', 'pharmacist-verified']);
const RAMQ_STATUSES = new Set(['needs-official-verification', 'community-proposed', 'pharmacist-verified']);
const QUESTION_TYPES = new Set(['boolean', 'number', 'text', 'single-select']);
const SEVERITIES = new Set(['urgent-911', 'refer-md-same-day', 'refer-md-72h', 'pharmacist-caution']);

function isObj(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function scanStringsForPii(value, path, errors) {
  if (typeof value === 'string') {
    if (RAMQ_PII_RE.test(value)) errors.push(`${path}: possible RAMQ identifier pattern detected`);
    if (EMAIL_RE.test(value)) errors.push(`${path}: email address not allowed in protocol definitions`);
    if (PHONE_RE.test(value)) errors.push(`${path}: phone number not allowed in protocol definitions`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => scanStringsForPii(item, `${path}[${i}]`, errors));
  } else if (isObj(value)) {
    for (const [k, v] of Object.entries(value)) {
      scanStringsForPii(v, `${path}.${k}`, errors);
    }
  }
}

function validateLocalized(obj, path, errors, maxLen = 500) {
  if (!isObj(obj)) {
    errors.push(`${path}: must be an object with fr/en keys`);
    return;
  }
  for (const lang of ['fr', 'en']) {
    if (typeof obj[lang] !== 'string' || obj[lang].trim().length < 2 || obj[lang].length > maxLen) {
      errors.push(`${path}.${lang}: must be a non-empty string (2..${maxLen} chars)`);
    }
  }
}

function validateCitations(list, path, errors) {
  if (!Array.isArray(list) || list.length === 0) {
    errors.push(`${path}: at least one primary HTTPS citation is required`);
    return;
  }
  list.forEach((c, idx) => {
    const p = `${path}[${idx}]`;
    if (!isObj(c)) {
      errors.push(`${p}: must be an object`);
      return;
    }
    if (typeof c.authority !== 'string' || c.authority.trim().length < 2) errors.push(`${p}.authority: required`);
    if (typeof c.title !== 'string' || c.title.trim().length < 3) errors.push(`${p}.title: required`);
    if (typeof c.url !== 'string' || !HTTPS_URL_RE.test(c.url)) errors.push(`${p}.url: must be a valid https:// URL`);
    if (typeof c.publishedDate !== 'string' || !DATE_RE.test(c.publishedDate)) {
      errors.push(`${p}.publishedDate: must match YYYY-MM-DD`);
    }
  });
}

/**
 * Validate a clinical protocol object against the PharmaSoins v1 schema and PII guards.
 */
export function validateClinicalProtocol(protocol) {
  const errors = [];
  if (!isObj(protocol)) return { ok: false, errors: ['protocol must be an object'] };

  if (protocol.schemaVersion !== PROTOCOL_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${PROTOCOL_SCHEMA_VERSION}`);
  }
  if (typeof protocol.id !== 'string' || !SLUG_RE.test(protocol.id)) {
    errors.push('id: must be a lowercase kebab-case slug');
  }
  validateLocalized(protocol.title, 'title', errors);
  if (!FRAMEWORKS.has(protocol.framework)) errors.push('framework: invalid value');
  if (!PROTOCOL_STATUSES.has(protocol.verificationStatus)) errors.push('verificationStatus: invalid value');
  if (typeof protocol.effectiveDate !== 'string' || !DATE_RE.test(protocol.effectiveDate)) {
    errors.push('effectiveDate: must match YYYY-MM-DD');
  }
  if (protocol.summary !== undefined) validateLocalized(protocol.summary, 'summary', errors);
  validateCitations(protocol.citations, 'citations', errors);

  const qIds = new Set();
  if (!Array.isArray(protocol.intakeQuestions)) {
    errors.push('intakeQuestions: must be an array');
  } else {
    protocol.intakeQuestions.forEach((q, idx) => {
      const p = `intakeQuestions[${idx}]`;
      if (!isObj(q) || typeof q.id !== 'string' || !ID_RE.test(q.id)) {
        errors.push(`${p}.id: invalid identifier`);
        return;
      }
      if (qIds.has(q.id)) errors.push(`${p}.id: duplicate question id "${q.id}"`);
      qIds.add(q.id);
      if (!QUESTION_TYPES.has(q.type)) errors.push(`${p}.type: invalid question type`);
      validateLocalized(q.label, `${p}.label`, errors);
    });
  }

  if (!Array.isArray(protocol.redFlags)) {
    errors.push('redFlags: must be an array');
  } else {
    protocol.redFlags.forEach((rf, idx) => {
      const p = `redFlags[${idx}]`;
      if (!isObj(rf)) {
        errors.push(`${p}: must be an object`);
        return;
      }
      if (typeof rf.code !== 'string' || !SLUG_RE.test(rf.code)) errors.push(`${p}.code: must be kebab-case`);
      if (!SEVERITIES.has(rf.severity)) errors.push(`${p}.severity: invalid severity`);
      validateLocalized(rf.label, `${p}.label`, errors);
      if (!isObj(rf.when) || typeof rf.when.questionId !== 'string' || !rf.when.questionId) {
        errors.push(`${p}.when: questionId required`);
      } else {
        const hasOp = ['equals', 'in', 'gte', 'lte'].some((k) => rf.when[k] !== undefined);
        if (!hasOp) errors.push(`${p}.when: specify at least one condition (equals, in, gte, lte)`);
      }
      if (typeof rf.citationRef !== 'string' || !rf.citationRef.trim()) {
        errors.push(`${p}.citationRef: required`);
      }
    });
  }

  if (!Array.isArray(protocol.pl67Checklist)) errors.push('pl67Checklist: must be an array');
  if (!Array.isArray(protocol.actionTemplates)) errors.push('actionTemplates: must be an array');

  scanStringsForPii(protocol, 'protocol', errors);
  return { ok: errors.length === 0, errors };
}

/**
 * Validate a RAMQ billing code catalog against the PharmaSoins v1 schema and PII guards.
 */
export function validateRamqCodeCatalog(catalog) {
  const errors = [];
  if (!isObj(catalog)) return { ok: false, errors: ['catalog must be an object'] };
  if (catalog.schemaVersion !== RAMQ_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${RAMQ_SCHEMA_VERSION}`);
  }
  if (typeof catalog.updatedAt !== 'string' || !DATE_RE.test(catalog.updatedAt)) {
    errors.push('updatedAt: must match YYYY-MM-DD');
  }
  if (!Array.isArray(catalog.codes) || catalog.codes.length === 0) {
    errors.push('codes: non-empty array required');
  } else {
    const seen = new Set();
    catalog.codes.forEach((entry, idx) => {
      const p = `codes[${idx}]`;
      if (!isObj(entry)) {
        errors.push(`${p}: must be an object`);
        return;
      }
      if (typeof entry.code !== 'string' || !RAMQ_CODE_RE.test(entry.code)) {
        errors.push(`${p}.code: invalid code format`);
      } else if (seen.has(entry.code)) {
        errors.push(`${p}.code: duplicate code "${entry.code}"`);
      } else {
        seen.add(entry.code);
      }
      if (typeof entry.category !== 'string' || entry.category.trim().length < 2) {
        errors.push(`${p}.category: required`);
      }
      validateLocalized(entry.label, `${p}.label`, errors, 200);
      validateLocalized(entry.summary, `${p}.summary`, errors, 600);
      if (!RAMQ_STATUSES.has(entry.verificationStatus)) {
        errors.push(`${p}.verificationStatus: invalid value`);
      }
      if (typeof entry.effectiveDate !== 'string' || !DATE_RE.test(entry.effectiveDate)) {
        errors.push(`${p}.effectiveDate: must match YYYY-MM-DD`);
      }
      if (!Array.isArray(entry.conditions)) errors.push(`${p}.conditions: array required`);
      if (!Array.isArray(entry.exclusions)) errors.push(`${p}.exclusions: array required`);
      validateCitations(entry.citations, `${p}.citations`, errors);
    });
  }
  scanStringsForPii(catalog, 'ramqCatalog', errors);
  return { ok: errors.length === 0, errors };
}

/**
 * Filter intake questions deterministically using age/sex showWhen rules.
 */
export function filterIntakeQuestions(protocol, patientContext = {}) {
  const questions = Array.isArray(protocol?.intakeQuestions) ? protocol.intakeQuestions : [];
  const age = typeof patientContext.age === 'number' && Number.isFinite(patientContext.age)
    ? patientContext.age
    : null;
  const sex = typeof patientContext.sex === 'string' ? patientContext.sex : null;

  return questions.filter((q) => {
    const rule = q?.showWhen;
    if (!rule) return true;
    if (typeof rule.ageMin === 'number' && (age === null || age < rule.ageMin)) return false;
    if (typeof rule.ageMax === 'number' && (age === null || age > rule.ageMax)) return false;
    if (Array.isArray(rule.sex) && (!sex || !rule.sex.includes(sex))) return false;
    return true;
  });
}

function matchesCondition(when, answer) {
  if (answer === undefined || answer === null || answer === '') return false;
  if (when.equals !== undefined && answer !== when.equals) return false;
  if (Array.isArray(when.in) && !when.in.includes(answer)) return false;
  if (typeof when.gte === 'number' && (typeof answer !== 'number' || answer < when.gte)) return false;
  if (typeof when.lte === 'number' && (typeof answer !== 'number' || answer > when.lte)) return false;
  return true;
}

/**
 * Deterministically evaluate red flags triggered by structured patient/pharmacist answers.
 */
export function evaluateProtocolRedFlags(protocol, answers = {}) {
  const redFlags = Array.isArray(protocol?.redFlags) ? protocol.redFlags : [];
  const triggered = [];
  for (const rf of redFlags) {
    if (!rf?.when?.questionId) continue;
    const answer = answers[rf.when.questionId];
    if (matchesCondition(rf.when, answer)) {
      triggered.push({
        code: rf.code,
        severity: rf.severity,
        label: rf.label,
        triggeredBy: rf.when.questionId,
        citationRef: rf.citationRef,
      });
    }
  }
  return triggered;
}
