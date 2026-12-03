ALTER TABLE consultation_handoffs ADD COLUMN ref_ciphertext TEXT;
ALTER TABLE consultation_handoffs ADD COLUMN recovery_hash TEXT;
ALTER TABLE consultation_handoffs ADD COLUMN recovery_until INTEGER;
CREATE UNIQUE INDEX consultation_recovery_link ON consultation_handoffs(recovery_hash);
CREATE INDEX consultation_handoffs_owner ON consultation_handoffs(owner_hash, expires_at);
