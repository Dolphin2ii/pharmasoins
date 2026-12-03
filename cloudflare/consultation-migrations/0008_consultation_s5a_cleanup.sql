-- S5A follow-up: the earlier 0007 created guest-preview tables that were removed with the feature.
-- Stores that already ran that 0007 keep the tables until this forward migration drops them.
-- Indexes with these tables disappear with the table; no other preview object is kept.
DROP TABLE IF EXISTS consultation_preview_grants;
DROP TABLE IF EXISTS consultation_preview_attempts;
