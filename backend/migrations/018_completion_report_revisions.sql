CREATE TABLE completion_report_revision (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  completion_report_id bigint NOT NULL REFERENCES completion_report(id),
  version integer NOT NULL,
  actor_staff_account_id bigint NOT NULL REFERENCES staff_account(id),
  before_data jsonb NOT NULL,
  after_data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (completion_report_id, version)
);
