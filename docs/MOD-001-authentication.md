# MOD-001 — Authentication and Teacher Accounts

**Status:** Implemented
**Coupling:** HIGH
**Risk:** HIGH

## Purpose and behavior

Authenticate owner and teacher accounts with passwords. Students use verified Google Workspace accounts or a student ID and password in classrooms configured for that method. A student's verified school email links eligible roster rows in Google classrooms.

## Workflows

- Teachers and owners sign in by username/password; students use Google's redirect sign-in button. Sign out revokes the current session.
- Create the initial owner through a one-time CLI or first-start environment seed.
- Owner creates a teacher login, disables/enables it, or sets a new password.
- Google ID tokens are verified for signature, audience, issuer, expiry, verified email, and the configured Workspace `hd` claim. A school email suffix alone is not sufficient.
- First sign-in reuses a matching legacy student account when it has no conflicting Google subject, then attaches eligible active roster rows in a transaction. A conflicting account or roster link is rejected; accounts are never merged.
- New student accounts are created only when an active, nonarchived classroom roster row matches the verified school email. Later sign-ins by the same Google subject continue only while an active classroom membership exists.
- The student home calls `POST /api/student/classrooms/refresh` on entry and on request. A valid student session can link new active roster entries using its Google account's verified school email. The transaction skips existing or conflicting links and returns every active linked classroom, including classrooms without assignments.
- Google sign-in and classroom refresh share the approval rule in `src/roster-linking.ts`. If classroom self-registration is enabled, a new link requires a teacher-approved roster email. Application forms use the classroom link without issuing an account or session. See MOD-002.
- Teacher and student sessions are stored in separate tables; a student session cannot authorize teacher APIs. The one-time migration clears existing student sessions and invitation/reset tokens while preserving teacher sessions and historical password hashes.
- Password classrooms use the classroom link for sign-in. Teachers verify applications in person and approve each student before the submitted password can be used. Unscoped legacy student password and invitation endpoints return HTTP 410.
- The teacher can issue a private password reset link for an active password account. It expires in 30 minutes, a new link replaces the previous one, and a successful reset revokes that account's sessions.
- The Owner can issue a single-use sign-in link to a dummy student in an explicitly marked test classroom. A link expires in ten minutes and creates a two-hour `student_sessions` row. Opening `/tester` displays a confirmation button before redeeming the token. Active browser sessions must sign out or use a separate profile. Generating a link supersedes the previous unused link, and redeeming it invalidates the tester's previous session. Revocation and archival invalidate unused links and sessions.

## Business rules

- Username is normalized to lowercase; owner provisioning and teacher creation require a 3–40 character username using lowercase letters, digits, dot, dash, or underscore.
- Teacher and classroom student passwords require at least 12 characters and are hashed with Argon2id. A password account belongs to one classroom. Historical unscoped student password hashes are unused.
- The database permits at most one owner account. Only an owner can manage teacher accounts.
- Sessions are random 32-byte tokens in HttpOnly, SameSite=Lax cookies. Standard sessions expire in 14 days and test student sessions expire in two hours. Production cookies use Secure. PostgreSQL stores SHA-256 hashes of session tokens and tester links.
- Google's double-submit `g_csrf_token` cookie/body pair is checked on the cross-site redirect callback. The callback does not use the app's same-origin check because Google posts directly to it.
- Teacher login throttling uses process-local memory keyed by username.
- Student access is limited to active classroom roster rows linked to the account. Archiving a student or classroom removes that membership from student APIs and clears its active attendance-tracking lease.
- Student quiz links preserve a validated same-origin `/quizzes/<id>` return route through Google redirect sign-in. Quiz APIs recheck active roster membership; see MOD-006.
- Gallery tickets bind a single Colyseus connection to the current teacher/student session and active classroom membership. The separate service consumes each short-lived ticket once and periodically disconnects revoked sessions or memberships; see MOD-007.

## Dependencies and consumers

**dependencies:** `src/db/client.ts`, DAT-001, `src/security.ts`
**used_by:** MOD-002, MOD-003, MOD-004, MOD-005, MOD-006, MOD-007; every protected API route

**Code Map:**

```text
UI: web/src/App.tsx (teacher/Google student login, TeacherAdmin)
API: src/routes/auth.ts, src/routes/student-auth.ts, src/routes/student-password.ts, src/routes/teachers.ts
Session/access checks: src/auth/session.ts, src/routes/student-coursework.ts
Input and origin checks: src/security.ts
Database: src/db/migrations/001_initial.sql (teachers, sessions), 003_student_submissions.sql (student accounts, sessions, tokens), 004_google_student_auth.sql (Google subject, passwordless accounts, email backfill, session/token invalidation)
Test classroom sign-in: src/routes/test-students.ts, web/src/TestStudentAccess.tsx, migration 036_test_classrooms.sql, src/test-students.integration.ts
Tests: src/student-workflow.test.ts, src/classroom-password.integration.ts (optional PostgreSQL integration; set CLASSROOM_TEST_DATABASE_URL)
```

## Technical debt and warnings

- A live Google sign-in test requires the school's OAuth client, authorized callback, and Google Workspace policy approval.
- Login throttling is an in-memory counter per account identifier and resets on process restart; it is not shared between replicas.
- Initial owner seed variables must be removed after first account creation.
- Initial owner self-service password change is not implemented.

## Open questions

- Should the owner be able to change their own password in the app?
- Which Google Workspace administrator approval steps apply to Banjan School's student accounts?
