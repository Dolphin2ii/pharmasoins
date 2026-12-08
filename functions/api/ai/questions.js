// Cloudflare Pages Function: generate adaptive zero-PII follow-up questions
// for the Clinixio-style patient intake using OpenCode Go (DeepSeek V4.1 Flash) or local protocols.
import { generateAdaptiveQuestions, extractUserAiFromHeaders } from '../../../clinical/shared/ai-clinical.mjs';
import {
  apiJson,
  checkSameOriginPost,
  clientIpFromRequest,
  enforceTurnstileIfConfigured,
  hasByokCredentialsInput,
  readBoundedJsonWithSize,
  takeDurableRateLimit,
} from '../../../cloudflare/worker/pages-guard.mjs';

const MAX_BODY_BYTES = 32 * 1024;

export const onRequest = async ({ request, env, fetchImpl = fetch }) => {
  if (request.method !== 'POST') {
    return apiJson(405, { ok: false, code: 'method-not-allowed' });
  }
  const originCheck = checkSameOriginPost(request);
  if (!originCheck.ok) {
    return apiJson(403, { ok: false, code: originCheck.code });
  }
  const rl = await takeDurableRateLimit(env, 'ai-questions', clientIpFromRequest(request), { limit: 30 });
  if (!rl.allowed) {
    return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(rl.retryAfterSec) });
  }
  let body;
  try {
    ({ data: body } = await readBoundedJsonWithSize(request, MAX_BODY_BYTES));
  } catch (err) {
    return apiJson(err?.message === 'body-too-large' ? 413 : 400, { ok: false, code: err?.message || 'body-invalid' });
  }
  const userAi = extractUserAiFromHeaders(request.headers);
  if (hasByokCredentialsInput(request.headers, null) && !userAi) {
    return apiJson(400, { ok: false, code: 'config-invalid', message: 'Clé API ou fournisseur invalide.' });
  }
  if (!userAi) {
    const turnstile = await enforceTurnstileIfConfigured(request, env, body?.turnstileToken, { fetchImpl });
    if (!turnstile.ok) {
      return apiJson(403, { ok: false, code: turnstile.code });
    }
    const globalCap = Math.max(1, Number(env?.GLOBAL_AI_HOURLY_LIMIT) || 400);
    const grl = await takeDurableRateLimit(env, 'ai-managed-global', 'global', {
      limit: globalCap,
      windowMs: 3_600_000,
    });
    if (!grl.allowed) {
      return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(grl.retryAfterSec) });
    }
  }
  const cleanBody = body && typeof body === 'object' && !Array.isArray(body) && 'turnstileToken' in body
    ? (({ turnstileToken: _t, ...rest }) => rest)(body)
    : body;
  const result = await generateAdaptiveQuestions(cleanBody, { env, userAi });
  return apiJson(200, result);
};
