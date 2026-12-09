// Cloudflare Pages Function: Google Places API (New) autocomplete search endpoint.
// Keeps GOOGLE_PLACES_API_KEY strictly server-side while letting both local-first vaults and
// cloud forms search Québec pharmacies and addresses over same-origin `/api/places/search`.
import { placesEnabled, placesSearch } from '../../../cloudflare/worker/consultation-places.mjs';
import {
  API_SECURITY_HEADERS,
  apiJson,
  checkSameOriginPost,
  clientIpFromRequest,
  enforceTurnstileIfConfigured,
  readBoundedJsonWithSize,
  takeDurableRateLimit,
  takeDurableRateLimits,
} from '../../../cloudflare/worker/pages-guard.mjs';

const MAX_BODY_BYTES = 16 * 1024;

export const onRequest = async ({ request, env, fetchImpl = fetch }) => {
  if (request.method === 'GET') {
    return apiJson(200, {
      ok: true,
      enabled: placesEnabled(env ?? {}),
      stub: env?.PLACES_STUB === '1',
    });
  }
  if (request.method !== 'POST') {
    return apiJson(405, { ok: false, code: 'method-not-allowed' });
  }
  const originCheck = checkSameOriginPost(request);
  if (!originCheck.ok) {
    return apiJson(403, { ok: false, code: originCheck.code });
  }
  const ip = clientIpFromRequest(request);
  let body;
  try {
    ({ data: body } = await readBoundedJsonWithSize(request, MAX_BODY_BYTES));
  } catch (err) {
    const rl = await takeDurableRateLimit(env, 'places-search', ip, { limit: 30 });
    if (!rl.allowed) {
      return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(rl.retryAfterSec) });
    }
    return apiJson(err?.message === 'body-too-large' ? 413 : 400, { ok: false, code: err?.message || 'body-invalid' });
  }
  const turnstile = await enforceTurnstileIfConfigured(request, env, body?.turnstileToken, { fetchImpl });
  if (!turnstile.ok) {
    const rl = await takeDurableRateLimit(env, 'places-search', ip, { limit: 30 });
    if (!rl.allowed) {
      return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(rl.retryAfterSec) });
    }
    return apiJson(403, { ok: false, code: turnstile.code });
  }
  const globalCap = Math.max(1, Number(env?.GLOBAL_PLACES_HOURLY_LIMIT) || 600);
  const limits = await takeDurableRateLimits(env, [
    { bucketName: 'places-search', key: ip, limit: 30 },
    { bucketName: 'places-global', key: 'global', limit: globalCap, windowMs: 3_600_000 },
  ]);
  const blocked = limits.find((l) => !l.allowed);
  if (blocked) {
    return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(blocked.retryAfterSec) });
  }
  const mode = body?.mode === 'address' ? 'address' : 'pharmacy';
  const cleanBody = body && typeof body === 'object' && !Array.isArray(body) && 'turnstileToken' in body
    ? (({ turnstileToken: _t, ...rest }) => rest)(body)
    : body;
  const upstream = await placesSearch(env ?? {}, cleanBody, fetchImpl, { mode });
  const text = await upstream.text();
  return new Response(text, {
    status: upstream.status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...API_SECURITY_HEADERS },
  });
};
