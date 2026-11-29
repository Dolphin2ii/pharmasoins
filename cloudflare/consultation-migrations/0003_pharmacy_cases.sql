ALTER TABLE consultation_pharmacies ADD COLUMN callbacks INTEGER NOT NULL DEFAULT 0 CHECK (callbacks IN (0, 1));
ALTER TABLE consultation_pharmacies ADD COLUMN terms_hash TEXT;
ALTER TABLE consultation_handoffs ADD COLUMN pharmacy_id TEXT REFERENCES consultation_pharmacies(id);
ALTER TABLE consultation_handoffs ADD COLUMN status TEXT NOT NULL DEFAULT 'prepared';
ALTER TABLE consultation_handoffs ADD COLUMN callback_requested INTEGER NOT NULL DEFAULT 0 CHECK (callback_requested IN (0, 1));
CREATE INDEX consultation_handoffs_pharmacy ON consultation_handoffs(pharmacy_id, expires_at);
CREATE TABLE consultation_status_history (
  id INTEGER PRIMARY KEY,
  creation_hash TEXT NOT NULL REFERENCES consultation_handoffs(creation_hash) ON DELETE CASCADE,
  status TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX consultation_status_case ON consultation_status_history(creation_hash, id);

CREATE TRIGGER consultation_status_insert AFTER INSERT ON consultation_handoffs
WHEN NEW.pharmacy_id IS NOT NULL
BEGIN
  INSERT INTO consultation_status_history (creation_hash, status, updated_at)
    VALUES (NEW.creation_hash, NEW.status, NEW.updated_at);
END;

CREATE TRIGGER consultation_status_update AFTER UPDATE OF status ON consultation_handoffs
WHEN OLD.status <> NEW.status AND NEW.pharmacy_id IS NOT NULL
BEGIN
  INSERT INTO consultation_status_history (creation_hash, status, updated_at)
    VALUES (NEW.creation_hash, NEW.status, NEW.updated_at);
END;
