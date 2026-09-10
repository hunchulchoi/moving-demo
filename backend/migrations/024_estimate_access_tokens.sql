CREATE TABLE estimate_access_token (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  estimate_id bigint NOT NULL REFERENCES estimate(id),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  issued_by_staff_account_id bigint REFERENCES staff_account(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
