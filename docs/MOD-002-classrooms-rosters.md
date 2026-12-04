# MOD-002 — Classrooms and Student Rosters

**Status:** Implemented
**Coupling:** MEDIUM
**Risk:** HIGH

## Purpose and behavior

Let an authenticated teacher create and manage their own classrooms and student lists. Owners can manage their own classrooms too, but do not inherit access to other teachers' classroom records.

## Workflows

- Create a named classroom, rename it, or archive it. Use **แสดง QR เข้าห้องเรียน** in the classroom header to project or copy its entry link. The link opens the classroom entry page and selects the classroom once an active roster membership is confirmed.
- Use **เครื่องมือครู → สร้าง QR จากลิงก์** to project or download a PNG for any HTTP or HTTPS link up to 1,000 encoded bytes. The teacher sidebar tool generates the QR in the browser and keeps the destination only while the tool is open.
- In **รายชื่อนักเรียน → คำขอเข้าห้องเรียน**, open applications to let students send their names and numeric school IDs from the same link or QR before signing in. A teacher can pause intake and still review pending requests. Students use school Google sign-in after approval.
- Choose **รหัสนักเรียนและรหัสผ่าน** for a new regular classroom, or switch an existing room with no linked students, past student uploads, or pending Google applications. Password rooms start paused. Students choose their password on the form and the teacher verifies their identity before approving. The teacher can issue reset links from the roster.
- Approval retains an existing roster row, including any school email already saved. A new row uses the submitted name and the school email derived from the ID. Approval fills a blank school email and preserves leading zeros. Conflicts require a roster correction. If the row is archived, restore it before approval. Rejected students can send a new request.
- The Owner can create a labeled **ห้องเรียนทดสอบ** and add dummy students with a name and optional classroom number. Issue one-time links from the test roster and open them in Incognito. Test accounts use the normal student features in their own test room. Test rooms have their own grades and attendance and are excluded from the regular dashboard totals and attendance report picker.
- Add a student with a required name and optional classroom number, school ID, and email. Import XLSX/UTF-8 CSV files or copied Google Sheets/Excel cells; map a number column and optional email/prefix columns. Split first and last names are combined, including a nonblank prefix. Numeric school IDs generate `<ID>@banjan.ac.th`, preserving leading zeroes.
- Imports can use a header row or manually mapped columns without one; headerless mode includes the first student row. Preview additions, number-only updates, skipped records, and errors before sending confirmed rows to the API. Inputs are limited to 5 MiB and 1,000 students. Existing IDs keep all details; an active row without a number may receive one, while archived rows and already numbered rows are skipped.
- Edit student name/number/code/email; archive or restore a student without deleting history. Permanent removal is a separate confirmed action that deletes that student's attendance, attributed files, and roster membership from this classroom only.
- Create multiple independent group sets for different projects or equipment sessions. Each can limit students per group, total groups, or both; students beyond combined capacity remain unassigned.
- Teachers create named groups, move students, preview a balanced random split, and apply it only if the set revision and roster snapshot still match. Sets move through private draft, open, locked, and archived states; teachers can edit locked sets and reopen them.
- In **สุ่มนักเรียนและกลุ่ม**, draw individuals, teams from a saved set, or temporary teams. Temporary teams can be drawn in batches by size or balanced across everyone remaining. Choose a name wheel, avatar shuffle, avatar race, or mystery boxes. The picker can run fullscreen with optional motion. Each classroom and mode keeps its own no-repeat history on the teacher’s browser. Undo restores one batch and Reset restores the selected pool. Temporary teams exist only in the picker.
- Students see only open or locked sets. In an open set they can create a group (joining it), join or switch groups, or leave. Capacity is checked transactionally. Archiving a student removes their group membership; restoring leaves them unassigned.
- A verified student Google email links matching active roster rows on sign-in or refresh. Once registration is enabled in a classroom, new links also require approval for that row and email. Existing linked students keep access. Pending applications do not appear in the roster.

## Business rules

- Every class has one owning teacher. APIs filter class and roster access by that owner.
- Student code is optional and unique within its classroom when supplied.
- Classroom number is a nullable positive 32-bit integer, unique among active students in one classroom. Archiving preserves it and allows reuse; restoration fails with a conflict until the number is free. Gaps are allowed and no students are renumbered.
- Student email is unique within a classroom when supplied; numeric IDs receive a generated address unless an email is explicitly provided. The same Google student account may be linked in different classrooms.
- Archiving a roster row immediately removes that classroom from the student's access; restoring it restores the membership if its account is still linked.
- Permanent removal frees the classroom number, code, and email. The shared Google account and roster/history in other classrooms are unaffected.
- Classroom/student archival is soft; archived classrooms are hidden from the active list. No class restore screen is currently provided.
- Student names are updated in place; historical attendance summaries resolve the current name.

## Dependencies and consumers

**dependencies:** MOD-001, DAT-001
**used_by:** MOD-003, MOD-004, MOD-006

**Code Map:**

```text
UI: web/src/App.tsx (ClassList, ClassDetail tabs, Roster); web/src/ClassroomGroups.tsx (teacher group sets); web/src/StudentGroups.tsx (student self-management)
Teacher link-to-QR tool: web/src/ClassroomUtilities.tsx, web/src/qr-link.ts
API and ownership: src/routes/classrooms.ts (roster); src/routes/group-sets.ts (teacher/student groups and transactional capacity)
Self-registration: web/src/ClassroomRegistration.tsx, src/routes/classroom-registration.ts, src/db/migrations/042_classroom_registration.sql
Classroom random picker and draw rules: web/src/RandomPicker.tsx, src/random-picker.ts
Import preview, header/headerless mapping, and number-only reimport: web/src/StudentRosterImport.tsx, web/src/roster-import.ts
Import API: src/routes/coursework.ts
Auth and owner scope: src/auth/session.ts
Database: src/db/migrations/001_initial.sql (classrooms, students), src/db/migrations/003_student_submissions.sql (email/account links), src/db/migrations/004_google_student_auth.sql (numeric-ID email backfill), src/db/migrations/005_classroom_student_numbers.sql (class number and active uniqueness), src/db/migrations/022_classroom_group_sets.sql
Tests: web/src/roster-import.test.ts, src/group-allocation.test.ts, src/student-workflow.test.ts, src/classroom-registration.integration.ts
```

## Technical debt and warnings

- API handlers perform authorization and SQL directly; there is no separate classroom service layer.
- Google email matching can be blocked by duplicate or inconsistent roster entries; teachers must correct those records before the student can access the classroom.
- Classroom archiving is not reversible in the current UI; it hides the room while retaining its records.
- Applying a teacher's random split replaces that set's current groups and memberships after confirmation. If configured capacity is smaller than the active roster, excess students stay unassigned.
- Permanent removal has no in-app undo. If file unlink fails, startup reconciliation handles the staged `.deleting` file after it is at least 24 hours old.

## Open questions

- Should archived classrooms be restorable from the UI?
- Should changing a student name preserve earlier names on past attendance reports?
