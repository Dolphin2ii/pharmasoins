// Cloudflare Pages Function: forward /relay/v1/* to the relay Worker through a service binding.
// The public pages stay static on Pages; the API keeps the same origin, which preserves the browser
// API and avoids a second public proxy hop. No IONOS origin and no arbitrary upstream fallback exist
// in this target.
//
// A forbidden cross-origin write is refused here as well as in the Worker. The function never sets or
// rewrites Origin: a proxy that stamped the canonical origin would launder a malicious caller into a
// trusted write.
const DEFAULT_PUBLIC_ORIGIN = 'https://pharmasoins.ca';
const FORWARDED = [
  'authorization', 'x-relay-poll', 'content-type', 'origin', 'cf-connecting-ip',
  'upgrade', 'sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol',
];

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
  const headers = new Headers();
  for (const name of FORWARDED) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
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
