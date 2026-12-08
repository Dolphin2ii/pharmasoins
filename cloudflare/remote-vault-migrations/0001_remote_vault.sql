CREATE TABLE IF NOT EXISTS remote_vault_accounts (
  vault_id TEXT PRIMARY KEY,
  email_hash TEXT NOT NULL UNIQUE,
  auth_salt TEXT NOT NULL,
  server_salt TEXT NOT NULL,
  auth_verifier_hash TEXT NOT NULL,
  sync_token_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS remote_vault_challenges (
  challenge_id TEXT PRIMARY KEY,
  vault_id TEXT NOT NULL,
  email_hash TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_remote_vault_challenges_vault
  ON remote_vault_challenges(vault_id);

CREATE INDEX IF NOT EXISTS idx_remote_vault_challenges_expires
  ON remote_vault_challenges(expires_at);

CREATE TABLE IF NOT EXISTS remote_vault_sessions (
  session_hash TEXT PRIMARY KEY,
  vault_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_remote_vault_sessions_vault
  ON remote_vault_sessions(vault_id);

CREATE INDEX IF NOT EXISTS idx_remote_vault_sessions_expires
  ON remote_vault_sessions(expires_at);

CREATE TABLE IF NOT EXISTS remote_vault_blobs (
  vault_id TEXT NOT NULL,
  blob_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload TEXT,
  r2_key TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (vault_id, blob_key)
);

CREATE INDEX IF NOT EXISTS idx_remote_vault_blobs_vault_kind
  ON remote_vault_blobs(vault_id, kind);
