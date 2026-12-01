ALTER TABLE classroom.live_activities
  DROP CONSTRAINT live_activities_kind_check,
  DROP CONSTRAINT live_activities_payload_check,
  DROP CONSTRAINT live_activities_poll_check,
  ADD COLUMN game_settings jsonb,
  ADD COLUMN game_started_at timestamptz,
  ADD COLUMN game_signal_at timestamptz,
  ADD COLUMN game_outcome jsonb,
  ADD CONSTRAINT live_activities_kind_check CHECK (kind IN
    ('quiz', 'discussion', 'poll', 'word-cloud', 'mystery-box', 'reaction-sprint')),
  ADD CONSTRAINT live_activities_payload_check CHECK (
    (kind = 'quiz' AND quiz_id IS NOT NULL AND content_snapshot IS NOT NULL AND game_settings IS NULL)
    OR (kind IN ('discussion', 'poll', 'word-cloud') AND quiz_id IS NULL AND prompt IS NOT NULL AND game_settings IS NULL)
    OR (kind IN ('mystery-box', 'reaction-sprint') AND quiz_id IS NULL AND prompt IS NULL AND game_settings IS NOT NULL)
  ),
  ADD CONSTRAINT live_activities_poll_check CHECK (
    (kind = 'poll') = (poll_snapshot IS NOT NULL)
    AND (kind = 'poll' AND phase = 'finished') = (poll_counts IS NOT NULL)
  ),
  ADD CONSTRAINT live_activities_sprint_check CHECK (
    (kind = 'reaction-sprint' AND phase = 'answering') = (game_signal_at IS NOT NULL)
  );

CREATE TABLE classroom.live_activity_game_results (
  activity_id uuid NOT NULL,
  classroom_id uuid NOT NULL,
  student_id uuid NOT NULL,
  result jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (activity_id, student_id),
  FOREIGN KEY (activity_id, classroom_id) REFERENCES classroom.live_activities(id, classroom_id) ON DELETE CASCADE,
  FOREIGN KEY (student_id, classroom_id) REFERENCES classroom.students(id, classroom_id) ON DELETE CASCADE
);
ALTER TABLE classroom.live_activity_participants
  ADD COLUMN joined_at timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE INDEX live_activity_game_results_order_idx ON classroom.live_activity_game_results(activity_id, received_at);
CREATE UNIQUE INDEX live_activity_game_results_box_idx ON classroom.live_activity_game_results(activity_id, (result->>'boxSerial'))
  WHERE result ? 'boxSerial';
