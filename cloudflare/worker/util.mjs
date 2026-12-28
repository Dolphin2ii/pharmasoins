// Small Worker-only helpers: bounded reads, constant-time token comparison, platform-authenticated
// client identity and fixed-window limits. No Node built-ins.
const encoder = new TextEncoder();

export const SECURITY_HEADERS = Object.freeze({
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
});

export const ID = /^[A-Za-z0-9_-]{8,128}$/;
export const PHARMACY = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const KEY_ID = /^[a-f0-9]{16,64}$/;

export function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8', ...extra },
  });
}

export function hex(bytes) {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function sha256(value) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(String(value))));
}

export async function hmacSha256(secret, value) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(String(value)));
  return hex(sig);
}

export function constantTimeEqual(left, right) {
  const a = encoder.encode(String(left ?? ''));
  const b = encoder.encode(String(right ?? ''));
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    diff |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return diff === 0;
}

export function boundedInt(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) return fallback;
  return number;
}

export function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Read a request body with an explicit byte bound before parsing. Check Content-Length first, then
 * stream with the same cap so a chunked request cannot force an unbounded buffer. */
export async function readJson(request, maxBytes) {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error('body-too-large');
  if (!request.body) throw new Error('body-invalid');
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch { /* already closed */ }
      throw new Error('body-too-large');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error('body-invalid');
  }
}

/** Only the platform-set header is trusted. A caller-supplied X-Real-IP or X-Forwarded-For is never
 * read: Cloudflare overwrites CF-Connecting-IP at the edge, and a service binding preserves it.
 * IPv6 addresses are collapsed to their /64 prefix to prevent trivial per-address rate-limit rotation. */
export function clientKey(request) {
  const raw = request.headers.get('cf-connecting-ip');
  if (!raw || !/^[0-9a-f:.]{3,64}$/i.test(raw)) return 'unknown';
  let s = raw.trim().toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(s);
  if (mapped) return mapped[1];
  if (!s.includes(':')) return s;
  const halves = s.split('::');
  if (halves.length > 2) return s;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return s;
  const groups = [...left, ...Array(missing).fill('0'), ...right];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return s;
  return `${groups.slice(0, 4).map((g) => g.padStart(4, '0')).join(':')}::/64`;
}

export async function limited(env, request, bucket, limit, windowMs = 60_000) {
  const at = Date.now();
  const windowStart = Math.floor(at / windowMs) * windowMs;
  const key = `${bucket}:${clientKey(request)}`;
  try {
    const row = await env.DB.prepare(`
      INSERT INTO relay_rate_limits (bucket, window_start, count) VALUES (?, ?, 1)
      ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1
      RETURNING count
    `).bind(key, windowStart).first();
    return Number(row?.count ?? 0) > limit;
  } catch {
    // A broken limiter must not become an open door for writes that spend money or move ciphertext.
    return true;
  }
}

/** Browsers send the public Origin; the connector CLI and enrollment client send none, and Headers
 * returns null when a header is absent. Only the literal string "null", an empty Origin and a foreign
 * origin are refused. */
export function originAllowed(request, publicOrigin) {
  const origin = request.headers.get('origin');
  return origin === null || origin === undefined || origin === publicOrigin;
}

export function bodyLimit(env) {
  const value = Number(env.BODY_LIMIT_BYTES ?? 131_072);
  return Number.isInteger(value) && value >= 4_096 && value <= 512 * 1024 ? value : 131_072;
}

export function bearerToken(request) {
  const header = String(request.headers.get('authorization') ?? '');
  const match = /^Bearer ([A-Za-z0-9_-]{8,64})\.([A-Za-z0-9_-]{16,128})$/.exec(header);
  return match ? { id: match[1], secret: match[2] } : null;
}

export function isWrite(method) {
  return method !== 'GET' && method !== 'HEAD';
}
