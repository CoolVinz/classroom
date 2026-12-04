# MOD-011 — Teacher Utilities

Coupling is MEDIUM. Risk is MEDIUM.

Open **เครื่องมือครู** in the teacher sidebar. Classroom tools use the selected classroom.

- **รหัส QR** generates codes in the browser. **บันทึก QR** saves the link and title to the teacher's account. Reopen a saved entry to edit, project, download, copy, or delete it. The QR encodes the destination directly.
- **จับเวลาถอยหลัง** has 1, 3, 5 and 10-minute presets and a custom duration. A timer uses a wall-clock deadline and survives navigation in the same browser tab.
- **กระดานฉาย** saves an agenda, instructions, and a warm-up prompt for the selected classroom. The teacher can project the board as formatted plain text.

`web/src/ClassroomUtilities.tsx` opens the tools. `src/routes/teacher-tools.ts` handles private QR history and classroom boards. Migration `044_teacher_projection_tools.sql` creates the storage. Route coverage is in `src/student-workflow.test.ts`.
