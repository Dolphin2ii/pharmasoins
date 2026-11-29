ALTER TABLE consultation_handoffs ADD COLUMN created_at INTEGER;
ALTER TABLE consultation_handoffs ADD COLUMN shared_at INTEGER;
ALTER TABLE consultation_handoffs ADD COLUMN draft_expires_at INTEGER;
ALTER TABLE consultation_handoffs ADD COLUMN case_expires_at INTEGER;
ALTER TABLE consultation_pharmacies ADD COLUMN eligible INTEGER NOT NULL DEFAULT 1 CHECK (eligible IN (0, 1));

UPDATE consultation_handoffs SET created_at = updated_at, shared_at = updated_at, draft_expires_at = expires_at,
  case_expires_at = CASE WHEN pharmacy_id IS NOT NULL AND ciphertext IS NOT NULL THEN expires_at END;
CREATE INDEX consultation_received_expiry ON consultation_handoffs(pharmacy_id, case_expires_at);

DROP TRIGGER consultation_status_insert;
CREATE TRIGGER consultation_status_insert AFTER INSERT ON consultation_handoffs
WHEN NEW.pharmacy_id IS NOT NULL
BEGIN
  INSERT INTO consultation_status_history (creation_hash, status, updated_at)
    SELECT NEW.creation_hash, 'callback-requested', NEW.updated_at WHERE NEW.callback_requested = 1;
  INSERT INTO consultation_status_history (creation_hash, status, updated_at)
    VALUES (NEW.creation_hash, NEW.status, NEW.updated_at);
END;

INSERT INTO consultation_status_history (creation_hash, status, updated_at)
  SELECT creation_hash, 'callback-requested', created_at FROM consultation_handoffs WHERE callback_requested = 1;
