ALTER TABLE intake ADD COLUMN origin_detail text;
ALTER TABLE intake ADD COLUMN destination_detail text;
ALTER TABLE intake ADD COLUMN move_type text;
ALTER TABLE intake ADD COLUMN move_size text;

ALTER TABLE intake ADD CONSTRAINT intake_move_type_valid
  CHECK (move_type IS NULL OR move_type IN ('studio', 'household', 'storage', 'office'));
ALTER TABLE intake ADD CONSTRAINT intake_move_size_valid
  CHECK (move_size IS NULL OR move_size IN ('xs', 's', 'm', 'l'));
