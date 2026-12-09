// Cloudflare Pages Function: Google Places API (New) place detail lookup endpoint.
// Resolves structured Québec street/city/province/postalCode and pharmacy name/phone without
// exposing any Google API key to the browser.
import { placesDetail } from '../../../cloudflare/worker/consultation-places.mjs';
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
const VALID_PLACE_ID_RE = /^[A-Za-z0-9_-]{5,300}$/;

export const onRequest = async ({ request, env, waitUntil, fetchImpl = fetch }) => {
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
    const rl = await takeDurableRateLimit(env, 'places-detail', ip, { limit: 15 });
    if (!rl.allowed) {
      return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(rl.retryAfterSec) });
    }
    return apiJson(err?.message === 'body-too-large' ? 413 : 400, { ok: false, code: err?.message || 'body-invalid' });
  }
  const turnstile = await enforceTurnstileIfConfigured(request, env, body?.turnstileToken, { fetchImpl });
  if (!turnstile.ok) {
    const rl = await takeDurableRateLimit(env, 'places-detail', ip, { limit: 15 });
    if (!rl.allowed) {
      return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(rl.retryAfterSec) });
    }
    return apiJson(403, { ok: false, code: turnstile.code });
  }
  const globalCap = Math.max(1, Number(env?.GLOBAL_PLACES_HOURLY_LIMIT) || 600);
  const limits = await takeDurableRateLimits(env, [
    { bucketName: 'places-detail', key: ip, limit: 15 },
    { bucketName: 'places-global', key: 'global', limit: globalCap, windowMs: 3_600_000 },
  ]);
  const blocked = limits.find((l) => !l.allowed);
  if (blocked) {
    return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(blocked.retryAfterSec) });
  }

  const trimmedPlaceId = typeof body?.placeId === 'string' ? body.placeId.trim() : '';
  const canUseEdgeCache = env?.PLACES_STUB !== '1'
    && VALID_PLACE_ID_RE.test(trimmedPlaceId)
    && typeof caches !== 'undefined'
    && typeof caches?.default?.match === 'function';
  const cacheKey = canUseEdgeCache
    ? new Request('https://cache.pharmasoins.ca/places-detail/v1/' + encodeURIComponent(trimmedPlaceId))
    : null;
  if (cacheKey) {
    try {
      const cached = await caches.default.match(cacheKey);
      if (cached) {
        return new Response(await cached.text(), {
          status: 200,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'x-ps-places-cache': 'hit',
            ...API_SECURITY_HEADERS,
          },
        });
      }
    } catch { /* ignore edge cache read failures */ }
  }

  const cleanBody = body && typeof body === 'object' && !Array.isArray(body) && 'turnstileToken' in body
    ? (({ turnstileToken: _t, ...rest }) => rest)(body)
    : body;
  const upstream = await placesDetail(env ?? {}, cleanBody, fetchImpl);
  const text = await upstream.text();
  if (cacheKey && upstream.status === 200 && typeof caches?.default?.put === 'function') {
    const cacheRes = new Response(text, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=86400',
      },
    });
    const putPromise = Promise.resolve().then(() => caches.default.put(cacheKey, cacheRes)).catch(() => {});
    if (typeof waitUntil === 'function') waitUntil(putPromise);
    else void putPromise;
  }
  return new Response(text, {
    status: upstream.status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...(cacheKey && upstream.status === 200 ? { 'x-ps-places-cache': 'miss' } : {}),
      ...API_SECURITY_HEADERS,
    },
  });
};
