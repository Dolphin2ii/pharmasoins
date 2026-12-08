// Cloudflare Pages Function: test a stateless pharmacist BYOK AI connection or check
// managed OpenCode Go readiness without ever storing keys server-side.
import { extractUserAiFromHeaders, sanitizeUserAiConfig, testAiConnection, getPublicAiStatus } from '../../../clinical/shared/ai-clinical.mjs';
import {
  apiJson,
  checkSameOriginPost,
  clientIpFromRequest,
  hasByokCredentialsInput,
  isLoopbackHost,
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
  const rl = await takeDurableRateLimit(env, 'ai-test', clientIpFromRequest(request), { limit: 6 });
  if (!rl.allowed) {
    return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(rl.retryAfterSec) });
  }
  let body = {};
  try {
    ({ data: body } = await readBoundedJsonWithSize(request, MAX_BODY_BYTES, { optional: true }));
  } catch (err) {
    return apiJson(err?.message === 'body-too-large' ? 413 : 400, { ok: false, code: err?.message || 'body-invalid' });
  }
  const headerAi = extractUserAiFromHeaders(request.headers);
  const bodyAi = body && typeof body === 'object' && body.apiKey ? sanitizeUserAiConfig(body) : null;
  const userAi = headerAi || bodyAi;
  if (hasByokCredentialsInput(request.headers, body) && !userAi) {
    return apiJson(400, { ok: false, code: 'config-invalid', message: 'Clé API ou fournisseur invalide.' });
  }
  if (!userAi && !isLoopbackHost(new URL(request.url).hostname)) {
    const status = getPublicAiStatus(env);
    return apiJson(200, {
      ok: status.defaultConfigured === true,
      statusOnly: true,
      code: status.defaultConfigured ? 'managed-ready' : 'not-configured',
      aiMeta: status.defaultConfigured
        ? {
            provider: status.defaultProvider,
            providerLabel: status.defaultProviderLabel,
            model: status.defaultModel,
            modelDisplay: status.defaultModelDisplay,
            tier: 'managed-default',
            noTraining: status.noTraining !== false,
            zdrGuaranteed: status.zdrGuaranteed === true,
          }
        : null,
      message: status.defaultConfigured
        ? 'IA par défaut disponible sur le serveur.'
        : 'Aucune clé IA serveur ni clé personnelle configurée.',
    });
  }
  const result = await testAiConnection({ env, userAi });
  return apiJson(200, result);
};
