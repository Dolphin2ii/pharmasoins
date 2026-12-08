// Cloudflare Pages Function: stateless OpenRouter OAuth PKCE code-to-key exchange proxy
// so browser CSP stays strictly connect-src 'self' and secrets never persist server-side.
import { exchangeOpenRouterPkce } from '../../../clinical/shared/ai-clinical.mjs';
import {
  apiJson,
  checkSameOriginPost,
  clientIpFromRequest,
  readBoundedJsonWithSize,
  takeDurableRateLimit,
} from '../../../cloudflare/worker/pages-guard.mjs';

const MAX_BODY_BYTES = 4 * 1024;

export const onRequest = async ({ request, env }) => {
  if (request.method !== 'POST') {
    return apiJson(405, { ok: false, code: 'method-not-allowed' });
  }
  const originCheck = checkSameOriginPost(request);
  if (!originCheck.ok) {
    return apiJson(403, { ok: false, code: originCheck.code });
  }
  const rl = await takeDurableRateLimit(env, 'ai-openrouter-exchange', clientIpFromRequest(request), { limit: 10 });
  if (!rl.allowed) {
    return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(rl.retryAfterSec) });
  }
  let body;
  try {
    ({ data: body } = await readBoundedJsonWithSize(request, MAX_BODY_BYTES));
  } catch (err) {
    return apiJson(err?.message === 'body-too-large' ? 413 : 400, { ok: false, code: err?.message || 'body-invalid' });
  }
  const res = await exchangeOpenRouterPkce({
    code: body?.code,
    codeVerifier: body?.codeVerifier ?? body?.code_verifier,
  });
  return apiJson(res.ok ? 200 : 400, res);
};
