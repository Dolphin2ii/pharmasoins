// Relay persistence. It stores exactly four kinds of data: the public pharmacy directory, connector
// enrollment/credential metadata (hashes, never secrets), published connector public keys, and opaque
// expiring envelopes. There is no clinical table, no patient field, no plaintext payload and no
// arbitrary query surface. Envelopes are ciphertext produced by the browser; the relay cannot read
// them. Anything not collected before its expiry is deleted.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { normalizePhone as normalizePhoneNumber } from '../clinical/shared/phone.mjs';
import { keyIdFor } from '../clinical/shared/envelope.mjs';
import { CONNECTOR_INTENTS, activationBlockers, approvalBlockers, keyApprovalBlockers } from './registration.mjs';

export const RELAY_SCHEMA_VERSION = 3;

// The pharmacy-local staff application origin published for discovery/redirect only. The relay never
// proxies, terminates TLS for, or receives credentials from that origin; it is an https host with no
// path, query, fragment or embedded credentials. Loopback http exists for isolated synthetic tests.
const STAFF_ORIGIN = /^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{2,5})?$/i;
const LOOPBACK_ORIGIN = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::[0-9]{2,5})?$/i;
export function validateStaffOrigin(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') throw new Error('staff-origin-invalid');
  const origin = value.replace(/\/+$/, '');
  if (!STAFF_ORIGIN.test(origin) && !LOOPBACK_ORIGIN.test(origin)) throw new Error('staff-origin-invalid');
  return origin;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS relay_pharmacies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  postal_code TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Toronto',
  staff_origin TEXT NOT NULL DEFAULT '',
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
  approved_at TEXT,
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

-- Pharmacy registration is a claim plus operator evidence and a decision, never an automatic
-- verification. Only public establishment/contact facts and reviewer identity are stored.
CREATE TABLE IF NOT EXISTS relay_registrations (
  reference TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  phone TEXT NOT NULL,
  facility_id TEXT NOT NULL DEFAULT '',
  pharmacy_id TEXT NOT NULL DEFAULT '',
  claim_json TEXT NOT NULL,
  evidence_json TEXT,
  decision_json TEXT,
  mismatches_json TEXT NOT NULL DEFAULT '[]',
  submitted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  terms_version TEXT NOT NULL DEFAULT '',
  terms_hash TEXT NOT NULL DEFAULT '',
  terms_status TEXT NOT NULL DEFAULT 'missing'
);
-- Immutable evidence of the exact terms version/hash an authorized representative accepted. Rows are
-- never rewritten or backfilled; absence means no acceptance was recorded.
CREATE TABLE IF NOT EXISTS relay_terms_acceptances (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL,
  pharmacy_id TEXT NOT NULL DEFAULT '',
  terms_version TEXT NOT NULL,
  terms_hash TEXT NOT NULL,
  terms_status TEXT NOT NULL,
  representative TEXT NOT NULL,
  declared_authority TEXT NOT NULL,
  fallback_acknowledged INTEGER NOT NULL DEFAULT 0,
  accepted_at TEXT NOT NULL,
  request_meta_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS relay_terms_acceptances_reference ON relay_terms_acceptances(reference);
CREATE INDEX IF NOT EXISTS relay_terms_acceptances_pharmacy ON relay_terms_acceptances(pharmacy_id);
CREATE INDEX IF NOT EXISTS relay_registrations_phone ON relay_registrations(phone);
CREATE INDEX IF NOT EXISTS relay_registrations_facility ON relay_registrations(facility_id);
-- At most one *open* claim per official phone and per reviewed facility: a duplicate pending request is
-- refused at write time. Approved reviews stay as history so a replacement/recovery can be reviewed and
-- approved separately instead of reusing an old decision.
CREATE UNIQUE INDEX IF NOT EXISTS relay_registrations_pending_phone
  ON relay_registrations(phone) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS relay_registrations_facility_pending
  ON relay_registrations(facility_id) WHERE facility_id != '' AND status = 'pending';

-- Optional voice phone control. A 6-digit code is stored only as a salted hash with a short expiry and
-- an attempt counter; no plaintext code and no call content are retained.
CREATE TABLE IF NOT EXISTS relay_voice_challenges (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX IF NOT EXISTS relay_voice_challenges_phone ON relay_voice_challenges(phone, created_at);
CREATE INDEX IF NOT EXISTS relay_voice_challenges_created ON relay_voice_challenges(created_at);
`;

function iso(value = new Date()) {
  return value.toISOString();
}

const normalizeName = (value) => String(value ?? '').toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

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
    // Older relays refused a second claim for an approved phone forever, which made a reviewed
    // replacement/recovery impossible. Only pending claims are unique now; approved rows stay as history.
    this.db.exec('DROP INDEX IF EXISTS relay_registrations_open_phone');
    this.db.exec('DROP INDEX IF EXISTS relay_registrations_facility_unique');
    // Existing relays predate the key-approval column. Operator-enrolled keys were approved at
    // publication time; keep them working and require the new approval for any replacement.
    const keyColumns = this.db.prepare('PRAGMA table_info(relay_connector_keys)').all();
    if (!keyColumns.some((column) => column.name === 'approved_at')) {
      this.db.exec('ALTER TABLE relay_connector_keys ADD COLUMN approved_at TEXT');
      this.db.exec('UPDATE relay_connector_keys SET approved_at = published_at WHERE approved_at IS NULL');
    }
    const pharmacyColumns = this.db.prepare('PRAGMA table_info(relay_pharmacies)').all();
    if (!pharmacyColumns.some((column) => column.name === 'staff_origin')) {
      this.db.exec("ALTER TABLE relay_pharmacies ADD COLUMN staff_origin TEXT NOT NULL DEFAULT ''");
    }
    // Directory publication is an effective state, not a skipped upload: withdrawing sets 0 and the
    // pharmacy stops being listed while its connector, accepted cases and tracking links keep working.
    if (!pharmacyColumns.some((column) => column.name === 'published')) {
      this.db.exec('ALTER TABLE relay_pharmacies ADD COLUMN published INTEGER NOT NULL DEFAULT 1');
    }
    this.depth = 0;
    const version = Number(this.db.prepare('PRAGMA user_version').get().user_version);
    if (version < RELAY_SCHEMA_VERSION) this.db.exec(`PRAGMA user_version = ${RELAY_SCHEMA_VERSION}`);
    // Additive phone-control/geolocation columns. Older rows read as unverified/no-location.
    const registrationColumns = this.db.prepare('PRAGMA table_info(relay_registrations)').all();
    const addRegistrationColumn = (column, definition) => {
      if (!registrationColumns.some((entry) => entry.name === column)) {
        this.db.exec(`ALTER TABLE relay_registrations ADD COLUMN ${column} ${definition}`);
      }
    };
    addRegistrationColumn('phone_control', "TEXT NOT NULL DEFAULT 'unverified'");
    addRegistrationColumn('phone_verified_at', 'TEXT');
    addRegistrationColumn('geo_json', 'TEXT');
    // Terms evidence is additive: an older relay reports `missing` until a new request accepts.
    addRegistrationColumn('terms_version', "TEXT NOT NULL DEFAULT ''");
    addRegistrationColumn('terms_hash', "TEXT NOT NULL DEFAULT ''");
    addRegistrationColumn('terms_status', "TEXT NOT NULL DEFAULT 'missing'");
    // In-process wakeup for the relay's long polls. A write from another process (the operator CLI)
    // cannot reach this registry, so every wait stays bounded and re-reads authority itself.
    this.listeners = new Set();
  }

  // `kind` is 'inbox' (a pharmacy's queue changed) or 'response' (a request's state changed).
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify(kind, id) {
    for (const listener of this.listeners) {
      try { listener(kind, String(id)); } catch { /* a listener never breaks a committed write */ }
    }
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
      const pharmacyColumns = this.db.prepare('PRAGMA table_info(relay_pharmacies)').all();
    if (!pharmacyColumns.some((column) => column.name === 'staff_origin')) {
      this.db.exec("ALTER TABLE relay_pharmacies ADD COLUMN staff_origin TEXT NOT NULL DEFAULT ''");
    }
    this.depth = 0;
    }
  }

  close() {
    try { this.db.close(); } catch { /* already closed */ }
  }

  // ---- directory ----
  // Record maintenance only. Directory activation is not authorized here: operator `verify` must go
  // through `activateVerified`, which re-reads every authority input and writes the flags atomically.
  upsertPharmacy({
    id, name, address = '', city = '', postalCode = '', phone, timezone = 'America/Toronto',
    active = false, verifiedAt = null, at = iso(),
  }) {
    // The protected-identity read, comparison and write are one synchronous write transaction: an
    // activation committed by another connection while this call waits cannot be missed by a stale
    // pre-check and then overwritten with an unreviewed identity.
    return this.tx(() => {
      // Once verified, the reviewed establishment identity is immutable here too. An operator must run a
      // fresh registration review and re-approval instead of silently rewriting the public record.
      const existing = this.db.prepare('SELECT * FROM relay_pharmacies WHERE id = ?').get(String(id));
      if (existing?.verified_at
        && (normalizeName(existing.name) !== normalizeName(name)
          || normalizeName(existing.address) !== normalizeName(address)
          || normalizeName(existing.city) !== normalizeName(city)
          || normalizeName(existing.postal_code) !== normalizeName(postalCode)
          || normalizePhoneNumber(existing.phone) !== normalizePhoneNumber(phone))) {
        throw new Error('pharmacy-identity-review-required');
      }
      this.db.prepare(`
        INSERT INTO relay_pharmacies (id, name, address, city, postal_code, phone, timezone, active, verified_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name, address = excluded.address, city = excluded.city,
          postal_code = excluded.postal_code, phone = excluded.phone, timezone = excluded.timezone,
          active = excluded.active, verified_at = excluded.verified_at, updated_at = excluded.updated_at
      `).run(id, name, address, city, postalCode, phone, timezone, active ? 1 : 0, verifiedAt, at, at);
      return this.getPharmacy(id);
    });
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
  // those remain operator decisions, so a self-entered profile is not a verified pharmacy. For a
  // verified pharmacy, name/address/city/postal/phone are the independently reviewed identity: a
  // credential holder is not a verifier, so the change is refused atomically before any write.
  updatePublicProfile({ pharmacyId, name, address, city, postalCode, phone, timezone, at = iso() }) {
    // The verified-identity read, protected-field comparison and update are one synchronous write
    // transaction. A concurrent activation is either fully committed before this transaction starts
    // (then the protected change is refused) or waits behind it; a pre-transaction snapshot is never
    // used for the authorization decision.
    return this.tx(() => {
      const current = this.getPharmacy(pharmacyId);
      if (!current) return { ok: false, code: 'pharmacy-unavailable' };
      if (current.verifiedAt) {
        const changed = normalizeName(current.name) !== normalizeName(name)
          || normalizeName(current.address) !== normalizeName(address)
          || normalizeName(current.city) !== normalizeName(city)
          || normalizeName(current.postalCode) !== normalizeName(postalCode)
          || normalizePhoneNumber(current.phone) !== normalizePhoneNumber(phone);
        if (changed) return { ok: false, code: 'profile-identity-review-required' };
      }
      const result = this.db.prepare(`
        UPDATE relay_pharmacies SET name = ?, address = ?, city = ?, postal_code = ?, phone = ?,
          timezone = ?, updated_at = ? WHERE id = ?
      `).run(name, address, city, postalCode, phone, timezone, at, pharmacyId);
      return Number(result.changes) === 1 ? { ok: true } : { ok: false, code: 'pharmacy-unavailable' };
    });
  }

  // Effective directory publication. It never touches `active`/`verified_at` (those stay operator
  // decisions) and it never revokes the connector: accepted intake and tracking keep working.
  setPublished({ pharmacyId, published, at = iso() }) {
    const result = this.db.prepare('UPDATE relay_pharmacies SET published = ?, updated_at = ? WHERE id = ?')
      .run(published ? 1 : 0, at, String(pharmacyId));
    return Number(result.changes) === 1 ? { ok: true, published: Boolean(published) } : { ok: false, code: 'pharmacy-unavailable' };
  }

  // An operator sets the exact pharmacy-local HTTPS origin; it grants nothing at the relay and is
  // published only for discovery/redirect. A wrong or duplicated assignment is refused, never
  // silently replacing another pharmacy's route.
  setStaffOrigin({ pharmacyId, origin, at = iso() }) {
    const normalized = validateStaffOrigin(origin);
    return this.tx(() => {
      const pharmacy = this.getPharmacy(pharmacyId);
      if (!pharmacy) return { ok: false, code: 'pharmacy-unavailable' };
      if (normalized) {
        // One assigned hostname per pharmacy, independent of port: a second pharmacy cannot claim the
        // same route by changing only the port.
        const hostname = new URL(normalized).hostname;
        const clash = this.db.prepare("SELECT id, staff_origin FROM relay_pharmacies WHERE staff_origin != '' AND id != ?")
          .all(pharmacyId)
          .find((row) => {
            try { return new URL(row.staff_origin).hostname === hostname; } catch { return false; }
          });
        if (clash) return { ok: false, code: 'staff-origin-assigned' };
      }
      this.db.prepare('UPDATE relay_pharmacies SET staff_origin = ?, updated_at = ? WHERE id = ?')
        .run(normalized, at, pharmacyId);
      return { ok: true, pharmacy: this.getPharmacy(pharmacyId) };
    });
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
        AND k.approved_at IS NOT NULL
      ORDER BY k.approved_at DESC LIMIT 1
    `).get(row.id);
    return {
      id: row.id, name: row.name, address: row.address, city: row.city,
      postalCode: row.postal_code, phone: row.phone, timezone: row.timezone,
      staffOrigin: row.staff_origin || '',
      published: row.published !== 0,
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
    // A revoked credential has no activity to record; refusing the touch also means a stale
    // authentication snapshot cannot keep writing a revoked connector's row.
    this.db.prepare('UPDATE relay_connectors SET last_seen_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(at, id);
  }

  revokeConnector(id, at = iso()) {
    // Read only to know which waiting polls to wake; no authority is derived from it.
    const target = this.getConnector(id);
    // Credential revocation and key retirement are one transaction so a concurrent publication or
    // approval cannot observe a half-revoked connector.
    const changed = this.tx(() => {
      const changed = this.db.prepare('UPDATE relay_connectors SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
        .run(at, id);
      if (Number(changed.changes) === 1) {
        this.db.prepare('UPDATE relay_connector_keys SET retired_at = ? WHERE connector_id = ? AND retired_at IS NULL')
          .run(at, id);
      }
      return Number(changed.changes) === 1;
    });
    if (changed && target) this.notify('inbox', target.pharmacy_id);
    return changed;
  }

  // A published key is retired, never rewritten: the directory exposes exactly one live key per
  // pharmacy, so a browser sees a key change as a change instead of a silent replacement.
  publishKey({ connectorId, keyId, publicJwk, at = iso() }) {
    return this.tx(() => {
      // Current connector authority is re-read inside this write transaction. The HTTP fingerprint
      // preflight may have authenticated before a concurrent revocation; a revoked connector can never
      // publish or resurrect a retired key. Initial pending publication remains allowed because this
      // does not require an approved key, only a live connector.
      const connector = this.getConnector(connectorId);
      if (!connector || connector.revoked_at) return null;
      if (!this.getPharmacy(connector.pharmacy_id)) return null;
      // The same fingerprint cannot belong to two live connectors: a copied/replayed connector identity
      // is a duplicate facility claim, not a legitimate rotation.
      const duplicate = this.db.prepare(`
        SELECT connector_id FROM relay_connector_keys
        WHERE key_id = ? AND connector_id != ? AND retired_at IS NULL
      `).get(keyId, connectorId);
      if (duplicate) throw new Error('duplicate-connector-key');
      const existing = this.db.prepare(`
        SELECT approved_at, retired_at FROM relay_connector_keys WHERE connector_id = ? AND key_id = ?
      `).get(connectorId, keyId);
      // Same-key heartbeat/publication is idempotent and keeps its approval. A previously retired key
      // re-published after a rotation is a replacement again and needs a new approval.
      const approvedAt = existing && existing.retired_at === null ? existing.approved_at : null;
      this.db.prepare(`
        INSERT INTO relay_connector_keys (connector_id, key_id, public_jwk, published_at, approved_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(connector_id, key_id) DO UPDATE SET public_jwk = excluded.public_jwk,
          published_at = excluded.published_at, approved_at = excluded.approved_at, retired_at = NULL
      `).run(connectorId, keyId, JSON.stringify(publicJwk), at, approvedAt);
      const row = this.db.prepare(`
        SELECT approved_at FROM relay_connector_keys WHERE connector_id = ? AND key_id = ?
      `).get(connectorId, keyId);
      return { keyId, publicJwk, publishedAt: at, approved: Boolean(row?.approved_at) };
    });
  }

  // The one live approved key the public directory exposes for a pharmacy, with the connector that
  // owns it. This is the authoritative current binding, not a display value: activation and delivery
  // checks compare against it.
  currentKeyBinding(pharmacyId) {
    const row = this.db.prepare(`
      SELECT k.connector_id, k.key_id, k.public_jwk
      FROM relay_connector_keys k
      JOIN relay_connectors c ON c.id = k.connector_id
      WHERE c.pharmacy_id = ? AND c.revoked_at IS NULL AND k.retired_at IS NULL
        AND k.approved_at IS NOT NULL
      ORDER BY k.approved_at DESC LIMIT 1
    `).get(String(pharmacyId));
    return row ? {
      connectorId: row.connector_id, keyId: row.key_id, publicJwk: JSON.parse(row.public_jwk),
    } : null;
  }

  // A connector may poll only while its credential is live. A replacement revokes the superseded
  // connector atomically in `approveKey`, so this re-read is what stops an already-waiting poll.
  connectorActive(connectorId) {
    return this.db.prepare('SELECT id, pharmacy_id FROM relay_connectors WHERE id = ? AND revoked_at IS NULL')
      .get(String(connectorId)) ?? null;
  }

  // Activation preflight (asynchronous because the JWK fingerprint needs WebCrypto). The result is NOT
  // write authority: every authority input is re-read inside the synchronous `activateVerified` gate.
  async activationBinding({ pharmacyId, reference }) {
    const registration = reference ? this.getRegistration(reference) : null;
    const pharmacy = this.getPharmacy(pharmacyId);
    if (!registration || !pharmacy) {
      return { ok: false, blockers: ['registration-approval-required'], binding: null };
    }
    const blockers = [...activationBlockers(registration, pharmacy)];
    const decision = registration.decision ?? {};
    if (!decision.consumedAt || !decision.consumedConnectorId || !decision.consumedKeyId) {
      blockers.push('registration-key-approval-required');
    }
    if (!CONNECTOR_INTENTS.includes(decision.connectorIntent)) blockers.push('connector-intent-invalid');
    const live = this.currentKeyBinding(pharmacyId);
    if (!live) blockers.push('connector-key-required');
    if (live && decision.consumedKeyId !== live.keyId) blockers.push('connector-key-approval-mismatch');
    if (live && decision.consumedConnectorId !== live.connectorId) blockers.push('connector-approval-mismatch');
    let derived = null;
    if (live) {
      try { derived = await keyIdFor(live.publicJwk); } catch { derived = null; }
      if (derived !== live.keyId) blockers.push('connector-key-fingerprint-mismatch');
    }
    return {
      ok: blockers.length === 0, blockers,
      binding: blockers.length === 0 ? { ...live, fingerprint: derived } : null,
    };
  }

  // Activation write authority. This is one synchronous BEGIN IMMEDIATE transaction: all reviewed
  // approval, identity, connector, live-key and key-material checks are repeated here and the
  // `active`/`verified_at` update happens inside the same transaction. The asynchronous fingerprint
  // evidence is bound to the exact live JWK re-read here (same connector id, key id, JWK object and
  // derived id), so a replacement, revocation or approval/identity change that landed while the
  // preflight was waiting cannot authorize a stale activation. Idempotent for the same exact binding.
  activateVerified({ pharmacyId, reference, expected, at = iso() }) {
    return this.tx(() => {
      const registration = reference ? this.getRegistration(reference) : null;
      const pharmacy = this.getPharmacy(pharmacyId);
      if (!registration || !pharmacy) {
        return { ok: false, blockers: ['registration-approval-required'], pharmacy: null };
      }
      const blockers = [...activationBlockers(registration, pharmacy)];
      const decision = registration.decision ?? {};
      if (!decision.consumedAt || !decision.consumedConnectorId || !decision.consumedKeyId) {
        blockers.push('registration-key-approval-required');
      }
      if (!CONNECTOR_INTENTS.includes(decision.connectorIntent)) blockers.push('connector-intent-invalid');
      const live = this.currentKeyBinding(pharmacyId);
      if (!live) blockers.push('connector-key-required');
      if (live) {
        if (decision.consumedKeyId !== live.keyId) blockers.push('connector-key-approval-mismatch');
        if (decision.consumedConnectorId !== live.connectorId) blockers.push('connector-approval-mismatch');
        const evidenceMatches = expected
          && expected.connectorId === live.connectorId
          && expected.keyId === live.keyId
          && expected.fingerprint === live.keyId
          && JSON.stringify(expected.publicJwk) === JSON.stringify(live.publicJwk);
        if (!evidenceMatches) blockers.push('connector-key-fingerprint-mismatch');
      }
      if (blockers.length) return { ok: false, blockers, pharmacy: null };
      this.db.prepare(`
        UPDATE relay_pharmacies SET active = 1, verified_at = ?, updated_at = ? WHERE id = ?
      `).run(at, at, pharmacy.id);
      return { ok: true, blockers: [], pharmacy: this.getPharmacy(pharmacy.id) };
    });
  }

  // A pending key published by this connector, for the operator's independent key review. Only the
  // public JWK and fingerprint leave the database; no secret is involved.
  getPendingKey(connectorId, keyId) {
    const row = this.db.prepare(`
      SELECT connector_id, key_id, public_jwk, published_at FROM relay_connector_keys
      WHERE connector_id = ? AND key_id = ? AND approved_at IS NULL AND retired_at IS NULL
    `).get(String(connectorId), String(keyId));
    return row ? {
      connectorId: row.connector_id, keyId: row.key_id,
      publicJwk: JSON.parse(row.public_jwk), publishedAt: row.published_at,
    } : null;
  }

  // Operator approval of one exact connector key. It retires the connector's previous approved keys only
  // after the new one is approved, so a pending replacement never removes the working directory key. The
  // approval must come from an independently reviewed registration for this pharmacy that recorded this
  // exact connector and key id, with a matching connector intent, and it is consumed here: one approval
  // can authorize exactly one key, never a later unrelated connector, replacement or recovery. When a
  // replacement adopts authority, superseded connectors lose their transport credential atomically so an
  // old credential cannot poll or answer traffic addressed to the new key.
  approveKey({ connectorId, keyId, reference, approvedBy = '', at = iso() }) {
    // Read only to know which waiting polls to wake; no authority is derived from it.
    const target = this.getConnector(connectorId);
    const result = this.tx(() => {
      // Connector authority is checked before the key/approval work: a revoked connector can never be
      // approved, resurrected or consume a reviewed decision, even if a pending key row still exists.
      const connector = this.getConnector(connectorId);
      if (!connector || connector.revoked_at) return null;
      const key = this.db.prepare(`
        SELECT * FROM relay_connector_keys WHERE connector_id = ? AND key_id = ? AND retired_at IS NULL
      `).get(connectorId, keyId);
      if (!key) return null;
      const pharmacy = this.getPharmacy(connector.pharmacy_id);
      if (!pharmacy) return null;
      const registration = reference ? this.getRegistration(reference) : null;
      const blocker = keyApprovalBlockers({
        registration, pharmacy, connector, keyId,
        approvedKeyExists: this.#hasEverApprovedKey(pharmacy.id),
      })[0];
      if (blocker) throw new Error(blocker);
      this.db.prepare(`
        UPDATE relay_connector_keys SET approved_at = ? WHERE connector_id = ? AND key_id = ?
      `).run(at, connectorId, keyId);
      this.db.prepare(`
        UPDATE relay_connector_keys SET retired_at = ?
        WHERE retired_at IS NULL AND approved_at IS NOT NULL
          AND NOT (connector_id = ? AND key_id = ?)
          AND connector_id IN (SELECT id FROM relay_connectors WHERE pharmacy_id = ?)
      `).run(at, connectorId, keyId, pharmacy.id);
      // One approved connector per pharmacy: a different connector that previously held authority is
      // revoked now (credential + keys), so it can no longer poll, answer or publish for this pharmacy.
      this.db.prepare(`
        UPDATE relay_connectors SET revoked_at = ?
        WHERE pharmacy_id = ? AND id != ? AND revoked_at IS NULL
      `).run(at, pharmacy.id, connectorId);
      this.db.prepare(`
        UPDATE relay_registrations SET decision_json = ?, updated_at = ? WHERE reference = ?
      `).run(JSON.stringify({
        ...(registration.decision ?? {}), consumedAt: at, consumedConnectorId: connectorId, consumedKeyId: keyId,
      }), at, registration.reference);
      return { keyId, approvedAt: at, reference: registration.reference };
    });
    if (target) this.notify('inbox', target.pharmacy_id);
    return result;
  }

  // Historical authority, independent of current visibility: a revoked/retired/migrated key still proves
  // that the pharmacy already consumed its first key, so `initial` can never be reused after a revocation
  // and a later key must be an explicit recovery/replacement.
  #hasEverApprovedKey(pharmacyId) {
    const row = this.db.prepare(`
      SELECT 1 AS present FROM relay_connector_keys k
      JOIN relay_connectors c ON c.id = k.connector_id
      WHERE c.pharmacy_id = ? AND k.approved_at IS NOT NULL
      LIMIT 1
    `).get(String(pharmacyId));
    return Boolean(row);
  }

  // ---- envelopes ----
  countInflight(pharmacyId, at = iso()) {
    const row = this.db.prepare(`
      SELECT COUNT(*) AS count FROM relay_requests
      WHERE pharmacy_id = ? AND consumed_at IS NULL AND state != 'done' AND expires_at > ?
    `).get(pharmacyId, at);
    return Number(row.count);
  }

  insertRequest({ requestId, pharmacyId, header, envelope, pollHash, expiresAt, at = iso() }) {
    this.db.prepare(`
      INSERT INTO relay_requests (request_id, pharmacy_id, header_json, envelope_json, poll_hash, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(requestId, pharmacyId, JSON.stringify(header), JSON.stringify(envelope), pollHash, at, expiresAt);
    this.notify('inbox', pharmacyId);
  }

  getRequest(requestId) {
    return this.db.prepare('SELECT * FROM relay_requests WHERE request_id = ?').get(String(requestId)) ?? null;
  }

  // Delivery is bound to the key the request was sealed to. A poll may only collect envelopes addressed
  // to the connector's current live approved key, so ciphertext created for a replacement key is never
  // handed to a superseded transport even if it is somehow still authenticated.
  pendingForPharmacy(pharmacyId, at = iso(), limit = 16, keyId = null) {
    const byKey = keyId ? " AND json_extract(header_json, '$.keyId') = ?" : '';
    const keyParams = keyId ? [String(keyId)] : [];
    this.db.prepare(`
      UPDATE relay_requests SET state = 'delivered'
      WHERE pharmacy_id = ? AND state = 'pending' AND expires_at > ?${byKey}
    `).run(pharmacyId, at, ...keyParams);
    return this.db.prepare(`
      SELECT * FROM relay_requests
      WHERE pharmacy_id = ? AND state IN ('pending', 'delivered') AND expires_at > ?${byKey}
      ORDER BY created_at LIMIT ?
    `).all(pharmacyId, at, ...keyParams, limit);
  }

  markRequest(requestId, state, errorCode = null, at = iso()) {
    this.db.prepare('UPDATE relay_requests SET state = ?, error_code = ? WHERE request_id = ?')
      .run(state, errorCode, requestId);
    void at;
  }

  // Response acceptance is the authoritative write. The HTTP credential check and its `touchConnector`
  // are an advisory snapshot: another connection may revoke or replace this connector while the request
  // waits for the write lock, and a synchronous helper is not by itself race-free. So the current
  // credential, connector, request binding and expiry are re-read after BEGIN IMMEDIATE, and a refused
  // response writes nothing: no ready state, payload or timestamp.
  // `clock` is the authoritative time source for this sensitive write. It is sampled after the write
  // lock is held, so a response that waited behind another connection's transaction is judged against
  // the real commit time instead of a stale pre-lock instant. `at` remains for explicit test fixtures.
  storeResponse({ requestId, connectorId, credentialHash, header, envelope, at = null, clock = null }) {
    const result = this.tx(() => {
      const takenAt = clock ? iso(clock()) : (at ?? iso());
      const connector = this.getConnector(connectorId);
      if (!connector || connector.revoked_at || connector.secret_hash !== credentialHash) {
        return { ok: false, code: 'connector-unauthenticated' };
      }
      const request = this.getRequest(requestId);
      if (!request || request.pharmacy_id !== connector.pharmacy_id || request.consumed_at
        || (request.state !== 'pending' && request.state !== 'delivered')
        || Date.parse(request.expires_at) <= Date.parse(takenAt)) {
        return { ok: false, code: 'request-unavailable' };
      }
      // The request was sealed to a key this connector published and had approved before delivery.
      // Same-connector rotation retires that key, but the answer to an already-delivered request is
      // still that connector's; another connector owning no such key can never answer it.
      const requestKeyId = JSON.parse(request.header_json || '{}').keyId ?? '';
      const ownsKey = this.db.prepare(`
        SELECT 1 AS present FROM relay_connector_keys
        WHERE connector_id = ? AND key_id = ? AND approved_at IS NOT NULL
      `).get(String(connectorId), String(requestKeyId));
      if (!ownsKey) return { ok: false, code: 'request-unavailable' };
      const changed = this.db.prepare(`
        UPDATE relay_requests SET state = 'ready', response_header_json = ?, response_envelope_json = ?, responded_at = ?
        WHERE request_id = ? AND pharmacy_id = ? AND state IN ('pending', 'delivered') AND expires_at > ?
      `).run(JSON.stringify(header), JSON.stringify(envelope), takenAt, requestId, request.pharmacy_id, takenAt);
      return Number(changed.changes) === 1 ? { ok: true } : { ok: false, code: 'request-unavailable' };
    });
    // A waiting browser poll wakes on any committed outcome; it re-reads the store either way.
    this.notify('response', requestId);
    return result;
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

  // ---- voice phone control ----
  createVoiceChallenge({ id, phone, codeHash, salt, createdAt, expiresAt }) {
    this.db.prepare(`
      INSERT INTO relay_voice_challenges (id, phone, code_hash, salt, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, phone, codeHash, salt, createdAt, expiresAt);
    return this.getVoiceChallenge(id);
  }

  countVoiceChallengesForPhone(phone, sinceIso) {
    return Number(this.db.prepare('SELECT COUNT(*) AS n FROM relay_voice_challenges WHERE phone = ? AND created_at > ?')
      .get(String(phone), String(sinceIso)).n);
  }

  countAllVoiceChallenges(sinceIso) {
    return Number(this.db.prepare('SELECT COUNT(*) AS n FROM relay_voice_challenges WHERE created_at > ?')
      .get(String(sinceIso)).n);
  }

  deleteVoiceChallenge(id) {
    return Number(this.db.prepare('DELETE FROM relay_voice_challenges WHERE id = ?').run(String(id)).changes) === 1;
  }

  reserveVoiceChallenge({
    id, phone, codeHash, salt, createdAt, expiresAt,
    phoneSinceIso, phoneLimit, globalSinceIso, globalLimit,
  }) {
    return this.tx(() => {
      if (phoneLimit > 0 && this.countVoiceChallengesForPhone(phone, phoneSinceIso) >= phoneLimit) {
        return { ok: false, code: 'phone-rate-limited' };
      }
      if (globalLimit > 0 && this.countAllVoiceChallenges(globalSinceIso) >= globalLimit) {
        return { ok: false, code: 'voice-rate-limited' };
      }
      this.db.prepare(`
        INSERT INTO relay_voice_challenges (id, phone, code_hash, salt, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, phone, codeHash, salt, createdAt, expiresAt);
      return { ok: true, challenge: this.getVoiceChallenge(id) };
    });
  }

  getVoiceChallenge(id) {
    return this.db.prepare('SELECT * FROM relay_voice_challenges WHERE id = ?').get(String(id)) ?? null;
  }

  incrementVoiceAttempt(id) {
    return Number(this.db.prepare(`
      UPDATE relay_voice_challenges SET attempts = attempts + 1 WHERE id = ? AND used_at IS NULL
    `).run(String(id)).changes) === 1;
  }

  consumeVoiceChallenge({ id, at = iso() }) {
    return Number(this.db.prepare(`
      UPDATE relay_voice_challenges SET used_at = ? WHERE id = ? AND used_at IS NULL
    `).run(at, id).changes) === 1;
  }

  purgeVoiceChallenges(at = iso()) {
    return Number(this.db.prepare('DELETE FROM relay_voice_challenges WHERE expires_at <= ?').run(at).changes);
  }

  // ---- pharmacy registration ----
  // Owner-authorized display-name correction for the hosted deployment. This is deliberately not the
  // connector profile route: the reviewed identity stays under operator control, the pharmacy stays
  // active/verified, and the change is audited. A later key replacement still needs fresh evidence
  // because the stored review no longer matches the displayed name/address.
  operatorUpdateIdentity({ id, name, address, city, postalCode, phone, at = iso() }) {
    const pharmacy = this.getPharmacy(id);
    if (!pharmacy) throw new Error('pharmacy-not-found');
    this.db.prepare(`UPDATE relay_pharmacies SET name = ?, address = ?, city = ?, postal_code = ?, phone = ?,
      updated_at = ? WHERE id = ?`)
      .run(name, address, city, postalCode, phone, at, id);
    return this.getPharmacy(id);
  }
  createRegistration({
    reference, claim, phoneControl = 'unverified', phoneVerifiedAt = null, geo = null, terms = null, at = iso(),
  }) {
    // The claim, its terms evidence and the immutable acceptance rows commit together: a registration
    // can never exist with a partially recorded acceptance.
    return this.tx(() => {
      this.db.prepare(`
        INSERT INTO relay_registrations
          (reference, status, phone, facility_id, pharmacy_id, claim_json, submitted_at, updated_at,
           phone_control, phone_verified_at, geo_json, terms_version, terms_hash, terms_status)
        VALUES (?, 'pending', ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        reference, claim.phone, claim.facilityId ?? '', JSON.stringify(claim), at, at,
        phoneControl, phoneVerifiedAt, geo ? JSON.stringify(geo) : null,
        terms?.termsVersion ?? '', terms?.termsHash ?? '', terms?.termsStatus ?? 'missing',
      );
      if (terms) this.#insertTermsAcceptance({ reference, terms, at });
      return this.getRegistration(reference);
    });
  }

  // Historical acceptances are never rewritten: a second call for one reference is a no-op.
  #insertTermsAcceptance({ reference, terms, at }) {
    const existing = this.db.prepare('SELECT id FROM relay_terms_acceptances WHERE reference = ?').get(String(reference));
    if (existing) return existing.id;
    const id = `terms_${randomUUID()}`;
    this.db.prepare(`
      INSERT INTO relay_terms_acceptances
        (id, reference, pharmacy_id, terms_version, terms_hash, terms_status, representative,
         declared_authority, fallback_acknowledged, accepted_at, request_meta_json)
      VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, reference, terms.termsVersion, terms.termsHash, terms.termsStatus, terms.representative,
      terms.declaredAuthority, terms.fallbackAcknowledged === true ? 1 : 0, at, '{}',
    );
    return id;
  }

  getTermsAcceptance(reference) {
    const row = this.db.prepare('SELECT * FROM relay_terms_acceptances WHERE reference = ?').get(String(reference));
    if (!row) return null;
    return {
      id: row.id,
      reference: row.reference,
      pharmacyId: row.pharmacy_id || null,
      termsVersion: row.terms_version,
      termsHash: row.terms_hash,
      termsStatus: row.terms_status,
      representative: row.representative,
      declaredAuthority: row.declared_authority,
      fallbackAcknowledged: Number(row.fallback_acknowledged) === 1,
      acceptedAt: row.accepted_at,
    };
  }

  // Only the pharmacy binding is filled in on approval; the accepted version/hash never changes.
  #bindTermsAcceptancePharmacy(reference, pharmacyId) {
    this.db.prepare(`
      UPDATE relay_terms_acceptances SET pharmacy_id = ? WHERE reference = ? AND pharmacy_id = ''
    `).run(String(pharmacyId), String(reference));
  }

  getRegistration(reference) {
    const row = this.db.prepare('SELECT * FROM relay_registrations WHERE reference = ?').get(String(reference));
    return row ? this.#registrationView(row) : null;
  }

  listRegistrations(status = null, limit = 100) {
    const rows = status
      ? this.db.prepare('SELECT * FROM relay_registrations WHERE status = ? ORDER BY submitted_at DESC LIMIT ?').all(status, limit)
      : this.db.prepare('SELECT * FROM relay_registrations ORDER BY submitted_at DESC LIMIT ?').all(limit);
    return rows.map((row) => this.#registrationView(row));
  }

  // Only a still-open claim blocks a new public request. An approved (or denied) request stays as history
  // so a replacement/recovery can be submitted and reviewed separately, and a new claim can never revoke
  // an existing approval just by naming the same phone.
  findPendingRegistrationByPhone(phone) {
    const row = this.db.prepare(`
      SELECT * FROM relay_registrations WHERE phone = ? AND status = 'pending'
      ORDER BY submitted_at DESC LIMIT 1
    `).get(String(phone));
    return row ? this.#registrationView(row) : null;
  }

  // The review write is one transaction with its pending-state read: an approval that commits first wins,
  // and a later review cannot overwrite the evidence of a decided request.
  reviewRegistration({ reference, evidence, mismatches = [], at = iso() }) {
    return this.tx(() => {
      const changed = this.db.prepare(`
        UPDATE relay_registrations SET evidence_json = ?, mismatches_json = ?, facility_id = ?, updated_at = ?
        WHERE reference = ? AND status = 'pending'
      `).run(JSON.stringify(evidence), JSON.stringify(mismatches), evidence.establishment.facilityId, at, reference);
      return Number(changed.changes) === 1 ? this.getRegistration(reference) : null;
    });
  }

  decideRegistration({ reference, status, decision, pharmacyId = '', reason = '', at = iso() }) {
    if (status !== 'approved' && status !== 'denied') throw new Error('registration-decision-invalid');
    return this.tx(() => {
      const row = this.getRegistration(reference);
      if (!row || row.status !== 'pending') return null;
      if (status === 'approved' && !row.evidence) throw new Error('registration-review-required');
      const changed = this.db.prepare(`
        UPDATE relay_registrations SET status = ?, decision_json = ?, pharmacy_id = ?, updated_at = ?
        WHERE reference = ? AND status = 'pending'
      `).run(status, JSON.stringify({ ...decision, reason }), pharmacyId, at, reference);
      if (Number(changed.changes) !== 1) return null;
      if (status === 'approved' && pharmacyId) this.#bindTermsAcceptancePharmacy(reference, pharmacyId);
      return this.getRegistration(reference);
    });
  }

  // Authoritative approval gate. All current inputs are re-loaded and every approval blocker is re-run
  // inside one synchronous write transaction before the decision is written. The CLI's preflight is
  // advisory only; a concurrent re-review (for example owner status becoming not-current), identity
  // change, target mismatch or pending-key change is therefore refused instead of approving stale
  // evidence. The exact pending key material the asynchronous fingerprint was derived from is bound here.
  approveRegistration({ reference, pharmacyId, decision, expectedKey, reason = '', at = iso() }) {
    return this.tx(() => {
      const registration = this.getRegistration(reference);
      const pharmacy = this.getPharmacy(pharmacyId);
      if (!registration) return { ok: false, code: 'registration-not-found' };
      if (registration.status !== 'pending') return { ok: false, code: 'registration-not-pending' };
      if (!registration.evidence) return { ok: false, code: 'registration-review-required' };
      const blockers = [...approvalBlockers(registration, decision, pharmacy)];
      const connector = decision?.connectorId ? this.getConnector(decision.connectorId) : null;
      if (!connector || connector.pharmacy_id !== pharmacyId) blockers.push('connector-pharmacy-mismatch');
      const pendingKey = connector && decision?.keyId
        ? this.getPendingKey(connector.id, decision.keyId) : null;
      if (!pendingKey) blockers.push('connector-key-not-found');
      if (pendingKey) {
        const evidenceMatches = expectedKey
          && expectedKey.connectorId === connector.id
          && expectedKey.keyId === pendingKey.keyId
          && expectedKey.fingerprint === pendingKey.keyId
          && JSON.stringify(expectedKey.publicJwk) === JSON.stringify(pendingKey.publicJwk);
        if (!evidenceMatches) blockers.push('connector-key-mismatch');
      }
      if (blockers.length) return { ok: false, code: blockers[0], blockers };
      const changed = this.db.prepare(`
        UPDATE relay_registrations SET status = 'approved', decision_json = ?, pharmacy_id = ?, updated_at = ?
        WHERE reference = ? AND status = 'pending'
      `).run(JSON.stringify({ ...decision, reason }), pharmacyId, at, reference);
      if (Number(changed.changes) !== 1) return { ok: false, code: 'registration-not-pending' };
      this.#bindTermsAcceptancePharmacy(reference, pharmacyId);
      return { ok: true, registration: this.getRegistration(reference) };
    });
  }

  #registrationView(row) {
    return {
      reference: row.reference,
      status: row.status,
      phone: row.phone,
      facilityId: row.facility_id || null,
      pharmacyId: row.pharmacy_id || null,
      claim: JSON.parse(row.claim_json),
      evidence: row.evidence_json ? JSON.parse(row.evidence_json) : null,
      decision: row.decision_json ? JSON.parse(row.decision_json) : null,
      mismatches: JSON.parse(row.mismatches_json),
      submittedAt: row.submitted_at,
      updatedAt: row.updated_at,
      phoneControl: row.phone_control ?? 'unverified',
      phoneVerifiedAt: row.phone_verified_at ?? null,
      geo: row.geo_json ? JSON.parse(row.geo_json) : null,
      terms: {
        version: row.terms_version || '',
        hash: row.terms_hash || '',
        status: row.terms_status || 'missing',
      },
    };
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
