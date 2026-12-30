// Deterministic validator for clean-room Pharmasoins clinical practice guidelines.
// Zero external imports so it runs identically in browsers and Node.js.

export const GUIDELINE_V1_SCHEMA_VERSION = 'pharmasoins-guideline-v1';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HTTPS_URL_RE = /^https:\/\/[^\s]+$/;

// Heuristic screen against accidental PII commits in public guideline JSON files.
const RAMQ_PII_RE = /(?<![\p{L}\p{N}])(?!(?:PMID|ISSN|ISBN)(?![\p{L}\p{N}]))(?:[A-Z]{4}(?:\d{8}|[\s-]\d{4}[\s-]\d{4})|[a-z]{4}\d{8})(?![\p{L}\p{N}])/u;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /\b(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]\d{4}\b/;

const FRAMEWORKS = new Set(['chronic-guideline', 'PL67', 'chronic-adjustment', 'general']);
const STATUSES = new Set(['draft-template', 'community-proposed', 'pharmacist-verified']);
const CURATION_MODES = new Set(['automatically curated; not human verified', 'pharmacist-verified']);
const OFFICIAL_UPDATE_STATUSES = new Set(['active-latest-edition', 'superseded-pending-update', 'historical-reference']);
const THERAPY_ROLES = new Set([
  'first-line',
  'second-line',
  'special-use',
  'not-recommended-first-line',
  'reference-not-marketed-canada',
  'adjunct',
]);
const INTERACTION_CATEGORIES = new Set([
  'absorption',
  'metabolism-clearance',
  'transport-binding',
  'thyroid-axis',
  'pharmacodynamic-effect-on-other-drugs',
  'lab-assay-interference',
  'food-supplement',
  'bleeding-hemostasis',
  'renal-electrolyte',
  'hemodynamic-bp-hr',
  'glycemic-metabolic',
  'serotonergic-cns',
  'respiratory-bronchospasm',
  'myopathy-hepatic',
  'other',
]);

function isObj(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function scanStringsForPii(value, path, errors) {
  if (typeof value === 'string') {
    if (RAMQ_PII_RE.test(value)) errors.push(`${path}: possible RAMQ identifier pattern detected`);
    if (EMAIL_RE.test(value)) errors.push(`${path}: email address not allowed in guideline definitions`);
    if (PHONE_RE.test(value)) errors.push(`${path}: phone number not allowed in guideline definitions`);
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

function validateNonEmptyString(value, path, errors, minLen = 2, maxLen = 120) {
  if (typeof value !== 'string' || value.trim().length < minLen || value.length > maxLen) {
    errors.push(`${path}: must be a string (${minLen}..${maxLen} chars)`);
  }
}

function validateStringArray(arr, path, errors, { minItems = 1, maxItems = 40, minLen = 2, maxLen = 120, pattern = null } = {}) {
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

function validateCitationRef(ref, path, citationIds, errors) {
  if (typeof ref !== 'string' || !ref.trim()) {
    errors.push(`${path}: required`);
    return;
  }
  if (!citationIds.has(ref)) {
    errors.push(`${path}: unknown citationRef "${ref}"`);
  }
}

function validateItemArray(list, path, citationIds, errors, validateFields, { required = true } = {}) {
  if (list === undefined) {
    if (required) errors.push(`${path}: non-empty array required`);
    return;
  }
  if (!Array.isArray(list) || (required && list.length === 0)) {
    errors.push(`${path}: ${required ? 'non-empty array required' : 'must be an array'}`);
    return;
  }
  const seen = new Set();
  list.forEach((item, idx) => {
    const p = `${path}[${idx}]`;
    if (!isObj(item)) {
      errors.push(`${p}: must be an object`);
      return;
    }
    if (typeof item.id !== 'string' || !ID_RE.test(item.id)) {
      errors.push(`${p}.id: valid identifier required`);
    } else if (seen.has(item.id)) {
      errors.push(`${p}.id: duplicate id "${item.id}"`);
    } else {
      seen.add(item.id);
    }
    validateFields(item, p, citationIds, errors);
  });
}

/**
 * Validate a clinical practice guideline object against pharmasoins-guideline-v1 and PII guards.
 */
export function validateClinicalGuideline(guideline) {
  const errors = [];
  if (!isObj(guideline)) return { ok: false, errors: ['guideline must be an object'] };

  if (guideline.schemaVersion !== GUIDELINE_V1_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${GUIDELINE_V1_SCHEMA_VERSION}`);
  }
  if (typeof guideline.id !== 'string' || !SLUG_RE.test(guideline.id)) {
    errors.push('id: must be a lowercase kebab-case slug');
  }

  validateLocalized(guideline.title, 'title', errors);
  validateLocalized(guideline.conditionName, 'conditionName', errors);
  validateStringArray(guideline.clinicalDomains, 'clinicalDomains', errors, { minItems: 1, maxItems: 12, maxLen: 80, pattern: SLUG_RE });
  validateStringArray(guideline.relatedProtocolIds, 'relatedProtocolIds', errors, { minItems: 1, maxItems: 12, maxLen: 100, pattern: SLUG_RE });

  if (!FRAMEWORKS.has(guideline.framework)) errors.push('framework: invalid value');
  if (!STATUSES.has(guideline.verificationStatus)) errors.push('verificationStatus: invalid value');
  if (typeof guideline.effectiveDate !== 'string' || !DATE_RE.test(guideline.effectiveDate)) {
    errors.push('effectiveDate: must match YYYY-MM-DD');
  }
  validateLocalized(guideline.summary, 'summary', errors, 600);
  validateStringArray(guideline.keywords, 'keywords', errors, { minItems: 1, maxItems: 60, maxLen: 100 });

  const er = guideline.emergencyRouting;
  if (!isObj(er)) {
    errors.push('emergencyRouting: object required');
  } else {
    if (er.emergencyNumber !== '911') errors.push('emergencyRouting.emergencyNumber: must be "911"');
    if (er.infoSanteNumber !== '811') errors.push('emergencyRouting.infoSanteNumber: must be "811"');
    validateLocalized(er.emergencyGuidance, 'emergencyRouting.emergencyGuidance', errors);
    validateLocalized(er.infoSanteGuidance, 'emergencyRouting.infoSanteGuidance', errors);
  }

  const prov = guideline.provenance;
  if (!isObj(prov)) {
    errors.push('provenance: object required');
  } else {
    if (!CURATION_MODES.has(prov.curationMode)) {
      errors.push('provenance.curationMode: must be "automatically curated; not human verified" or "pharmacist-verified"');
    }
    validateNonEmptyString(prov.cleanRoomBasis, 'provenance.cleanRoomBasis', errors, 5, 600);
    if (!['unverified', 'pharmacist-verified'].includes(prov.humanVerification)) {
      errors.push('provenance.humanVerification: invalid value');
    }
    if (prov.humanVerification === 'unverified' && prov.curationMode !== 'automatically curated; not human verified') {
      errors.push('provenance.curationMode: unverified guidelines must use "automatically curated; not human verified"');
    }
    if (prov.humanVerification === 'pharmacist-verified' && guideline.verificationStatus !== 'pharmacist-verified') {
      errors.push('provenance.humanVerification: verified provenance requires verificationStatus "pharmacist-verified"');
    }
    if (typeof prov.lastReviewedAt !== 'string' || !DATE_RE.test(prov.lastReviewedAt)) {
      errors.push('provenance.lastReviewedAt: must match YYYY-MM-DD');
    }
    if (prov.verifiedCurrentAt !== undefined && (typeof prov.verifiedCurrentAt !== 'string' || !DATE_RE.test(prov.verifiedCurrentAt))) {
      errors.push('provenance.verifiedCurrentAt: must match YYYY-MM-DD');
    }
    if (prov.officialUpdateStatus !== undefined && !OFFICIAL_UPDATE_STATUSES.has(prov.officialUpdateStatus)) {
      errors.push('provenance.officialUpdateStatus: invalid value');
    }
    if (prov.reconstructedFromPrimarySources !== true) {
      errors.push('provenance.reconstructedFromPrimarySources: must be true');
    }
  }
  if (guideline.verifiedCurrentAt !== undefined && (typeof guideline.verifiedCurrentAt !== 'string' || !DATE_RE.test(guideline.verifiedCurrentAt))) {
    errors.push('verifiedCurrentAt: must match YYYY-MM-DD');
  }
  if (guideline.officialUpdateStatus !== undefined && !OFFICIAL_UPDATE_STATUSES.has(guideline.officialUpdateStatus)) {
    errors.push('officialUpdateStatus: invalid value');
  }

  const citationIds = new Set();
  if (!Array.isArray(guideline.citations) || guideline.citations.length === 0) {
    errors.push('citations: at least one primary HTTPS citation is required');
  } else {
    guideline.citations.forEach((c, idx) => {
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
      validateNonEmptyString(c.authority, `${p}.authority`, errors, 2, 140);
      validateNonEmptyString(c.title, `${p}.title`, errors, 3, 320);
      if (typeof c.url !== 'string' || !HTTPS_URL_RE.test(c.url)) {
        errors.push(`${p}.url: must be a valid https:// URL`);
      }
      if (c.urlEn !== undefined && (typeof c.urlEn !== 'string' || !HTTPS_URL_RE.test(c.urlEn))) {
        errors.push(`${p}.urlEn: must be a valid https:// URL`);
      }
      if (typeof c.publishedDate !== 'string' || !DATE_RE.test(c.publishedDate)) {
        errors.push(`${p}.publishedDate: must match YYYY-MM-DD`);
      }
    });
  }

  validateItemArray(guideline.diagnosticCriteria, 'diagnosticCriteria', citationIds, errors, (item, p) => {
    validateNonEmptyString(item.category, `${p}.category`, errors, 2, 80);
    validateLocalized(item.title, `${p}.title`, errors);
    validateLocalized(item.criteria, `${p}.criteria`, errors);
    if (item.labThresholds !== undefined) validateLocalized(item.labThresholds, `${p}.labThresholds`, errors);
    if (item.clinicalNotes !== undefined) validateLocalized(item.clinicalNotes, `${p}.clinicalNotes`, errors);
    validateCitationRef(item.citationRef, `${p}.citationRef`, citationIds, errors);
  });

  validateItemArray(guideline.therapeuticTargets, 'therapeuticTargets', citationIds, errors, (item, p) => {
    validateLocalized(item.population, `${p}.population`, errors);
    validateLocalized(item.parameter, `${p}.parameter`, errors);
    validateLocalized(item.targetRange, `${p}.targetRange`, errors);
    validateLocalized(item.rationale, `${p}.rationale`, errors);
    validateCitationRef(item.citationRef, `${p}.citationRef`, citationIds, errors);
  });

  validateItemArray(guideline.pharmacotherapyOptions, 'pharmacotherapyOptions', citationIds, errors, (item, p) => {
    validateLocalized(item.drugClass, `${p}.drugClass`, errors);
    validateNonEmptyString(item.medicationInn, `${p}.medicationInn`, errors, 2, 120);
    if (item.brandExamplesCanada !== undefined) {
      validateStringArray(item.brandExamplesCanada, `${p}.brandExamplesCanada`, errors, { minItems: 0, maxItems: 20, maxLen: 80 });
    }
    if (!THERAPY_ROLES.has(item.therapyRole)) errors.push(`${p}.therapyRole: invalid value`);
    if (item.t3T4Ratio !== undefined) validateNonEmptyString(item.t3T4Ratio, `${p}.t3T4Ratio`, errors, 1, 40);
    validateLocalized(item.startingDose, `${p}.startingDose`, errors);
    validateLocalized(item.maintenanceAndMaxDose, `${p}.maintenanceAndMaxDose`, errors);
    validateLocalized(item.titrationGuidance, `${p}.titrationGuidance`, errors);
    validateLocalized(item.renalAdjustment, `${p}.renalAdjustment`, errors);
    validateLocalized(item.hepaticAdjustment, `${p}.hepaticAdjustment`, errors);
    validateLocalized(item.contraindications, `${p}.contraindications`, errors);
    validateLocalized(item.adverseEffects, `${p}.adverseEffects`, errors);
    if (item.onsetAndPeak !== undefined) validateLocalized(item.onsetAndPeak, `${p}.onsetAndPeak`, errors);
    validateLocalized(item.canadianAvailabilityAndCoverage, `${p}.canadianAvailabilityAndCoverage`, errors);
    validateLocalized(item.clinicalPearls, `${p}.clinicalPearls`, errors);
    validateCitationRef(item.citationRef, `${p}.citationRef`, citationIds, errors);
  });

  validateItemArray(
    guideline.doseEquivalences,
    'doseEquivalences',
    citationIds,
    errors,
    (item, p) => {
      validateLocalized(item.summary, `${p}.summary`, errors);
      validateLocalized(item.cautions, `${p}.cautions`, errors);
      validateCitationRef(item.citationRef, `${p}.citationRef`, citationIds, errors);
    },
    { required: false },
  );

  validateItemArray(guideline.interactions, 'interactions', citationIds, errors, (item, p) => {
    if (!INTERACTION_CATEGORIES.has(item.category)) errors.push(`${p}.category: invalid interaction category`);
    validateLocalized(item.direction, `${p}.direction`, errors);
    validateStringArray(item.interactingAgents, `${p}.interactingAgents`, errors, { minItems: 1, maxItems: 50, maxLen: 120 });
    validateLocalized(item.mechanism, `${p}.mechanism`, errors);
    validateLocalized(item.clinicalManagement, `${p}.clinicalManagement`, errors);
    validateCitationRef(item.citationRef, `${p}.citationRef`, citationIds, errors);
  });

  validateItemArray(guideline.titrationAndAlgorithms, 'titrationAndAlgorithms', citationIds, errors, (item, p) => {
    validateLocalized(item.profile, `${p}.profile`, errors);
    validateLocalized(item.initialDose, `${p}.initialDose`, errors);
    validateLocalized(item.stepAdjustment, `${p}.stepAdjustment`, errors);
    validateLocalized(item.monitoringInterval, `${p}.monitoringInterval`, errors);
    validateLocalized(item.escalationOrReferralCriteria, `${p}.escalationOrReferralCriteria`, errors);
    validateCitationRef(item.citationRef, `${p}.citationRef`, citationIds, errors);
  });

  if (guideline.doseStepLadder !== undefined) {
    if (!Array.isArray(guideline.doseStepLadder)) {
      errors.push('doseStepLadder: must be an array');
    } else {
      guideline.doseStepLadder.forEach((step, idx) => {
        const p = `doseStepLadder[${idx}]`;
        if (!isObj(step)) {
          errors.push(`${p}: must be an object`);
          return;
        }
        validateNonEmptyString(step.currentDose, `${p}.currentDose`, errors, 1, 80);
        validateNonEmptyString(step.nextStepUp, `${p}.nextStepUp`, errors, 1, 80);
        if (step.context !== undefined) validateNonEmptyString(step.context, `${p}.context`, errors, 2, 100);
        if (step.note !== undefined) validateLocalized(step.note, `${p}.note`, errors);
      });
    }
  }

  validateItemArray(guideline.monitoringSchedule, 'monitoringSchedule', citationIds, errors, (item, p) => {
    validateLocalized(item.phase, `${p}.phase`, errors);
    validateLocalized(item.parameters, `${p}.parameters`, errors);
    validateLocalized(item.interval, `${p}.interval`, errors);
    validateLocalized(item.actionThresholds, `${p}.actionThresholds`, errors);
    validateCitationRef(item.citationRef, `${p}.citationRef`, citationIds, errors);
  });

  validateItemArray(guideline.specialPopulations, 'specialPopulations', citationIds, errors, (item, p) => {
    validateLocalized(item.population, `${p}.population`, errors);
    validateLocalized(item.recommendations, `${p}.recommendations`, errors);
    validateLocalized(item.cautionsAndExclusions, `${p}.cautionsAndExclusions`, errors);
    validateCitationRef(item.citationRef, `${p}.citationRef`, citationIds, errors);
  });

  validateItemArray(guideline.nonPharmacologicAndCounseling, 'nonPharmacologicAndCounseling', citationIds, errors, (item, p) => {
    validateLocalized(item.topic, `${p}.topic`, errors);
    validateLocalized(item.guidance, `${p}.guidance`, errors);
    if (item.expectedTimelineOrEffect !== undefined) {
      validateLocalized(item.expectedTimelineOrEffect, `${p}.expectedTimelineOrEffect`, errors);
    }
    validateCitationRef(item.citationRef, `${p}.citationRef`, citationIds, errors);
  });

  validateItemArray(
    guideline.publicPatientResources,
    'publicPatientResources',
    citationIds,
    errors,
    (item, p) => {
      validateNonEmptyString(item.authority, `${p}.authority`, errors, 2, 120);
      validateLocalized(item.title, `${p}.title`, errors);
      if (typeof item.url !== 'string' || !HTTPS_URL_RE.test(item.url)) {
        errors.push(`${p}.url: must be a valid https:// URL`);
      }
    },
    { required: false },
  );

  if (guideline.externalCatalogRefs !== undefined) {
    validateStringArray(guideline.externalCatalogRefs, 'externalCatalogRefs', errors, {
      minItems: 0,
      maxItems: 20,
      maxLen: 120,
      pattern: ID_RE,
    });
  }

  scanStringsForPii(guideline, 'guideline', errors);
  return { ok: errors.length === 0, errors };
}
