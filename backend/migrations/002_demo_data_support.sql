ALTER TABLE customer ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
ALTER TABLE intake ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
ALTER TABLE estimate ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
ALTER TABLE booking ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
