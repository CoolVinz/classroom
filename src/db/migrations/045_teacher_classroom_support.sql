ALTER TABLE classroom.assignments ADD COLUMN submission_checklist TEXT[] NOT NULL DEFAULT '{}'
  CHECK (cardinality(submission_checklist) <= 12);

CREATE TABLE classroom.feedback_snippets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES classroom.teachers(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
  feedback TEXT NOT NULL CHECK (length(trim(feedback)) BETWEEN 1 AND 5000),
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX feedback_snippets_teacher_idx ON classroom.feedback_snippets (teacher_id, title, id);

CREATE TABLE classroom.help_queues (
  classroom_id UUID PRIMARY KEY REFERENCES classroom.classrooms(id) ON DELETE CASCADE,
  is_open BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE classroom.help_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  classroom_id UUID NOT NULL REFERENCES classroom.classrooms(id) ON DELETE CASCADE,
  student_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'helping', 'resolved', 'withdrawn')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (student_id, classroom_id) REFERENCES classroom.students (id, classroom_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX help_requests_active_student_idx ON classroom.help_requests (classroom_id, student_id)
  WHERE status IN ('waiting', 'helping');
CREATE INDEX help_requests_active_class_idx ON classroom.help_requests (classroom_id, created_at, id)
  WHERE status IN ('waiting', 'helping');
