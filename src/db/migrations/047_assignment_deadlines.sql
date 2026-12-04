ALTER TABLE classroom.assignments ADD COLUMN due_on DATE;

CREATE INDEX assignments_due_active_idx ON classroom.assignments (classroom_id, due_on)
  WHERE archived_at IS NULL AND due_on IS NOT NULL;
