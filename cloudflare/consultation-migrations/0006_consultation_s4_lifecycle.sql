-- S4 lifecycle: dated patient addenda after a claim and a per-pharmacy claim-attempt window.
-- Addenda are encrypted with CONSULTATION_ENCRYPTION_KEY (AAD = creation_hash + ':addendum') and
-- disappear with their case. Claim attempts store no patient or reference data.
CREATE TABLE consultation_addenda (
  id INTEGER PRIMARY KEY,
  creation_hash TEXT NOT NULL REFERENCES consultation_handoffs(creation_hash) ON DELETE CASCADE,
  author TEXT NOT NULL CHECK (author IN ('patient')),
  ciphertext TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX consultation_addenda_case ON consultation_addenda(creation_hash, created_at);

CREATE TABLE consultation_claim_attempts (
  id INTEGER PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  attempted_at INTEGER NOT NULL
);
CREATE INDEX consultation_claim_attempts_window ON consultation_claim_attempts(pharmacy_id, attempted_at);
