CREATE TABLE consultation_pharmacies (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE,
  address TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE consultation_phone_challenges (
  phone TEXT NOT NULL,
  flow TEXT NOT NULL CHECK (flow IN ('signup', 'signin')),
  challenge_hash TEXT NOT NULL UNIQUE,
  proof_hash TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  address TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  confirmed_by TEXT,
  PRIMARY KEY (phone, flow)
);

CREATE TABLE consultation_staff_sessions (
  token_hash TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL REFERENCES consultation_pharmacies(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE INDEX consultation_staff_sessions_expiry ON consultation_staff_sessions(expires_at);
