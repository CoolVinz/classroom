ALTER TABLE classroom.classrooms
  ADD COLUMN student_auth_mode TEXT NOT NULL DEFAULT 'google'
    CHECK (student_auth_mode IN ('google', 'password') AND (NOT is_test OR student_auth_mode = 'google'));

ALTER TABLE classroom.registration_requests ADD COLUMN password_hash TEXT;

ALTER TABLE classroom.student_accounts
  DROP CONSTRAINT student_account_identity_check,
  ADD COLUMN password_classroom_id UUID REFERENCES classroom.classrooms(id),
  ADD CONSTRAINT student_account_identity_check CHECK (
    (test_classroom_id IS NULL AND password_classroom_id IS NULL AND email IS NOT NULL) OR
    (password_classroom_id IS NULL AND test_classroom_id IS NOT NULL AND email IS NULL
      AND google_subject IS NULL AND password_hash IS NULL) OR
    (password_classroom_id IS NOT NULL AND test_classroom_id IS NULL AND email IS NULL
      AND google_subject IS NULL AND password_hash IS NOT NULL)
  );

CREATE OR REPLACE FUNCTION classroom.check_test_roster_membership() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  test_room boolean;
  auth_mode text;
  test_account_room uuid;
  password_account_room uuid;
BEGIN
  SELECT is_test, student_auth_mode INTO test_room, auth_mode FROM classroom.classrooms WHERE id = NEW.classroom_id;
  SELECT test_classroom_id, password_classroom_id INTO test_account_room, password_account_room
    FROM classroom.student_accounts WHERE id = NEW.account_id;
  IF (test_room AND (test_account_room IS DISTINCT FROM NEW.classroom_id OR NEW.email IS NOT NULL))
    OR (NOT test_room AND test_account_room IS NOT NULL)
    OR (password_account_room IS NOT NULL AND (auth_mode <> 'password' OR password_account_room <> NEW.classroom_id))
    OR (auth_mode = 'password' AND NEW.account_id IS NOT NULL AND
      (password_account_room IS DISTINCT FROM NEW.classroom_id OR COALESCE(NEW.student_code, '') !~ '^[0-9]{1,50}$')) THEN
    RAISE EXCEPTION 'Invalid student account for this classroom' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER check_test_roster_membership ON classroom.students;
CREATE TRIGGER check_test_roster_membership
  BEFORE INSERT OR UPDATE OF classroom_id, account_id, email, student_code ON classroom.students
  FOR EACH ROW EXECUTE FUNCTION classroom.check_test_roster_membership();

CREATE TABLE classroom.student_password_reset_links (
  account_id UUID PRIMARY KEY REFERENCES classroom.student_accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL
);
