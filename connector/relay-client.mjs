// Outbound relay transports for one pharmacy connector. There is no inbound port: the connector
// authenticates with its own revocable credential, receives opaque envelopes, decrypts them with its
// local private key and answers inside the same session. Every failure is bounded and typed; nothing
// clinical is written to a log.
//
// Two transports share the exact same processing:
//   - `http` keeps the existing bounded long-poll inbox for compatibility.
//   - `websocket` uses a hibernating Cloudflare Durable Object socket. It is explicitly configured;
//     there is no silent fallback to another transport, because a fallback could change custody and
//     delivery expectations.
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
const SOCKET_ACK_TIMEOUT_MS = 15_000;

const sleep = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

function initialState() {
  return {
    startedAt: null, lastPollAt: null, lastDeliveryAt: null, lastError: null,
    delivered: 0, refused: 0, replayed: 0, revoked: false, running: false,
    transport: null, connected: false,
  };
}

/** Decrypt/execute/seal pipeline shared by both transports. `sendResponse` must resolve only after the
 * relay has acknowledged the response; on a lost acknowledgement the sealed response stays in
 * `pendingResponses` and is resent when the same request id is redelivered. */
function createRelayProcessor({ credentials, identity, handler, claims, logger, state, sendResponse }) {
  const pendingResponses = new Map();

  function note(kind, error) {
    state.lastError = error ? String(error.message ?? error).slice(0, 120) : null;
    if (logger) logger(kind, state.lastError);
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
    let opened;
    try {
      opened = await openRequest({
        pharmacyId: credentials.pharmacyId, privateJwk: identity.current.privateJwk, header, envelope,
        maxPayloadBytes: MAX_PAYLOAD_BYTES,
      });
    } catch (error) {
      // Authenticate and decrypt before claiming a replay slot so unauthenticated or tampered
      // envelopes cannot pre-claim requestIds or pin arbitrary TTLs.
      state.refused += 1;
      note('relay-open-refused', error);
      return;
    }
    const atNow = new Date().toISOString();
    // Replay protection is local and durable: one request id can drive one local operation, even
    // across connector restarts, with bounded TTL and SQLite-persisted sealed replies for retries.
    if (!claims.claimRequestId({
      requestId: header.requestId, at: atNow, expiresAt: opened.expiresAt,
    })) {
      const memCached = pendingResponses.get(header.requestId);
      const diskCached = !memCached && typeof claims.getReplayResponse === 'function'
        ? claims.getReplayResponse({ requestId: header.requestId, at: atNow })
        : null;
      const cached = memCached
        ? { header: memCached.header, envelope: memCached.envelope }
        : (diskCached ? { header: diskCached.responseHeader, envelope: diskCached.responseEnvelope } : null);
      if (cached) {
        try {
          await sendResponse(header.requestId, cached.header, cached.envelope);
          pendingResponses.delete(header.requestId);
          claims.clearReplayResponse?.({ requestId: header.requestId });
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
      header: reply.header, envelope: reply.envelope, expiresAt: opened.expiresAt,
    });
    claims.saveReplayResponse?.({
      requestId: header.requestId, responseHeader: reply.header, responseEnvelope: reply.envelope,
      expiresAt: opened.expiresAt, at: new Date().toISOString(),
    });
    pruneResponses();
    try {
      await sendResponse(header.requestId, reply.header, reply.envelope);
      pendingResponses.delete(header.requestId);
      claims.clearReplayResponse?.({ requestId: header.requestId });
    } catch (error) {
      if (state.revoked) throw error;
      state.refused += 1;
      note('relay-response-refused', error);
      return;
    }
    state.delivered += 1;
    state.lastDeliveryAt = new Date().toISOString();
  }

  async function publishKey({ relayOrigin, fetchImpl }) {
    await publishConnectorKey({ relayOrigin, credentials, identity, fetchImpl });
  }

  return { handleOne, pendingResponses, note, publishKey, pruneResponses };
}

export function createRelayTransport({
  relayOrigin, credentials, identity, handler, claims, profile = null, fetchImpl = fetch,
  waitMs = 25_000, logger = null,
} = {}) {
  if (typeof relayOrigin !== 'string' || !relayOrigin) throw new Error('relay-origin-required');
  if (!credentials || !identity?.current) throw new Error('relay-credentials-required');
  if (typeof handler !== 'function') throw new Error('relay-handler-required');
  if (!claims || typeof claims.claimRequestId !== 'function') throw new Error('relay-replay-store-required');
  const abort = new AbortController();
  const state = { ...initialState(), transport: 'http' };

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

  async function sendResponse(requestId, header, envelope) {
    const response = await post(`/relay/v1/connector/responses/${encodeURIComponent(requestId)}`, {
      header, envelope,
    }, bearerFor(credentials));
    if (response.status === 401) {
      state.revoked = true;
      throw new Error('connector-revoked');
    }
    if (!response.ok) throw new Error(`relay-response-refused:${response.status}`);
  }

  const processor = createRelayProcessor({
    credentials, identity, handler, claims, logger, state, sendResponse,
  });

  async function publishKey() {
    return processor.publishKey({ relayOrigin, fetchImpl });
  }

  async function runOnce({ wait = waitMs } = {}) {
    const bounded = Math.max(0, Math.min(wait, waitMs));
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
    state.lastError = null;
    for (const request of body.requests.slice(0, 16)) {
      if (abort.signal.aborted) break;
      try {
        await processor.handleOne(request);
      } catch (error) {
        state.refused += 1;
        processor.note('relay-request-failed', error);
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
      processor.note('relay-key-publish-failed', error);
      noteRevoked(error);
    }
    try {
      await publishProfile();
    } catch (error) {
      processor.note('relay-profile-publish-refused', error);
      noteRevoked(error);
    }
    let backoff = 1_000;
    while (!abort.signal.aborted) {
      try {
        await runOnce();
        backoff = 1_000;
      } catch (error) {
        if (state.revoked) break;
        processor.note('relay-poll-failed', error);
        await sleep(backoff, abort.signal);
        backoff = Math.min(backoff * 2, 30_000);
      }
    }
    state.running = false;
  }

  return {
    start, runOnce, publishKey, publishProfile,
    stop: () => abort.abort(),
    status: () => ({ ...state }),
  };
}

/** Explicit hibernating-WebSocket transport. The bearer is sent as a handshake header (Node's
 * WebSocket supports `headers`), never in the URL. Reconnect is bounded; the DO replays durable
 * non-expired envelopes. No automatic fallback to HTTP: a deployment chooses one transport. */
export function createRelaySocketTransport({
  relayOrigin, credentials, identity, handler, claims, profile = null, fetchImpl = fetch,
  logger = null, WebSocketImpl = globalThis.WebSocket,
} = {}) {
  if (typeof relayOrigin !== 'string' || !relayOrigin) throw new Error('relay-origin-required');
  if (!credentials || !identity?.current) throw new Error('relay-credentials-required');
  if (typeof handler !== 'function') throw new Error('relay-handler-required');
  if (!claims || typeof claims.claimRequestId !== 'function') throw new Error('relay-replay-store-required');
  if (typeof WebSocketImpl !== 'function') throw new Error('websocket-unavailable');
  const origin = new URL(relayOrigin);
  const socketUrl = `${origin.protocol === 'https:' ? 'wss:' : 'ws:'}//${origin.host}/relay/v1/connector/socket`;
  const abort = new AbortController();
  const state = { ...initialState(), transport: 'websocket' };
  const pendingSends = new Map();
  let socket = null;
  let reconnectTimer = null;
  let reconnectDelay = 1_000;

  async function post(path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RESPONSE_TIMEOUT_MS);
    try {
      return await fetchImpl(`${relayOrigin}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: bearerFor(credentials) },
        body: JSON.stringify(body), signal: controller.signal,
      });
    } finally { clearTimeout(timer); }
  }

  async function publishKey() {
    return processor.publishKey({ relayOrigin, fetchImpl });
  }

  async function publishProfile(next = null) {
    const current = next ?? profile;
    if (!current) return { skipped: true };
    const body = current.publish === true
      ? {
        name: current.name, address: current.address, city: current.city,
        postalCode: current.postalCode, phone: current.phone, timezone: current.timezone, publish: true,
      }
      : { publish: false };
    const response = await post('/relay/v1/connector/profile', body);
    if (response.status === 401) { state.revoked = true; throw new Error('connector-revoked'); }
    if (!response.ok) throw new Error(`relay-profile-refused:${response.status}`);
    return { skipped: false, published: body.publish === true };
  }

  function sendResponse(requestId, header, envelope) {
    return new Promise((resolve, reject) => {
      if (!socket || socket.readyState !== 1) { reject(new Error('websocket-not-open')); return; }
      const timer = setTimeout(() => {
        pendingSends.delete(requestId);
        reject(new Error('relay-response-ack-timeout'));
      }, SOCKET_ACK_TIMEOUT_MS);
      pendingSends.set(requestId, { resolve, reject, timer });
      try {
        socket.send(JSON.stringify({ type: 'response', requestId, header, envelope }));
      } catch (error) {
        clearTimeout(timer);
        pendingSends.delete(requestId);
        reject(error);
      }
    });
  }

  const processor = createRelayProcessor({
    credentials, identity, handler, claims, logger, state, sendResponse,
  });

  function failPendingSends(error) {
    for (const [id, entry] of pendingSends) {
      clearTimeout(entry.timer);
      pendingSends.delete(id);
      entry.reject(error);
    }
  }

  function scheduleReconnect() {
    if (abort.signal.aborted || state.revoked || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
  }

  function connect() {
    if (abort.signal.aborted || state.revoked) return;
    let ws;
    try {
      ws = new WebSocketImpl(socketUrl, [], { headers: { authorization: bearerFor(credentials) } });
    } catch (error) {
      processor.note('relay-socket-failed', error);
      scheduleReconnect();
      return;
    }
    socket = ws;
    ws.addEventListener('open', () => {
      state.connected = true;
      state.lastPollAt = new Date().toISOString();
      state.lastError = null;
      reconnectDelay = 1_000;
    });
    ws.addEventListener('message', async (event) => {
      let frame;
      try { frame = JSON.parse(String(event.data)); } catch { return; }
      if (frame?.type === 'request') {
        try { await processor.handleOne(frame.request); } catch (error) {
          state.refused += 1;
          processor.note('relay-request-failed', error);
        }
        return;
      }
      if (frame?.type === 'response-accepted' || frame?.type === 'response-refused') {
        const entry = pendingSends.get(frame.requestId);
        if (!entry) return;
        clearTimeout(entry.timer);
        pendingSends.delete(frame.requestId);
        if (frame.type === 'response-accepted') entry.resolve();
        else entry.reject(new Error(`relay-response-refused:${frame.code ?? 'unknown'}`));
      }
    });
    ws.addEventListener('close', (event) => {
      state.connected = false;
      if (socket === ws) socket = null;
      failPendingSends(new Error('websocket-closed'));
      // 1008 is the DO's revocation signal. No reconnect loop after an explicit revocation.
      if (event?.code === 1008) { state.revoked = true; state.running = false; }
      if (!state.revoked && !abort.signal.aborted) scheduleReconnect();
    });
    ws.addEventListener('error', () => {
      // The close event owns reconnect. Do not log the URL or credential.
      state.connected = false;
    });
  }

  async function start() {
    if (state.running) return;
    state.running = true;
    state.startedAt = new Date().toISOString();
    const noteRevoked = (error) => {
      if (String(error?.message || '') === 'connector-revoked') state.revoked = true;
    };
    try { await publishKey(); } catch (error) {
      processor.note('relay-key-publish-failed', error); noteRevoked(error);
    }
    try { await publishProfile(); } catch (error) {
      processor.note('relay-profile-publish-refused', error); noteRevoked(error);
    }
    if (!state.revoked) connect();
  }

  return {
    start,
    publishKey,
    publishProfile,
    runOnce: async () => { throw new Error('websocket-transport-uses-push'); },
    stop: () => {
      abort.abort();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      failPendingSends(new Error('websocket-stopped'));
      try { socket?.close(1000, 'stopped'); } catch { /* already closed */ }
      state.running = false;
    },
    status: () => ({ ...state }),
  };
}
