ALTER TABLE estimate ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE estimate ADD COLUMN is_mock boolean NOT NULL DEFAULT false;
ALTER TABLE estimate ADD COLUMN work_conditions jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE estimate ADD COLUMN created_by_staff_account_id bigint REFERENCES staff_account(id);
ALTER TABLE estimate ADD CONSTRAINT estimate_intake_version_unique UNIQUE (intake_id, version);
