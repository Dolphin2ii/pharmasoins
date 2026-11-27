CREATE TABLE IF NOT EXISTS relay_demo_sessions (
  token_hash TEXT PRIMARY KEY,
  tenant TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS relay_demo_sessions_expiry ON relay_demo_sessions(expires_at);
CREATE INDEX IF NOT EXISTS relay_demo_sessions_tenant ON relay_demo_sessions(tenant, revoked_at, expires_at);
