// One Durable Object per pharmacy. It is the authoritative store for that pharmacy's short-lived
// encrypted envelopes and for one-time response consumption. D1 remains authoritative for identity,
// credentials, key approval, revocation and expiry policy; the DO re-reads D1 on socket connect, on
// every delivery batch and on every response write, and fails closed if D1 is unavailable or ambiguous.
//
// Hibernating WebSockets: Cloudflare's hibernation API keeps the socket attached to the object without
// duration billing while idle. Durable messages, not in-memory waiter maps, are the authority. A
// reconnect replays any non-expired pending/delivered rows, and a response is only cleared after the
// browser has consumed it once.
import { currentKeyBinding, connectorActive, checkPollAuthority, demoWindowActive, isDemoTenant } from './authority.mjs';
import { ID, bodyLimit, json } from './util.mjs';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS demo_sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS demo_session_expiry ON demo_sessions(expires_at);
CREATE TABLE IF NOT EXISTS requests (
  request_id TEXT PRIMARY KEY,
  header_json TEXT NOT NULL,
  envelope_json TEXT NOT NULL,
  poll_hash TEXT NOT NULL,
  key_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  response_header_json TEXT,
  response_envelope_json TEXT,
  responded_at TEXT,
  consumed_at TEXT,
  error_code TEXT
);
CREATE INDEX IF NOT EXISTS requests_state_expiry ON requests(state, expires_at);
CREATE INDEX IF NOT EXISTS requests_expiry ON requests(expires_at);
`;

function rows(cursor) {
  return cursor.toArray();
}

export class PharmacyRelay {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.pharmacyId = ctx.id.name;
    this.sql = ctx.storage.sql;
    this.sql.exec(SCHEMA);
  }

  #at() {
    return new Date().toISOString();
  }

  #scheduleAlarm() {
    const requestExpiry = this.sql.exec('SELECT MIN(expires_at) AS next FROM requests').toArray()[0]?.next;
    const sessionExpiry = this.sql.exec('SELECT MIN(expires_at) AS next FROM demo_sessions').toArray()[0]?.next;
    const next = Math.min(requestExpiry ? Date.parse(requestExpiry) : Infinity, sessionExpiry ?? Infinity);
    const when = Number.isFinite(next) ? next + 1_000 : Date.now() + 5 * 60_000;
    this.ctx.storage.setAlarm(Math.max(Date.now() + 1_000, when)).catch(() => {});
  }

  async alarm() {
    const at = this.#at();
    this.sql.exec('DELETE FROM demo_sessions WHERE expires_at <= ?', Date.now());
    this.sql.exec('DELETE FROM requests WHERE expires_at <= ?', at);
    try {
      await this.env.DB.prepare('DELETE FROM relay_request_index WHERE expires_at <= ?').bind(at).run();
    } catch { /* a routing row is not authority; the DO row is already gone */ }
    this.#scheduleAlarm();
  }

  async #authority(connectorId) {
    const connector = await connectorActive(this.env.DB, connectorId);
    if (!connector) return null;
    if (connector.pharmacy_id !== this.pharmacyId) return null;
    const binding = await currentKeyBinding(this.env.DB, this.pharmacyId);
    return { connector, binding };
  }

  async #broadcast() {
    const sockets = this.ctx.getWebSockets();
    if (!sockets.length) return;
    const at = this.#at();
    for (const ws of sockets) {
      let attachment;
      try { attachment = ws.deserializeAttachment(); } catch { attachment = null; }
      if (!attachment?.connectorId) { try { ws.close(1008, 'unauthenticated'); } catch { /* gone */ } continue; }
      const authority = await this.#authority(attachment.connectorId);
      if (!authority || authority.connector.secret_hash !== attachment.credentialHash) {
        try { ws.close(1008, 'revoked'); } catch { /* gone */ }
        continue;
      }
      const keyId = authority.binding?.keyId ?? null;
      if (!keyId) continue;
      const pending = rows(this.sql.exec(`
        SELECT request_id, header_json, envelope_json, expires_at FROM requests
        WHERE state IN ('pending', 'delivered') AND expires_at > ? AND key_id = ?
        ORDER BY created_at LIMIT 16
      `, at, keyId));
      if (!pending.length) continue;
      // Marking delivered before the send is intentional: a lost socket frame is replayed from this
      // durable row on the next connect, and a duplicate redelivery is absorbed by the connector's
      // local request-id claim.
      this.sql.exec(`UPDATE requests SET state = 'delivered'
        WHERE state = 'pending' AND expires_at > ? AND key_id = ?`, at, keyId);
      for (const row of pending) {
        try {
          ws.send(JSON.stringify({
            type: 'request',
            request: {
              requestId: row.request_id,
              header: JSON.parse(row.header_json),
              envelope: JSON.parse(row.envelope_json),
              expiresAt: row.expires_at,
            },
          }));
        } catch {
          try { ws.close(1011, 'send-failed'); } catch { /* gone */ }
          break;
        }
      }
    }
  }

  async #response(body, connectorId, credentialHash) {
    const at = this.#at();
    if (!ID.test(String(body?.requestId ?? ''))) return { ok: false, code: 'response-invalid' };
    if (body?.header?.requestId !== body.requestId || body?.header?.operation !== 'response'
      || body?.header?.pharmacyId !== this.pharmacyId
      || typeof body?.envelope?.iv !== 'string' || typeof body?.envelope?.ct !== 'string') {
      return { ok: false, code: 'response-invalid' };
    }
    // The same bound the Worker applies to the HTTP response body, counted in UTF-8 bytes so a
    // multi-byte envelope cannot slip past a character count.
    if (new TextEncoder().encode(JSON.stringify({ header: body.header, envelope: body.envelope })).byteLength > bodyLimit(this.env)) {
      return { ok: false, code: 'response-too-large' };
    }
    // Re-read authority inside the write path: a revocation or replacement that committed while this
    // message was in flight must not be overwritten by a stale socket identity.
    const authority = await this.#authority(connectorId);
    if (!authority || authority.connector.secret_hash !== credentialHash) {
      return { ok: false, code: 'connector-unauthenticated' };
    }
    const row = rows(this.sql.exec('SELECT * FROM requests WHERE request_id = ?', body.requestId))[0];
    if (!row || row.consumed_at || !['pending', 'delivered'].includes(row.state)
      || Date.parse(row.expires_at) <= Date.parse(at)) {
      return { ok: false, code: 'request-unavailable' };
    }
    // The request was sealed to a key this exact connector published and had approved.
    const owns = await this.env.DB.prepare(`SELECT 1 AS present FROM relay_connector_keys
      WHERE connector_id = ? AND key_id = ? AND approved_at IS NOT NULL`)
      .bind(connectorId, row.key_id).first();
    if (!owns) return { ok: false, code: 'request-unavailable' };
    this.sql.exec(`UPDATE requests SET state = 'ready', response_header_json = ?, response_envelope_json = ?, responded_at = ?
      WHERE request_id = ? AND state IN ('pending', 'delivered') AND consumed_at IS NULL AND expires_at > ?`,
    JSON.stringify(body.header), JSON.stringify(body.envelope), at, body.requestId, at);
    this.#scheduleAlarm();
    return { ok: true };
  }

  #sessionActive(tokenHash, now) {
    return demoWindowActive(this.env, now) && isDemoTenant(this.env, this.pharmacyId)
      && this.sql.exec('SELECT 1 FROM demo_sessions WHERE token_hash = ? AND expires_at > ?', tokenHash, now).toArray().length === 1;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const at = this.#at();
    if (url.pathname.startsWith('/demo-session/') && request.method === 'POST') {
      if (url.pathname === '/demo-session/revoke-all') {
        const body = await request.json().catch(() => null);
        if (!isDemoTenant(this.env, this.pharmacyId) && body?.allowCleanup !== true) {
          return json(404, { ok: false, code: 'demo-unavailable' });
        }
        this.sql.exec('DELETE FROM demo_sessions');
        return json(200, { ok: true });
      }
      if (url.pathname === '/demo-session/revoke') {
        if (!isDemoTenant(this.env, this.pharmacyId)) return json(404, { ok: false, code: 'demo-unavailable' });
        const body = await request.json().catch(() => null);
        const tokenHash = body?.tokenHash;
        if (typeof tokenHash !== 'string' || !/^[a-f0-9]{64}$/.test(tokenHash)) {
          return json(400, { ok: false, code: 'request-invalid' });
        }
        this.sql.exec('DELETE FROM demo_sessions WHERE token_hash = ?', tokenHash);
        return json(200, { ok: true });
      }
      if (!isDemoTenant(this.env, this.pharmacyId)) return json(404, { ok: false, code: 'demo-unavailable' });
      const body = await request.json().catch(() => null);
      const tokenHash = body?.tokenHash;
      const expiresAt = body?.expiresAt;
      if (typeof tokenHash !== 'string' || !/^[a-f0-9]{64}$/.test(tokenHash)) {
        return json(400, { ok: false, code: 'request-invalid' });
      }
      const now = Date.now();
      if (url.pathname === '/demo-session/create') {
        if (!demoWindowActive(this.env, now) || !Number.isSafeInteger(expiresAt)
          || expiresAt <= now || expiresAt > Date.parse(this.env.DEMO_EXPIRES_AT)) {
          return json(403, { ok: false, code: 'demo-expired' });
        }
        this.sql.exec('INSERT OR REPLACE INTO demo_sessions (token_hash, expires_at) VALUES (?, ?)', tokenHash, expiresAt);
        this.#scheduleAlarm();
        return json(200, { ok: true });
      }
      if (url.pathname === '/demo-session/check') {
        return this.#sessionActive(tokenHash, now) ? json(200, { ok: true }) : json(401, { ok: false, code: 'demo-session-invalid' });
      }
    }

    if (url.pathname === '/connect') {
      if (request.headers.get('upgrade') !== 'websocket') return json(426, { ok: false, code: 'upgrade-required' });
      const connectorId = String(request.headers.get('x-relay-connector-id') ?? '');
      const credentialHash = String(request.headers.get('x-relay-credential-hash') ?? '');
      const authority = await this.#authority(connectorId);
      if (!authority || authority.connector.secret_hash !== credentialHash) {
        return json(401, { ok: false, code: 'connector-unauthenticated' });
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, [connectorId]);
      server.serializeAttachment({ connectorId, credentialHash });
      this.ctx.waitUntil(this.#broadcast().catch(() => {}));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === '/enqueue' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (!ID.test(String(body?.requestId ?? '')) || typeof body?.pollHash !== 'string'
        || typeof body?.keyId !== 'string' || !body?.header || !body?.envelope
        || (body?.pharmacyId !== undefined && String(body.pharmacyId) !== this.pharmacyId)) {
        return json(400, { ok: false, code: 'request-invalid' });
      }
      if (!this.env?.DB) {
        return json(503, { ok: false, code: 'relay-unavailable' });
      }
      const enqueueNow = Date.now();
      const enqueueAt = new Date(enqueueNow).toISOString();
      let effectiveExpiresMs = Date.parse(String(body.expiresAt ?? ''));
      if (!Number.isFinite(effectiveExpiresMs) || effectiveExpiresMs <= enqueueNow) {
        return json(400, { ok: false, code: 'request-expired' });
      }
      const isDemo = isDemoTenant(this.env, this.pharmacyId);
      const rawDemoHash = body?.demoTokenHash;
      const demoTokenHash = typeof rawDemoHash === 'string' && /^[a-f0-9]{64}$/.test(rawDemoHash) ? rawDemoHash : null;
      const checkDemoSession = (nowMs) => {
        if (!demoTokenHash || !demoWindowActive(this.env, nowMs)) return null;
        const sessionRow = rows(this.sql.exec(
          'SELECT expires_at FROM demo_sessions WHERE token_hash = ? AND expires_at > ?',
          demoTokenHash, nowMs,
        ))[0];
        if (!sessionRow) return null;
        const hardDeadline = Math.min(Date.parse(String(this.env.DEMO_EXPIRES_AT ?? '')), Number(sessionRow.expires_at));
        return Number.isFinite(hardDeadline) && hardDeadline > nowMs ? hardDeadline : null;
      };
      if (isDemo || rawDemoHash !== undefined) {
        if (!isDemo) return json(404, { ok: false, code: 'pharmacy-unavailable' });
        const hardDeadline = checkDemoSession(enqueueNow);
        if (hardDeadline === null) return json(401, { ok: false, code: 'demo-session-invalid' });
        effectiveExpiresMs = Math.min(effectiveExpiresMs, hardDeadline);
      }
      const existing = rows(this.sql.exec(
        'SELECT request_id, state, expires_at, poll_hash FROM requests WHERE request_id = ?',
        body.requestId,
      ))[0];
      if (existing) {
        if (existing.state === 'staged' || existing.poll_hash !== body.pollHash) {
          return json(409, { ok: false, code: 'request-replayed' });
        }
        return json(202, {
          ok: true, requestId: existing.request_id, state: existing.state, expiresAt: existing.expires_at, created: false,
        });
      }
      const limit = Math.max(1, Math.min(Number(body?.limit) || 32, 256));
      const count = rows(this.sql.exec(`SELECT COUNT(*) AS count FROM requests
        WHERE state IN ('staged', 'pending', 'delivered') AND expires_at > ?`, enqueueAt))[0];
      if (Number(count?.count ?? 0) >= limit) return json(429, { ok: false, code: 'pharmacy-busy' });

      const effectiveExpiresAt = new Date(effectiveExpiresMs).toISOString();
      // Stage locally in a non-deliverable state while persisting the D1 route so no connector
      // can observe or reply to an item before durable browser routing exists.
      const staged = rows(this.sql.exec(`INSERT OR IGNORE INTO requests
        (request_id, header_json, envelope_json, poll_hash, key_id, created_at, expires_at, state)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'staged')
        RETURNING request_id`,
      body.requestId, JSON.stringify(body.header), JSON.stringify(body.envelope), body.pollHash,
      body.keyId, enqueueAt, effectiveExpiresAt));
      if (staged.length !== 1) return json(409, { ok: false, code: 'request-replayed' });
      this.#scheduleAlarm();

      const rollbackStaged = async (deleteRoute) => {
        try {
          if (deleteRoute) {
            await this.env.DB.prepare(
              'DELETE FROM relay_request_index WHERE request_id = ? AND pharmacy_id = ? AND created_at = ?',
            ).bind(body.requestId, this.pharmacyId, enqueueAt).run();
          }
        } catch {
          // Best-effort cleanup of our routing row; staged DO row is never deliverable and is removed below.
        } finally {
          this.sql.exec(
            "DELETE FROM requests WHERE request_id = ? AND state = 'staged' AND poll_hash = ?",
            body.requestId, body.pollHash,
          );
        }
      };

      let inserted;
      try {
        inserted = await this.env.DB.prepare(`INSERT INTO relay_request_index
          (request_id, pharmacy_id, created_at, expires_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(request_id) DO NOTHING`)
          .bind(body.requestId, this.pharmacyId, enqueueAt, effectiveExpiresAt).run();
      } catch {
        await rollbackStaged(true);
        return json(503, { ok: false, code: 'relay-unavailable' });
      }
      if (Number(inserted?.meta?.changes ?? 0) !== 1) {
        await rollbackStaged(false);
        return json(409, { ok: false, code: 'request-replayed' });
      }

      // Synchronously re-verify session and expiry with zero await before exposing to connectors.
      const commitNow = Date.now();
      let committedExpiresMs = effectiveExpiresMs;
      if (isDemo) {
        const hardDeadline = checkDemoSession(commitNow);
        if (hardDeadline === null) {
          await rollbackStaged(true);
          return json(401, { ok: false, code: 'demo-session-invalid' });
        }
        committedExpiresMs = Math.min(committedExpiresMs, hardDeadline);
      }
      if (committedExpiresMs <= commitNow) {
        await rollbackStaged(true);
        return json(400, { ok: false, code: 'request-expired' });
      }
      const committedExpiresAt = new Date(committedExpiresMs).toISOString();
      const row = rows(this.sql.exec(
        `UPDATE requests SET state = 'pending', expires_at = ?
         WHERE request_id = ? AND state = 'staged' AND poll_hash = ?
         RETURNING request_id, state, expires_at`,
        committedExpiresAt, body.requestId, body.pollHash,
      ))[0];
      if (!row) {
        await rollbackStaged(true);
        return json(503, { ok: false, code: 'relay-unavailable' });
      }
      this.#scheduleAlarm();
      this.ctx.waitUntil(this.#broadcast().catch(() => {}));
      return json(202, { ok: true, requestId: row.request_id, state: row.state, expiresAt: row.expires_at, created: true });
    }

    if (url.pathname === '/status' && request.method === 'GET') {
      const requestId = url.searchParams.get('requestId') ?? '';
      const row = ID.test(requestId)
        ? rows(this.sql.exec('SELECT request_id, state, expires_at FROM requests WHERE request_id = ?', requestId))[0]
        : null;
      return json(200, { ok: true, present: Boolean(row), state: row?.state ?? null });
    }

    if (url.pathname === '/next' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== 'object') return json(400, { ok: false, code: 'request-invalid' });
      const connectorId = String(body?.connectorId ?? '');
      const credentialHash = String(body?.credentialHash ?? '');
      const authority = await this.#authority(connectorId);
      if (!authority || !credentialHash || authority.connector.secret_hash !== credentialHash) {
        return json(401, { ok: false, code: 'connector-unauthenticated' });
      }
      const keyId = authority.binding?.keyId;
      if (!keyId) return json(200, { ok: true, requests: [] });
      const limit = Math.max(1, Math.min(Number(body?.limit) || 16, 16));
      this.sql.exec(`UPDATE requests SET state = 'delivered'
        WHERE state = 'pending' AND expires_at > ? AND key_id = ?`, at, keyId);
      const pending = rows(this.sql.exec(`SELECT request_id, header_json, envelope_json, expires_at FROM requests
        WHERE state IN ('pending', 'delivered') AND expires_at > ? AND key_id = ?
        ORDER BY created_at LIMIT ?`, at, keyId, limit));
      return json(200, {
        ok: true,
        requests: pending.map((row) => ({
          requestId: row.request_id, header: JSON.parse(row.header_json),
          envelope: JSON.parse(row.envelope_json), expiresAt: row.expires_at,
        })),
      });
    }

    if (url.pathname === '/response' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      const result = await this.#response(body, String(body?.connectorId ?? ''), String(body?.credentialHash ?? ''));
      return json(result.ok ? 200 : (result.code === 'connector-unauthenticated' ? 401 : 409), result);
    }

    if (url.pathname === '/poll' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      const requestId = String(body?.requestId ?? '');
      if (!ID.test(requestId) || typeof body?.pollHash !== 'string') {
        return json(400, { ok: false, code: 'request-invalid' });
      }
      const demoTokenHash = typeof body?.demoTokenHash === 'string' && body.demoTokenHash ? body.demoTokenHash : null;
      if (demoTokenHash && isDemoTenant(this.env, this.pharmacyId) && !this.#sessionActive(demoTokenHash, Date.now())) {
        return json(401, { ok: false, code: 'demo-session-invalid' });
      }
      const row = rows(this.sql.exec('SELECT * FROM requests WHERE request_id = ?', requestId))[0];
      if (!row || row.state === 'staged' || row.poll_hash !== body.pollHash || row.consumed_at) {
        return json(404, { ok: false, code: 'request-unavailable' });
      }
      if (Date.parse(row.expires_at) <= Date.parse(at)) {
        return json(410, { ok: false, code: 'request-expired' });
      }
      // Enforce current pharmacy and demo-session authority before returning pending state or consuming a reply.
      const auth = await checkPollAuthority(this.env, this.pharmacyId, demoTokenHash);
      if (!auth.ok) {
        return json(auth.status, { ok: false, code: auth.code });
      }
      const consumeNow = Date.now();
      const consumeAt = new Date(consumeNow).toISOString();
      // Revocation deletes from this same object. No await separates this check from consumption.
      if (demoTokenHash && !this.#sessionActive(demoTokenHash, consumeNow)) {
        return json(401, { ok: false, code: 'demo-session-invalid' });
      }
      const fresh = rows(this.sql.exec('SELECT * FROM requests WHERE request_id = ?', requestId))[0];
      if (!fresh || fresh.state === 'staged' || fresh.poll_hash !== body.pollHash || fresh.consumed_at) {
        return json(404, { ok: false, code: 'request-unavailable' });
      }
      if (Date.parse(fresh.expires_at) <= consumeNow) {
        return json(410, { ok: false, code: 'request-expired' });
      }
      if (fresh.state !== 'ready' || !fresh.response_envelope_json) {
        return json(202, { ok: true, state: 'pending' });
      }
      // The read and the one-time consume happen in one synchronous DO event, with no await between
      // them. A replay of the poll token cannot fetch the same response twice.
      this.sql.exec(`UPDATE requests SET state = 'done', consumed_at = ?, response_envelope_json = NULL,
        header_json = '', envelope_json = '' WHERE request_id = ? AND consumed_at IS NULL`, consumeAt, requestId);
      return json(200, {
        ok: true, state: 'ready',
        header: JSON.parse(fresh.response_header_json), envelope: JSON.parse(fresh.response_envelope_json),
      });
    }

    if (url.pathname === '/cleanup' && request.method === 'POST') {
      const deleted = this.sql.exec('DELETE FROM requests WHERE expires_at <= ?', at).rowsWritten ?? 0;
      const deletedSessions = this.sql.exec('DELETE FROM demo_sessions WHERE expires_at <= ?', Date.now()).rowsWritten ?? 0;
      this.#scheduleAlarm();
      return json(200, { ok: true, deleted, deletedSessions });
    }

    return json(404, { ok: false, code: 'not-found' });
  }

  async webSocketMessage(ws, message) {
    let attachment;
    try { attachment = ws.deserializeAttachment(); } catch { attachment = null; }
    if (!attachment?.connectorId) { try { ws.close(1008, 'unauthenticated'); } catch { /* gone */ } return; }
    const raw = typeof message === 'string' ? message : new TextDecoder().decode(message);
    const bytes = typeof message === 'string' ? new TextEncoder().encode(message).byteLength : message.byteLength;
    if (bytes > bodyLimit(this.env)) { try { ws.close(1009, 'too-large'); } catch { /* gone */ } return; }
    let frame;
    try { frame = JSON.parse(raw); } catch {
      try { ws.close(1003, 'unsupported'); } catch { /* gone */ }
      return;
    }
    if (frame?.type === 'response') {
      const result = await this.#response(frame, attachment.connectorId, attachment.credentialHash);
      if (result.ok) {
        try { ws.send(JSON.stringify({ type: 'response-accepted', requestId: frame.requestId })); } catch { /* gone */ }
      } else if (result.code === 'connector-unauthenticated') {
        try { ws.close(1008, 'revoked'); } catch { /* gone */ }
      } else {
        try { ws.send(JSON.stringify({ type: 'response-refused', requestId: frame.requestId, code: result.code })); } catch { /* gone */ }
      }
      return;
    }
    if (frame?.type === 'ping') {
      try { ws.send(JSON.stringify({ type: 'pong', at: this.#at() })); } catch { /* gone */ }
    }
  }

  async webSocketClose(ws, code, reason) {
    try { ws.close(code, reason); } catch { /* already closed */ }
  }

  async webSocketError(_ws, error) {
    // No payload is logged: frames contain ciphertext and routing metadata only.
    void error;
  }
}
