// Cloudflare Pages Function: proxies /mcp to the private MCP host when the owner configures
// MCP_ORIGIN. Without it (or while that host is offline) the endpoint answers 503 instead of
// looking like a working source service.
const FORWARDED = ['authorization', 'content-type', 'accept', 'mcp-session-id', 'mcp-protocol-version'];
// Matches Pages `_headers` and the relay Worker's SECURITY_HEADERS.
const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
};

const unavailable = () => new Response(JSON.stringify({ ok: false, code: 'mcp-unavailable' }), {
  status: 503,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    ...SECURITY_HEADERS,
  },
});

export const onRequest = async ({ request, env }) => {
  const origin = String(env?.MCP_ORIGIN || '').replace(/\/+$/, '');
  if (!origin) return unavailable();
  const headers = new Headers();
  for (const name of FORWARDED) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const clientIp = request.headers.get('cf-connecting-ip');
  if (clientIp && /^[0-9a-fA-F:.]{2,64}$/.test(clientIp.trim())) {
    headers.set('x-pharmasoins-client-ip', clientIp.trim());
  }
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  let upstream;
  try {
    upstream = await fetch(`${origin}/mcp`, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
    });
  } catch {
    return unavailable();
  }
  // Streamed through: an MCP Streamable HTTP response can be server-sent events that stay open.
  // The session and negotiated protocol version live in response headers, so a client cannot keep a
  // session without them.
  const responseHeaders = {
    'content-type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
    ...SECURITY_HEADERS,
  };
  for (const name of ['mcp-session-id', 'mcp-protocol-version']) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders[name] = value;
  }
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
};
