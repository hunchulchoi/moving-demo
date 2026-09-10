CREATE TABLE review_token (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id bigint NOT NULL REFERENCES booking(id),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  issued_by_staff_account_id bigint REFERENCES staff_account(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
