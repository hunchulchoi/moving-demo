ALTER TABLE intake ADD COLUMN intake_number text;
ALTER TABLE intake ADD COLUMN consent_version text;
ALTER TABLE intake ADD COLUMN consented_at timestamptz;
ALTER TABLE intake ADD CONSTRAINT intake_number_unique UNIQUE (intake_number);
