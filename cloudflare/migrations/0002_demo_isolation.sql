-- Keep the demo designation on the pharmacy after Worker bindings are removed.
-- Demo sessions live in the per-pharmacy Durable Object (PharmacyRelay) so revocation and
-- one-time reply consumption share one linearizable SQLite store.
ALTER TABLE relay_pharmacies ADD COLUMN demo_only INTEGER NOT NULL DEFAULT 0
  CHECK (demo_only IN (0, 1) AND (demo_only = 0 OR published = 0));
