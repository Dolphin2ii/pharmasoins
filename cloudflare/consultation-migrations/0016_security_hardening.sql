CREATE TABLE IF NOT EXISTS api_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_api_rate_limits_expires_at
  ON api_rate_limits(expires_at);

ALTER TABLE consultation_signin_attempts ADD COLUMN ip_hash TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_signin_attempts_pharmacy_ip
  ON consultation_signin_attempts(pharmacy_id, ip_hash, attempted_at);

CREATE INDEX IF NOT EXISTS idx_signin_attempts_ip
  ON consultation_signin_attempts(ip_hash, attempted_at);

ALTER TABLE consultation_password_resets ADD COLUMN used_nonce TEXT;

ALTER TABLE consultation_email_confirmations ADD COLUMN used_nonce TEXT;

ALTER TABLE consultation_pharmacies ADD COLUMN pending_phone TEXT;
