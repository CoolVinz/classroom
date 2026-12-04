ALTER TABLE classroom.assignments
  ADD COLUMN rubric JSONB CHECK (rubric IS NULL OR (jsonb_typeof(rubric) = 'array' AND jsonb_array_length(rubric) BETWEEN 1 AND 20)),
  ADD COLUMN rubric_locked_at TIMESTAMPTZ;

ALTER TABLE classroom.assignment_assessments
  ADD COLUMN draft_criterion_scores JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(draft_criterion_scores) = 'array'),
  ADD COLUMN published_criterion_scores JSONB DEFAULT '[]' CHECK (published_criterion_scores IS NULL OR jsonb_typeof(published_criterion_scores) = 'array');

UPDATE classroom.assignment_assessments SET published_criterion_scores = '[]'::jsonb WHERE published_score IS NOT NULL;

UPDATE classroom.assignments a SET rubric_locked_at = COALESCE((
  SELECT MIN(q.draft_updated_at) FROM classroom.assignment_assessments q WHERE q.assignment_id = a.id
), NOW())
WHERE EXISTS (SELECT 1 FROM classroom.assignment_assessments q WHERE q.assignment_id = a.id);

CREATE TABLE classroom.catch_up_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  classroom_id UUID NOT NULL REFERENCES classroom.classrooms(id) ON DELETE CASCADE,
  attendance_date DATE NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
  instructions TEXT NOT NULL DEFAULT '' CHECK (length(instructions) <= 2000),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  withdrawn_at TIMESTAMPTZ,
  UNIQUE (id, classroom_id)
);
CREATE INDEX catch_up_cards_classroom_idx ON classroom.catch_up_cards (classroom_id, attendance_date DESC, created_at DESC);

CREATE TABLE classroom.catch_up_card_recipients (
  card_id UUID NOT NULL,
  classroom_id UUID NOT NULL,
  student_id UUID NOT NULL,
  PRIMARY KEY (card_id, student_id),
  FOREIGN KEY (card_id, classroom_id) REFERENCES classroom.catch_up_cards(id, classroom_id) ON DELETE CASCADE,
  FOREIGN KEY (student_id, classroom_id) REFERENCES classroom.students(id, classroom_id) ON DELETE CASCADE
);
CREATE INDEX catch_up_recipients_student_idx ON classroom.catch_up_card_recipients (student_id, card_id);

CREATE TABLE classroom.catch_up_card_items (
  card_id UUID NOT NULL,
  classroom_id UUID NOT NULL,
  assignment_id UUID,
  lesson_id UUID,
  CHECK ((assignment_id IS NULL) <> (lesson_id IS NULL)),
  FOREIGN KEY (card_id, classroom_id) REFERENCES classroom.catch_up_cards(id, classroom_id) ON DELETE CASCADE,
  FOREIGN KEY (assignment_id, classroom_id) REFERENCES classroom.assignments(id, classroom_id) ON DELETE CASCADE,
  FOREIGN KEY (classroom_id, lesson_id) REFERENCES classroom.classroom_lessons(classroom_id, lesson_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX catch_up_assignment_item_unique ON classroom.catch_up_card_items (card_id, assignment_id) WHERE assignment_id IS NOT NULL;
CREATE UNIQUE INDEX catch_up_lesson_item_unique ON classroom.catch_up_card_items (card_id, lesson_id) WHERE lesson_id IS NOT NULL;
