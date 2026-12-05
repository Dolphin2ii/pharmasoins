-- Pharmacy account password reset tokens sent by email from contact@pharmasoins.ca.
CREATE TABLE IF NOT EXISTS consultation_password_resets (
  token_hash TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  FOREIGN KEY (pharmacy_id) REFERENCES consultation_pharmacies(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_consultation_password_resets_pharmacy
  ON consultation_password_resets(pharmacy_id, issued_at);
