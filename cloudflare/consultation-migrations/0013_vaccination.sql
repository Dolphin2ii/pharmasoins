CREATE TABLE IF NOT EXISTS consultation_vaccination_settings (
  pharmacy_id TEXT PRIMARY KEY REFERENCES consultation_pharmacies(id) ON DELETE CASCADE,
  manifest_updated_at TEXT NOT NULL DEFAULT '',
  settings_updated_at TEXT NOT NULL DEFAULT '',
  ciphertext TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS consultation_vaccination_appointments (
  pharmacy_id TEXT NOT NULL REFERENCES consultation_pharmacies(id) ON DELETE CASCADE,
  appointment_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  ciphertext TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (pharmacy_id, appointment_id)
);

CREATE INDEX IF NOT EXISTS idx_consultation_vacc_appts_pharmacy
  ON consultation_vaccination_appointments(pharmacy_id, deleted);

CREATE TABLE IF NOT EXISTS consultation_vaccination_interests (
  pharmacy_id TEXT NOT NULL REFERENCES consultation_pharmacies(id) ON DELETE CASCADE,
  interest_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'a_appeler',
  revision INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  ciphertext TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (pharmacy_id, interest_id)
);

CREATE INDEX IF NOT EXISTS idx_consultation_vacc_interests_pharmacy
  ON consultation_vaccination_interests(pharmacy_id, deleted);
