// Cloudflare Pages Function: return zero-secret AI status inventory, active defaults,
// privacy guarantees, and supported provider metadata for Dashboard -> Parameters.
import { getPublicAiStatus } from '../../../clinical/shared/ai-clinical.mjs';
import { apiJson } from '../../../cloudflare/worker/pages-guard.mjs';

export const onRequest = async ({ request, env }) => {
  if (request.method !== 'GET') {
    return apiJson(405, { ok: false, code: 'method-not-allowed' });
  }
  return apiJson(200, getPublicAiStatus(env));
};
