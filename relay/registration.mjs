// Pharmacy registration and impersonation controls. A request is only a claim: it never verifies a
// pharmacy, never sends a challenge and never activates a directory entry. The operator must record
// evidence from an authoritative source and an independent callback before approval, and directory
// verification requires an approved request. Synthetic/offline by default: no SMS/voice provider is
// configured, so phone control is stated as unverified rather than faked.
//
// The pure policy lives in registration-core.mjs so the Cloudflare Worker can import the exact same
// rules without Node built-ins. This module adds the optional voice adapter (Node only).
import { createHash, randomBytes as nodeRandomBytes, timingSafeEqual } from 'node:crypto';
import { normalizePhone } from '../clinical/shared/phone.mjs';

export {
  OWNER_STATUSES, AUTHORITIES, CONNECTOR_INTENTS, validateRegistration, validateReviewEvidence,
  validateApproval, compareClaimToEvidence, establishmentMismatches, isReference, validateGeo,
  approvalBlockers, activationBlockers, keyApprovalBlockers, sanitizedRegistration,
  VOICE_CODE_TTL_MS, VOICE_MAX_ATTEMPTS, validateStaffOrigin,
} from './registration-core.mjs';

const VOICE_CODE = /^\d{6}$/;

// ---- voice phone control (optional provider; fail closed when it is not configured) ----
// No provider means no call: the registration stays a manual claim and `phoneControl` stays
// `unverified`. A synthetic adapter injection exists only for tests and never ships as a live path.

export function voiceCodeSalt() {
  return nodeRandomBytes(16).toString('hex');
}

export function hashVoiceCode(code, salt) {
  return createHash('sha256').update(`${salt}:${String(code)}`).digest('hex');
}

export function voiceCodeMatches(code, salt, expected) {
  if (!VOICE_CODE.test(String(code ?? ''))) return false;
  const left = Buffer.from(hashVoiceCode(code, salt));
  const right = Buffer.from(String(expected ?? ''));
  return left.length === right.length && timingSafeEqual(left, right);
}

export function normalizeVoiceCode(value) {
  const raw = String(value ?? '').replace(/[^0-9]/g, '');
  return VOICE_CODE.test(raw) ? raw : null;
}

const spoken = (code) => String(code).split('').join(' ');

// A provider adapter only builds/sends one request. It returns {provider} on an accepted hand-off and
// throws on any failure, so the caller never reports a call that was not accepted.
export function createVoiceProvider({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const provider = String(env.AIPHARM_VOICE_PROVIDER ?? '').toLowerCase();
  if (provider === 'twilio') {
    const sid = env.TWILIO_ACCOUNT_SID;
    const token = env.TWILIO_AUTH_TOKEN;
    const from = env.TWILIO_FROM_NUMBER;
    if (!sid || !token || !from) return null;
    return {
      name: 'twilio',
      async send({ to, code }) {
        const body = new URLSearchParams({
          To: to,
          From: from,
          Twiml: `<Response><Say language="fr-CA">Votre code de vérification est ${spoken(code)}. Répétez : ${spoken(code)}.</Say></Response>`,
        });
        const response = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Calls.json`, {
          method: 'POST',
          headers: {
            authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
            'content-type': 'application/x-www-form-urlencoded',
          },
          body: body.toString(),
        });
        if (!response.ok) throw new Error('voice-send-failed');
        return { provider: 'twilio' };
      },
    };
  }
  if (provider === 'telnyx') {
    const key = env.TELNYX_API_KEY;
    const connectionId = env.TELNYX_CONNECTION_ID;
    const from = env.TELNYX_FROM_NUMBER;
    if (!key || !connectionId || !from) return null;
    return {
      name: 'telnyx',
      async send({ to, code }) {
        const response = await fetchImpl(`https://api.telnyx.com/v2/texml/calls/${encodeURIComponent(connectionId)}`, {
          method: 'POST',
          headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            To: to,
            From: from,
            TeXml: `<Response><Say language="fr-CA">Votre code de vérification est ${spoken(code)}. Répétez : ${spoken(code)}.</Say></Response>`,
          }),
        });
        if (!response.ok) throw new Error('voice-send-failed');
        return { provider: 'telnyx' };
      },
    };
  }
  return null;
}
