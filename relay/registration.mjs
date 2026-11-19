// Pharmacy registration and impersonation controls. A request is only a claim: it never verifies a
// pharmacy, never sends a challenge and never activates a directory entry. The operator must record
// evidence from an authoritative source and an independent callback before approval, and directory
// verification requires an approved request. Synthetic/offline by default: no SMS/voice provider is
// configured, so phone control is stated as unverified rather than faked.
import { createHash, randomBytes as nodeRandomBytes, timingSafeEqual } from 'node:crypto';
import { normalizePhone } from '../clinical/shared/phone.mjs';

const CONTROL = /[\u0000-\u001f\u007f]/;
const REFERENCE = /^[A-Za-z0-9_-]{8,64}$/;
const VOICE_CODE = /^\d{6}$/;
export const VOICE_CODE_TTL_MS = 15 * 60 * 1000;
export const VOICE_MAX_ATTEMPTS = 3;

export const OWNER_STATUSES = ['verified-current', 'not-found', 'not-checked'];
export const AUTHORITIES = ['owner', 'delegate'];
export const CONNECTOR_INTENTS = ['initial', 'replacement', 'recovery'];
const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

function text(value, { max = 200, required = true, label = 'field' } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new Error(`${label}-required`);
    return '';
  }
  if (typeof value !== 'string') throw new Error(`${label}-invalid`);
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed && required) throw new Error(`${label}-required`);
  if (trimmed.length > max) throw new Error(`${label}-too-long`);
  if (CONTROL.test(trimmed)) throw new Error(`${label}-invalid`);
  return trimmed;
}

function phone(value) {
  const normalized = normalizePhone(String(value ?? ''));
  if (!normalized) throw new Error('phone-invalid');
  return normalized;
}

// Strict UTC instant: reject impossible dates (2026-02-30), rollover, offsets and future evidence.
function instant(value, label) {
  const match = INSTANT.exec(String(value ?? ''));
  if (!match) throw new Error(`${label}-invalid`);
  const [, y, month, day, hour, minute, second, fraction] = match;
  const millis = Number((fraction ?? '0').padEnd(3, '0'));
  const date = new Date(Date.UTC(Number(y), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second), millis));
  if (
    date.getUTCFullYear() !== Number(y) || date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day) || date.getUTCHours() !== Number(hour) ||
    date.getUTCMinutes() !== Number(minute) || date.getUTCSeconds() !== Number(second)
  ) {
    throw new Error(`${label}-invalid`);
  }
  if (date.getTime() > Date.now() + 5 * 60 * 1000) throw new Error(`${label}-future`);
  return date.toISOString();
}

function httpsUrl(value, label = 'source-url') {
  let url;
  try { url = new URL(String(value ?? '')); } catch { throw new Error(`${label}-invalid`); }
  if (url.protocol !== 'https:' || !url.hostname) throw new Error(`${label}-invalid`);
  if (url.username || url.password) throw new Error(`${label}-invalid`);
  return url.toString();
}

// Public request: only what the pharmacy submits. Nothing here is trusted as verification.
export function validateRegistration(input = {}) {
  return {
    name: text(input.name, { max: 160 }),
    address: text(input.address, { max: 240 }),
    city: text(input.city, { max: 120 }),
    postalCode: text(input.postalCode, { max: 16, required: false }),
    phone: phone(input.phone),
    ownerName: text(input.ownerName, { max: 160 }),
    ownerReference: text(input.ownerReference, { max: 80, required: false }),
    representative: text(input.representative, { max: 160 }),
    representativeRole: text(input.representativeRole, { max: 120 }),
    contact: text(input.contact, { max: 200, required: false }),
    note: text(input.note, { max: 1000, required: false }),
    consent: input.consent === true,
    phoneControl: 'unverified', // no OTP/voice provider is configured; never reported as sent
  };
}

// Operator-recorded evidence. The named pharmacist-owner's licence status/identity and the
// establishment listing are separate facts with separate sources: OPQ is a member lookup, not a
// facility/phone catalogue, so the establishment phone must come from an independent official listing.
export function validateReviewEvidence(input = {}) {
  const owner = input.owner ?? {};
  const establishment = input.establishment ?? {};
  const ownerStatus = String(owner.status ?? '');
  if (!OWNER_STATUSES.includes(ownerStatus)) throw new Error('owner-status-invalid');
  return {
    owner: {
      name: text(owner.name, { max: 160 }),
      licenseReference: text(owner.licenseReference, { max: 80 }),
      sourceUrl: httpsUrl(owner.sourceUrl, 'owner-source-url'),
      retrievedAt: instant(owner.retrievedAt, 'owner-retrieved-at'),
      status: ownerStatus,
    },
    establishment: {
      facilityId: text(establishment.facilityId, { max: 120 }),
      name: text(establishment.name, { max: 160 }),
      address: text(establishment.address, { max: 240 }),
      city: text(establishment.city, { max: 120 }),
      postalCode: text(establishment.postalCode, { max: 16, required: false }),
      phone: phone(establishment.phone),
      sourceUrl: httpsUrl(establishment.sourceUrl, 'establishment-source-url'),
      retrievedAt: instant(establishment.retrievedAt, 'establishment-retrieved-at'),
    },
    reviewedBy: text(input.reviewedBy, { max: 120 }),
    reviewNote: text(input.reviewNote, { max: 1000, required: false }),
  };
}

export function validateApproval(input = {}) {
  const authority = String(input.authority ?? '');
  if (!AUTHORITIES.includes(authority)) throw new Error('authority-invalid');
  const connectorIntent = String(input.connectorIntent ?? '');
  if (!CONNECTOR_INTENTS.includes(connectorIntent)) throw new Error('connector-intent-invalid');
  const keyId = text(input.keyId, { max: 64 });
  if (!/^[a-f0-9]{16,64}$/.test(keyId)) throw new Error('key-id-invalid');
  return {
    callbackAt: instant(input.callbackAt, 'callback-at'),
    callbackBy: text(input.callbackBy, { max: 120 }),
    callbackReference: text(input.callbackReference, { max: 200 }),
    representative: text(input.representative, { max: 160 }),
    authority,
    connectorIntent,
    // The exact pending connector and the fingerprint derived from its published JWK. The callback and
    // review are tied to these values; publication can only authorize this pair.
    connectorId: text(input.connectorId, { max: 64 }),
    keyId,
    targetPharmacyId: text(input.targetPharmacyId, { max: 64 }),
    decisionNote: text(input.decisionNote, { max: 1000, required: false }),
  };
}

const normalizeName = (value) => String(value ?? '').toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Approval requires that the submitted claim agrees with independent evidence. Differences are
// reported, never auto-approved: the operator must deny or obtain new evidence.
export function compareClaimToEvidence(claim, evidence) {
  const mismatches = [];
  if (normalizeName(claim.ownerName) !== normalizeName(evidence.owner.name)) mismatches.push('owner-name');
  if (normalizeName(claim.name) !== normalizeName(evidence.establishment.name)) mismatches.push('name');
  if (normalizeName(claim.address) !== normalizeName(evidence.establishment.address)) mismatches.push('address');
  if (normalizeName(claim.city) !== normalizeName(evidence.establishment.city)) mismatches.push('city');
  if (evidence.establishment.postalCode
    && normalizeName(claim.postalCode) !== normalizeName(evidence.establishment.postalCode)) mismatches.push('postalCode');
  if (normalizePhone(claim.phone) !== normalizePhone(evidence.establishment.phone)) mismatches.push('phone');
  return mismatches;
}

// The live directory record must carry the independently reviewed establishment identity, not only the
// phone. A credential holder cannot rewrite it (the store refuses protected fields) and a later
// operator change is refused at approval and activation until a fresh review records the new identity.
export function establishmentMismatches(record, establishment) {
  const mismatches = [];
  if (!establishment) return ['review-required'];
  if (normalizeName(record?.name) !== normalizeName(establishment.name)) mismatches.push('name');
  if (normalizeName(record?.address) !== normalizeName(establishment.address)) mismatches.push('address');
  if (normalizeName(record?.city) !== normalizeName(establishment.city)) mismatches.push('city');
  if (establishment.postalCode
    && normalizeName(record?.postalCode) !== normalizeName(establishment.postalCode)) mismatches.push('postalCode');
  if (normalizePhone(record?.phone) !== normalizePhone(establishment.phone)) mismatches.push('phone');
  return mismatches;
}

export function isReference(value) {
  return typeof value === 'string' && REFERENCE.test(value);
}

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

// Geolocation is an advisory extra signal. It never blocks a registration and is never treated as
// proof: an owner may legitimately register from home or through a VPN. Coordinates are quantized to
// three decimals (server-enforced, whatever the client sends). That is roughly 100 m of latitude but
// longitude shrinks with latitude, and it is not a promise of anonymity or of an exact 110 m radius.
export function validateGeo(input) {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'object' || Array.isArray(input)) return null;
  const lat = Number(input.lat);
  const lon = Number(input.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  const accuracy = Number(input.accuracyM);
  const capturedAt = String(input.capturedAt ?? '');
  const parsed = Date.parse(capturedAt);
  if (!Number.isFinite(parsed) || Math.abs(Date.now() - parsed) > 24 * 60 * 60 * 1000) return null;
  return {
    lat: Number(lat.toFixed(3)),
    lon: Number(lon.toFixed(3)),
    // Rounded to the nearest metre, never truncated down: a smaller measured accuracy would be a claim
    // the device did not make.
    accuracyM: Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= 100_000 ? Math.round(accuracy) : null,
    capturedAt: new Date(parsed).toISOString(),
  };
}

// Approval is refused unless the operator recorded independent evidence with a currently licensed
// pharmacist owner, the submitted claim agrees with that evidence, the representative matches, and the
// actual target pharmacy carries the same reviewed establishment identity. Phone control alone is not
// authority and a same-phone record with a different name/address is not the reviewed target.
export function approvalBlockers(registration, decision, pharmacy) {
  const blockers = [];
  const evidence = registration?.evidence;
  if (!evidence) blockers.push('registration-review-required');
  else {
    if (evidence.owner.status !== 'verified-current') blockers.push('owner-not-verified');
    if ((registration.mismatches ?? []).length) blockers.push('claim-evidence-mismatch');
    for (const field of establishmentMismatches(pharmacy, evidence.establishment)) {
      blockers.push(`pharmacy-${field}-mismatch`);
    }
  }
  if (normalizeName(decision?.representative) !== normalizeName(registration?.claim?.representative)) {
    blockers.push('representative-mismatch');
  }
  if (decision?.targetPharmacyId !== pharmacy?.id) blockers.push('callback-target-mismatch');
  if (!CONNECTOR_INTENTS.includes(decision?.connectorIntent)) blockers.push('connector-intent-invalid');
  return blockers;
}

// Directory activation requires an approved request bound to exactly this pharmacy and to the identity
// that was independently reviewed. A later rename/address/phone change blocks activation until a fresh
// review and approval record the new values.
export function activationBlockers(registration, pharmacy) {
  if (!registration || registration.status !== 'approved' || registration.pharmacyId !== pharmacy?.id) {
    return ['registration-approval-required'];
  }
  // An approved record must still carry the substantive reviewed evidence. This is a defence in depth:
  // the approval gate already re-runs it, and downstream key approval/activation must not trust a
  // malformed or inconsistent record to bypass it.
  if (!registration.evidence) return ['registration-review-required'];
  if (registration.evidence.owner?.status !== 'verified-current') return ['owner-not-verified'];
  if ((registration.mismatches ?? []).length) return ['claim-evidence-mismatch'];
  const mismatches = establishmentMismatches(pharmacy, registration.evidence.establishment);
  if (mismatches.length) return mismatches.map((field) => `registration-${field}-mismatch`);
  return [];
}

// A key approval must be backed by an independently reviewed, approved request for the same pharmacy
// that recorded THIS connector and THIS key id before any authorization, with a connector intent that
// matches reality. The approval names exactly one key: it is consumed by the first approval it
// authorizes, so it can never be replayed for an unrelated future connector or key, and a wrong attempt
// is refused before consumption.
export function keyApprovalBlockers({ registration, pharmacy, connector, keyId, approvedKeyExists }) {
  if (!registration || registration.status !== 'approved') return ['registration-approval-required'];
  if (!connector || connector.pharmacy_id !== pharmacy?.id) return ['connector-pharmacy-mismatch'];
  if (connector.revoked_at) return ['connector-revoked'];
  if (registration.pharmacyId !== pharmacy?.id) return ['registration-pharmacy-mismatch'];
  if (registration.decision?.consumedAt) return ['registration-approval-consumed'];
  if (!registration.evidence) return ['registration-review-required'];
  if (registration.evidence.owner?.status !== 'verified-current') return ['owner-not-verified'];
  if ((registration.mismatches ?? []).length) return ['claim-evidence-mismatch'];
  if (!registration.decision?.connectorId || !registration.decision?.keyId) {
    return ['registration-key-binding-required'];
  }
  if (registration.decision.connectorId !== connector.id) return ['connector-approval-mismatch'];
  if (registration.decision.keyId !== keyId) return ['connector-key-approval-mismatch'];
  const intent = registration.decision?.connectorIntent;
  if (!CONNECTOR_INTENTS.includes(intent)) return ['connector-intent-invalid'];
  if (intent === 'initial' && approvedKeyExists) return ['connector-intent-initial-exhausted'];
  if (intent !== 'initial' && !approvedKeyExists) return ['connector-intent-requires-existing-key'];
  const mismatches = establishmentMismatches(pharmacy, registration.evidence?.establishment);
  if (mismatches.length) return mismatches.map((field) => `registration-${field}-mismatch`);
  return [];
}

// Audit rows carry public establishment/contact facts and reviewer identity only. No secrets, no
// private identity documents, no free-form clinical data.
export function sanitizedRegistration(record) {
  if (!record) return null;
  return {
    reference: record.reference,
    status: record.status,
    submittedAt: record.submittedAt,
    name: record.claim?.name,
    city: record.claim?.city,
    phone: record.claim?.phone,
    ownerName: record.claim?.ownerName,
    representative: record.claim?.representative,
    reviewedBy: record.evidence?.reviewedBy ?? null,
    reviewedAt: record.reviewedAt ?? null,
    ownerStatus: record.evidence?.owner?.status ?? null,
    facilityId: record.evidence?.establishment?.facilityId ?? null,
    connectorIntent: record.decision?.connectorIntent ?? null,
    keyApprovalConsumedAt: record.decision?.consumedAt ?? null,
    mismatches: record.mismatches ?? [],
    decidedAt: record.decidedAt ?? null,
    reason: record.reason ?? null,
    pharmacyId: record.pharmacyId ?? null,
    phoneControl: record.phoneControl ?? record.claim?.phoneControl ?? 'unverified',
    phoneVerifiedAt: record.phoneVerifiedAt ?? null,
    geoCaptured: Boolean(record.geo),
  };
}
