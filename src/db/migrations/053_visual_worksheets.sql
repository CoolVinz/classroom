ALTER TABLE classroom.worksheets
  ADD COLUMN trashed_at TIMESTAMPTZ,
  ADD COLUMN draft_pages JSONB CHECK (jsonb_typeof(draft_pages) = 'array'),
  ADD COLUMN published_pages JSONB CHECK (jsonb_typeof(published_pages) = 'array');

ALTER TABLE classroom.worksheet_rounds
  ADD COLUMN trashed_at TIMESTAMPTZ,
  ADD COLUMN pages JSONB CHECK (jsonb_typeof(pages) = 'array');

CREATE TABLE classroom.worksheet_page_images (
  id UUID PRIMARY KEY,
  worksheet_id UUID NOT NULL REFERENCES classroom.worksheets(id) ON DELETE CASCADE,
  storage_name TEXT NOT NULL UNIQUE,
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
  width INTEGER NOT NULL CHECK (width BETWEEN 1 AND 2400),
  height INTEGER NOT NULL CHECK (height BETWEEN 1 AND 2400),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX worksheet_page_images_worksheet_idx ON classroom.worksheet_page_images (worksheet_id);
