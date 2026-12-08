ALTER TABLE classroom.assignments
  ADD COLUMN team_submission BOOLEAN NOT NULL DEFAULT FALSE,
  ADD CONSTRAINT assignments_team_submission_check
    CHECK (NOT team_submission OR (group_set_id IS NOT NULL AND wio_lab IS NULL AND NOT teachable_image_lab));

CREATE TABLE classroom.assignment_teams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  classroom_id UUID NOT NULL,
  assignment_id UUID NOT NULL,
  name TEXT NOT NULL,
  representative_id UUID,
  revision INTEGER NOT NULL DEFAULT 0,
  draft JSONB,
  published JSONB,
  UNIQUE (id, assignment_id, classroom_id),
  FOREIGN KEY (assignment_id, classroom_id)
    REFERENCES classroom.assignments(id, classroom_id) ON DELETE CASCADE
);
CREATE INDEX assignment_teams_assignment_idx ON classroom.assignment_teams (assignment_id);

CREATE TABLE classroom.assignment_team_members (
  team_id UUID NOT NULL,
  assignment_id UUID NOT NULL,
  classroom_id UUID NOT NULL,
  student_id UUID NOT NULL,
  PRIMARY KEY (team_id, student_id),
  UNIQUE (assignment_id, student_id),
  FOREIGN KEY (team_id, assignment_id, classroom_id)
    REFERENCES classroom.assignment_teams(id, assignment_id, classroom_id) ON DELETE CASCADE,
  FOREIGN KEY (student_id, classroom_id)
    REFERENCES classroom.students(id, classroom_id) ON DELETE CASCADE
);

ALTER TABLE classroom.assignment_teams ADD FOREIGN KEY (id, representative_id)
  REFERENCES classroom.assignment_team_members(team_id, student_id) ON DELETE SET NULL (representative_id);

ALTER TABLE classroom.files
  ADD COLUMN assignment_team_id UUID,
  ADD FOREIGN KEY (assignment_team_id, assignment_id, classroom_id)
    REFERENCES classroom.assignment_teams(id, assignment_id, classroom_id) ON DELETE CASCADE,
  DROP CONSTRAINT files_attribution_check,
  ADD CONSTRAINT files_attribution_check CHECK (
    (assignment_team_id IS NULL AND (
      (kind = 'worksheet' AND student_id IS NULL AND uploaded_by IS NOT NULL AND submitted_by_account_id IS NULL)
      OR (kind = 'model' AND student_id IS NOT NULL AND NOT (uploaded_by IS NOT NULL AND submitted_by_account_id IS NOT NULL))
      OR (kind = 'submission' AND student_id IS NOT NULL AND uploaded_by IS NULL AND submitted_by_account_id IS NOT NULL)
      OR (kind = 'working' AND student_id IS NOT NULL AND uploaded_by IS NULL AND submitted_by_account_id IS NULL)
      OR (kind = 'journal' AND student_id IS NOT NULL AND uploaded_by IS NULL AND submitted_by_account_id IS NOT NULL
        AND material_storage_name IS NULL AND thumbnail_size_bytes IS NULL)
    )) OR (assignment_team_id IS NOT NULL AND kind IN ('model', 'submission')
      AND student_id IS NULL AND uploaded_by IS NULL)
  );
CREATE INDEX files_assignment_team_idx ON classroom.files (assignment_team_id) WHERE assignment_team_id IS NOT NULL;

-- Classroom-only work must not displace the latest assignment students can use for gallery entry.
CREATE OR REPLACE VIEW classroom.gallery_student_entry AS
SELECT s.classroom_id,
       s.id AS student_id,
       s.account_id,
       s.display_name,
       s.student_number,
       w.student_entry_mode,
       a.id AS required_assignment_id,
       a.title AS required_assignment_title,
       COALESCE(work.has_submission, FALSE) AS has_submission,
       (approval.student_id IS NOT NULL) AS approved,
       (a.id IS NOT NULL
        AND COALESCE(work.has_submission, FALSE)
        AND (w.student_entry_mode = 'submission' OR approval.student_id IS NOT NULL)) AS entry_allowed
FROM classroom.students s
JOIN classroom.classrooms c ON c.id = s.classroom_id AND c.archived_at IS NULL
JOIN classroom.gallery_worlds w ON w.classroom_id = s.classroom_id
LEFT JOIN LATERAL (
  SELECT a.id, a.title
  FROM classroom.assignments a
  WHERE a.classroom_id = s.classroom_id AND a.archived_at IS NULL AND NOT a.team_submission
  ORDER BY a.created_at DESC, a.id DESC
  LIMIT 1
) a ON TRUE
LEFT JOIN LATERAL (
  SELECT TRUE AS has_submission
  FROM classroom.files f
  WHERE f.classroom_id = s.classroom_id
    AND f.assignment_id = a.id
    AND f.student_id = s.id
    AND f.submitted_by_account_id = s.account_id
    AND f.kind IN ('model', 'submission')
  LIMIT 1
) work ON TRUE
LEFT JOIN classroom.gallery_entry_approvals approval
  ON approval.classroom_id = s.classroom_id
 AND approval.assignment_id = a.id
 AND approval.student_id = s.id
 AND approval.account_id = s.account_id
WHERE s.archived_at IS NULL;

CREATE OR REPLACE VIEW classroom.gallery_exhibition_assignments AS
SELECT a.classroom_id, a.id, a.title, a.group_set_id
FROM classroom.assignments a JOIN classroom.group_sets gs ON gs.id = a.group_set_id
WHERE a.archived_at IS NULL AND gs.status IN ('open', 'locked') AND NOT a.team_submission;

CREATE TRIGGER clear_team_submission_exhibition AFTER UPDATE OF team_submission ON classroom.assignments
FOR EACH ROW WHEN (NEW.team_submission AND NOT OLD.team_submission)
EXECUTE FUNCTION classroom.clear_assignment_exhibition();
