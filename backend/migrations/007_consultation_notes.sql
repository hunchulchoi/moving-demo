CREATE TABLE consultation_note (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  intake_id bigint NOT NULL REFERENCES intake(id),
  author_staff_account_id bigint NOT NULL REFERENCES staff_account(id),
  body text NOT NULL CHECK (length(trim(body)) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX consultation_note_intake_created_idx ON consultation_note (intake_id, created_at, id);
