CREATE TABLE customer_oauth_identity (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider text NOT NULL CHECK (provider IN ('kakao')),
  provider_subject text NOT NULL,
  nickname text,
  customer_id bigint REFERENCES customer(id),
  consented_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_subject)
);

CREATE TABLE customer_oauth_session (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_oauth_identity_id bigint NOT NULL REFERENCES customer_oauth_identity(id),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  invalidated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
