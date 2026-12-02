import type postgres from "postgres";

export async function lockAttendanceDay(db: postgres.ISql, classroomId: string, studentId: string, date: string) {
  await db`SELECT pg_advisory_xact_lock(hashtextextended(${"daily-attendance:" + classroomId + ":" + studentId + ":" + date}, 0))`;
}

// The caller holds the lesson and day locks and has checked the student's membership.
export async function recordArrival(db: postgres.ISql, classroomId: string, studentId: string, date: string,
  at: string, source: "browser" | "check-in" | "submission") {
  const [recorded] = await db`
    INSERT INTO classroom.attendance_presence
      (classroom_id, student_id, attendance_date, first_arrival_at, arrival_source)
    VALUES (${classroomId}, ${studentId}, ${date}::date, ${at}::timestamptz, ${source})
    ON CONFLICT (student_id, attendance_date) DO NOTHING RETURNING student_id
  `;
  if (!recorded) return;
  await db`
    INSERT INTO classroom.attendance (classroom_id, student_id, attendance_date, status, source)
    SELECT classroom_id, ${studentId}, lesson_date,
      CASE WHEN ${at}::timestamptz <= starts_at + grace_minutes * INTERVAL '1 minute' THEN 'present' ELSE 'late' END,
      'automatic'
    FROM classroom.lessons WHERE classroom_id = ${classroomId} AND lesson_date = ${date}::date
    ON CONFLICT (student_id, attendance_date) DO NOTHING
  `;
}
