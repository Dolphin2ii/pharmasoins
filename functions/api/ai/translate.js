// Cloudflare Pages Function: translate a zero-PII clinical summary to French or English.
// Only allowlisted clinical fields leave the browser; identifiers are dropped here even when a
// caller sends a whole intake form by mistake.
import { translateClinicalSummary } from '../../../clinical/shared/ai-clinical.mjs';

const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000',
};
const MAX_BODY_BYTES = 32 * 1024;
const ALLOWED_FIELDS = ['sourceLocale', 'targetLocale', 'motif', 'dynamicQa', 'clinicalTexts'];
const PII_FIELDS = new Set([
  'name', 'firstname', 'lastname', 'fullname', 'ramq', 'phone', 'email', 'address',
  'postalcode', 'dob', 'dateofbirth', 'birthdate', 'photoattachment',
]);
const MAX_DEPTH = 5;

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...SECURITY_HEADERS },
  });
}

async function readBoundedJson(request, limit) {
  const len = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(len) && len > limit) throw new Error('body-too-large');
  if (!request.body) throw new Error('body-invalid');
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      try { await reader.cancel(); } catch { /* ignore */ }
      throw new Error('body-too-large');
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf));
}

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
    return json(405, { ok: false, code: 'method-not-allowed' });
  }
  const reqOrigin = request.headers.get('origin');
  const urlOrigin = new URL(request.url).origin;
  if (reqOrigin && reqOrigin !== urlOrigin) {
    return json(403, { ok: false, code: 'origin-refused' });
  }
  let body;
  try {
    body = await readBoundedJson(request, MAX_BODY_BYTES);
  } catch (err) {
    return json(err?.message === 'body-too-large' ? 413 : 400, { ok: false, code: err?.message || 'body-invalid' });
  }
  const { payload, error } = translatePayload(body);
  if (error) return json(400, { ok: false, code: error });
  const result = await translateClinicalSummary(payload, { env });
  const status = ['body-invalid', 'locale-invalid', 'payload-invalid'].includes(result?.code) ? 400 : 200;
  return json(status, result);
};
