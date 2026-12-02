ALTER TABLE classroom.attendance_presence
  ADD COLUMN arrival_source TEXT NOT NULL DEFAULT 'browser'
    CHECK (arrival_source IN ('browser', 'check-in', 'submission')),
  ALTER COLUMN last_seen_at DROP NOT NULL,
  ALTER COLUMN last_heartbeat_at DROP NOT NULL;
