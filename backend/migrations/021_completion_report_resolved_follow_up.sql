ALTER TABLE completion_report DROP CONSTRAINT completion_report_check1;
ALTER TABLE completion_report ADD CONSTRAINT completion_report_follow_up_status_valid
  CHECK (
    (follow_up_required AND follow_up_note IS NOT NULL AND length(trim(follow_up_note)) > 0 AND follow_up_status IN ('open', 'resolved'))
    OR (NOT follow_up_required AND follow_up_status = 'not_required')
  );
