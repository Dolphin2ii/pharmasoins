// Relay persistence. It stores exactly four kinds of data: the public pharmacy directory, connector
// enrollment/credential metadata (hashes, never secrets), published connector public keys, and opaque
// expiring envelopes. There is no clinical table, no patient field, no plaintext payload and no
// arbitrary query surface. Envelopes are ciphertext produced by the browser; the relay cannot read
// them. Anything not collected before its expiry is deleted.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const RELAY_SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS relay_pharmacies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  postal_code TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Toronto',
  active INTEGER NOT NULL DEFAULT 0,
  verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS relay_pharmacies_phone ON relay_pharmacies(phone);

CREATE TABLE IF NOT EXISTS relay_enrollments (
  id TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL REFERENCES relay_pharmacies(id),
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS relay_connectors (
  id TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL REFERENCES relay_pharmacies(id),
  secret_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  last_seen_at TEXT
);
CREATE INDEX IF NOT EXISTS relay_connectors_pharmacy ON relay_connectors(pharmacy_id);

CREATE TABLE IF NOT EXISTS relay_connector_keys (
  connector_id TEXT NOT NULL REFERENCES relay_connectors(id),
  key_id TEXT NOT NULL,
  public_jwk TEXT NOT NULL,
  published_at TEXT NOT NULL,
  retired_at TEXT,
  PRIMARY KEY (connector_id, key_id)
);

CREATE TABLE IF NOT EXISTS relay_requests (
  request_id TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  header_json TEXT NOT NULL,
  envelope_json TEXT NOT NULL,
  poll_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  response_header_json TEXT,
  response_envelope_json TEXT,
  responded_at TEXT,
  consumed_at TEXT,
  error_code TEXT
);
CREATE INDEX IF NOT EXISTS relay_requests_pharmacy_state ON relay_requests(pharmacy_id, state, created_at);
CREATE INDEX IF NOT EXISTS relay_requests_expiry ON relay_requests(expires_at);

CREATE TABLE IF NOT EXISTS relay_events (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  pharmacy_id TEXT NOT NULL DEFAULT '',
  meta_json TEXT NOT NULL DEFAULT '{}'
);
`;

function iso(value = new Date()) {
  return value.toISOString();
}

export class RelayStore {
  constructor(filename) {
    if (typeof filename !== 'string' || !filename) throw new Error('relay database path required');
    fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(filename);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA synchronous = FULL');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA busy_timeout = 5000');
    this.db.exec(SCHEMA);
    this.depth = 0;
    const version = Number(this.db.prepare('PRAGMA user_version').get().user_version);
    if (version < RELAY_SCHEMA_VERSION) this.db.exec(`PRAGMA user_version = ${RELAY_SCHEMA_VERSION}`);
  }

  tx(fn) {
    if (this.depth > 0) return fn();
    this.db.exec('BEGIN IMMEDIATE');
    this.depth = 1;
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* transaction already gone */ }
      throw error;
    } finally {
      this.depth = 0;
    }
  }

  close() {
    try { this.db.close(); } catch { /* already closed */ }
  }

  // ---- directory ----
  upsertPharmacy({
    id, name, address = '', city = '', postalCode = '', phone, timezone = 'America/Toronto',
    active = false, verifiedAt = null, at = iso(),
  }) {
    this.db.prepare(`
      INSERT INTO relay_pharmacies (id, name, address, city, postal_code, phone, timezone, active, verified_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name, address = excluded.address, city = excluded.city,
        postal_code = excluded.postal_code, phone = excluded.phone, timezone = excluded.timezone,
        active = excluded.active, verified_at = excluded.verified_at, updated_at = excluded.updated_at
    `).run(id, name, address, city, postalCode, phone, timezone, active ? 1 : 0, verifiedAt, at, at);
    return this.getPharmacy(id);
  }

  getPharmacy(id) {
    const row = this.db.prepare('SELECT * FROM relay_pharmacies WHERE id = ?').get(String(id));
    return row ? this.#pharmacyView(row) : null;
  }

  findPharmaciesByPhone(phone) {
    return this.db.prepare('SELECT * FROM relay_pharmacies WHERE phone = ? ORDER BY name').all(phone)
      .map((row) => this.#pharmacyView(row));
  }

  // A connector may publish its own contact profile, but it can never change `active`/`verified_at`:
  // those remain operator decisions, so a self-entered profile is not a verified pharmacy.
  updatePublicProfile({ pharmacyId, name, address, city, postalCode, phone, timezone, at = iso() }) {
    const changed = this.db.prepare(`
      UPDATE relay_pharmacies SET name = ?, address = ?, city = ?, postal_code = ?, phone = ?,
        timezone = ?, updated_at = ? WHERE id = ?
    `).run(name, address, city, postalCode, phone, timezone, at, pharmacyId);
    return Number(changed.changes) === 1;
  }

  listPharmacies() {
    return this.db.prepare('SELECT * FROM relay_pharmacies ORDER BY name').all().map((row) => this.#pharmacyView(row));
  }

  #pharmacyView(row) {
    const key = this.db.prepare(`
      SELECT k.key_id, k.public_jwk, k.published_at, c.id AS connector_id
      FROM relay_connector_keys k
      JOIN relay_connectors c ON c.id = k.connector_id
      WHERE c.pharmacy_id = ? AND c.revoked_at IS NULL AND k.retired_at IS NULL
      ORDER BY k.published_at DESC LIMIT 1
    `).get(row.id);
    return {
      id: row.id, name: row.name, address: row.address, city: row.city,
      postalCode: row.postal_code, phone: row.phone, timezone: row.timezone,
      active: row.active === 1, verifiedAt: row.verified_at, updatedAt: row.updated_at,
      key: key ? { keyId: key.key_id, jwk: JSON.parse(key.public_jwk), publishedAt: key.published_at } : null,
    };
  }

  // ---- enrollment ----
  createEnrollment({ id, pharmacyId, tokenHash, expiresAt, createdBy = '', at = iso() }) {
    this.db.prepare(`
      INSERT INTO relay_enrollments (id, pharmacy_id, token_hash, created_by, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, pharmacyId, tokenHash, createdBy, at, expiresAt);
  }

  // Single use: the update is the claim, so two concurrent enrollments with one token cannot both win.
  consumeEnrollment(tokenHash, at = iso()) {
    const row = this.db.prepare('SELECT * FROM relay_enrollments WHERE token_hash = ?').get(tokenHash);
    if (!row || row.used_at || row.revoked_at || Date.parse(row.expires_at) <= Date.parse(at)) return null;
    const changed = this.db.prepare('UPDATE relay_enrollments SET used_at = ? WHERE id = ? AND used_at IS NULL')
      .run(at, row.id);
    return Number(changed.changes) === 1 ? row : null;
  }

  insertConnector({ id, pharmacyId, secretHash, at = iso() }) {
    this.db.prepare(`
      INSERT INTO relay_connectors (id, pharmacy_id, secret_hash, created_at) VALUES (?, ?, ?, ?)
    `).run(id, pharmacyId, secretHash, at);
  }

  getConnector(id) {
    return this.db.prepare('SELECT * FROM relay_connectors WHERE id = ?').get(String(id)) ?? null;
  }

  getConnectorBySecretHash(hash) {
    return this.db.prepare('SELECT * FROM relay_connectors WHERE secret_hash = ?').get(String(hash)) ?? null;
  }

  touchConnector(id, at = iso()) {
    this.db.prepare('UPDATE relay_connectors SET last_seen_at = ? WHERE id = ?').run(at, id);
  }

  revokeConnector(id, at = iso()) {
    const changed = this.db.prepare('UPDATE relay_connectors SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(at, id);
    if (Number(changed.changes) === 1) {
      this.db.prepare('UPDATE relay_connector_keys SET retired_at = ? WHERE connector_id = ? AND retired_at IS NULL')
        .run(at, id);
    }
    return Number(changed.changes) === 1;
  }

  // A published key is retired, never rewritten: the directory exposes exactly one live key per
  // pharmacy, so a browser sees a key change as a change instead of a silent replacement.
  publishKey({ connectorId, keyId, publicJwk, at = iso() }) {
    return this.tx(() => {
      this.db.prepare('UPDATE relay_connector_keys SET retired_at = ? WHERE connector_id = ? AND retired_at IS NULL')
        .run(at, connectorId);
      this.db.prepare(`
        INSERT INTO relay_connector_keys (connector_id, key_id, public_jwk, published_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(connector_id, key_id) DO UPDATE SET public_jwk = excluded.public_jwk,
          published_at = excluded.published_at, retired_at = NULL
      `).run(connectorId, keyId, JSON.stringify(publicJwk), at);
      return { keyId, publicJwk, publishedAt: at };
    });
  }

  // ---- envelopes ----
  countInflight(pharmacyId, at = iso()) {
    const row = this.db.prepare(`
      SELECT COUNT(*) AS count FROM relay_requests
      WHERE pharmacy_id = ? AND consumed_at IS NULL AND state != 'done' AND expires_at > ?
    `).get(pharmacyId, at);
    return Number(row.count);
  }

  countInflightLarge(pharmacyId, at = iso()) {
    const row = this.db.prepare(`
      SELECT COUNT(*) AS count FROM relay_requests
      WHERE pharmacy_id = ? AND consumed_at IS NULL AND state != 'done' AND expires_at > ?
        AND (header_json LIKE '%"operation":"staff.backup.export"%'
          OR header_json LIKE '%"operation":"staff.backup.restore"%')
    `).get(pharmacyId, at);
    return Number(row.count);
  }

  insertRequest({ requestId, pharmacyId, header, envelope, pollHash, expiresAt, at = iso() }) {
    this.db.prepare(`
      INSERT INTO relay_requests (request_id, pharmacy_id, header_json, envelope_json, poll_hash, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(requestId, pharmacyId, JSON.stringify(header), JSON.stringify(envelope), pollHash, at, expiresAt);
  }

  getRequest(requestId) {
    return this.db.prepare('SELECT * FROM relay_requests WHERE request_id = ?').get(String(requestId)) ?? null;
  }

  pendingForPharmacy(pharmacyId, at = iso(), limit = 16) {
    this.db.prepare(`
      UPDATE relay_requests SET state = 'delivered'
      WHERE pharmacy_id = ? AND state = 'pending' AND expires_at > ?
    `).run(pharmacyId, at);
    return this.db.prepare(`
      SELECT * FROM relay_requests
      WHERE pharmacy_id = ? AND state IN ('pending', 'delivered') AND expires_at > ?
      ORDER BY created_at LIMIT ?
    `).all(pharmacyId, at, limit);
  }

  markRequest(requestId, state, errorCode = null, at = iso()) {
    this.db.prepare('UPDATE relay_requests SET state = ?, error_code = ? WHERE request_id = ?')
      .run(state, errorCode, requestId);
    void at;
  }

  storeResponse({ requestId, pharmacyId, header, envelope, at = iso() }) {
    const changed = this.db.prepare(`
      UPDATE relay_requests SET state = 'ready', response_header_json = ?, response_envelope_json = ?, responded_at = ?
      WHERE request_id = ? AND pharmacy_id = ? AND state IN ('pending', 'delivered') AND expires_at > ?
    `).run(JSON.stringify(header), JSON.stringify(envelope), at, requestId, pharmacyId, at);
    return Number(changed.changes) === 1;
  }

  // One-time delivery: the poll capability is consumed by the same statement that returns the
  // response, so a replayed poll token or a shared request id cannot fetch it twice.
  consumeResponse({ requestId, pollHash, at = iso() }) {
    const row = this.db.prepare('SELECT * FROM relay_requests WHERE request_id = ?').get(String(requestId));
    if (!row || row.poll_hash !== pollHash || row.consumed_at) return { state: 'unavailable' };
    if (Date.parse(row.expires_at) <= Date.parse(at)) return { state: 'expired' };
    if (row.state !== 'ready' || !row.response_envelope_json) return { state: 'pending' };
    const changed = this.db.prepare(`
      UPDATE relay_requests SET state = 'done', consumed_at = ?, response_envelope_json = NULL, header_json = '', envelope_json = ''
      WHERE request_id = ? AND consumed_at IS NULL
    `).run(at, requestId);
    if (Number(changed.changes) !== 1) return { state: 'unavailable' };
    return {
      state: 'ready',
      header: JSON.parse(row.response_header_json),
      envelope: JSON.parse(row.response_envelope_json),
    };
  }

  purgeExpired(at = iso()) {
    return Number(this.db.prepare('DELETE FROM relay_requests WHERE expires_at <= ?').run(at).changes);
  }

  addEvent({ id, kind, pharmacyId = '', meta = {}, at = iso() }) {
    this.db.prepare('INSERT INTO relay_events (id, at, kind, pharmacy_id, meta_json) VALUES (?, ?, ?, ?, ?)')
      .run(id, at, kind, pharmacyId, JSON.stringify(meta));
  }

  listEvents(pharmacyId, limit = 50) {
    return this.db.prepare('SELECT * FROM relay_events WHERE pharmacy_id = ? ORDER BY at DESC LIMIT ?')
      .all(pharmacyId, limit);
  }
}
