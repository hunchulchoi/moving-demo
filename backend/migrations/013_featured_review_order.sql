CREATE TABLE featured_review_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  version bigint NOT NULL DEFAULT 0
);
INSERT INTO featured_review_state (id, version) VALUES (true, 0);

CREATE TABLE featured_review (
  review_id bigint PRIMARY KEY REFERENCES review(id),
  position integer NOT NULL UNIQUE CHECK (position >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
