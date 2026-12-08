-- Shared durable rate-limit counters for Cloudflare Pages Functions.
-- Stores only hashed/scoped bucket keys, window timestamps, and counts (zero PHI).
CREATE TABLE IF NOT EXISTS api_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_api_rate_limits_expires
  ON api_rate_limits(expires_at);
