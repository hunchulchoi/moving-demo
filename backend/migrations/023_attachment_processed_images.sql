ALTER TABLE attachment ADD COLUMN thumbnail_object_key text;
ALTER TABLE attachment ADD COLUMN processed_at timestamptz;
