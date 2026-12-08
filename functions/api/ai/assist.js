// Cloudflare Pages Function: generate zero-PII clinical workflow assistance for Tech/ATP
// and Pharmacist stages (tech guidance, evaluation draft, intervention patient summary,
// ERP-ready documentation note, and follow-up suggestions).
import { assistConsultation, extractUserAiFromHeaders } from '../../../clinical/shared/ai-clinical.mjs';
import {
  apiJson,
  checkSameOriginPost,
  clientIpFromRequest,
  hasByokCredentialsInput,
  readBoundedJsonWithSize,
  takeRateLimit,
} from '../../../cloudflare/worker/pages-guard.mjs';

const MAX_BODY_BYTES = 4 * 1024 * 1024;
const VISION_BYTE_THRESHOLD = 512 * 1024;

export const onRequest = async ({ request, env }) => {
  if (request.method !== 'POST') {
    return apiJson(405, { ok: false, code: 'method-not-allowed' });
  }
  const originCheck = checkSameOriginPost(request);
  if (!originCheck.ok) {
    return apiJson(403, { ok: false, code: originCheck.code });
  }
  const ip = clientIpFromRequest(request);
  const rl = takeRateLimit('ai-assist', ip, { limit: 20 });
  if (!rl.allowed) {
    return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(rl.retryAfterSec) });
  }
  let body;
  let byteLength = 0;
  try {
    ({ data: body, byteLength } = await readBoundedJsonWithSize(request, MAX_BODY_BYTES));
  } catch (err) {
    return apiJson(err?.message === 'body-too-large' ? 413 : 400, { ok: false, code: err?.message || 'body-invalid' });
  }
  if (byteLength > VISION_BYTE_THRESHOLD) {
    const vrl = takeRateLimit('ai-vision', ip, { limit: 6 });
    if (!vrl.allowed) {
      return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(vrl.retryAfterSec) });
    }
  }
  const userAi = extractUserAiFromHeaders(request.headers);
  if (hasByokCredentialsInput(request.headers, null) && !userAi) {
    return apiJson(400, { ok: false, code: 'config-invalid', message: 'Clé API ou fournisseur invalide.' });
  }
  const result = await assistConsultation(body, { env, userAi });
  const status = result?.code === 'mode-invalid' ? 400 : 200;
  return apiJson(status, result);
};
