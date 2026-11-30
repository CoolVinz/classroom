ALTER TABLE classroom.assignments
  ADD COLUMN teachable_image_lab BOOLEAN NOT NULL DEFAULT FALSE,
  ADD CONSTRAINT assignment_lab_kind CHECK (NOT teachable_image_lab OR wio_lab IS NULL);
