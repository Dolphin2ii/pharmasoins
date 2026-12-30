// Same-origin GIF search & media proxy for Pharmasoins team chat ("Clavardage").
// Keeps GIPHY / Tenor API keys strictly server-side, preserves strict `img-src 'self' data:` CSP,
// and prevents third-party CDN tracking of pharmacy workstations. Zero PHI ever leaves the browser.
import {
  apiJson,
  clientIpFromRequest,
  takeDurableRateLimit,
} from '../../../cloudflare/worker/pages-guard.mjs';

const ALLOWED_MEDIA_HOSTS = new Set([
  'media.giphy.com',
  'media0.giphy.com',
  'media1.giphy.com',
  'media2.giphy.com',
  'media3.giphy.com',
  'media4.giphy.com',
  'i.giphy.com',
  'media.tenor.com',
  'c.tenor.com',
]);

const MAX_MEDIA_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_CT = /^image\/(gif|webp|png)(?:;|$)/i;

function resolveProvider(env = {}) {
  const giphyKey = String(
    env.GIPHY_API_KEY
    || env.VITE_GIPHY_API_KEY
    || env.NEXT_PUBLIC_GIPHY_API_KEY
    || '',
  ).trim();
  if (giphyKey) return { provider: 'giphy', key: giphyKey };
  const tenorKey = String(
    env.TENOR_API_KEY
    || env.VITE_TENOR_API_KEY
    || env.NEXT_PUBLIC_TENOR_API_KEY
    || '',
  ).trim();
  if (tenorKey) return { provider: 'tenor', key: tenorKey };
  return null;
}

export function validateGifMediaUrl(raw) {
  const val = String(raw || '').trim();
  if (!val || val.length > 512) return null;
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'https:') return null;
    if (!ALLOWED_MEDIA_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    if (parsed.username || parsed.password || parsed.port) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function toProxyUrl(remoteUrl) {
  const safe = validateGifMediaUrl(remoteUrl);
  return safe ? `/api/chat/gif?media=${encodeURIComponent(safe)}` : '';
}

function normalizeGiphyItems(payload) {
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const out = [];
  for (const row of rows) {
    const imgs = row?.images || {};
    const full = imgs.fixed_width || imgs.downsized_medium || imgs.original || {};
    const preview = imgs.fixed_width_small || imgs.fixed_width_downsampled || imgs.preview_gif || full;
    const url = toProxyUrl(full.url);
    const previewUrl = toProxyUrl(preview.url) || url;
    if (!url) continue;
    out.push({
      id: String(row.id || '').slice(0, 80),
      title: String(row.title || 'GIF').slice(0, 140),
      url,
      previewUrl,
      width: Number(full.width) || Number(preview.width) || 200,
      height: Number(full.height) || Number(preview.height) || 150,
      provider: 'giphy',
    });
  }
  return out;
}

function normalizeTenorItems(payload) {
  const rows = Array.isArray(payload?.results) ? payload.results : [];
  const out = [];
  for (const row of rows) {
    const fmts = row?.media_formats || {};
    const full = fmts.tinygif || fmts.mediumgif || fmts.gif || {};
    const preview = fmts.nanogif || fmts.tinygif || full;
    const url = toProxyUrl(full.url);
    const previewUrl = toProxyUrl(preview.url) || url;
    if (!url) continue;
    const dims = Array.isArray(full.dims) ? full.dims : (Array.isArray(preview.dims) ? preview.dims : [200, 150]);
    out.push({
      id: String(row.id || '').slice(0, 80),
      title: String(row.content_description || row.title || 'GIF').slice(0, 140),
      url,
      previewUrl,
      width: Number(dims[0]) || 200,
      height: Number(dims[1]) || 150,
      provider: 'tenor',
    });
  }
  return out;
}

function isSameOriginHeader(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    return origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export const onRequest = async ({ request, env = {}, fetchImpl = fetch }) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return apiJson(405, { ok: false, code: 'method-not-allowed' });
  }
  if (!isSameOriginHeader(request)) {
    return apiJson(403, { ok: false, code: 'origin-refused' });
  }

  const url = new URL(request.url);
  const ip = clientIpFromRequest(request);
  const mediaParam = url.searchParams.get('media');

  if (mediaParam !== null) {
    const rl = await takeDurableRateLimit(env, 'chat-gif-media', ip, { limit: 180 });
    if (!rl.allowed) {
      return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(rl.retryAfterSec) });
    }
    const safeUrl = validateGifMediaUrl(mediaParam);
    if (!safeUrl) {
      return apiJson(400, { ok: false, code: 'gif-media-invalid' });
    }
    let upstream;
    try {
      upstream = await fetchImpl(safeUrl, {
        method: request.method === 'HEAD' ? 'HEAD' : 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      return apiJson(502, { ok: false, code: 'gif-media-upstream-failed' });
    }
    if (!upstream.ok) {
      return apiJson(upstream.status === 404 ? 404 : 502, { ok: false, code: 'gif-media-upstream-failed' });
    }
    const ct = String(upstream.headers.get('content-type') || '').trim();
    if (!ALLOWED_IMAGE_CT.test(ct)) {
      return apiJson(415, { ok: false, code: 'gif-media-unsupported-type' });
    }
    const contentLen = Number(upstream.headers.get('content-length') || 0);
    if (contentLen > MAX_MEDIA_BYTES) {
      return apiJson(413, { ok: false, code: 'gif-media-too-large' });
    }
    const buf = request.method === 'HEAD' ? null : await upstream.arrayBuffer();
    if (buf && buf.byteLength > MAX_MEDIA_BYTES) {
      return apiJson(413, { ok: false, code: 'gif-media-too-large' });
    }
    return new Response(buf, {
      status: 200,
      headers: {
        'content-type': ct.split(';')[0],
        'cache-control': 'public, max-age=86400, immutable',
        'x-content-type-options': 'nosniff',
        'cross-origin-resource-policy': 'same-origin',
        'referrer-policy': 'no-referrer',
      },
    });
  }

  const rl = await takeDurableRateLimit(env, 'chat-gif-search', ip, { limit: 60 });
  if (!rl.allowed) {
    return apiJson(429, { ok: false, code: 'rate-limited' }, { 'retry-after': String(rl.retryAfterSec) });
  }

  const active = resolveProvider(env);
  if (!active) {
    return apiJson(200, {
      ok: false,
      configured: false,
      code: 'gif-not-configured',
      items: [],
    });
  }

  const q = String(url.searchParams.get('q') || '').trim().slice(0, 80);
  const lang = String(url.searchParams.get('lang') || 'fr').toLowerCase() === 'en' ? 'en' : 'fr';
  const rawLimit = Number(url.searchParams.get('limit') || 24);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(30, Math.round(rawLimit))) : 24;

  let endpoint;
  if (active.provider === 'giphy') {
    const base = q ? 'https://api.giphy.com/v1/gifs/search' : 'https://api.giphy.com/v1/gifs/trending';
    const params = new URLSearchParams({
      api_key: active.key,
      limit: String(limit),
      rating: 'g',
      lang,
    });
    if (q) params.set('q', q);
    endpoint = `${base}?${params.toString()}`;
  } else {
    const base = q ? 'https://tenor.googleapis.com/v2/search' : 'https://tenor.googleapis.com/v2/featured';
    const params = new URLSearchParams({
      key: active.key,
      client_key: 'pharmasoins_chat',
      limit: String(limit),
      contentfilter: 'high',
      locale: lang === 'en' ? 'en_CA' : 'fr_CA',
      media_filter: 'tinygif,nanogif',
    });
    if (q) params.set('q', q);
    endpoint = `${base}?${params.toString()}`;
  }

  let upstream;
  try {
    upstream = await fetchImpl(endpoint, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return apiJson(502, { ok: false, configured: true, code: 'gif-upstream-failed', items: [] });
  }
  if (!upstream.ok) {
    return apiJson(502, { ok: false, configured: true, code: 'gif-upstream-failed', items: [] });
  }
  let payload;
  try {
    payload = await upstream.json();
  } catch {
    return apiJson(502, { ok: false, configured: true, code: 'gif-upstream-invalid', items: [] });
  }

  const items = active.provider === 'giphy'
    ? normalizeGiphyItems(payload)
    : normalizeTenorItems(payload);

  return apiJson(200, {
    ok: true,
    configured: true,
    provider: active.provider,
    items,
  });
};
