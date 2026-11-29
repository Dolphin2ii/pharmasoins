CREATE TABLE consultation_handoffs (
  ref_hash TEXT PRIMARY KEY,
  prior_ref_hash TEXT UNIQUE,
  creation_hash TEXT NOT NULL UNIQUE,
  owner_hash TEXT NOT NULL,
  payload_mac TEXT NOT NULL,
  ciphertext TEXT,
  expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX consultation_handoffs_expiry ON consultation_handoffs(expires_at);
