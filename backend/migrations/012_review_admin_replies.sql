CREATE TABLE review_admin_reply (
  review_id bigint PRIMARY KEY REFERENCES review(id),
  body text NOT NULL CHECK (length(trim(body)) > 0),
  author_staff_account_id bigint NOT NULL REFERENCES staff_account(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
