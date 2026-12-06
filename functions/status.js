// Cloudflare Pages Function: the public readiness summary, proxied from the private MCP host. It
// deliberately exposes nothing else and answers 503 when no origin is configured or the host is
// offline, so the page stats stay honestly unknown instead of showing stale numbers.
// Matches Pages `_headers` and the relay Worker's SECURITY_HEADERS.
const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000',
};

const unavailable = () => new Response(JSON.stringify({ ok: false, code: 'mcp-unavailable' }), {
  status: 503,
  headers: { 'content-type': 'application/json; charset=utf-8', ...SECURITY_HEADERS },
});

export const onRequest = async ({ env }) => {
  const origin = String(env?.MCP_ORIGIN || '').replace(/\/+$/, '');
  if (!origin) return unavailable();
  let upstream;
  try {
    upstream = await fetch(`${origin}/status`, { headers: { accept: 'application/json' } });
  } catch {
    return unavailable();
  }
  return new Response(await upstream.text(), {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
    },
  });
};
