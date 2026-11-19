-- Cloudflare D1 schema for the PharmaSoins central relay.
-- D1 holds only public directory facts, registration/enrollment/key metadata (hashes and public keys),
-- terms-acceptance evidence and a routing index for the short-lived encrypted envelopes. Ciphertext
-- envelopes live in one Durable Object per pharmacy; no patient field and no private key exists here.
-- Apply with: wrangler d1 migrations apply pharmasoins-relay --local|--remote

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
  published INTEGER NOT NULL DEFAULT 1,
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
-- One live key id may belong to only one connector. A retired row is history, not authority.
CREATE UNIQUE INDEX IF NOT EXISTS relay_connector_keys_live
  ON relay_connector_keys(key_id) WHERE retired_at IS NULL;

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
  phone_control TEXT NOT NULL DEFAULT 'unverified',
  phone_verified_at TEXT,
  geo_json TEXT,
  terms_version TEXT NOT NULL DEFAULT '',
  terms_hash TEXT NOT NULL DEFAULT '',
  terms_status TEXT NOT NULL DEFAULT 'missing'
);
CREATE INDEX IF NOT EXISTS relay_registrations_phone ON relay_registrations(phone);
CREATE INDEX IF NOT EXISTS relay_registrations_facility ON relay_registrations(facility_id);
CREATE UNIQUE INDEX IF NOT EXISTS relay_registrations_pending_phone
  ON relay_registrations(phone) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS relay_registrations_facility_pending
  ON relay_registrations(facility_id) WHERE facility_id != '' AND status = 'pending';

-- Immutable evidence of the exact terms version/hash presented to and accepted by an authorized
-- representative. Never backfilled; absence means no acceptance was recorded.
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

-- Routing only: the Durable Object is authoritative for envelope state and one-time consumption.
-- The poll token hash and ciphertext never live here.
CREATE TABLE IF NOT EXISTS relay_request_index (
  request_id TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS relay_request_index_expiry ON relay_request_index(expires_at);

CREATE TABLE IF NOT EXISTS relay_events (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  pharmacy_id TEXT NOT NULL DEFAULT '',
  meta_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS relay_events_at ON relay_events(at);

-- Fixed-window counters. The client identity comes only from the platform-authenticated
-- CF-Connecting-IP header, never from a caller-supplied forwarding header.
CREATE TABLE IF NOT EXISTS relay_rate_limits (
  bucket TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (bucket, window_start)
);

CREATE TABLE IF NOT EXISTS relay_schema_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT OR IGNORE INTO relay_schema_meta (key, value) VALUES ('version', '1');
