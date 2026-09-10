ALTER TABLE intake DROP CONSTRAINT intake_status_check;
ALTER TABLE intake ADD CONSTRAINT intake_status_check
  CHECK (status IN (
    'received', 'qualified', 'closed', 'new', 'consulting', 'estimate_proposed',
    'booking_pending', 'on_hold', 'completed'
  ));

ALTER TABLE intake ADD COLUMN assigned_staff_account_id bigint REFERENCES staff_account(id);
ALTER TABLE intake ADD COLUMN next_contact_at timestamptz;
ALTER TABLE intake ADD COLUMN channel text;
ALTER TABLE intake ADD COLUMN registered_by_staff_account_id bigint REFERENCES staff_account(id);
ALTER TABLE intake ADD COLUMN consent_basis text;

ALTER TABLE intake ADD CONSTRAINT intake_channel_valid
  CHECK (channel IS NULL OR channel IN ('public_web', 'phone', 'walk_in'));
