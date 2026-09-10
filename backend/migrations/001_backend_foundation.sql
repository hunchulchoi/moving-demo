CREATE TABLE staff_account (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'operator')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE staff_session (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  staff_account_id bigint NOT NULL REFERENCES staff_account(id),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  invalidated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE team (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE team_member (
  team_id bigint NOT NULL REFERENCES team(id),
  staff_account_id bigint NOT NULL REFERENCES staff_account(id),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, staff_account_id)
);

CREATE TABLE vehicle (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  team_id bigint REFERENCES team(id),
  name text NOT NULL,
  plate_number text NOT NULL UNIQUE,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE customer (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  full_name text NOT NULL,
  phone text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE intake (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id bigint REFERENCES customer(id),
  status text NOT NULL CHECK (status IN ('received', 'qualified', 'closed')),
  origin_summary text,
  destination_summary text,
  requested_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE estimate (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  intake_id bigint NOT NULL REFERENCES intake(id),
  status text NOT NULL CHECK (status IN ('draft', 'sent', 'accepted', 'declined', 'expired')),
  amount_krw integer CHECK (amount_krw IS NULL OR amount_krw >= 0),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE booking (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  estimate_id bigint NOT NULL UNIQUE REFERENCES estimate(id),
  status text NOT NULL CHECK (status IN ('scheduled', 'assigned', 'in_progress', 'completed', 'cancelled')),
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at >= starts_at)
);

CREATE TABLE booking_assignment (
  booking_id bigint NOT NULL REFERENCES booking(id),
  team_id bigint NOT NULL REFERENCES team(id),
  vehicle_id bigint REFERENCES vehicle(id),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (booking_id, team_id)
);

CREATE TABLE attachment (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entity_type text NOT NULL CHECK (entity_type IN ('booking', 'review')),
  entity_id bigint NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('customer_review', 'field_report', 'measurement')),
  bucket text NOT NULL,
  object_key text NOT NULL UNIQUE,
  content_type text NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  checksum_sha256 text NOT NULL,
  uploaded_by_staff_account_id bigint REFERENCES staff_account(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE TABLE review (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id bigint NOT NULL UNIQUE REFERENCES booking(id),
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body text NOT NULL,
  consented_for_publication boolean NOT NULL DEFAULT false,
  status text NOT NULL CHECK (status IN ('pending', 'published', 'blinded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE review_attachment (
  review_id bigint NOT NULL REFERENCES review(id),
  attachment_id bigint NOT NULL UNIQUE REFERENCES attachment(id),
  PRIMARY KEY (review_id, attachment_id)
);

CREATE TABLE audit_event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_staff_account_id bigint REFERENCES staff_account(id),
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id bigint NOT NULL,
  reason text,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE idempotency_record (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scope text NOT NULL,
  idempotency_key text NOT NULL,
  request_fingerprint text NOT NULL,
  response_status integer NOT NULL,
  response_body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scope, idempotency_key)
);
