// Browser relay client shared by the public intake, the central staff page and the central QR form.
// It encrypts one operation to the selected pharmacy key, submits the opaque envelope, polls for the
// one-time response and opens it. No capability, credential or answer travels in a relay URL.
import { keyIdFor, openResponse, sealRequest } from '/relay/v1/envelope.js';

const MAX_WAIT_MS = 75_000;

// The fingerprint is public; this normalization only makes grouped/uppercase input comparable.
export function normalizeKeyId(value) {
  return String(value ?? '').toLowerCase().replace(/[^0-9a-f]/g, '');
}

// Derives the fingerprint from the JWK the request will actually be encrypted to. The directory's
// `keyId` is an untrusted label and is never used as the identity.
export async function actualKeyId(key) {
  if (!key?.jwk) throw { code: 'pharmacy-unavailable' };
  try {
    return await keyIdFor(key.jwk);
  } catch {
    throw { code: 'pharmacy-unavailable' };
  }
}

function randomId(prefix) {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return prefix + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function fetchBounded(fetchImpl, url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function callRelay({
  origin = '', pharmacy, operation, payload, maxPayloadBytes, expectedKeyId = null,
  fetchImpl = fetch, waitMs = MAX_WAIT_MS, pollDelayMs = 0,
} = {}) {
  if (!pharmacy?.id || !pharmacy?.key?.keyId || !pharmacy?.key?.jwk) throw { code: 'pharmacy-unavailable' };
  // Derive from the key the envelope will use. A substituted JWK cannot borrow the genuine label, and
  // an independently verified fingerprint (staff local connector code, patient out-of-band code, QR
  // link) must equal it. Refuse before any request leaves the browser.
  const derived = await actualKeyId(pharmacy.key);
  if (normalizeKeyId(pharmacy.key.keyId) !== derived) throw { code: 'pharmacy-key-mismatch' };
  if (expectedKeyId !== null && normalizeKeyId(expectedKeyId) !== derived) throw { code: 'pharmacy-key-mismatch' };
  const requestId = randomId('req_');
  const sealed = await sealRequest({
    pharmacyId: pharmacy.id,
    keyId: derived,
    recipientPublicJwk: pharmacy.key.jwk,
    operation,
    payload,
    requestId,
    ttlMs: 90_000,
    maxPayloadBytes,
  });
  let start;
  try {
    start = await fetchBounded(fetchImpl, `${origin}/relay/v1/requests`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pharmacyId: pharmacy.id, header: sealed.header, envelope: sealed.envelope }),
    }, 20_000);
  } catch {
    throw { code: 'network' };
  }
  const started = await start.json().catch(() => null);
  if (!start.ok || !started?.ok) throw { code: started?.code || `relay-${start.status}` };
  const deadline = Date.now() + waitMs;
  let delay = Math.max(50, pollDelayMs);
  while (Date.now() < deadline) {
    await new Promise((resolve) => { setTimeout(resolve, delay); });
    delay = Math.min(delay + 250, 1500);
    let poll;
    try {
      poll = await fetchBounded(fetchImpl, `${origin}/relay/v1/responses/${encodeURIComponent(started.requestId)}`, {
        cache: 'no-store',
        headers: { 'x-relay-poll': started.pollToken },
      }, 10_000);
    } catch {
      throw { code: 'network' };
    }
    if (poll.status === 202) continue;
    const body = await poll.json().catch(() => null);
    if (!poll.ok || !body?.ok || body.state !== 'ready') throw { code: body?.code || 'request-failed' };
    const opened = await openResponse({ session: sealed.session, header: body.header, envelope: body.envelope });
    return opened.payload;
  }
  throw { code: 'timeout' };
}
