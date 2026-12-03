import { consultationRoute, handleConsultation, purgeConsultations } from './consultation-handoff.mjs';
import { json } from './util.mjs';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');
    if (!consultationRoute(url, path)) return json(404, { ok: false, code: 'not-found' });
    try {
      return await handleConsultation(request, env, url, path);
    } catch (error) {
      if (error.message === 'body-too-large') return json(413, { ok: false, code: 'request-invalid' });
      if (error.message === 'body-invalid') return json(400, { ok: false, code: 'request-invalid' });
      return json(503, { ok: false, code: 'intake-unavailable' });
    }
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(purgeConsultations(env));
  },
};
