CREATE TABLE classroom.saved_qr_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES classroom.teachers(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
  destination TEXT NOT NULL CHECK (octet_length(destination) BETWEEN 1 AND 1000),
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX saved_qr_codes_teacher_idx ON classroom.saved_qr_codes (teacher_id, updated_at DESC, id DESC);

CREATE TABLE classroom.projector_boards (
  classroom_id UUID PRIMARY KEY REFERENCES classroom.classrooms(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) <= 120),
  agenda TEXT NOT NULL CHECK (length(agenda) <= 4000),
  instructions TEXT NOT NULL CHECK (length(instructions) <= 4000),
  prompt TEXT NOT NULL CHECK (length(prompt) <= 1000),
  revision INTEGER NOT NULL DEFAULT 1
);
