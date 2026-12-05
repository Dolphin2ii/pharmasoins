-- Hashed rate-limit audit log for zero-PHI technician direct-link dispatches (SMS/Email).
-- Stores only a HMAC/SHA-256 destination digest and timestamp — never raw phones or emails.
CREATE TABLE IF NOT EXISTS consultation_direct_link_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pharmacy_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
  dest_hash TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  FOREIGN KEY (pharmacy_id) REFERENCES consultation_pharmacies(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_direct_link_sends_pharmacy
  ON consultation_direct_link_sends(pharmacy_id, channel, sent_at);

CREATE INDEX IF NOT EXISTS idx_direct_link_sends_dest
  ON consultation_direct_link_sends(pharmacy_id, channel, dest_hash, sent_at);
