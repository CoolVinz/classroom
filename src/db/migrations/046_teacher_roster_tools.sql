CREATE TABLE classroom.seating_layouts (
  classroom_id UUID PRIMARY KEY REFERENCES classroom.classrooms(id) ON DELETE CASCADE,
  rows INTEGER NOT NULL DEFAULT 4 CHECK (rows BETWEEN 1 AND 20),
  columns INTEGER NOT NULL DEFAULT 6 CHECK (columns BETWEEN 1 AND 20),
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE classroom.seat_assignments (
  classroom_id UUID NOT NULL REFERENCES classroom.seating_layouts(classroom_id) ON DELETE CASCADE,
  seat INTEGER NOT NULL CHECK (seat BETWEEN 1 AND 400),
  student_id UUID NOT NULL,
  PRIMARY KEY (classroom_id, seat),
  UNIQUE (classroom_id, student_id),
  FOREIGN KEY (student_id, classroom_id) REFERENCES classroom.students(id, classroom_id) ON DELETE CASCADE
);

CREATE TABLE classroom.equipment_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES classroom.teachers(id) ON DELETE CASCADE,
  tag TEXT NOT NULL CHECK (length(trim(tag)) BETWEEN 1 AND 50),
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX equipment_items_teacher_tag_idx ON classroom.equipment_items (teacher_id, lower(tag));

CREATE TABLE classroom.equipment_loans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES classroom.equipment_items(id) ON DELETE CASCADE,
  classroom_id UUID NOT NULL REFERENCES classroom.classrooms(id) ON DELETE CASCADE,
  student_id UUID,
  due_on DATE,
  borrowed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  checkout_note TEXT NOT NULL DEFAULT '' CHECK (length(checkout_note) <= 500),
  returned_at TIMESTAMPTZ,
  return_note TEXT NOT NULL DEFAULT '' CHECK (length(return_note) <= 500),
  FOREIGN KEY (student_id, classroom_id) REFERENCES classroom.students(id, classroom_id) ON DELETE SET NULL (student_id)
);
CREATE UNIQUE INDEX equipment_one_open_loan_idx ON classroom.equipment_loans (item_id) WHERE returned_at IS NULL;
CREATE INDEX equipment_loan_history_idx ON classroom.equipment_loans (item_id, borrowed_at DESC);

CREATE TABLE classroom.lab_rotations (
  classroom_id UUID PRIMARY KEY REFERENCES classroom.classrooms(id) ON DELETE CASCADE,
  group_set_id UUID NOT NULL,
  stations TEXT[] NOT NULL CHECK (cardinality(stations) BETWEEN 1 AND 40),
  teams TEXT[] NOT NULL CHECK (cardinality(teams) BETWEEN 1 AND 400),
  minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 120),
  round INTEGER NOT NULL DEFAULT 0 CHECK (round >= 0),
  ends_at TIMESTAMPTZ,
  revision INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE classroom.participation_counts (
  classroom_id UUID NOT NULL REFERENCES classroom.classrooms(id) ON DELETE CASCADE,
  student_id UUID NOT NULL,
  day DATE NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('answered', 'presented', 'helped')),
  count INTEGER NOT NULL CHECK (count BETWEEN 0 AND 999),
  PRIMARY KEY (classroom_id, day, student_id, category),
  FOREIGN KEY (student_id, classroom_id) REFERENCES classroom.students(id, classroom_id) ON DELETE CASCADE
);
