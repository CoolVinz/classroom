import type postgres from "postgres";

// Lock the enrollment setting before considering any roster rows for automatic linkage.
export async function rosterRoomsForEmail(db: postgres.ISql, email: string) {
  const rooms = await db<{ id: string }[]>`
    SELECT c.id FROM classroom.classrooms c
    WHERE c.archived_at IS NULL AND NOT c.is_test AND c.student_auth_mode = 'google' AND EXISTS (
      SELECT 1 FROM classroom.students s WHERE s.classroom_id = c.id AND s.archived_at IS NULL AND s.email = ${email}
    )
    ORDER BY c.id FOR SHARE OF c
  `;
  return rooms.map(({ id }) => id);
}

export async function linkApprovedRosterRows(db: postgres.ISql, accountId: string, email: string, rooms: string[]) {
  await db`
    UPDATE classroom.students AS candidate SET account_id = ${accountId}
    FROM classroom.classrooms AS c
    WHERE candidate.classroom_id = c.id AND c.id = ANY(${rooms}::uuid[])
      AND candidate.archived_at IS NULL AND candidate.account_id IS NULL AND candidate.email = ${email}
      AND (c.registration_mode = 'roster' OR candidate.registration_approved_email = ${email})
      AND NOT EXISTS (
        SELECT 1 FROM classroom.students AS linked
        WHERE linked.classroom_id = c.id AND linked.account_id = ${accountId}
      )
  `;
}
