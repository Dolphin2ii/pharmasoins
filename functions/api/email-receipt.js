// Cloudflare Pages Function: Zero-PHI QR & tracking link email sender (`suivi@pharmasoins.ca`).
// Accepts only a validated destination email, a same-origin /remise link (#case=, #r=, #q=, or #v=),
// an opaque case code, and a UI locale. Never accepts or logs PINs or clinical/patient fields.
import { emailConfigured, emailFrom, sendOpaqueLinkEmail } from '../../cloudflare/worker/consultation-email.mjs';
import {
  API_SECURITY_HEADERS,
  checkSameOriginPost,
  clientIpFromRequest,
  enforceTurnstileIfConfigured,
  readBoundedJsonWithSize,
  releaseDurableRateLimit,
  sha256Hex,
  takeDurableRateLimit,
} from '../../cloudflare/worker/pages-guard.mjs';

const SECURITY_HEADERS = API_SECURITY_HEADERS;
const MAX_BODY_BYTES = 4096;
const ALLOWED_LOCALES = new Set(['fr', 'en', 'vi', 'es', 'el', 'it', 'zh-Hans', 'zh-Hant']);
const ALLOWED_HASH = /^#(?:case=[a-f0-9]{64}|r=[a-f0-9]{64}|q=(?:PSQ1(?::|%3[Aa]))?[A-Za-z0-9_-]{8,}|v=(?:PSV1(?::|%3[Aa]))?[A-Za-z0-9_-]{8,})$/;
const ALLOWED_BODY_KEYS = new Set(['email', 'url', 'locale', 'caseCode', 'turnstileToken']);
const EMAIL_BASIC = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function json(status, payload, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...extraHeaders },
  });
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

export const onRequest = async ({ request, env = {}, fetchImpl = fetch }) => {
  if (request.method !== 'POST') {
    return json(405, { ok: false, code: 'method-not-allowed' });
  }
  const originCheck = checkSameOriginPost(request);
  if (!originCheck.ok) {
    return json(403, { ok: false, code: originCheck.code });
  }
  const reqUrl = new URL(request.url);
  let body;
  try {
    ({ data: body } = await readBoundedJsonWithSize(request, MAX_BODY_BYTES));
  } catch (err) {
    return json(err?.message === 'body-too-large' ? 413 : 400, { ok: false, code: err?.message || 'request-invalid' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json(400, { ok: false, code: 'request-invalid' });
  }
  if (!Object.keys(body).every((k) => ALLOWED_BODY_KEYS.has(k))) {
    return json(400, { ok: false, code: 'request-invalid' });
  }
  if (body.turnstileToken !== undefined && body.turnstileToken !== null && typeof body.turnstileToken !== 'string') {
    return json(400, { ok: false, code: 'request-invalid' });
  }
  const safeUrl = validRemiseUrl(body.url, reqUrl.origin);
  if (!safeUrl) {
    return json(400, { ok: false, code: 'url-invalid' });
  }
  const cleanEmail = typeof body.email === 'string' ? body.email.trim() : '';
  if (!cleanEmail || cleanEmail.length > 254 || !EMAIL_BASIC.test(cleanEmail)) {
    return json(400, { ok: false, code: 'email-invalid' });
  }
  const liveEmailReady = Boolean(emailConfigured(env) && emailFrom(env));
  if (!liveEmailReady && env?.CONSULTATION_PHARMACY_MODE !== 'isolated-fixtures') {
    return json(503, { ok: false, code: 'email-unavailable' });
  }
  const turnstile = await enforceTurnstileIfConfigured(request, env, body.turnstileToken, { fetchImpl });
  if (!turnstile.ok) {
    return json(403, { ok: false, code: turnstile.code });
  }

  const now = Date.now();
  const ip = clientIpFromRequest(request);
  const destHash = await sha256Hex('email-receipt:' + cleanEmail.toLowerCase());
  const globalCap = Math.max(1, Number(env?.GLOBAL_EMAIL_RECEIPT_HOURLY_LIMIT) || 60);
  const reserved = [];
  const rollback = async () => {
    for (const entry of reserved) {
      await releaseDurableRateLimit(env, entry.bucket, entry.key, { windowMs: entry.windowMs, now });
    }
  };

  for (const check of [
    { bucket: 'email-receipt-dest-cd', key: destHash, limit: 1, windowMs: 120_000, code: 'recipient-rate-limited' },
    { bucket: 'email-receipt-dest-day', key: destHash, limit: 3, windowMs: 24 * 60 * 60_000, code: 'recipient-rate-limited' },
    { bucket: 'email-receipt-ip', key: ip, limit: 10, windowMs: 15 * 60_000, code: 'rate-limited' },
    { bucket: 'email-receipt-global', key: 'global', limit: globalCap, windowMs: 3_600_000, code: 'rate-limited' },
  ]) {
    const res = await takeDurableRateLimit(env, check.bucket, check.key, {
      limit: check.limit,
      windowMs: check.windowMs,
      now,
    });
    if (!res.allowed) {
      await rollback();
      return json(
        429,
        { ok: false, code: check.code, retryAfterSec: res.retryAfterSec },
        { 'retry-after': String(res.retryAfterSec) },
      );
    }
    reserved.push(check);
  }

  const cleanCode = typeof body.caseCode === 'string' && /^[A-Za-z0-9_-]{2,24}$/.test(body.caseCode.trim())
    ? body.caseCode.trim()
    : 'QR';
  const sent = await sendOpaqueLinkEmail(env, {
    to: cleanEmail,
    kind: 'receipt',
    url: safeUrl,
    caseCode: cleanCode,
    locale: ALLOWED_LOCALES.has(body.locale) ? body.locale : 'fr',
  }, fetchImpl);
  if (!sent.ok) {
    await rollback();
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
