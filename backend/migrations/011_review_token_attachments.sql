ALTER TABLE attachment DROP CONSTRAINT attachment_entity_type_check;
ALTER TABLE attachment ADD CONSTRAINT attachment_entity_type_check
  CHECK (entity_type IN ('booking', 'review', 'intake', 'review_token'));

CREATE TABLE review_token_attachment (
  review_token_id bigint NOT NULL REFERENCES review_token(id),
  attachment_id bigint NOT NULL UNIQUE REFERENCES attachment(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (review_token_id, attachment_id)
);
