-- S5A follow-up: a pharmacy sets one dated appointment on its own claimed case. The date is
-- metadata on the case, never part of the encrypted patient form. Existing cases stay NULL.
ALTER TABLE consultation_handoffs ADD COLUMN appointment_at INTEGER;
CREATE INDEX consultation_handoffs_appointment
  ON consultation_handoffs(pharmacy_id, appointment_at) WHERE appointment_at IS NOT NULL;
