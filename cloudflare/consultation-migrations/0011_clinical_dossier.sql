-- S6 clinical dossier: opaque case code, tenant-local patient link and the sealed clinical layer.
-- All four columns are nullable so pre-existing rows keep working and are backfilled lazily.
ALTER TABLE consultation_handoffs ADD COLUMN case_code TEXT;
ALTER TABLE consultation_handoffs ADD COLUMN patient_link_id TEXT;
ALTER TABLE consultation_handoffs ADD COLUMN patient_key_hash TEXT;
ALTER TABLE consultation_handoffs ADD COLUMN clinical_ciphertext TEXT;
CREATE INDEX IF NOT EXISTS consultation_handoffs_patient_link
  ON consultation_handoffs(pharmacy_id, patient_link_id) WHERE patient_link_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS consultation_handoffs_case_code
  ON consultation_handoffs(pharmacy_id, case_code) WHERE case_code IS NOT NULL;
