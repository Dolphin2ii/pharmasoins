// Cloudflare Pages Function: the public pages are static, but the relay API is not. Every
// /relay/v1/* call is proxied to the relay origin. The generated static modules under this same
// prefix are excluded from function routing in dist/_routes.json.
const DEFAULT_ORIGIN = 'https://relay.pharmasoins.ca';
const PUBLIC_ORIGIN = 'https://pharmasoins.ca';
// The relay authenticates connectors with the bearer and the browser poll with this header, and
// refuses a cross-origin write whose Origin is not its configured public origin. Nothing else from
// the client is forwarded.
const FORWARDED = ['authorization', 'x-relay-poll', 'content-type'];

export const onRequest = async ({ request, env }) => {
  const origin = String(env?.RELAY_ORIGIN || DEFAULT_ORIGIN).replace(/\/+$/, '');
  const url = new URL(request.url);
  const headers = new Headers();
  for (const name of FORWARDED) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set('origin', PUBLIC_ORIGIN);
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  let upstream;
  try {
    upstream = await fetch(`${origin}${url.pathname}${url.search}`, {
      method: request.method,
      headers,
      body: hasBody ? await request.text() : undefined,
      redirect: 'manual',
    });
  } catch {
    // The relay is offline (or its origin is wrong): answer plainly instead of a broken page.
    return new Response(JSON.stringify({ ok: false, code: 'relay-unavailable' }), {
      status: 502,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
  return new Response(await upstream.text(), {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    },
  });
};
