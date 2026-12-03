ALTER TABLE consultation_pharmacies ADD COLUMN opening_hours_json TEXT;
ALTER TABLE consultation_handoffs ADD COLUMN approach TEXT NOT NULL DEFAULT 'web';
ALTER TABLE consultation_handoffs ADD COLUMN urgency TEXT NOT NULL DEFAULT 'non-urgent';
ALTER TABLE consultation_handoffs ADD COLUMN workflow_steps_json TEXT;
ALTER TABLE consultation_handoffs ADD COLUMN notes_json TEXT;
CREATE TABLE IF NOT EXISTS consultation_followups (
  id TEXT PRIMARY KEY,
  pharmacy_id TEXT NOT NULL REFERENCES consultation_pharmacies(id) ON DELETE CASCADE,
  case_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  due_on TEXT NOT NULL,
  appointment_at INTEGER,
  urgency TEXT NOT NULL DEFAULT 'non-urgent',
  ciphertext TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS consultation_followups_pharmacy ON consultation_followups(pharmacy_id, due_on);
