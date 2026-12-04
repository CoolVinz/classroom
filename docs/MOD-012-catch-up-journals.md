# MOD-012 — Catch-up Cards and Assignment Journals

**Status:** Implemented
**Coupling:** MEDIUM
**Risk:** MEDIUM

## Purpose and behavior

Teachers create catch-up cards for students who missed a class. The card can link to active classroom assignments and published lessons. The attendance date and absent-student list help the teacher choose recipients; the teacher explicitly selects the students and content before sending. Cards can be edited with a revision check or withdrawn. Students see only cards addressed to their active roster membership.

Students may write private reflection notes on an assignment and attach up to five screenshots per entry. Only the author and the teacher who owns that classroom can read them. Journals are separate from submitted work, grading, and missing-work status. Students can edit or delete their own entries and images. The teacher sees a journal from that student's assignment review.

## Dependencies and consumers

**dependencies:** MOD-001, MOD-002, MOD-003, MOD-004, MOD-005, DAT-001
**used_by:** MOD-011 teacher tools, student assignment portal

**Code Map:**

```text
Teacher catch-up cards: web/src/CatchUpCards.tsx, src/routes/catch-up-cards.ts
Student catch-up list: web/src/StudentPortal.tsx, src/routes/catch-up-cards.ts
Student and teacher assignment journal: web/src/AssignmentJournal.tsx, web/src/AssignmentAssessment.tsx
Journal API and image cleanup: src/routes/journals.ts, src/file-storage.ts
Classroom utilities entry point: web/src/ClassroomUtilities.tsx
Schema: src/db/migrations/048_rubrics_catch_up_cards.sql, src/db/migrations/049_maintenance_project_journals.sql
Integration coverage: src/student-workflow.test.ts
```

## Data, privacy, and storage

Catch-up cards and selected recipients/items are classroom-scoped. Foreign keys prevent choosing another classroom's student, assignment, or lesson. Withdrawn cards remain in teacher history but are no longer visible to students.

Journal entries are keyed to the assignment, classroom, and roster student. Journal screenshots use the existing private file table, storage UUIDs, upload volume, quota, and staged deletion/recovery flow. They are not served through public lesson or gallery routes.

## Technical debt and warnings

- Journal entries have no teacher comments, reactions, or export workflow.
- Catch-up cards are sent manually; there are no automatic reminders or delivery notifications.
- Journal deletion removes the entry and its screenshots without an in-app undo.

## Open questions

- Should students be able to submit a journal as part of assessed work, or must reflection remain private and ungraded?
- Should teachers receive catch-up reminders or be able to send one card to a whole absence group with one confirmation?
