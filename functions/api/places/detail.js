// Cloudflare Pages Function: Google Places API (New) place detail lookup endpoint.
// Resolves structured Québec street/city/province/postalCode and pharmacy name/phone without
// exposing any Google API key to the browser.
import { placesDetail } from '../../../cloudflare/worker/consultation-places.mjs';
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
  if (request.method !== 'POST') {
    return apiJson(405, { ok: false, code: 'method-not-allowed' });
  }
  const originCheck = checkSameOriginPost(request);
  if (!originCheck.ok) {
    return apiJson(403, { ok: false, code: originCheck.code });
  }
  const rl = takeRateLimit('places-detail', clientIpFromRequest(request), { limit: 15 });
  if (!rl.allowed) {
    return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(rl.retryAfterSec) });
  }
  let body;
  try {
    ({ data: body } = await readBoundedJsonWithSize(request, MAX_BODY_BYTES));
  } catch (err) {
    return apiJson(err?.message === 'body-too-large' ? 413 : 400, { ok: false, code: err?.message || 'body-invalid' });
  }
  const upstream = await placesDetail(env ?? {}, body, fetch);
  const text = await upstream.text();
  return new Response(text, {
    status: upstream.status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...API_SECURITY_HEADERS },
  });
};
