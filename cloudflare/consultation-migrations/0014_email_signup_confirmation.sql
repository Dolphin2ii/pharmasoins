-- Simple email + password pharmacy signup confirmation tokens (single-use, 24h TTL).
CREATE TABLE IF NOT EXISTS consultation_email_confirmations (
  token_hash TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  email TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  FOREIGN KEY (pharmacy_id) REFERENCES consultation_pharmacies(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_consultation_email_confirmations_pharmacy
  ON consultation_email_confirmations(pharmacy_id, issued_at);
