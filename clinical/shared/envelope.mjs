// Application-layer envelope used between a patient's browser and one pharmacy connector, relayed
// opaquely by the AI PharmAgent control plane. It is the standard composition ECDH P-256 +
// HKDF-SHA-256 + AES-256-GCM on WebCrypto (no bespoke primitive, no new dependency), bound to the
// exact request header, the tenant and the capability by the AAD. The relay never holds a private
// key and can never decrypt a request or forge a response: only the holder of the pharmacy private
// key or of the browser's ephemeral private key can derive the session keys.
//
// Honest limits, documented in docs/relay-architecture.md: the public key comes from the relay
// directory, so the callers derive its fingerprint locally (keyIdFor) and compare it with an
// independently obtained value before sending anything; sealRequest refuses a label that does not
// match the JWK it will encrypt to. Delivered JavaScript remains trusted: a compromised origin can
// read plaintext before encryption. This is a standard composition, not a reviewed protocol.
export const ENVELOPE_VERSION = 1;
export const ALGORITHM = 'P-256+HKDF-SHA256+AES-256-GCM';
export const MAX_PAYLOAD_BYTES = 96 * 1024;
// Staff backup envelopes are the only large payloads; the relay and connector bound them by operation.
export const LARGE_PAYLOAD_BYTES = 6 * 1024 * 1024;
export const MAX_LIFETIME_MS = 10 * 60 * 1000;
export const CLOCK_SKEW_MS = 60 * 1000;
const OPERATION = /^[a-z][A-Za-z0-9.-]{0,63}$/;
const ID = /^[A-Za-z0-9_-]{8,128}$/;
const KEY_ID = /^[a-f0-9]{16,64}$/;
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

export function toBase64Url(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]*$/.test(value)) throw new Error('envelope-invalid');
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export async function sha256Hex(text) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function publicCoordinate(jwk, name) {
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256') throw new Error('envelope-key-invalid');
  if (typeof jwk[name] !== 'string' || jwk[name].length < 20) throw new Error('envelope-key-invalid');
  return jwk[name];
}

export function publicJwk(jwk) {
  return { kty: 'EC', crv: 'P-256', x: publicCoordinate(jwk, 'x'), y: publicCoordinate(jwk, 'y') };
}

export async function keyIdFor(jwk) {
  const publicPart = publicJwk(jwk);
  return (await sha256Hex(canonicalJson(publicPart))).slice(0, 32);
}

// The pharmacy identity is generated once and kept in a private local file. Only the public half is
// ever published to the relay directory.
export async function generateIdentity() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const privateKey = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const publicKey = publicJwk(await crypto.subtle.exportKey('jwk', pair.publicKey));
  return { keyId: await keyIdFor(publicKey), privateJwk: privateKey, publicJwk: publicKey };
}

function checkHeader(header, { pharmacyId, now, request = true }) {
  if (!header || typeof header !== 'object' || Array.isArray(header)) throw new Error('envelope-invalid');
  if (header.v !== ENVELOPE_VERSION) throw new Error('envelope-invalid');
  if (String(header.pharmacyId ?? '') !== pharmacyId) throw new Error('envelope-tenant-mismatch');
  if (typeof header.requestId !== 'string' || !ID.test(header.requestId)) throw new Error('envelope-invalid');
  if (request) {
    if (typeof header.operation !== 'string' || !OPERATION.test(header.operation)) throw new Error('envelope-invalid');
    if (typeof header.keyId !== 'string' || !KEY_ID.test(header.keyId)) throw new Error('envelope-invalid');
  } else if (header.operation !== 'response') {
    throw new Error('envelope-invalid');
  }
  const issuedAt = Date.parse(header.issuedAt);
  const expiresAt = Date.parse(header.expiresAt);
  if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || expiresAt <= issuedAt) throw new Error('envelope-invalid');
  if (expiresAt - issuedAt > MAX_LIFETIME_MS + CLOCK_SKEW_MS) throw new Error('envelope-invalid');
  const at = now.getTime();
  if (issuedAt > at + CLOCK_SKEW_MS) throw new Error('envelope-not-yet-valid');
  if (expiresAt < at - CLOCK_SKEW_MS) throw new Error('envelope-expired');
  return { issuedAtMs: issuedAt, expiresAtMs: expiresAt };
}

// Both sides must build the same salt: it names the request, the tenant and both public keys in a
// fixed order, so a relay cannot transplant a session onto another request or pharmacy.
async function deriveKeys(privateJwk, peerPublicKey, { requestId, pharmacyId, ephemeralPublic, staticPublic }) {
  const privateKey = await crypto.subtle.importKey(
    'jwk', privateJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'],
  );
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: peerPublicKey }, privateKey, 256);
  const saltInput = `${requestId}|${pharmacyId}|${ephemeralPublic.x}|${staticPublic.x}`;
  const salt = await crypto.subtle.digest('SHA-256', enc.encode(saltInput));
  const base = await crypto.subtle.importKey('raw', shared, { name: 'HKDF' }, false, ['deriveKey']);
  const key = async (info) => crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(info) }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
  return {
    requestKey: await key('aipharmagent-relay-request-v1'),
    responseKey: await key('aipharmagent-relay-response-v1'),
  };
}

async function seal(key, header, payloadBytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(canonicalJson(header)) }, key, payloadBytes,
  );
  return { v: ENVELOPE_VERSION, alg: ALGORITHM, iv: toBase64Url(iv), ct: toBase64Url(new Uint8Array(ciphertext)) };
}

async function open(key, header, envelope) {
  if (!envelope || envelope.v !== ENVELOPE_VERSION || envelope.alg !== ALGORITHM) throw new Error('envelope-invalid');
  let plaintext;
  try {
    plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(envelope.iv), additionalData: enc.encode(canonicalJson(header)) },
      key, fromBase64Url(envelope.ct),
    );
  } catch {
    // Tampered ciphertext, wrong tenant/key or a substituted header all land here: one opaque code.
    throw new Error('envelope-open-failed');
  }
  return new Uint8Array(plaintext);
}

function bytesOf(payload, maxBytes = MAX_PAYLOAD_BYTES) {
  const bytes = enc.encode(canonicalJson(payload));
  if (bytes.length > maxBytes) throw new Error('envelope-payload-too-large');
  return bytes;
}

export function encodePayload(payload, maxBytes = MAX_PAYLOAD_BYTES) {
  return toBase64Url(bytesOf(payload, maxBytes));
}

export function decodePayload(text) {
  const bytes = fromBase64Url(text);
  if (bytes.length > MAX_PAYLOAD_BYTES) throw new Error('envelope-payload-too-large');
  return JSON.parse(dec.decode(bytes));
}

/**
 * Browser side: encrypt one request for a pharmacy public key. Returns the opaque envelope, the
 * authenticated header (routable by the relay, readable metadata by design) and a session object
 * that alone can open the matching response.
 */
export async function sealRequest({
  pharmacyId, keyId, recipientPublicJwk, operation, payload, requestId,
  now = new Date(), ttlMs = 60_000, maxPayloadBytes = MAX_PAYLOAD_BYTES,
}) {
  if (!ID.test(String(requestId ?? ''))) throw new Error('envelope-invalid');
  if (!Number.isInteger(ttlMs) || ttlMs < 5_000 || ttlMs > MAX_LIFETIME_MS) throw new Error('envelope-invalid');
  const recipient = publicJwk(recipientPublicJwk);
  if (await keyIdFor(recipient) !== keyId) throw new Error('envelope-key-mismatch');
  const header = {
    v: ENVELOPE_VERSION, pharmacyId, keyId, requestId, operation,
    issuedAt: now.toISOString(), expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
  };
  const ephemeralPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const ephemeralPublic = publicJwk(await crypto.subtle.exportKey('jwk', ephemeralPair.publicKey));
  const keys = await deriveKeys(
    await crypto.subtle.exportKey('jwk', ephemeralPair.privateKey), await importPublic(recipient),
    { requestId, pharmacyId, ephemeralPublic, staticPublic: recipient },
  );
  const envelope = await seal(keys.requestKey, header, bytesOf(payload, maxPayloadBytes));
  envelope.ephemeral = { kty: 'EC', crv: 'P-256', x: ephemeralPublic.x, y: ephemeralPublic.y };
  return {
    header, envelope,
    session: { requestId, pharmacyId, keyId, keys, recipientJwk: recipient, ephemeralPublic, opened: false, expiresAt: header.expiresAt },
  };
}

/**
 * Connector side: authenticate and decrypt one request, then produce a bound reply function.
 */
export async function openRequest({
  pharmacyId, privateJwk, header, envelope, now = new Date(), maxPayloadBytes = MAX_PAYLOAD_BYTES,
}) {
  checkHeader(header, { pharmacyId, now, request: true });
  const expiresAt = header.expiresAt;
  if (!envelope || !envelope.ephemeral) throw new Error('envelope-invalid');
  const ephemeral = publicJwk(envelope.ephemeral);
  const recipient = publicJwk(privateJwk);
  if (await keyIdFor(recipient) !== header.keyId) throw new Error('envelope-key-mismatch');
  const keys = await deriveKeys(privateJwk, await importPublic(ephemeral), {
    requestId: header.requestId, pharmacyId, ephemeralPublic: ephemeral, staticPublic: recipient,
  });
  const plaintext = await open(keys.requestKey, header, envelope);
  if (plaintext.length > maxPayloadBytes) throw new Error('envelope-payload-too-large');
  const payload = JSON.parse(dec.decode(plaintext));
  return {
    header, payload, expiresAt,
    async reply(body, { ok = true } = {}) {
      const responseHeader = {
        v: ENVELOPE_VERSION, pharmacyId, keyId: header.keyId, requestId: header.requestId,
        operation: 'response', ok, issuedAt: now.toISOString(), expiresAt,
      };
      const responseEnvelope = await seal(keys.responseKey, responseHeader, bytesOf(body, maxPayloadBytes));
      return { header: responseHeader, envelope: responseEnvelope };
    },
  };
}

async function importPublic(jwk) {
  return crypto.subtle.importKey('jwk', publicJwk(jwk), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
}

/** Browser side: open the response bound to this exact request session, exactly once. */
export async function openResponse({ session, header, envelope, now = new Date() }) {
  if (!session || session.opened) throw new Error('envelope-response-replayed');
  checkHeader(header, { pharmacyId: session.pharmacyId, now, request: false });
  if (header.requestId !== session.requestId) throw new Error('envelope-response-mismatch');
  const plaintext = await open(session.keys.responseKey, header, envelope);
  session.opened = true;
  return { ok: header.ok === true, payload: JSON.parse(dec.decode(plaintext)) };
}
