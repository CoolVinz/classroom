# MOD-011 — Teacher Utilities

Coupling is MEDIUM. Risk is MEDIUM.

Open **เครื่องมือครู** in the teacher sidebar. Classroom tools use the selected classroom.

- **รหัส QR** generates codes in the browser. **บันทึก QR** saves the link and title to the teacher's account. Reopen a saved entry to edit, project, download, copy, or delete it. The QR encodes the destination directly.
- **จับเวลาถอยหลัง** has 1, 3, 5 and 10-minute presets and a custom duration. A timer uses a wall-clock deadline and survives navigation in the same browser tab.
- **กระดานฉาย** saves an agenda, instructions, and a warm-up prompt for the selected classroom. The teacher can project the board as formatted plain text.
- **คิวขอความช่วยเหลือ** opens a class queue for signed-in students. They see only their own waiting position, and the teacher starts or resolves each request. Closing a queue stops new requests.
- **คลังข้อความให้คะแนน** stores private feedback snippets. Append a snippet to an assignment review before saving the assessment draft.
- Assignments can include up to 12 one-line items under **รายการตรวจก่อนส่ง**. Students can check the reminders in their assignment view and submit with unchecked items.
- **ผังที่นั่ง** assigns the current roster to a numbered grid. Selecting a student already at another seat swaps the two occupants. Archiving a student frees their seat.
- **ยืมคืนอุปกรณ์** uses the teacher's shared inventory across classrooms. An asset has at most one open loan. Returns stay available for archived classrooms or borrowers. Removing a student removes their identity from loan history.
- Equipment can have maintenance incidents. An item with an open repair cannot be checked out; teachers can close the incident with a repair note. Existing loan records remain separate from maintenance.
- **หมุนฐานปฏิบัติการ** snapshots nonempty groups from the chosen group set and rotates them through the teacher's named stations. Excess groups wait in turn. The timer displays expiry and the teacher advances each round.
- **นับการมีส่วนร่วม** keeps private daily counts for answered, presented, and helped. It defaults to the current date in Asia/Bangkok. Archived students' existing counts remain visible on dates with recorded participation.

`web/src/ClassroomUtilities.tsx` opens the tools. `src/routes/teacher-tools.ts` handles private QR history and classroom boards. Migration `044_teacher_projection_tools.sql` creates the storage. Route coverage is in `src/student-workflow.test.ts`.

Migration `045_teacher_classroom_support.sql` and `src/routes/classroom-support.ts` cover help requests and feedback. The assignment checklist extends the existing assignment endpoints.

Migration `046_teacher_roster_tools.sql` and `src/routes/roster-tools.ts` cover seating, equipment, rotations, and participation.

Migration `049_maintenance_project_journals.sql` adds equipment maintenance history and blocks new checkout while an item has an open repair.
