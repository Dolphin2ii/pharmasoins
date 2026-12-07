// Cloudflare Pages Function: Zero-PHI QR & tracking link email sender (`suivi@pharmasoins.ca`).
// Accepts only a validated destination email, a same-origin /remise link (#case=, #r=, #q=, or #v=),
// an opaque case code, and a UI locale. Never accepts or logs PINs or clinical/patient fields.
import { sendOpaqueLinkEmail } from '../../cloudflare/worker/consultation-email.mjs';

const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000',
};
const MAX_BODY_BYTES = 4096;
const ALLOWED_LOCALES = new Set(['fr', 'en', 'vi', 'es', 'el', 'it', 'zh-Hans', 'zh-Hant']);
const ALLOWED_HASH = /^#(?:case=[a-f0-9]{64}|r=[a-f0-9]{64}|q=(?:PSQ1(?::|%3[Aa]))?[A-Za-z0-9_-]{8,}|v=(?:PSV1(?::|%3[Aa]))?[A-Za-z0-9_-]{8,})$/;

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...SECURITY_HEADERS },
  });
}

async function readBoundedJson(request, limit) {
  const len = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(len) && len > limit) throw new Error('body-too-large');
  if (!request.body) throw new Error('request-invalid');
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
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf));
}

function validRemiseUrl(rawUrl, expectedOrigin) {
  if (typeof rawUrl !== 'string' || !rawUrl || rawUrl.length > 4096) return null;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  const okOrigin = parsed.origin === expectedOrigin || parsed.origin === 'https://pharmasoins.ca';
  if (!okOrigin || parsed.pathname !== '/remise' || parsed.search !== '' || !ALLOWED_HASH.test(parsed.hash)) {
    return null;
  }
  return parsed.toString();
}

export const onRequest = async ({ request, env = {} }) => {
  if (request.method !== 'POST') {
    return json(405, { ok: false, code: 'method-not-allowed' });
  }
  const reqUrl = new URL(request.url);
  const reqOrigin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  if ((reqOrigin && reqOrigin !== reqUrl.origin) || (fetchSite && fetchSite !== 'same-origin')) {
    return json(403, { ok: false, code: 'origin-refused' });
  }
  let body;
  try {
    body = await readBoundedJson(request, MAX_BODY_BYTES);
  } catch (err) {
    return json(err?.message === 'body-too-large' ? 413 : 400, { ok: false, code: err?.message || 'request-invalid' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json(400, { ok: false, code: 'request-invalid' });
  }
  const allowed = new Set(['email', 'url', 'locale', 'caseCode']);
  if (!Object.keys(body).every((k) => allowed.has(k))) {
    return json(400, { ok: false, code: 'request-invalid' });
  }
  const safeUrl = validRemiseUrl(body.url, reqUrl.origin);
  if (!safeUrl) {
    return json(400, { ok: false, code: 'url-invalid' });
  }
  const cleanCode = typeof body.caseCode === 'string' && /^[A-Za-z0-9_-]{2,24}$/.test(body.caseCode.trim())
    ? body.caseCode.trim()
    : 'QR';
  const sent = await sendOpaqueLinkEmail(env, {
    to: typeof body.email === 'string' ? body.email.trim() : '',
    kind: 'receipt',
    url: safeUrl,
    caseCode: cleanCode,
    locale: ALLOWED_LOCALES.has(body.locale) ? body.locale : 'fr',
  });
  if (!sent.ok) {
    const status = sent.code === 'email-invalid' ? 400 : (sent.code === 'email-unavailable' ? 503 : 502);
    return json(status, { ok: false, code: sent.code });
  }
  return json(200, {
    ok: true,
    sent: true,
    simulated: sent.simulated === true,
    caseCode: cleanCode,
  });
};
