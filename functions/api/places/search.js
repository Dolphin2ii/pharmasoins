// Cloudflare Pages Function: Google Places API (New) autocomplete search endpoint.
// Keeps GOOGLE_PLACES_API_KEY strictly server-side while letting both local-first vaults and
// cloud forms search Québec pharmacies and addresses over same-origin `/api/places/search`.
import { placesEnabled, placesSearch } from '../../../cloudflare/worker/consultation-places.mjs';
import {
  API_SECURITY_HEADERS,
  apiJson,
  checkSameOriginPost,
  clientIpFromRequest,
  readBoundedJsonWithSize,
  takeRateLimit,
} from '../../../cloudflare/worker/pages-guard.mjs';

const MAX_BODY_BYTES = 16 * 1024;

export const onRequest = async ({ request, env }) => {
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
  const rl = takeRateLimit('places-search', clientIpFromRequest(request), { limit: 30 });
  if (!rl.allowed) {
    return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(rl.retryAfterSec) });
  }
  let body;
  try {
    ({ data: body } = await readBoundedJsonWithSize(request, MAX_BODY_BYTES));
  } catch (err) {
    return apiJson(err?.message === 'body-too-large' ? 413 : 400, { ok: false, code: err?.message || 'body-invalid' });
  }
  const mode = body?.mode === 'address' ? 'address' : 'pharmacy';
  const upstream = await placesSearch(env ?? {}, body, fetch, { mode });
  const text = await upstream.text();
  return new Response(text, {
    status: upstream.status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...API_SECURITY_HEADERS },
  });
};
