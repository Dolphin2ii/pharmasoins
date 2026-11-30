-- S5A: pharmacy profile/auth/verification, preview grants, sign-in lockout and session clocks.
ALTER TABLE consultation_pharmacies ADD COLUMN name TEXT;
ALTER TABLE consultation_pharmacies ADD COLUMN street TEXT;
ALTER TABLE consultation_pharmacies ADD COLUMN city TEXT;
ALTER TABLE consultation_pharmacies ADD COLUMN province TEXT;
ALTER TABLE consultation_pharmacies ADD COLUMN postal_code TEXT;
ALTER TABLE consultation_pharmacies ADD COLUMN email TEXT;
ALTER TABLE consultation_pharmacies ADD COLUMN fax TEXT;
ALTER TABLE consultation_pharmacies ADD COLUMN applicant_name TEXT;
ALTER TABLE consultation_pharmacies ADD COLUMN password_hash TEXT;
ALTER TABLE consultation_pharmacies ADD COLUMN password_salt TEXT;
ALTER TABLE consultation_pharmacies ADD COLUMN password_kdf TEXT;
ALTER TABLE consultation_pharmacies ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'legacy';
ALTER TABLE consultation_pharmacies ADD COLUMN evidence_json TEXT;
ALTER TABLE consultation_pharmacies ADD COLUMN authority_confirmed_at INTEGER;
ALTER TABLE consultation_pharmacies ADD COLUMN phone_verified_at INTEGER;
ALTER TABLE consultation_pharmacies ADD COLUMN phone_channel TEXT;
ALTER TABLE consultation_pharmacies ADD COLUMN phone_control TEXT NOT NULL DEFAULT 'unverified';
ALTER TABLE consultation_pharmacies ADD COLUMN terms_version TEXT;
UPDATE consultation_pharmacies SET verification_status = 'verified' WHERE eligible = 1;
CREATE UNIQUE INDEX IF NOT EXISTS idx_consultation_pharmacies_email
  ON consultation_pharmacies (lower(email)) WHERE email IS NOT NULL;

ALTER TABLE consultation_staff_sessions ADD COLUMN last_seen_at INTEGER;
ALTER TABLE consultation_staff_sessions ADD COLUMN created_at INTEGER;
UPDATE consultation_staff_sessions SET last_seen_at = expires_at, created_at = expires_at - 28800000;

ALTER TABLE consultation_phone_challenges ADD COLUMN channel TEXT NOT NULL DEFAULT 'voice';
ALTER TABLE consultation_phone_challenges ADD COLUMN sent_at INTEGER;
UPDATE consultation_phone_challenges SET sent_at = issued_at;

CREATE TABLE consultation_signin_attempts (
  id INTEGER PRIMARY KEY,
  pharmacy_id TEXT NOT NULL,
  attempted_at INTEGER NOT NULL
);
CREATE INDEX consultation_signin_attempts_window ON consultation_signin_attempts(pharmacy_id, attempted_at);

CREATE TABLE consultation_preview_grants (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  creation_hash TEXT NOT NULL REFERENCES consultation_handoffs(creation_hash) ON DELETE CASCADE,
  granted_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consent_version TEXT NOT NULL,
  consumed_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX consultation_preview_grants_case ON consultation_preview_grants(creation_hash, expires_at);

CREATE TABLE consultation_preview_attempts (
  id INTEGER PRIMARY KEY,
  grant_hash TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  attempted_at INTEGER NOT NULL
);
CREATE INDEX consultation_preview_attempts_window ON consultation_preview_attempts(grant_hash, attempted_at);
CREATE INDEX consultation_preview_attempts_source ON consultation_preview_attempts(source_hash, attempted_at);
