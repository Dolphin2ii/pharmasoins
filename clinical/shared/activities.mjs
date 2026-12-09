// Deterministic validator for the Pharmasoins Quebec professional-activities asset.
// Zero external imports so it runs identically in browsers and Node.js.
// Documentation support only: the pharmacist remains responsible for applying the
// Loi sur la pharmacie and its regulations to each situation.

export const ACTIVITIES_V1_SCHEMA_VERSION = 'pharmasoins-professional-activities-v1';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HTTPS_URL_RE = /^https:\/\/[^\s]+$/;

const RAMQ_PII_RE = /(?<![\p{L}\p{N}])(?!(?:PMID|ISSN|ISBN)(?![\p{L}\p{N}]))(?:[A-Z]{4}(?:\d{8}|[\s-]\d{4}[\s-]\d{4})|[a-z]{4}\d{8})(?![\p{L}\p{N}])/u;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /\b(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]\d{4}\b/;

export const ACTIVITY_STATUSES = Object.freeze([
  'authorized',
  'authorized-with-training',
  'authorized-future',
  'restricted',
  'not-authorized',
]);

export const ACTIVITY_CATEGORIES = Object.freeze([
  'assessment',
  'specimen-collection',
  'prescription',
  'substitution',
  'administration',
  'therapy-management',
  'testing',
  'opinion',
  'delegation',
  'oncology-validation',
]);

function isObj(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function validateLocalized(obj, path, errors, maxLen = 600) {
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

function validateLocalizedArray(arr, path, errors, { minItems = 0, maxItems = 30, maxLen = 600 } = {}) {
  if (arr === undefined) return;
  if (!Array.isArray(arr) || arr.length < minItems || arr.length > maxItems) {
    errors.push(`${path}: must be an array of ${minItems}..${maxItems} localized strings`);
    return;
  }
  arr.forEach((item, i) => validateLocalized(item, `${path}[${i}]`, errors, maxLen));
}

function validateStringArray(arr, path, errors, { minItems = 0, maxItems = 20, minLen = 2, maxLen = 120, pattern = null } = {}) {
  if (arr === undefined) return;
  if (!Array.isArray(arr) || arr.length < minItems || arr.length > maxItems) {
    errors.push(`${path}: must be an array of ${minItems}..${maxItems} strings`);
    return;
  }
  arr.forEach((item, idx) => {
    const p = `${path}[${idx}]`;
    if (typeof item !== 'string' || item.trim().length < minLen || item.length > maxLen) {
      errors.push(`${p}: must be a string (${minLen}..${maxLen} chars)`);
    } else if (pattern && !pattern.test(item)) {
      errors.push(`${p}: invalid format`);
    }
  });
}

function scanStringsForPii(value, path, errors) {
  if (typeof value === 'string') {
    if (RAMQ_PII_RE.test(value)) errors.push(`${path}: possible RAMQ identifier pattern detected`);
    if (EMAIL_RE.test(value)) errors.push(`${path}: email address not allowed in activity definitions`);
    if (PHONE_RE.test(value)) errors.push(`${path}: phone number not allowed in activity definitions`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => scanStringsForPii(item, `${path}[${i}]`, errors));
  } else if (isObj(value)) {
    for (const [k, v] of Object.entries(value)) scanStringsForPii(v, `${path}.${k}`, errors);
  }
}

/**
 * Validate the professional-activities asset against pharmasoins-professional-activities-v1.
 */
export function validateProfessionalActivities(doc) {
  const errors = [];
  if (!isObj(doc)) return { ok: false, errors: ['professional activities document must be an object'] };

  if (doc.schemaVersion !== ACTIVITIES_V1_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${ACTIVITIES_V1_SCHEMA_VERSION}`);
  }
  if (typeof doc.id !== 'string' || !SLUG_RE.test(doc.id)) {
    errors.push('id: must be a lowercase kebab-case slug');
  }
  if (doc.jurisdiction !== 'QC') errors.push('jurisdiction: must be "QC"');
  validateLocalized(doc.title, 'title', errors, 200);
  validateLocalized(doc.description, 'description', errors);
  validateLocalized(doc.disclaimer, 'disclaimer', errors);
  if (typeof doc.effectiveDate !== 'string' || !DATE_RE.test(doc.effectiveDate)) {
    errors.push('effectiveDate: must match YYYY-MM-DD');
  }
  if (!['draft-template', 'community-proposed', 'pharmacist-verified'].includes(doc.verificationStatus)) {
    errors.push('verificationStatus: invalid value');
  }

  const prov = doc.provenance;
  if (!isObj(prov)) {
    errors.push('provenance: object required');
  } else {
    if (prov.curationMode !== 'automatically curated; not human verified' && prov.curationMode !== 'pharmacist-verified') {
      errors.push('provenance.curationMode: invalid value');
    }
    if (typeof prov.cleanRoomBasis !== 'string' || prov.cleanRoomBasis.trim().length < 5 || prov.cleanRoomBasis.length > 800) {
      errors.push('provenance.cleanRoomBasis: must be a 5..800 char string');
    }
    if (!['unverified', 'pharmacist-verified'].includes(prov.humanVerification)) {
      errors.push('provenance.humanVerification: invalid value');
    }
    if (prov.humanVerification === 'unverified' && prov.curationMode !== 'automatically curated; not human verified') {
      errors.push('provenance.curationMode: unverified activities must use "automatically curated; not human verified"');
    }
    if (prov.reconstructedFromPrimarySources !== true) {
      errors.push('provenance.reconstructedFromPrimarySources: must be true');
    }
    if (typeof prov.lastReviewedAt !== 'string' || !DATE_RE.test(prov.lastReviewedAt)) {
      errors.push('provenance.lastReviewedAt: must match YYYY-MM-DD');
    }
  }

  const citationIds = new Set();
  if (!Array.isArray(doc.citations) || doc.citations.length === 0) {
    errors.push('citations: at least one primary HTTPS citation is required');
  } else {
    doc.citations.forEach((c, idx) => {
      const p = `citations[${idx}]`;
      if (!isObj(c)) {
        errors.push(`${p}: must be an object`);
        return;
      }
      if (typeof c.id !== 'string' || !ID_RE.test(c.id)) {
        errors.push(`${p}.id: valid identifier required`);
      } else if (citationIds.has(c.id)) {
        errors.push(`${p}.id: duplicate citation id "${c.id}"`);
      } else {
        citationIds.add(c.id);
      }
      if (typeof c.authority !== 'string' || c.authority.trim().length < 2 || c.authority.length > 140) {
        errors.push(`${p}.authority: must be a 2..140 char string`);
      }
      if (typeof c.title !== 'string' || c.title.trim().length < 3 || c.title.length > 320) {
        errors.push(`${p}.title: must be a 3..320 char string`);
      }
      if (typeof c.url !== 'string' || !HTTPS_URL_RE.test(c.url)) {
        errors.push(`${p}.url: must be a valid https:// URL`);
      }
      if (typeof c.publishedDate !== 'string' || !DATE_RE.test(c.publishedDate)) {
        errors.push(`${p}.publishedDate: must match YYYY-MM-DD`);
      }
    });
  }

  if (!Array.isArray(doc.activities) || doc.activities.length === 0) {
    errors.push('activities: non-empty array required');
  } else {
    const seen = new Set();
    doc.activities.forEach((act, idx) => {
      const p = `activities[${idx}]`;
      if (!isObj(act)) {
        errors.push(`${p}: must be an object`);
        return;
      }
      if (typeof act.id !== 'string' || !ID_RE.test(act.id)) {
        errors.push(`${p}.id: valid identifier required`);
      } else if (seen.has(act.id)) {
        errors.push(`${p}.id: duplicate activity id "${act.id}"`);
      } else {
        seen.add(act.id);
      }
      if (!ACTIVITY_CATEGORIES.includes(act.category)) errors.push(`${p}.category: invalid value`);
      if (!ACTIVITY_STATUSES.includes(act.status)) errors.push(`${p}.status: invalid value`);
      validateLocalized(act.title, `${p}.title`, errors, 200);
      validateLocalized(act.summary, `${p}.summary`, errors);
      validateLocalized(act.legalBasis, `${p}.legalBasis`, errors);
      validateLocalizedArray(act.conditions, `${p}.conditions`, errors);
      validateLocalizedArray(act.exclusions, `${p}.exclusions`, errors);
      validateLocalizedArray(act.documentation, `${p}.documentation`, errors);

      if (act.effectiveDate !== undefined && (typeof act.effectiveDate !== 'string' || !DATE_RE.test(act.effectiveDate))) {
        errors.push(`${p}.effectiveDate: must match YYYY-MM-DD`);
      }

      if (!Array.isArray(act.citationRefs) || act.citationRefs.length === 0) {
        errors.push(`${p}.citationRefs: at least one citation required`);
      } else {
        act.citationRefs.forEach((ref, i) => {
          if (typeof ref !== 'string' || !citationIds.has(ref)) {
            errors.push(`${p}.citationRefs[${i}]: unknown citation id`);
          }
        });
      }

      validateStringArray(act.relatedProtocolIds, `${p}.relatedProtocolIds`, errors, {
        minItems: 0,
        maxItems: 12,
        minLen: 2,
        maxLen: 100,
        pattern: SLUG_RE,
      });
      validateStringArray(act.relatedBillingActIds, `${p}.relatedBillingActIds`, errors, {
        minItems: 0,
        maxItems: 12,
        minLen: 2,
        maxLen: 100,
        pattern: SLUG_RE,
      });
      validateStringArray(act.relatedRuleCodes, `${p}.relatedRuleCodes`, errors, {
        minItems: 0,
        maxItems: 12,
        minLen: 4,
        maxLen: 40,
      });
      if (Array.isArray(act.relatedRuleCodes)) {
        act.relatedRuleCodes.forEach((code, i) => {
          if (!/^R[èe]gle\s+\d+[a-z]?$/u.test(code)) errors.push(`${p}.relatedRuleCodes[${i}]: must look like "Règle 30"`);
        });
      }
    });
  }

  const activityIds = new Set((doc.activities ?? []).map((a) => a?.id).filter(Boolean));
  if (doc.practiceQuestions !== undefined) {
    if (!Array.isArray(doc.practiceQuestions)) {
      errors.push('practiceQuestions: must be an array');
    } else {
      const seenQ = new Set();
      doc.practiceQuestions.forEach((q, idx) => {
        const p = `practiceQuestions[${idx}]`;
        if (!isObj(q)) {
          errors.push(`${p}: must be an object`);
          return;
        }
        if (typeof q.id !== 'string' || !ID_RE.test(q.id)) {
          errors.push(`${p}.id: valid identifier required`);
        } else if (seenQ.has(q.id)) {
          errors.push(`${p}.id: duplicate practice-question id "${q.id}"`);
        } else {
          seenQ.add(q.id);
        }
        validateLocalized(q.question, `${p}.question`, errors, 300);
        validateLocalized(q.answer, `${p}.answer`, errors, 900);
        validateLocalizedArray(q.keyPoints, `${p}.keyPoints`, errors, { minItems: 1, maxItems: 10, maxLen: 500 });
        validateStringArray(q.relatedActivityIds, `${p}.relatedActivityIds`, errors, {
          minItems: 0,
          maxItems: 10,
          minLen: 2,
          maxLen: 100,
          pattern: SLUG_RE,
        });
        for (const activityId of q.relatedActivityIds ?? []) {
          if (activityIds.size > 0 && !activityIds.has(activityId)) {
            errors.push(`${p}.relatedActivityIds: unknown activity "${activityId}"`);
          }
        }
        if (!Array.isArray(q.citationRefs) || q.citationRefs.length === 0) {
          errors.push(`${p}.citationRefs: at least one citation required`);
        } else {
          q.citationRefs.forEach((ref, i) => {
            if (typeof ref !== 'string' || !citationIds.has(ref)) {
              errors.push(`${p}.citationRefs[${i}]: unknown citation id`);
            }
          });
        }
      });
    }
  }

  scanStringsForPii(doc, 'professionalActivities', errors);
  return { ok: errors.length === 0, errors };
}

/**
 * Counts used by list tools, docs, and tests.
 */
export function summarizeProfessionalActivities(doc) {
  const activities = Array.isArray(doc?.activities) ? doc.activities : [];
  const byStatus = {};
  const byCategory = {};
  for (const act of activities) {
    byStatus[act.status] = (byStatus[act.status] ?? 0) + 1;
    byCategory[act.category] = (byCategory[act.category] ?? 0) + 1;
  }
  return {
    id: doc?.id ?? null,
    effectiveDate: doc?.effectiveDate ?? null,
    verificationStatus: doc?.verificationStatus ?? null,
    totalActivities: activities.length,
    totalPracticeQuestions: Array.isArray(doc?.practiceQuestions) ? doc.practiceQuestions.length : 0,
    byStatus,
    byCategory,
    futureActivities: activities.filter((a) => a.status === 'authorized-future').map((a) => a.id),
  };
}
