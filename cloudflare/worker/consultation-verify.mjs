// Telnyx Verify v2 OTP helper (SMS & Voice TTS) for pharmacy phone control.
//
// Sends zero-PHI OTP challenges via Telnyx Verify API (`sms` or `call`) and validates submitted
// codes without ever storing plaintext OTPs or logging credentials.
import { normalizePhone } from '../../clinical/shared/phone.mjs';

const TELNYX_VERIFY_SMS_URL = 'https://api.telnyx.com/v2/verifications/sms';
const TELNYX_VERIFY_CALL_URL = 'https://api.telnyx.com/v2/verifications/call';
const TELNYX_VERIFY_CHECK_BASE = 'https://api.telnyx.com/v2/verifications/by_phone_number/';
const OTP_CODE = /^[0-9]{4,10}$/;

/** Return true when Telnyx API key and Verify Profile ID are configured. */
export function verifyConfigured(env) {
  const keyOk = typeof env?.TELNYX_API_KEY === 'string' && env.TELNYX_API_KEY.trim().length >= 10;
  const profileOk = typeof env?.TELNYX_VERIFY_PROFILE_ID === 'string' && env.TELNYX_VERIFY_PROFILE_ID.trim().length > 0;
  return Boolean(keyOk && profileOk);
}

/** Normalize a North American 10-digit phone number to E.164 (`+1XXXXXXXXXX`). */
export function normalizeVerifyPhone(value) {
  if (typeof value !== 'string') return null;
  const digits = normalizePhone(value.trim());
  return digits ? `+1${digits}` : null;
}

/**
 * Trigger a Telnyx Verify OTP challenge via SMS or Voice call.
 * Never throws; returns `{ ok: true, simulated: false, provider: 'telnyx-verify', channel, verificationId }`.
 */
export async function sendVerifyOtp(env, { phone, channel = 'voice' } = {}, fetchImpl = fetch) {
  const destination = normalizeVerifyPhone(phone);
  if (!destination) return { ok: false, code: 'phone-invalid' };
  if (!verifyConfigured(env)) return { ok: false, code: 'verify-unavailable' };

  const channelUsed = channel === 'sms' ? 'sms' : 'voice';
  const endpoint = channelUsed === 'sms' ? TELNYX_VERIFY_SMS_URL : TELNYX_VERIFY_CALL_URL;
  const profileId = env.TELNYX_VERIFY_PROFILE_ID.trim();

  let payload = null;
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + env.TELNYX_API_KEY.trim(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        phone_number: destination,
        verify_profile_id: profileId,
      }),
    });
    if (!res?.ok) {
      return { ok: false, code: res?.status === 429 ? 'wait-before-resend' : 'verify-failed' };
    }
    try { payload = await res.json(); } catch { payload = null; }
  } catch {
    return { ok: false, code: 'verify-failed' };
  }

  return {
    ok: true,
    simulated: false,
    provider: 'telnyx-verify',
    channel: channelUsed,
    verificationId: typeof payload?.data?.id === 'string' ? payload.data.id : null,
  };
}

/**
 * Verify an OTP code submitted by the pharmacy against Telnyx Verify v2.
 * Returns `{ ok: true, accepted: boolean, provider: 'telnyx-verify' }`, or `{ ok: false, code }` on outage.
 */
export async function checkVerifyOtp(env, { phone, code } = {}, fetchImpl = fetch) {
  const destination = normalizeVerifyPhone(phone);
  if (!destination) return { ok: false, code: 'phone-invalid' };
  if (typeof code !== 'string' || !OTP_CODE.test(code)) return { ok: false, code: 'code-invalid' };
  if (!verifyConfigured(env)) return { ok: false, code: 'verify-unavailable' };

  const endpoint = `${TELNYX_VERIFY_CHECK_BASE}${encodeURIComponent(destination)}/actions/verify`;
  const profileId = env.TELNYX_VERIFY_PROFILE_ID.trim();

  let payload = null;
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + env.TELNYX_API_KEY.trim(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        verify_profile_id: profileId,
        code,
      }),
    });
    if (!res || res.status >= 500) return { ok: false, code: 'verify-failed' };
    try { payload = await res.json(); } catch { payload = null; }
    const accepted = Boolean(
      res.ok && String(payload?.data?.response_code ?? '').toLowerCase() === 'accepted',
    );
    return { ok: true, accepted, provider: 'telnyx-verify' };
  } catch {
    return { ok: false, code: 'verify-failed' };
  }
}
