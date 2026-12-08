// Shared security headers, strict same-origin validation, bounded IP rate limiting,
// and bounded JSON body parsing for Cloudflare Pages Functions (/api/ai/*, /api/places/*, etc.).

export const API_CSP = "default-src 'none'; frame-ancestors 'none'";

export const API_SECURITY_HEADERS = Object.freeze({
  'content-security-policy': API_CSP,
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000',
});

const MAX_RATE_BUCKETS = 5000;
const rateBuckets = new Map();

export function resetPagesRateLimits() {
  for (const bucket of rateBuckets.values()) bucket.clear();
  rateBuckets.clear();
}

export function isLoopbackHost(hostname) {
  const h = String(hostname ?? '').trim().toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

export function checkSameOriginPost(request) {
  const reqOrigin = request.headers.get('origin');
  const urlOrigin = new URL(request.url).origin;
  if (!reqOrigin || reqOrigin !== urlOrigin) {
    return { ok: false, code: 'origin-refused' };
  }
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin') {
    return { ok: false, code: 'origin-refused' };
  }
  return { ok: true };
}

export function clientIpFromRequest(request) {
  const url = new URL(request.url);
  if (isLoopbackHost(url.hostname)) return '127.0.0.1';
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp && /^[0-9a-fA-F:.]{2,64}$/.test(cfIp.trim())) {
    return cfIp.trim();
  }
  return 'unknown';
}

export function takeRateLimit(bucketName, key, { limit, windowMs = 60_000, now = Date.now() } = {}) {
  const maxHits = Math.max(1, Number(limit) || 1);
  const winMs = Math.max(1000, Number(windowMs) || 60_000);
  let bucket = rateBuckets.get(bucketName);
  if (!bucket) {
    bucket = new Map();
    rateBuckets.set(bucketName, bucket);
  }
  const cutoff = now - winMs;
  if (bucket.size > MAX_RATE_BUCKETS) {
    for (const [entryKey, list] of bucket) {
      const fresh = list.filter((ts) => ts > cutoff);
      if (fresh.length === 0) bucket.delete(entryKey);
      else if (fresh.length !== list.length) bucket.set(entryKey, fresh);
    }
    while (bucket.size > MAX_RATE_BUCKETS) {
      const oldest = bucket.keys().next().value;
      if (oldest === undefined) break;
      bucket.delete(oldest);
    }
  }
  const existing = (bucket.get(key) ?? []).filter((ts) => ts > cutoff);
  if (existing.length >= maxHits) {
    const oldestActive = existing[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldestActive + winMs - now) / 1000));
    bucket.set(key, existing);
    return { allowed: false, retryAfterSec };
  }
  existing.push(now);
  bucket.delete(key);
  bucket.set(key, existing);
  return { allowed: true, retryAfterSec: 0 };
}

export function hasByokCredentialsInput(headers, body = null) {
  const readHeader = (name) => {
    if (!headers) return '';
    if (typeof headers.get === 'function') return String(headers.get(name) ?? '').trim();
    if (typeof headers === 'object') {
      const target = name.toLowerCase();
      for (const [k, v] of Object.entries(headers)) {
        if (k.toLowerCase() === target) {
          return String(Array.isArray(v) ? (v[0] ?? '') : (v ?? '')).trim();
        }
      }
    }
    return '';
  };
  if (readHeader('x-ps-ai-provider') || readHeader('x-ps-ai-key')) return true;
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    if (typeof body.apiKey === 'string' && body.apiKey.trim()) return true;
    if (typeof body.provider === 'string' && body.provider.trim()) return true;
  }
  return false;
}

export function apiJson(status, payload, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...API_SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

export async function readBoundedJsonWithSize(request, limit, { optional = false } = {}) {
  const len = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(len) && len > limit) throw new Error('body-too-large');
  if (!request.body) {
    if (optional) return { data: {}, byteLength: 0 };
    throw new Error('body-invalid');
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      try { await reader.cancel(); } catch { /* ignore */ }
      throw new Error('body-too-large');
    }
    chunks.push(value);
  }
  if (!total) {
    if (optional) return { data: {}, byteLength: 0 };
    throw new Error('body-invalid');
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  return {
    data: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf)),
    byteLength: total,
  };
}
