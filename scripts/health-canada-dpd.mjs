import { createHash } from 'node:crypto';
import { INTAKE_PHI, validDate } from './curate.mjs';
import { USER_AGENT } from './official-http.mjs';
import { robotsPermits } from './robots.mjs';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export const DPD_MAX_BODY_BYTES = 256 * 1024;
export const DPD_MAX_ROWS = 10;
export const DPD_TIMEOUT_MS = 20000;
export const DPD_MAX_REQUESTS = 2;

const REQUIRED_EXCLUSIONS = [
  'personal-information',
  'third-party-sponsor-monographs',
  'official-symbols',
  'third-party-intellectual-property',
];

const MANIFEST_CORE = {
  datasetId: 'bf55e42a-63cb-4556-bfd8-44f26e5a36fe',
  datasetUrl: 'https://open.canada.ca/data/en/dataset/bf55e42a-63cb-4556-bfd8-44f26e5a36fe',
  publisher: 'Health Canada / Santé Canada',
  licenceName: 'Open Government Licence – Canada',
  licenceVersion: '2.0',
  licensingUrl: 'https://open.canada.ca/en/open-government-licence-canada',
  conditionsUrl: 'https://www.canada.ca/en/transparency/terms.html',
  verifiedAt: '2026-11-22',
  recheckAfter: '2027-05-22',
  apiBaseUrl: 'https://health-products.canada.ca/api/drug/drugproduct/',
  allowedHost: 'health-products.canada.ca',
  allowedPath: '/api/drug/drugproduct/',
  attribution: 'Contains information licensed under the Open Government Licence – Canada (Version 2.0), Health Canada Drug Product Database (DPD).',
  noEndorsementNotice: 'No endorsement by Health Canada or the Government of Canada is implied; federal product metadata is not medical advice, Québec practice authority, or RAMQ reimbursement eligibility.',
  exclusions: REQUIRED_EXCLUSIONS,
  acquisitionPurpose: 'single-drug-code-product-metadata-fr',
};

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const key of Object.keys(value).sort()) {
    out[key] = canonicalize(value[key]);
  }
  return out;
}

export const DPD_LICENCE_MANIFEST = Object.freeze({
  ...MANIFEST_CORE,
  exclusions: Object.freeze([...REQUIRED_EXCLUSIONS]),
  manifestSha256: sha256(JSON.stringify(canonicalize(MANIFEST_CORE))),
});

export function validateDpdLicenceManifest(manifest, { now = Date.now() } = {}) {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('now must be a non-negative safe integer');
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('DPD licence manifest is required');
  }
  const { manifestSha256, ...core } = manifest;
  if (typeof manifestSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(manifestSha256)) {
    throw new Error('DPD manifestSha256 missing or invalid');
  }
  if (manifest.datasetId !== MANIFEST_CORE.datasetId || manifest.datasetUrl !== MANIFEST_CORE.datasetUrl) {
    throw new Error('DPD dataset identity mismatch');
  }
  if (manifest.licenceName !== MANIFEST_CORE.licenceName || manifest.licenceVersion !== '2.0') {
    throw new Error('DPD licence version must be OGL-Canada 2.0');
  }
  if (manifest.licensingUrl !== MANIFEST_CORE.licensingUrl || manifest.conditionsUrl !== MANIFEST_CORE.conditionsUrl) {
    throw new Error('DPD licensing or conditions URL mismatch');
  }
  if (manifest.apiBaseUrl !== MANIFEST_CORE.apiBaseUrl || manifest.allowedHost !== MANIFEST_CORE.allowedHost || manifest.allowedPath !== MANIFEST_CORE.allowedPath) {
    throw new Error('DPD endpoint allowlist mismatch');
  }
  if (typeof manifest.attribution !== 'string' || !manifest.attribution.trim() || manifest.attribution !== MANIFEST_CORE.attribution) {
    throw new Error('DPD attribution obligation missing or altered');
  }
  if (typeof manifest.noEndorsementNotice !== 'string' || !manifest.noEndorsementNotice.trim()) {
    throw new Error('DPD no-endorsement notice required');
  }
  if (!Array.isArray(manifest.exclusions) || REQUIRED_EXCLUSIONS.some((item) => !manifest.exclusions.includes(item))) {
    throw new Error('DPD third-party/PI exclusions missing');
  }
  const recheckMs = typeof manifest.recheckAfter === 'string' && validDate(manifest.recheckAfter)
    ? Date.parse(`${manifest.recheckAfter}T23:59:59.999Z`)
    : NaN;
  if (!Number.isFinite(recheckMs) || recheckMs <= now) {
    throw new Error('DPD licence manifest recheckAfter expired');
  }
  const expectedHash = sha256(JSON.stringify(canonicalize(core)));
  if (manifestSha256 !== expectedHash || manifestSha256 !== DPD_LICENCE_MANIFEST.manifestSha256) {
    throw new Error('DPD licence manifest hash mismatch');
  }
  return { valid: true, manifestSha256 };
}

export function buildDpdProductUrl(drugCode) {
  const code = typeof drugCode === 'number'
    ? (Number.isSafeInteger(drugCode) ? String(drugCode) : '')
    : (typeof drugCode === 'string' ? drugCode.trim() : '');
  if (!/^[1-9]\d{0,8}$/.test(code)) {
    throw new Error('drugCode must be a positive integer (1..999999999)');
  }
  const url = new URL(`${MANIFEST_CORE.apiBaseUrl}?id=${code}&lang=fr&type=json`);
  if (
    url.protocol !== 'https:'
    || url.hostname !== MANIFEST_CORE.allowedHost
    || url.pathname !== MANIFEST_CORE.allowedPath
    || url.username
    || url.password
    || url.port
    || url.hash
  ) {
    throw new Error('DPD URL failed strict endpoint invariants');
  }
  const keys = [...url.searchParams.keys()];
  if (keys.length !== 3 || keys[0] !== 'id' || keys[1] !== 'lang' || keys[2] !== 'type') {
    throw new Error('DPD URL query parameters must be strictly id, lang=fr, type=json');
  }
  return url.href;
}

const ALLOWED_FIELDS = new Set([
  'drug_code',
  'drug_identification_number',
  'brand_name',
  'class_name',
  'company_name',
  'last_update_date',
]);

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;

function scanPhiDeep(value, seen = new Set()) {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    if (CONTROL_CHARS.test(value)) {
      throw new Error('Control character refused in DPD payload');
    }
    if (INTAKE_PHI.test(value)) {
      throw new Error('Possible PHI in DPD payload; refused under privacy boundary');
    }
    return;
  }
  if (typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v]) : Object.entries(value);
  for (const [k, v] of entries) {
    if (CONTROL_CHARS.test(k) || k.length > 128) {
      throw new Error('Invalid or oversized key in DPD payload');
    }
    if (INTAKE_PHI.test(k)) {
      throw new Error('Possible PHI in DPD payload key; refused under privacy boundary');
    }
    scanPhiDeep(v, seen);
  }
}

function classifyHumanScope(className) {
  if (typeof className !== 'string' || !className.trim()) return 'unresolved';
  const normalized = className.trim().toLowerCase();
  if (normalized === 'human' || normalized === 'humain') return 'human';
  if (/^(?:veterinary|vétérinaire|veterinaire|disinfectant|désinfectant|desinfectant|radiopharmaceutical|radiopharmaceutique)$/.test(normalized)) {
    return 'excluded-non-human';
  }
  return 'unresolved';
}

function cleanText(value, fieldName, max = 300) {
  if (typeof value !== 'string') throw new Error(`Invalid DPD field ${fieldName}`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) throw new Error(`Invalid DPD field ${fieldName}`);
  return trimmed;
}

function codePointCompare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function normalizeDpdProduct({
  drugCode,
  rawPayload,
  rawBytes = null,
  retrievedAt,
  manifest = DPD_LICENCE_MANIFEST,
  previousRevision = null,
  now = Date.now(),
} = {}) {
  validateDpdLicenceManifest(manifest, { now });
  const sourceUrl = buildDpdProductUrl(drugCode);
  const expectedCode = Number(typeof drugCode === 'number' ? drugCode : String(drugCode).trim());

  let retrievalIso;
  if (retrievedAt !== undefined) {
    if (typeof retrievedAt !== 'string' || !Number.isFinite(Date.parse(retrievedAt))) {
      throw new Error('Invalid retrievedAt timestamp');
    }
    retrievalIso = new Date(Date.parse(retrievedAt)).toISOString();
  } else {
    retrievalIso = new Date(now).toISOString();
  }

  if (rawPayload === null || rawPayload === undefined || typeof rawPayload !== 'object') {
    throw new Error('DPD payload must be an object or array');
  }

  let rows;
  if (Array.isArray(rawPayload)) {
    if (rawPayload.length === 0) throw new Error('DPD response array is empty');
    if (rawPayload.length > DPD_MAX_ROWS) throw new Error(`DPD response exceeds ${DPD_MAX_ROWS} rows`);
    rows = rawPayload;
  } else {
    rows = [rawPayload];
  }

  scanPhiDeep(rows);

  const droppedFieldsSet = new Set();
  const normalizedRows = rows.map((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error('DPD row must be an object');
    }
    let rowCode = null;
    if (typeof row.drug_code === 'number') {
      rowCode = row.drug_code;
    } else if (typeof row.drug_code === 'string' && /^[1-9]\d{0,8}$/.test(row.drug_code.trim())) {
      rowCode = Number(row.drug_code.trim());
    }
    if (!Number.isSafeInteger(rowCode) || rowCode !== expectedCode) {
      throw new Error('DPD payload drug_code mismatch');
    }
    const din = row.drug_identification_number;
    if (typeof din !== 'string' || !/^\d{8}$/.test(din)) {
      throw new Error('DPD drug_identification_number must be an 8-digit string preserving leading zeros');
    }
    const brandName = cleanText(row.brand_name, 'brand_name', 300);
    const companyName = cleanText(row.company_name, 'company_name', 300);
    const className = typeof row.class_name === 'string' && row.class_name.trim()
      ? row.class_name.trim().slice(0, 120)
      : null;
    const scopeStatus = classifyHumanScope(className);

    let lastUpdateDate = null;
    let lastUpdateDateStatus = 'absent';
    if (row.last_update_date !== undefined && row.last_update_date !== null && row.last_update_date !== '') {
      if (typeof row.last_update_date === 'string' && validDate(row.last_update_date.trim())) {
        lastUpdateDate = row.last_update_date.trim();
        lastUpdateDateStatus = 'valid';
      } else {
        lastUpdateDateStatus = 'malformed';
      }
    }

    for (const key of Object.keys(row)) {
      if (!ALLOWED_FIELDS.has(key)) droppedFieldsSet.add(key);
    }

    return {
      drugCode: rowCode,
      din,
      brandName,
      className,
      scopeStatus,
      companyName,
      lastUpdateDate,
      lastUpdateDateStatus,
    };
  });

  normalizedRows.sort((a, b) => codePointCompare(a.din, b.din) || codePointCompare(a.brandName, b.brandName));
  const primary = normalizedRows[0];
  if (normalizedRows.some((r) =>
    r.din !== primary.din
    || r.drugCode !== primary.drugCode
    || r.brandName !== primary.brandName
    || r.className !== primary.className
    || r.scopeStatus !== primary.scopeStatus
    || r.companyName !== primary.companyName
    || r.lastUpdateDate !== primary.lastUpdateDate
    || r.lastUpdateDateStatus !== primary.lastUpdateDateStatus
  )) {
    throw new Error('DPD response rows contain conflicting product metadata');
  }

  const canonicalContent = canonicalize({
    drugCode: primary.drugCode,
    din: primary.din,
    brandName: primary.brandName,
    className: primary.className,
    scopeStatus: primary.scopeStatus,
    companyName: primary.companyName,
    lastUpdateDate: primary.lastUpdateDate,
    lastUpdateDateStatus: primary.lastUpdateDateStatus,
    language: 'fr',
  });
  const canonicalRecordHash = sha256(JSON.stringify(canonicalContent));
  const rawSha256 = rawBytes
    ? sha256(Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes))
    : sha256(JSON.stringify(canonicalize(rawPayload)));

  let revisionRelation = 'initial';
  let previousCanonicalHash = null;
  if (previousRevision && typeof previousRevision === 'object') {
    if (typeof previousRevision.canonicalRecordHash !== 'string' || !/^[a-f0-9]{64}$/.test(previousRevision.canonicalRecordHash)) {
      throw new Error('previousRevision.canonicalRecordHash must be a valid 64-hex digest');
    }
    previousCanonicalHash = previousRevision.canonicalRecordHash;
    revisionRelation = previousCanonicalHash === canonicalRecordHash ? 'unchanged-duplicate' : 'new-revision';
  }

  return {
    '@context': 'https://aipharmagent.com/ontology#',
    '@id': `https://aipharmagent.com/ka/dpd-product/${primary.drugCode}`,
    '@type': 'pharm:ProductMetadata',
    metadataOnly: true,
    isClinicalClaim: false,
    drugCode: primary.drugCode,
    din: primary.din,
    brandName: primary.brandName,
    className: primary.className,
    scopeStatus: primary.scopeStatus,
    companyName: primary.companyName,
    lastUpdateDate: primary.lastUpdateDate,
    lastUpdateDateStatus: primary.lastUpdateDateStatus,
    marketStatus: 'unknown',
    jurisdiction: 'Canada (federal)',
    language: 'fr',
    retrievedAt: retrievalIso,
    rawSha256,
    canonicalRecordHash,
    revisionRelation,
    ...(previousCanonicalHash ? { previousCanonicalHash } : {}),
    droppedFields: [...droppedFieldsSet].sort(codePointCompare),
    reviewStatus: 'automatically-curated',
    needsHumanReview: true,
    publicationStatus: 'automatically curated; not human verified',
    humanVerification: 'not-human-verified',
    sourceDocument: { '@id': sourceUrl },
    datasetId: manifest.datasetId,
    datasetUrl: manifest.datasetUrl,
    publisher: manifest.publisher,
    licenceName: manifest.licenceName,
    licenceVersion: manifest.licenceVersion,
    licensingUrl: manifest.licensingUrl,
    conditionsUrl: manifest.conditionsUrl,
    attribution: manifest.attribution,
    noEndorsementNotice: manifest.noEndorsementNotice,
    exclusions: [...manifest.exclusions],
    manifestSha256: manifest.manifestSha256,
    uncertainty: [
      'last_update_date reflects select DPD database changes only and is not exhaustive.',
      'retrievedAt is the fetch timestamp, not a clinical or legal effective date.',
      'Federal DIN/DPD product metadata does not establish Québec pharmacist practice authority, market availability, or RAMQ reimbursement eligibility.',
      'French strings are retained verbatim without independent linguistic or clinical verification.',
    ],
  };
}

function parseRetryAfterMs(header, capMs = 60000, now = Date.now()) {
  if (!header) return null;
  const trimmed = String(header).trim();
  if (/^\d+$/.test(trimmed)) return Math.min(capMs, Number(trimmed) * 1000);
  const ts = Date.parse(trimmed);
  if (Number.isFinite(ts)) return Math.max(0, Math.min(capMs, ts - now));
  return null;
}

export class DpdTransportError extends Error {
  constructor(message, { status = null, retryAfterMs = null, category = 'dpd-transport-error' } = {}) {
    super(message);
    this.name = 'DpdTransportError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.category = category;
  }
}

async function readStreamBounded(body, maxBytes = DPD_MAX_BODY_BYTES) {
  if (!body) throw new DpdTransportError('DPD response body missing', { category: 'dpd-invalid-body' });
  const chunks = [];
  let total = 0;
  for await (const chunk of body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      await body.cancel?.().catch(() => {});
      throw new DpdTransportError(`DPD response exceeded ${maxBytes} bytes`, { category: 'dpd-oversized' });
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export async function fetchDpdProduct({
  drugCode,
  manifest = DPD_LICENCE_MANIFEST,
  fetchImpl,
  robotsImpl = robotsPermits,
  previousRevision = null,
  now = Date.now(),
  maxRetries = 1,
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new DpdTransportError('Explicit fetchImpl transport is required; live fetch is disabled by default', {
      category: 'dpd-transport-disabled',
    });
  }
  validateDpdLicenceManifest(manifest, { now });
  const url = buildDpdProductUrl(drugCode);

  const robotsAllowed = await robotsImpl(url, { fetchImpl });
  if (!robotsAllowed) {
    throw new DpdTransportError('Robots policy refused DPD endpoint acquisition', { category: 'dpd-robots-refused' });
  }

  const totalAttempts = 1 + Math.min(1, Math.max(0, Number.isSafeInteger(maxRetries) ? maxRetries : 0));
  let lastError = null;
  for (let attempt = 1; attempt <= totalAttempts; attempt++) {
    let response;
    try {
      response = await fetchImpl(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(DPD_TIMEOUT_MS),
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      });
    } catch (error) {
      lastError = new DpdTransportError(`DPD request failed: ${error?.name || 'network-error'}`, {
        category: /Timeout|Abort/i.test(error?.name || '') ? 'dpd-timeout' : 'dpd-network-error',
      });
      if (attempt < totalAttempts) continue;
      throw lastError;
    }

    if (response.status === 403 || response.status === 429) {
      const retryAfterMs = parseRetryAfterMs(response.headers?.get?.('retry-after'), 60000, now);
      await response.body?.cancel?.().catch(() => {});
      throw new DpdTransportError(`DPD request refused (${response.status})`, {
        status: response.status,
        retryAfterMs,
        category: response.status === 429 ? 'dpd-rate-limited' : 'dpd-forbidden',
      });
    }

    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      lastError = new DpdTransportError(`DPD HTTP error (${response.status})`, {
        status: response.status,
        category: 'dpd-http-error',
      });
      if (response.status >= 500 && attempt < totalAttempts) continue;
      throw lastError;
    }

    const declaredLength = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > DPD_MAX_BODY_BYTES) {
      await response.body?.cancel?.().catch(() => {});
      throw new DpdTransportError(`DPD content-length exceeded ${DPD_MAX_BODY_BYTES} bytes`, {
        category: 'dpd-oversized',
      });
    }

    const rawBytes = await readStreamBounded(response.body, DPD_MAX_BODY_BYTES);
    let parsed;
    try {
      parsed = JSON.parse(rawBytes.toString('utf8'));
    } catch {
      throw new DpdTransportError('DPD response is not valid JSON', { category: 'dpd-invalid-json' });
    }

    return normalizeDpdProduct({
      drugCode,
      rawPayload: parsed,
      rawBytes,
      retrievedAt: new Date(now).toISOString(),
      manifest,
      previousRevision,
      now,
    });
  }

  throw lastError || new DpdTransportError('DPD request failed');
}
