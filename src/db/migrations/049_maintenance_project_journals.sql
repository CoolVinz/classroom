CREATE TABLE classroom.equipment_maintenance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES classroom.equipment_items(id) ON DELETE CASCADE,
  issue TEXT NOT NULL CHECK (length(trim(issue)) BETWEEN 1 AND 1000),
  repair_note TEXT NOT NULL DEFAULT '' CHECK (length(repair_note) <= 1000),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX equipment_one_open_maintenance_idx ON classroom.equipment_maintenance (item_id) WHERE closed_at IS NULL;
CREATE INDEX equipment_maintenance_history_idx ON classroom.equipment_maintenance (item_id, opened_at DESC);

CREATE TABLE classroom.assignment_journal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  classroom_id UUID NOT NULL,
  assignment_id UUID NOT NULL,
  student_id UUID NOT NULL,
  body TEXT NOT NULL CHECK (length(body) <= 5000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, classroom_id, assignment_id, student_id),
  FOREIGN KEY (assignment_id, classroom_id) REFERENCES classroom.assignments(id, classroom_id) ON DELETE CASCADE,
  FOREIGN KEY (student_id, classroom_id) REFERENCES classroom.students(id, classroom_id) ON DELETE CASCADE
);
CREATE INDEX assignment_journal_student_idx ON classroom.assignment_journal_entries (assignment_id, student_id, created_at DESC);

ALTER TABLE classroom.files
  ADD CONSTRAINT files_journal_composite_unique UNIQUE (id, classroom_id, assignment_id, student_id),
  DROP CONSTRAINT files_kind_check,
  DROP CONSTRAINT files_attribution_check;

ALTER TABLE classroom.files
  ADD CONSTRAINT files_kind_check CHECK (kind IN ('worksheet', 'model', 'submission', 'working', 'journal')),
  ADD CONSTRAINT files_attribution_check CHECK (
    (kind = 'worksheet' AND student_id IS NULL AND uploaded_by IS NOT NULL AND submitted_by_account_id IS NULL)
    OR (kind = 'model' AND student_id IS NOT NULL AND NOT (uploaded_by IS NOT NULL AND submitted_by_account_id IS NOT NULL))
    OR (kind = 'submission' AND student_id IS NOT NULL AND uploaded_by IS NULL AND submitted_by_account_id IS NOT NULL)
    OR (kind = 'working' AND student_id IS NOT NULL AND uploaded_by IS NULL AND submitted_by_account_id IS NULL)
    OR (kind = 'journal' AND student_id IS NOT NULL AND uploaded_by IS NULL AND submitted_by_account_id IS NOT NULL
      AND material_storage_name IS NULL AND thumbnail_size_bytes IS NULL)
  );

CREATE TABLE classroom.assignment_journal_images (
  entry_id UUID NOT NULL,
  file_id UUID NOT NULL UNIQUE,
  classroom_id UUID NOT NULL,
  assignment_id UUID NOT NULL,
  student_id UUID NOT NULL,
  PRIMARY KEY (entry_id, file_id),
  FOREIGN KEY (entry_id, classroom_id, assignment_id, student_id)
    REFERENCES classroom.assignment_journal_entries(id, classroom_id, assignment_id, student_id) ON DELETE CASCADE,
  FOREIGN KEY (file_id, classroom_id, assignment_id, student_id)
    REFERENCES classroom.files(id, classroom_id, assignment_id, student_id) ON DELETE CASCADE
);
