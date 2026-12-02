ALTER TABLE classroom.classrooms
  ADD COLUMN registration_mode TEXT NOT NULL DEFAULT 'roster'
    CHECK (registration_mode IN ('roster', 'open', 'paused') AND (NOT is_test OR registration_mode = 'roster')),
  ADD COLUMN registration_window_started_at TIMESTAMPTZ,
  ADD COLUMN registration_window_count INTEGER NOT NULL DEFAULT 0 CHECK (registration_window_count BETWEEN 0 AND 120);

ALTER TABLE classroom.students
  ADD COLUMN registration_approved_email TEXT
    CHECK (registration_approved_email IS NULL OR registration_approved_email IS NOT DISTINCT FROM email);

CREATE TABLE classroom.registration_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  classroom_id UUID NOT NULL REFERENCES classroom.classrooms(id) ON DELETE CASCADE,
  student_code TEXT NOT NULL CHECK (student_code ~ '^[0-9]{1,50}$'),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (classroom_id, student_code)
);
