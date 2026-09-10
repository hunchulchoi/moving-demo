ALTER TABLE attachment ADD COLUMN category text;
ALTER TABLE attachment ADD CONSTRAINT attachment_category_valid
  CHECK (category IS NULL OR category IN ('origin','destination','room','item','passage','before','after','damage'));
