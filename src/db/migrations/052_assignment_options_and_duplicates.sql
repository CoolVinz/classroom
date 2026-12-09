ALTER TABLE classroom.assignments
  ADD COLUMN material_links JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(material_links) = 'array'),
  ADD COLUMN graded BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE classroom.files
  ADD COLUMN submission_fingerprint TEXT CHECK (submission_fingerprint ~ '^[0-9a-f]{64}$');
