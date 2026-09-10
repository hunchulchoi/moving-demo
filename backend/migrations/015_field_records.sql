ALTER TABLE attachment DROP CONSTRAINT attachment_entity_type_check;
ALTER TABLE attachment ADD CONSTRAINT attachment_entity_type_check
  CHECK (entity_type IN ('booking', 'review', 'intake', 'review_token', 'field_record'));

CREATE TABLE field_record (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  intake_id bigint REFERENCES intake(id),
  booking_id bigint REFERENCES booking(id),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted')),
  note text,
  version integer NOT NULL DEFAULT 0,
  author_staff_account_id bigint NOT NULL REFERENCES staff_account(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((intake_id IS NOT NULL)::integer + (booking_id IS NOT NULL)::integer = 1)
);
CREATE UNIQUE INDEX field_record_intake_unique ON field_record (intake_id) WHERE intake_id IS NOT NULL;
CREATE UNIQUE INDEX field_record_booking_unique ON field_record (booking_id) WHERE booking_id IS NOT NULL;

CREATE TABLE field_measurement (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  field_record_id bigint NOT NULL REFERENCES field_record(id),
  category text NOT NULL CHECK (category IN ('item', 'access')),
  label text NOT NULL CHECK (length(trim(label)) > 0),
  quantity integer CHECK (quantity IS NULL OR quantity > 0),
  width numeric(10,2),
  height numeric(10,2),
  depth numeric(10,2),
  unit text NOT NULL CHECK (unit IN ('cm', 'mm')),
  note text,
  measured_by_staff_account_id bigint NOT NULL REFERENCES staff_account(id),
  measured_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (width IS NULL OR width > 0), CHECK (height IS NULL OR height > 0), CHECK (depth IS NULL OR depth > 0)
);
