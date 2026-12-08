// Opaque direct-link SMS helper (Telnyx Messaging v2) for pharmacy technicians.
//
// STRICT ZERO-PHI: this module composes an SMS strictly from { to, url, pharmacyName, locale }.
// It accepts no clinical fields (no symptoms, patient name, RAMQ, DOB, meds, or notes), enforces
// pure GSM-7 encoding (<= 160 chars / 1 segment for short /p/ links, multi-segment GSM-7 without
// truncating longer waiting-room links) so Rogers/Telus/Bell deliverability stays high without UCS-2
// downgrades, and never logs or throws credentials.
import { normalizePhone } from '../../clinical/shared/phone.mjs';

const TELNYX_ENDPOINT = 'https://api.telnyx.com/v2/messages';
const LINK = /^https?:\/\//;
const E164_OTHER = /^\+[1-9]\d{7,14}$/;

// Basic GSM 03.38 7-bit alphabet (plus space, CR/LF, and safe ASCII punctuation).
const GSM7_BASIC_RE = /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà]*$/;

const FOLD_TO_GSM7 = new Map([
  ['’', "'"], ['‘', "'"], ['‚', "'"], ['`', "'"], ['´', "'"],
  ['“', '"'], ['”', '"'], ['„', '"'], ['«', '"'], ['»', '"'],
  ['—', '-'], ['–', '-'], ['−', '-'], ['·', '-'], ['•', '-'],
  ['à', 'à'], ['â', 'a'], ['á', 'a'], ['ã', 'a'],
  ['À', 'A'], ['Â', 'A'], ['Á', 'A'], ['Ã', 'A'], ['Ä', 'Ä'],
  ['ç', 'c'], ['Ç', 'Ç'],
  ['é', 'é'], ['è', 'è'], ['ê', 'e'], ['ë', 'e'],
  ['É', 'É'], ['È', 'E'], ['Ê', 'E'], ['Ë', 'E'],
  ['ì', 'ì'], ['î', 'i'], ['ï', 'i'], ['í', 'i'],
  ['Ì', 'I'], ['Î', 'I'], ['Ï', 'I'], ['Í', 'I'],
  ['ñ', 'ñ'], ['Ñ', 'Ñ'],
  ['ò', 'ò'], ['ô', 'o'], ['ó', 'o'], ['õ', 'o'],
  ['Ò', 'O'], ['Ô', 'O'], ['Ó', 'O'], ['Õ', 'O'], ['Ö', 'Ö'],
  ['ù', 'ù'], ['û', 'u'], ['ú', 'u'],
  ['Ù', 'U'], ['Û', 'U'], ['Ú', 'U'], ['Ü', 'Ü'],
  ['ÿ', 'y'], ['Ÿ', 'Y'],
  ['œ', 'oe'], ['Œ', 'OE'],
]);

/** Normalize North American 10-digit or international E.164 sender number, or null. */
export function smsFrom(env) {
  const raw = typeof env?.TELNYX_FROM === 'string' ? env.TELNYX_FROM.trim() : '';
  if (!raw) return null;
  const na = normalizePhone(raw);
  if (na) return `+1${na}`;
  const compact = raw.replace(/[\s().-]/g, '');
  return E164_OTHER.test(compact) ? compact : null;
}

/** True when Telnyx API key and at least a sender number or messaging profile ID are configured. */
export function smsConfigured(env) {
  const keyOk = typeof env?.TELNYX_API_KEY === 'string' && env.TELNYX_API_KEY.trim().length >= 10;
  if (!keyOk) return false;
  const profileOk = typeof env?.TELNYX_MESSAGING_PROFILE_ID === 'string' && env.TELNYX_MESSAGING_PROFILE_ID.trim().length > 0;
  return Boolean(smsFrom(env) || profileOk);
}

/** Normalize destination to E.164 (`+1XXXXXXXXXX` for NA numbers). */
export function normalizeSmsDestination(value) {
  if (typeof value !== 'string') return null;
  const digits = normalizePhone(value.trim());
  return digits ? `+1${digits}` : null;
}

/** Verify every character fits in basic GSM-7 (no UCS-2 downgrade). */
export function isGsm7(value) {
  return typeof value === 'string' && GSM7_BASIC_RE.test(value);
}

/** Transliterate French/typography characters outside GSM-7 into safe GSM-7 equivalents. */
export function toGsm7Safe(value, maxLen = 40) {
  const raw = String(value ?? '').normalize('NFC');
  let mapped = '';
  for (const ch of raw) {
    if (FOLD_TO_GSM7.has(ch)) {
      mapped += FOLD_TO_GSM7.get(ch);
    } else if (GSM7_BASIC_RE.test(ch) && ch !== '\n' && ch !== '\r') {
      mapped += ch;
    } else if (/\s/.test(ch)) {
      mapped += ' ';
    } else {
      const stripped = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
      for (const part of stripped) {
        if (GSM7_BASIC_RE.test(part) && part !== '\n' && part !== '\r') mapped += part;
      }
    }
  }
  const collapsed = mapped.replace(/\s+/g, ' ').trim();
  if (!maxLen || collapsed.length <= maxLen) return collapsed;
  return collapsed.slice(0, maxLen).trim();
}

const UTF8_ENC = new TextEncoder();

/** Percent-encode any non-GSM-7 code point in a URL so the link stays intact and pure GSM-7. */
function gsm7SafeUrl(rawUrl) {
  const s = String(rawUrl ?? '').trim();
  let out = '';
  for (const ch of s) {
    if (ch !== '\n' && ch !== '\r' && GSM7_BASIC_RE.test(ch)) {
      out += ch;
    } else {
      for (const byte of UTF8_ENC.encode(ch)) {
        out += '%' + byte.toString(16).toUpperCase().padStart(2, '0');
      }
    }
  }
  return out;
}

/**
 * Build a pure GSM-7 zero-PHI SMS body for direct patient intake links without ever truncating `url`.
 * Short `/p/<id>` links fit in <= 160 chars (1 segment); longer waiting-room links drop the pharmacy
 * prefix if needed and span multiple GSM-7 segments intact.
 */
export function composeDirectLinkSms({ url, pharmacyName = 'Pharmasoins', locale = 'fr' } = {}) {
  const isEn = locale === 'en';
  const safeUrl = gsm7SafeUrl(url);
  const build = (namePart) => (isEn
    ? `${namePart}: fill your Pharmasoins form here: ${safeUrl} (Emergency 911)`
    : `${namePart} : remplissez votre formulaire Pharmasoins ici : ${safeUrl} (Urgence 911)`);
  let safeName = toGsm7Safe(pharmacyName, 40) || 'Pharmasoins';
  let text = build(safeName);
  if (text.length > 160) {
    const budget = Math.max(0, 160 - build('').length);
    safeName = budget >= 4 ? toGsm7Safe(pharmacyName, budget) || 'Rx' : '';
    text = safeName
      ? build(safeName)
      : (isEn ? `Fill your Pharmasoins form: ${safeUrl} (911)` : `Formulaire Pharmasoins : ${safeUrl} (911)`);
  }
  return text;
}

/**
 * Send one zero-PHI direct-link SMS via Telnyx Messaging v2.
 * Never throws; ignores any fields beyond { to, url, pharmacyName, locale }.
 */
export async function sendDirectLinkSms(env, {
  to, url, pharmacyName = null, locale = 'fr',
} = {}, fetchImpl = fetch) {
  const destination = normalizeSmsDestination(typeof to === 'string' ? to : '');
  if (!destination) return { ok: false, code: 'phone-invalid' };
  if (typeof url !== 'string' || !LINK.test(url.trim())) return { ok: false, code: 'url-invalid' };
  const cleanUrl = url.trim();
  const cleanPharmacy = typeof pharmacyName === 'string'
    ? pharmacyName.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
    : '';
  const label = cleanPharmacy || 'Pharmasoins';
  const text = composeDirectLinkSms({ url: cleanUrl, pharmacyName: label, locale });
  const gsm7 = isGsm7(text);
  const segments = text.length <= 160 ? 1 : Math.ceil(text.length / 153);
  const from = smsFrom(env);
  const profileId = typeof env?.TELNYX_MESSAGING_PROFILE_ID === 'string' && env.TELNYX_MESSAGING_PROFILE_ID.trim()
    ? env.TELNYX_MESSAGING_PROFILE_ID.trim()
    : null;

  if (!smsConfigured(env)) {
    if (env?.CONSULTATION_PHARMACY_MODE === 'isolated-fixtures') {
      return {
        ok: true,
        simulated: true,
        provider: 'telnyx',
        to: destination,
        from,
        text,
        url: cleanUrl,
        segments,
        gsm7,
      };
    }
    return { ok: false, code: 'sms-unavailable' };
  }

  let payload = null;
  try {
    const body = {
      ...(from ? { from } : {}),
      ...(profileId ? { messaging_profile_id: profileId } : {}),
      to: destination,
      text,
      type: 'SMS',
      auto_detect: false,
    };
    const res = await fetchImpl(TELNYX_ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + env.TELNYX_API_KEY.trim(),
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!res?.ok) return { ok: false, code: 'sms-failed' };
    try { payload = await res.json(); } catch { payload = null; }
  } catch {
    return { ok: false, code: 'sms-failed' };
  }

  return {
    ok: true,
    simulated: false,
    provider: 'telnyx',
    id: payload?.data?.id ?? null,
    segments,
    gsm7,
  };
}
