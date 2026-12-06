ALTER TABLE classroom.gallery_worlds
  ADD COLUMN day_seconds integer NOT NULL DEFAULT 300 CHECK (day_seconds BETWEEN 60 AND 900),
  ADD COLUMN night_seconds integer NOT NULL DEFAULT 180 CHECK (night_seconds BETWEEN 60 AND 900),
  ADD COLUMN cleanup_points integer NOT NULL DEFAULT 1 CHECK (cleanup_points BETWEEN 1 AND 5),
  ADD COLUMN zombie_points integer NOT NULL DEFAULT 1 CHECK (zombie_points BETWEEN 1 AND 5),
  ADD COLUMN cleanup_cap integer NOT NULL DEFAULT 10 CHECK (cleanup_cap BETWEEN 1 AND 50),
  ADD COLUMN zombie_cap integer NOT NULL DEFAULT 10 CHECK (zombie_cap BETWEEN 1 AND 50);

CREATE TABLE classroom.gallery_activity_rewards (
  target_id uuid PRIMARY KEY,
  phase_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('cleanup', 'zombie')),
  account_id uuid NOT NULL REFERENCES classroom.student_accounts(id) ON DELETE CASCADE,
  classroom_id uuid REFERENCES classroom.classrooms(id) ON DELETE SET NULL,
  points smallint NOT NULL CHECK (points BETWEEN 1 AND 5),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX gallery_activity_rewards_account_phase_idx ON classroom.gallery_activity_rewards (account_id, phase_id);

CREATE OR REPLACE FUNCTION classroom.gallery_point_balance(student_account UUID)
RETURNS INTEGER LANGUAGE sql STABLE AS $$
  SELECT (
    (SELECT COUNT(*) FROM classroom.gallery_point_claims WHERE account_id = student_account)
    + (SELECT COALESCE(SUM(points), 0) FROM classroom.gallery_vote_rewards WHERE account_id = student_account)
    + (SELECT COALESCE(SUM(points), 0) FROM classroom.gallery_activity_rewards WHERE account_id = student_account)
    - (SELECT COALESCE(SUM(price), 0) FROM classroom.gallery_purchases WHERE account_id = student_account)
  )::integer;
$$;
