import { assertPublicIds, INTAKE_PHI, validDate } from './curate.mjs';
import { DPD_LICENCE_MANIFEST } from './health-canada-dpd.mjs';

export const PRODUCT_METADATA_SHORT_TYPE = 'pharm:ProductMetadata';
export const PRODUCT_METADATA_TYPE = 'https://aipharmagent.com/ontology#ProductMetadata';
export const SWM_ONLY_VIEW = 'shared-working-memory';
export const MAX_METADATA_ROWS = 10;

export const USE_TIME_WARNING =
  'Federal product metadata is automatically curated and not human verified. It does not establish clinical applicability, Québec practice authority, market availability, or RAMQ reimbursement eligibility.';

const FORBIDDEN_CLINICAL_FIELDS = new Set([
  'claim',
  'recommendation',
  'intervention',
  'sourceQuote',
  'dosage',
  'indication',
  'clinicalGuidance',
]);

const SHA256_HEX = /^[a-f0-9]{64}$/;
const PRODUCT_ID = /^https:\/\/aipharmagent\.com\/ka\/dpd-product\/[1-9]\d{0,8}$/;
const DPD_SOURCE_ID = /^https:\/\/health-products\.canada\.ca\/api\/drug\/drugproduct\/\?id=[1-9]\d{0,8}&lang=fr&type=json$/;

function scanPhiDeep(value, seen = new Set()) {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(value)) {
      throw new Error('Control character refused in ProductMetadata');
    }
    if (INTAKE_PHI.test(value)) {
      throw new Error('Patient-identifying information is not accepted in ProductMetadata');
    }
    return;
  }
  if (typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v]) : Object.entries(value);
  for (const [k, v] of entries) {
    if (INTAKE_PHI.test(k)) {
      throw new Error('Patient-identifying information is not accepted in ProductMetadata key');
    }
    scanPhiDeep(v, seen);
  }
}

export function validateProductMetadataRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new Error('ProductMetadata record must be an object');
  }
  for (const forbidden of FORBIDDEN_CLINICAL_FIELDS) {
    if (Object.hasOwn(record, forbidden)) {
      throw new Error(`ProductMetadata cannot carry clinical claim field "${forbidden}"`);
    }
  }

  const type = record['@type'];
  if (type !== PRODUCT_METADATA_SHORT_TYPE && type !== PRODUCT_METADATA_TYPE) {
    throw new Error('Unsupported ProductMetadata @type');
  }
  if (typeof record['@id'] !== 'string' || !PRODUCT_ID.test(record['@id'])) {
    throw new Error('Invalid ProductMetadata @id');
  }
  if (record.metadataOnly !== true || record.isClinicalClaim !== false) {
    throw new Error('ProductMetadata must declare metadataOnly=true and isClinicalClaim=false');
  }
  if (record.reviewStatus !== 'automatically-curated' || record.needsHumanReview !== true) {
    throw new Error('ProductMetadata cannot claim human-reviewed status');
  }
  if (
    record.publicationStatus !== 'automatically curated; not human verified'
    || record.humanVerification !== 'not-human-verified'
  ) {
    throw new Error('ProductMetadata must carry exact unverified automatic status labels');
  }
  if (record.marketStatus !== 'unknown') {
    throw new Error('ProductMetadata marketStatus must remain unknown');
  }
  if (!Number.isSafeInteger(record.drugCode) || record.drugCode < 1 || record.drugCode > 999999999) {
    throw new Error('Invalid ProductMetadata drugCode');
  }
  if (typeof record.din !== 'string' || !/^\d{8}$/.test(record.din)) {
    throw new Error('Invalid ProductMetadata DIN');
  }
  if (typeof record.brandName !== 'string' || !record.brandName.trim()) {
    throw new Error('Missing ProductMetadata brandName');
  }
  if (typeof record.companyName !== 'string' || !record.companyName.trim()) {
    throw new Error('Missing ProductMetadata companyName');
  }
  if (!['human', 'excluded-non-human', 'unresolved'].includes(record.scopeStatus)) {
    throw new Error('Invalid ProductMetadata scopeStatus');
  }
  if (record.lastUpdateDate !== null && (typeof record.lastUpdateDate !== 'string' || !validDate(record.lastUpdateDate))) {
    throw new Error('Invalid ProductMetadata lastUpdateDate');
  }
  if (typeof record.retrievedAt !== 'string' || !Number.isFinite(Date.parse(record.retrievedAt))) {
    throw new Error('Invalid ProductMetadata retrievedAt');
  }
  if (typeof record.rawSha256 !== 'string' || !SHA256_HEX.test(record.rawSha256)) {
    throw new Error('Invalid ProductMetadata rawSha256');
  }
  if (typeof record.canonicalRecordHash !== 'string' || !SHA256_HEX.test(record.canonicalRecordHash)) {
    throw new Error('Invalid ProductMetadata canonicalRecordHash');
  }

  const sourceId = typeof record.sourceDocument === 'string'
    ? record.sourceDocument
    : record.sourceDocument?.['@id'];
  if (typeof sourceId !== 'string' || !DPD_SOURCE_ID.test(sourceId)) {
    throw new Error('Invalid ProductMetadata sourceDocument');
  }
  if (
    record.licenceName !== DPD_LICENCE_MANIFEST.licenceName
    || record.licenceVersion !== '2.0'
    || record.licensingUrl !== DPD_LICENCE_MANIFEST.licensingUrl
    || record.conditionsUrl !== DPD_LICENCE_MANIFEST.conditionsUrl
    || record.datasetId !== DPD_LICENCE_MANIFEST.datasetId
    || record.datasetUrl !== DPD_LICENCE_MANIFEST.datasetUrl
  ) {
    throw new Error('ProductMetadata missing OGL-Canada 2.0 licence provenance');
  }
  if (typeof record.attribution !== 'string' || !record.attribution.trim()) {
    throw new Error('ProductMetadata missing licence attribution');
  }
  if (typeof record.noEndorsementNotice !== 'string' || !record.noEndorsementNotice.trim()) {
    throw new Error('ProductMetadata missing no-endorsement notice');
  }
  if (
    !Array.isArray(record.exclusions)
    || DPD_LICENCE_MANIFEST.exclusions.some((item) => !record.exclusions.includes(item))
  ) {
    throw new Error('ProductMetadata missing required third-party/PI exclusions');
  }
  if (record.manifestSha256 !== DPD_LICENCE_MANIFEST.manifestSha256) {
    throw new Error('ProductMetadata manifestSha256 mismatch');
  }
  if (!Array.isArray(record.uncertainty) || !record.uncertainty.length) {
    throw new Error('ProductMetadata missing uncertainty statements');
  }

  assertPublicIds(record, 'ProductMetadata');
  scanPhiDeep(record);

  return {
    ...record,
    applicability: {
      status: 'unknown',
      authority: false,
      effectiveDateStatus: 'unknown',
      reimbursementStatus: 'unknown',
      marketStatus: 'unknown',
    },
    useTimeWarning: USE_TIME_WARNING,
  };
}

function buildSwmQuery({ din, drugCode }) {
  const filters = [];
  if (din !== undefined) {
    if (typeof din !== 'string' || !/^\d{8}$/.test(din)) {
      throw new Error('din must be an 8-digit string');
    }
    filters.push(`?id <https://aipharmagent.com/ontology#din> "${din}" .`);
  }
  if (drugCode !== undefined) {
    const code = typeof drugCode === 'number'
      ? (Number.isSafeInteger(drugCode) ? String(drugCode) : '')
      : (typeof drugCode === 'string' ? drugCode.trim() : '');
    if (!/^[1-9]\d{0,8}$/.test(code)) {
      throw new Error('drugCode must be a positive integer (1..999999999)');
    }
    filters.push(`FILTER(?id = <https://aipharmagent.com/ka/dpd-product/${code}>)`);
  }
  if (!filters.length) {
    throw new Error('Provide din or drugCode to query ProductMetadata');
  }
  return `PREFIX pharm: <https://aipharmagent.com/ontology#>
SELECT ?id ?recordJson WHERE {
  ?id a pharm:ProductMetadata .
  ${filters.join('\n  ')}
  ?id pharm:recordJson ?recordJson .
}
LIMIT ${MAX_METADATA_ROWS}`;
}

// Offline/injected-transport SWM-only reader helper. Never reads working-memory drafts.
export async function queryProductMetadataSwm({ din, drugCode, request } = {}) {
  if (typeof request !== 'function') {
    throw new Error('Explicit SWM request transport is required');
  }
  if (din !== undefined && INTAKE_PHI.test(String(din))) {
    throw new Error('Patient-identifying information is not accepted in query');
  }
  const sparql = buildSwmQuery({ din, drugCode });
  const response = await request(
    'POST',
    '/api/query',
    {
      sparql,
      contextGraphId: 'aipharmagent',
      view: SWM_ONLY_VIEW,
    },
    { timeoutMs: 20000 },
  );
  const rows = response?.result?.bindings ?? response?.results?.bindings ?? response?.result?.results?.bindings;
  if (!Array.isArray(rows)) throw new Error('Invalid SWM ProductMetadata query response');
  if (rows.length > MAX_METADATA_ROWS) throw new Error('ProductMetadata query exceeded result limit');

  const items = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') throw new Error('Malformed SWM ProductMetadata row');
    const rawJson = typeof row.recordJson === 'string' ? row.recordJson : row.recordJson?.value;
    if (typeof rawJson !== 'string' || !rawJson.trim()) {
      throw new Error('ProductMetadata row missing recordJson');
    }
    let parsed;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new Error('ProductMetadata row contains invalid JSON');
    }
    items.push(validateProductMetadataRecord(parsed));
  }

  return {
    contextGraphId: 'aipharmagent',
    view: SWM_ONLY_VIEW,
    wmFallback: false,
    count: items.length,
    items,
  };
}
