// Cloudflare Pages Function: forward /relay/v1/* to the relay Worker through a service binding.
// The public pages stay static on Pages; the API keeps the same origin, which preserves the browser
// API and avoids a second public proxy hop. No IONOS origin and no arbitrary upstream fallback exist
// in this target.
//
// A forbidden cross-origin write is refused here as well as in the Worker. The function never sets or
// rewrites Origin: a proxy that stamped the canonical origin would launder a malicious caller into a
// trusted write.
const DEFAULT_PUBLIC_ORIGIN = 'https://pharmasoins.ca';
const COMMON_HEADERS = ['content-type', 'origin', 'cf-connecting-ip'];

function allowedHeadersFor(path, method) {
  const headers = [...COMMON_HEADERS];
  if (path === '/relay/v1/demo/session') {
    if (method === 'POST') headers.push('authorization');
    else if (method === 'DELETE') headers.push('cookie');
    return headers;
  }
  if (path === '/relay/v1/directory' || path.startsWith('/relay/v1/directory/')) {
    headers.push('cookie');
    return headers;
  }
  if (path === '/relay/v1/requests') {
    headers.push('cookie');
    return headers;
  }
  if (path.startsWith('/relay/v1/responses/')) {
    headers.push('cookie', 'x-relay-poll');
    return headers;
  }
  if (path === '/relay/v1/connector/socket') {
    headers.push(
      'authorization', 'upgrade', 'sec-websocket-key',
      'sec-websocket-version', 'sec-websocket-protocol',
    );
    return headers;
  }
  if (path.startsWith('/relay/v1/connector/') || path.startsWith('/relay/v1/admin/') || path === '/relay/v1/registration-requests') {
    headers.push('authorization');
  }
  return headers;
}

export const onRequest = async ({ request, env }) => {
  const publicOrigin = String(env?.PUBLIC_ORIGIN || DEFAULT_PUBLIC_ORIGIN).replace(/\/+$/, '');
  const origin = request.headers.get('origin');
  const write = request.method !== 'GET' && request.method !== 'HEAD';
  if (write && origin && origin !== publicOrigin) {
    return Response.json({ ok: false, code: 'origin-refused' }, { status: 403 });
  }
  const relay = env?.RELAY;
  if (!relay || typeof relay.fetch !== 'function') {
    return Response.json({ ok: false, code: 'relay-binding-missing' }, {
      status: 503, headers: { 'cache-control': 'no-store' },
    });
  }
  const path = new URL(request.url).pathname.replace(/\/+$/, '') || '/';
  const headers = new Headers();
  for (const name of allowedHeadersFor(path, request.method)) {
    const value = request.headers.get(name);
    if (!value) continue;
    if (name === 'cookie') {
      // Forward only ps_demo cookies so unrelated site cookies never cross into the Worker, while
      // empty or duplicate ps_demo cookies still reach the Worker to fail closed.
      const demo = value.split(';').map((part) => part.trim()).filter((part) => part.startsWith('ps_demo='));
      if (demo.length) headers.set('cookie', demo.join('; '));
      continue;
    }
    headers.set(name, value);
  }
  let upstream;
  try {
    upstream = await relay.fetch(new Request(request, { headers }));
  } catch {
    return Response.json({ ok: false, code: 'relay-unavailable' }, {
      status: 502, headers: { 'cache-control': 'no-store' },
    });
  }
  // Pass the upstream body through, including a WebSocket upgrade response when the platform supports
  // it on the service binding. No upstream header is trusted for cacheability.
  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.set('cache-control', 'no-store');
  return new Response(upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
    webSocket: upstream.webSocket,
  });
};
