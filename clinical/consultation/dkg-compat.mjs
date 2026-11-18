// OriginTrail DKG v10 / Context Graph compatibility projection for one local clinical case.
//
// This module is pure, synchronous and non-network: it never opens a socket, never reads a file and
// never writes a database row. It exists so a pharmacy's local SQLite case stays structurally
// convertible for a *future*, separately authorized opt-in release. Nothing here publishes, queues or
// exports anything by itself, and the default is refusal (`optIn` must be exactly `true`).
//
// Only non-identifying structure is projected: case kind, status, locale, form version, revision,
// question *codes* that were answered, red-flag *codes*, staff-review state and provenance timestamps.
// The private layer (`PRIVATE_FIELDS`), every free-text answer, notes, transcripts, laboratories and
// the patient account are never read, so they cannot leak. The output is checked again before return.
import { CASE_KINDS, LOCALES, PRIVATE_FIELDS, STATUSES } from './schema.mjs';
import { LAB_PANELS } from './calculators.mjs';

// The subset of `kg/schema/pharmagent.context.jsonld` this projection uses. Kept inline so the
// runtime copy is self-contained; `test/dkg-compat.test.mjs` asserts it matches the published contract.
export const PHARMAGENT_CONTEXT = Object.freeze({
  pharm: 'https://aipharmagent.com/ontology#',
  schema: 'https://schema.org/',
  dcterms: 'http://purl.org/dc/terms/',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  id: '@id',
  type: '@type',
  name: 'schema:name',
  description: 'schema:description',
  title: 'dcterms:title',
  needsHumanReview: 'pharm:needsHumanReview',
  reviewStatus: 'pharm:reviewStatus',
  publishStatus: 'pharm:publishStatus',
});

export const KA_BASE = 'https://aipharmagent.com/ka/';
export const AUTOMATED_LABEL = 'automatically curated; not human verified';
export const HUMAN_LABEL = 'human reviewed';

// Any key that belongs to the private layer, plus the free-text answer containers, is refused as a
// top-level projection input. A caller that hands over a full case object is not punished for it —
// the projection simply ignores everything it did not ask for — but an explicit private key means the
// caller expected it to be exported, which is refused instead of silently dropped.
const PRIVATE_KEYS = Object.freeze(Object.keys(PRIVATE_FIELDS));
const FREE_TEXT_KEYS = Object.freeze(['publicAnswers', 'privateAnswers', 'fullName', 'transcript', 'notes', 'finalComment']);
const FORBIDDEN_OUTPUT = new Set([...PRIVATE_KEYS, ...FREE_TEXT_KEYS]);
const CASE_ID = /^[A-Za-z0-9_-]{8,128}$/;
const PHARMACY_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

const refused = (code) => ({ ok: false, code });

// Optional clinical *markers*: presence and category only. A raw laboratory value, a patient
// identifier or a free-text note is never a marker, and an unknown marker key is refused so a caller
// cannot smuggle one in under a new name.
const MARKER_KEYS = new Set(['hasVitals', 'labAnalyteCodes', 'clcrCalculated', 'frsCategory']);
const FRS_CATEGORIES = new Set(['low', 'intermediate', 'high']);
const ANALYTE_CODES = new Set(LAB_PANELS.flatMap((panel) => panel.labs.map((entry) => entry.id)));

function projectMarkers(markers) {
  if (markers === undefined || markers === null) return { ok: true, value: null };
  if (typeof markers !== 'object' || Array.isArray(markers)) return refused('clinical-marker-refused');
  for (const key of Object.keys(markers)) if (!MARKER_KEYS.has(key)) return refused('clinical-marker-refused');
  const value = {};
  if (markers.hasVitals !== undefined) {
    if (typeof markers.hasVitals !== 'boolean') return refused('clinical-marker-refused');
    value.hasVitals = markers.hasVitals;
  }
  if (markers.clcrCalculated !== undefined) {
    if (typeof markers.clcrCalculated !== 'boolean') return refused('clinical-marker-refused');
    value.clcrCalculated = markers.clcrCalculated;
  }
  if (markers.frsCategory !== undefined) {
    if (!FRS_CATEGORIES.has(markers.frsCategory)) return refused('clinical-marker-refused');
    value.frsCategory = markers.frsCategory;
  }
  if (markers.labAnalyteCodes !== undefined) {
    if (!Array.isArray(markers.labAnalyteCodes) || markers.labAnalyteCodes.length > 40) {
      return refused('clinical-marker-refused');
    }
    const codes = [...new Set(markers.labAnalyteCodes)];
    if (!codes.every((code) => typeof code === 'string' && ANALYTE_CODES.has(code))) {
      return refused('clinical-marker-refused');
    }
    value.labAnalyteCodes = codes.sort();
  }
  return { ok: true, value };
}

function stamp(value) {
  return typeof value === 'string' && TIMESTAMP.test(value) ? value : null;
}

// A staff review is a human attestation only when it exists and was not superseded; the review rows
// themselves are never projected, only the fact and its state.
function reviewState(reviews) {
  const list = Array.isArray(reviews) ? reviews : [];
  const current = list.find((entry) => entry && entry.createdAt && !entry.supersededAt) ?? null;
  if (!current) return { reviewed: false, status: 'human_review' };
  return { reviewed: true, status: 'reviewed' };
}

/**
 * Project one local case into a de-identified DKG v10 JSON-LD graph.
 *
 * @param {object} input
 * @param {object} input.consultation Local case view (id, kind, status, locale, formVersion, ...).
 * @param {string} input.pharmacyId Local tenant id; a pharmacy is an organization, not a patient.
 * @param {boolean} [input.optIn] Must be exactly `true`; the default refuses.
 * @param {object[]} [input.reviews] Staff review rows for this case (state only, never the text).
 * @param {object} [input.clinicalMarkers] Optional non-identifying markers: `hasVitals`,
 *   `labAnalyteCodes`, `clcrCalculated`, `frsCategory`. Raw values and identifiers are refused.
 * @returns {{ok: true, document: object} | {ok: false, code: string}}
 */
export function projectConsultationJsonLd({
  consultation, pharmacyId, optIn = false, reviews = [], clinicalMarkers = null,
} = {}) {
  if (optIn !== true) return refused('opt-in-required');
  if (!consultation || typeof consultation !== 'object') return refused('consultation-required');
  for (const key of Object.keys(consultation)) {
    if (FORBIDDEN_OUTPUT.has(key)) return refused('private-field-refused');
  }
  const markers = projectMarkers(clinicalMarkers);
  if (!markers.ok) return markers;
  const id = String(consultation.id ?? '');
  const pharmacy = String(pharmacyId ?? '');
  if (!CASE_ID.test(id)) return refused('invalid-case-id');
  if (!PHARMACY_ID.test(pharmacy)) return refused('invalid-pharmacy-id');
  if (!STATUSES.includes(consultation.status)) return refused('invalid-status');
  if (!CASE_KINDS.includes(consultation.kind)) return refused('invalid-kind');
  const locale = LOCALES.includes(consultation.locale) ? consultation.locale : null;
  if (!locale) return refused('invalid-locale');

  const review = reviewState(reviews);
  const redFlags = (Array.isArray(consultation.redFlags) ? consultation.redFlags : [])
    .filter((code) => typeof code === 'string' && /^[a-z][a-z-]{2,40}$/.test(code));
  // Presence of a question code is structural metadata; the answer itself is never read.
  const answered = (Array.isArray(consultation.answeredQuestionCodes) ? consultation.answeredQuestionCodes : [])
    .filter((code) => typeof code === 'string' && /^[a-zA-Z][a-zA-Z0-9-]{0,60}$/.test(code));

  const entity = {
    '@id': `${KA_BASE}consultation/${encodeURIComponent(pharmacy)}/${encodeURIComponent(id)}`,
    '@type': 'pharm:ClinicalCase',
    'pharm:pharmacyId': pharmacy,
    'pharm:caseKind': consultation.kind,
    'pharm:status': consultation.status,
    'pharm:locale': locale,
    'pharm:formVersion': String(consultation.formVersion ?? '').slice(0, 40),
    'pharm:revision': Number.isInteger(consultation.revision) ? consultation.revision : 0,
    'pharm:redFlagCodes': redFlags,
    'pharm:answeredQuestionCodes': answered,
    needsHumanReview: !review.reviewed,
    reviewStatus: review.status,
    publicationStatus: review.reviewed ? HUMAN_LABEL : AUTOMATED_LABEL,
    humanVerification: review.reviewed ? 'human-verified' : 'not-human-verified',
    publishStatus: 'local_only',
    'dcterms:modified': stamp(consultation.updatedAt),
    'dcterms:created': stamp(consultation.submittedAt),
    'pharm:completedAt': stamp(consultation.completedAt),
  };
  for (const key of Object.keys(entity)) if (entity[key] === null) delete entity[key];
  if (markers.value) {
    if (markers.value.hasVitals !== undefined) entity['pharm:hasVitals'] = markers.value.hasVitals;
    if (markers.value.clcrCalculated !== undefined) entity['pharm:clcrCalculated'] = markers.value.clcrCalculated;
    if (markers.value.frsCategory !== undefined) entity['pharm:frsCategory'] = markers.value.frsCategory;
    if (markers.value.labAnalyteCodes !== undefined) entity['pharm:labAnalyteCodes'] = markers.value.labAnalyteCodes;
  }

  // A last structural check: no private field name and no object/array nesting that could smuggle a
  // free-text answer into the graph.
  for (const key of Object.keys(entity)) {
    if (FORBIDDEN_OUTPUT.has(key)) return refused('private-field-refused');
    const value = entity[key];
    if (Array.isArray(value)) {
      if (!value.every((item) => typeof item === 'string' || typeof item === 'number')) {
        return refused('private-field-refused');
      }
    } else if (value !== null && typeof value === 'object') {
      return refused('private-field-refused');
    }
  }

  return {
    ok: true,
    document: {
      '@context': PHARMAGENT_CONTEXT,
      '@graph': [entity],
    },
  };
}
