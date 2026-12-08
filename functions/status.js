// Cloudflare Pages Function: the public readiness summary, proxied from the private MCP host. It
// deliberately exposes nothing else and answers 503 when no origin is configured or the host is
// offline, so the page stats stay honestly unknown instead of showing stale numbers.
// Matches Pages `_headers` and the relay Worker's SECURITY_HEADERS.
import { API_SECURITY_HEADERS, describeRateLimitBackend } from '../cloudflare/worker/pages-guard.mjs';

const SECURITY_HEADERS = API_SECURITY_HEADERS;
const RATE_LIMIT_BACKEND_HEADER = 'x-ps-rate-limit-backend';

const unavailable = (backend) => new Response(JSON.stringify({
  ok: false,
  code: 'mcp-unavailable',
  rateLimitBackend: backend,
}), {
  status: 503,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    ...SECURITY_HEADERS,
    [RATE_LIMIT_BACKEND_HEADER]: backend,
  },
});

export const onRequest = async ({ env }) => {
  const backend = describeRateLimitBackend(env);
  const origin = String(env?.MCP_ORIGIN || env?.PHARMASOINS_MCP_ORIGIN || '').replace(/\/+$/, '');
  if (!origin) return unavailable(backend);
  let upstream;
  try {
    upstream = await fetch(`${origin}/status`, { headers: { accept: 'application/json' } });
  } catch {
    return unavailable(backend);
  }
  const bodyText = await upstream.text();
  const headers = {
    'content-type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
    ...SECURITY_HEADERS,
    [RATE_LIMIT_BACKEND_HEADER]: backend,
  };
  if (upstream.status === 200) {
    try {
      const parsed = JSON.parse(bodyText);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return new Response(JSON.stringify({ ...parsed, rateLimitBackend: backend }), {
          status: upstream.status,
          headers,
        });
      }
    } catch { /* keep the untouched upstream body below */ }
  }
  return new Response(bodyText, {
    status: upstream.status,
    headers,
  });
};
