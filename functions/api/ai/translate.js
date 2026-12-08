// Cloudflare Pages Function: translate a zero-PII clinical summary to French or English.
// Only allowlisted clinical fields leave the browser; identifiers are dropped here even when a
// caller sends a whole intake form by mistake.
import { translateClinicalSummary, extractUserAiFromHeaders } from '../../../clinical/shared/ai-clinical.mjs';
import {
  apiJson,
  checkSameOriginPost,
  clientIpFromRequest,
  hasByokCredentialsInput,
  readBoundedJsonWithSize,
  takeRateLimit,
} from '../../../cloudflare/worker/pages-guard.mjs';

const MAX_BODY_BYTES = 32 * 1024;
const ALLOWED_FIELDS = ['sourceLocale', 'targetLocale', 'motif', 'dynamicQa', 'clinicalTexts'];
const PII_FIELDS = new Set([
  'name', 'firstname', 'lastname', 'fullname', 'ramq', 'phone', 'email', 'address',
  'postalcode', 'dob', 'dateofbirth', 'birthdate', 'photoattachment',
]);
const MAX_DEPTH = 5;

function plainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Recursively drop identifier keys from nested structures. Text scrubbing stays in
// translateClinicalSummary, which owns the AI allowlist and banned-token rules.
function withoutPii(value, depth = 0) {
  if (depth > MAX_DEPTH) return undefined;
  if (Array.isArray(value)) {
    return value.slice(0, 50)
      .map((entry) => withoutPii(entry, depth + 1))
      .filter((entry) => entry !== undefined);
  }
  if (!plainObject(value)) return value;
  const clean = {};
  for (const [key, entry] of Object.entries(value)) {
    if (PII_FIELDS.has(key.toLowerCase())) continue;
    const next = withoutPii(entry, depth + 1);
    if (next !== undefined) clean[key] = next;
  }
  return clean;
}

function translatePayload(body) {
  const source = plainObject(body) ? body : null;
  if (!source) return { error: 'body-invalid' };
  let targetLocale = 'fr';
  if (source.targetLocale !== undefined && source.targetLocale !== null && source.targetLocale !== '') {
    const normalized = typeof source.targetLocale === 'string' ? source.targetLocale.trim().toLowerCase() : '';
    if (normalized !== 'fr' && normalized !== 'en') return { error: 'locale-invalid' };
    targetLocale = normalized;
  }
  const payload = { targetLocale };
  if (typeof source.sourceLocale === 'string' && source.sourceLocale.trim()) {
    payload.sourceLocale = source.sourceLocale.trim().slice(0, 24);
  }
  for (const field of ALLOWED_FIELDS) {
    if (field === 'targetLocale' || source[field] === undefined) continue;
    const clean = withoutPii(source[field]);
    if (clean !== undefined) payload[field] = clean;
  }
  return { payload };
}

export const onRequest = async ({ request, env }) => {
  if (request.method !== 'POST') {
    return apiJson(405, { ok: false, code: 'method-not-allowed' });
  }
  const originCheck = checkSameOriginPost(request);
  if (!originCheck.ok) {
    return apiJson(403, { ok: false, code: originCheck.code });
  }
  const rl = takeRateLimit('ai-translate', clientIpFromRequest(request), { limit: 30 });
  if (!rl.allowed) {
    return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(rl.retryAfterSec) });
  }
  let body;
  try {
    ({ data: body } = await readBoundedJsonWithSize(request, MAX_BODY_BYTES));
  } catch (err) {
    return apiJson(err?.message === 'body-too-large' ? 413 : 400, { ok: false, code: err?.message || 'body-invalid' });
  }
  const { payload, error } = translatePayload(body);
  if (error) return apiJson(400, { ok: false, code: error });
  const userAi = extractUserAiFromHeaders(request.headers);
  if (hasByokCredentialsInput(request.headers, null) && !userAi) {
    return apiJson(400, { ok: false, code: 'config-invalid', message: 'Clé API ou fournisseur invalide.' });
  }
  const result = await translateClinicalSummary(payload, { env, userAi });
  const status = ['body-invalid', 'locale-invalid', 'payload-invalid'].includes(result?.code) ? 400 : 200;
  return apiJson(status, result);
};
