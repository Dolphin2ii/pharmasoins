// Outbound relay transport for one pharmacy connector. There is no inbound port: the connector
// authenticates with its own revocable credential, long-polls for opaque envelopes, decrypts them
// with its local private key and answers inside the same request session. Every failure is bounded
// and typed; nothing clinical is written to a log.
import { MAX_PAYLOAD_BYTES, openRequest } from '../clinical/shared/envelope.mjs';
import { bearerFor, publishConnectorKey } from './enrollment.mjs';

export const PUBLIC_OPERATIONS = Object.freeze([
  'intake.verifyKey', 'intake.create', 'intake.load', 'intake.save', 'intake.submit', 'intake.slots',
  'tracking.status', 'invite.redeem', 'invite.case', 'invite.save', 'invite.submit',
]);
// Staff authentication and staff operations are served by the pharmacy-local application, never
// through this transport: a relay operation can only be accountless intake/tracking or a QR invite.
const RELAY_OPERATION = /^(intake|tracking|invite)\./;
const RESPONSE_TIMEOUT_MS = 15_000;

const sleep = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

export function createRelayTransport({
  relayOrigin, credentials, identity, handler, claims, profile = null, fetchImpl = fetch,
  waitMs = 25_000, logger = null,
} = {}) {
  if (typeof relayOrigin !== 'string' || !relayOrigin) throw new Error('relay-origin-required');
  if (!credentials || !identity?.current) throw new Error('relay-credentials-required');
  if (typeof handler !== 'function') throw new Error('relay-handler-required');
  if (!claims || typeof claims.claimRequestId !== 'function') throw new Error('relay-replay-store-required');
  const abort = new AbortController();
  // Sealed responses are kept until the relay confirms delivery, so a lost acknowledgement can be
  // resent on redelivery instead of leaving the browser waiting for a response that was produced.
  const pendingResponses = new Map();
  const state = {
    startedAt: null, lastPollAt: null, lastDeliveryAt: null, lastError: null,
    delivered: 0, refused: 0, replayed: 0, revoked: false, running: false,
  };

  function note(kind, error) {
    state.lastError = error ? String(error.message ?? error).slice(0, 120) : null;
    if (logger) logger(kind, state.lastError);
  }

  async function post(path, body, authorization) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RESPONSE_TIMEOUT_MS);
    try {
      const response = await fetchImpl(`${relayOrigin}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      return response;
    } finally {
      clearTimeout(timer);
    }
  }

  async function publishKey() {
    await publishConnectorKey({ relayOrigin, credentials, identity, fetchImpl });
  }

  // Directory contact fields only; activation and verification remain relay operator decisions.
  // A staff profile edit passes the new object so the directory reflects it without a restart. An
  // explicit `publish: false` is a real withdrawal, not a skipped upload.
  async function publishProfile(next = null) {
    const current = next ?? profile;
    if (!current) return { skipped: true };
    if (current.publish !== true) {
      const withdrawn = await post('/relay/v1/connector/profile', { publish: false }, bearerFor(credentials));
      if (withdrawn.status === 401) throw new Error('connector-revoked');
      if (!withdrawn.ok) throw new Error(`relay-profile-refused:${withdrawn.status}`);
      return { skipped: false, published: false };
    }
    const result = await post('/relay/v1/connector/profile', {
      name: current.name, address: current.address, city: current.city,
      postalCode: current.postalCode, phone: current.phone, timezone: current.timezone, publish: true,
    }, bearerFor(credentials));
    if (result.status === 401) throw new Error('connector-revoked');
    if (!result.ok) throw new Error(`relay-profile-refused:${result.status}`);
    return { skipped: false, published: true };
  }

  async function postResponse(requestId, header, envelope) {
    const response = await post(`/relay/v1/connector/responses/${encodeURIComponent(requestId)}`, {
      header, envelope,
    }, bearerFor(credentials));
    if (response.status === 401) {
      state.revoked = true;
      throw new Error('connector-revoked');
    }
    if (!response.ok) throw new Error(`relay-response-refused:${response.status}`);
    pendingResponses.delete(requestId);
  }

  function pruneResponses() {
    const at = Date.now();
    for (const [id, entry] of pendingResponses) {
      if (Date.parse(entry.expiresAt) <= at) pendingResponses.delete(id);
    }
    while (pendingResponses.size > 64) pendingResponses.delete(pendingResponses.keys().next().value);
  }

  async function handleOne(request) {
    const header = request?.header;
    const envelope = request?.envelope;
    if (!header || !envelope) return;
    if (!RELAY_OPERATION.test(header.operation)) {
      state.refused += 1;
      return;
    }
    // Replay protection is local and durable: one request id can drive one local operation, even
    // across connector restarts.
    if (!claims.claimRequestId({
      requestId: header.requestId, at: new Date().toISOString(), expiresAt: header.expiresAt,
    })) {
      const cached = pendingResponses.get(header.requestId);
      if (cached) {
        // The operation already ran and a sealed response exists: resend it rather than doing the
        // work twice or leaving the patient waiting.
        try {
          await postResponse(header.requestId, cached.header, cached.envelope);
          state.delivered += 1;
          state.lastDeliveryAt = new Date().toISOString();
        } catch (error) {
          note('relay-response-resend-failed', error);
        }
        return;
      }
      state.replayed += 1;
      return;
    }
    let opened;
    try {
      opened = await openRequest({
        pharmacyId: credentials.pharmacyId, privateJwk: identity.current.privateJwk, header, envelope,
        maxPayloadBytes: MAX_PAYLOAD_BYTES,
      });
    } catch (error) {
      // A substituted key, tampered header/ciphertext or expired request is dropped: there is no
      // authenticated session to answer into.
      state.refused += 1;
      note('relay-open-refused', error);
      return;
    }
    let result;
    try {
      result = await handler({ operation: header.operation, payload: opened.payload, header });
    } catch (error) {
      note('relay-handler-failed', error);
      result = { ok: false, code: 'internal-error' };
    }
    let reply;
    try {
      reply = await opened.reply(result && typeof result === 'object' ? result : { ok: false, code: 'internal-error' }, {
        ok: result?.ok === true,
      });
    } catch (error) {
      note('relay-seal-failed', error);
      return;
    }
    pendingResponses.set(header.requestId, {
      header: reply.header, envelope: reply.envelope, expiresAt: header.expiresAt,
    });
    pruneResponses();
    try {
      await postResponse(header.requestId, reply.header, reply.envelope);
    } catch (error) {
      if (state.revoked) throw error;
      state.refused += 1;
      note('relay-response-refused', error);
      return;
    }
    state.delivered += 1;
    state.lastDeliveryAt = new Date().toISOString();
  }

  async function runOnce({ wait = waitMs } = {}) {
    const bounded = Math.max(0, Math.min(wait, waitMs));
    // A hung socket must not stall the loop: the request itself is bounded, not only the server wait.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), bounded + 15_000);
    const signal = typeof AbortSignal.any === 'function'
      ? AbortSignal.any([abort.signal, controller.signal]) : abort.signal;
    let response;
    try {
      response = await fetchImpl(`${relayOrigin}/relay/v1/connector/inbox?wait=${bounded}`, {
        headers: { authorization: bearerFor(credentials) }, signal,
      });
    } finally {
      clearTimeout(timer);
    }
    state.lastPollAt = new Date().toISOString();
    if (response.status === 401 || response.status === 403) {
      state.revoked = true;
      throw new Error('connector-revoked');
    }
    if (!response.ok) throw new Error(`relay-inbox-status:${response.status}`);
    const body = await response.json();
    if (!body || body.ok !== true || !Array.isArray(body.requests)) throw new Error('relay-inbox-invalid');
    // The poll itself succeeded, so a transient startup/poll error is no longer the current state.
    // Per-request failures below set it again.
    state.lastError = null;
    for (const request of body.requests.slice(0, 16)) {
      if (abort.signal.aborted) break;
      try {
        await handleOne(request);
      } catch (error) {
        state.refused += 1;
        note('relay-request-failed', error);
      }
    }
    return body.requests.length;
  }

  async function start() {
    if (state.running) return;
    state.running = true;
    state.startedAt = new Date().toISOString();
    const noteRevoked = (error) => {
      if (String(error?.message || '') === 'connector-revoked') state.revoked = true;
    };
    try {
      await publishKey();
    } catch (error) {
      note('relay-key-publish-failed', error);
      noteRevoked(error);
    }
    try {
      // A refused profile is not fatal: the directory keeps the independently reviewed identity and the
      // operator must run a fresh registration review before those fields can change.
      await publishProfile();
    } catch (error) {
      note('relay-profile-publish-refused', error);
      noteRevoked(error);
    }
    let backoff = 1_000;
    while (!abort.signal.aborted) {
      try {
        await runOnce();
        backoff = 1_000;
      } catch (error) {
        if (state.revoked) break;
        note('relay-poll-failed', error);
        await sleep(backoff, abort.signal);
        backoff = Math.min(backoff * 2, 30_000);
      }
    }
    state.running = false;
  }

  return {
    start,
    runOnce,
    publishKey,
    publishProfile,
    stop: () => abort.abort(),
    status: () => ({ ...state }),
  };
}
