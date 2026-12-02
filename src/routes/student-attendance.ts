import { lockAttendanceDay, recordArrival } from "../attendance-arrival";
import { Elysia, t } from "elysia";
import { requireStudent } from "../auth/session";
import { sql } from "../db/client";
import { HttpError } from "../http-error";
import { checkRequestOrigin, validCalendarDate } from "../security";

export const studentAttendanceRoutes = new Elysia({ prefix: "/api/student" })
  .get("/lessons", async ({ request, set }) => {
    set.headers["cache-control"] = "no-store";
    const actor = await requireStudent(request);
    return sql`
      SELECT l.classroom_id AS "classroomId", c.name AS "classroomName",
        to_char(l.lesson_date, 'YYYY-MM-DD') AS date, l.starts_at AS "startsAt", l.ends_at AS "endsAt",
        l.grace_minutes AS "graceMinutes", p.first_arrival_at AS "firstArrivalAt",
        p.last_seen_at AS "lastSeenAt", p.visible_seconds AS "visibleSeconds",
        a.status AS "attendanceStatus", p.arrival_source AS "arrivalSource",
        (EXTRACT(EPOCH FROM statement_timestamp()) * 1000)::float8 AS "serverNow"
      FROM classroom.lessons l
      JOIN classroom.classrooms c ON c.id = l.classroom_id
      JOIN classroom.students s ON s.classroom_id = c.id AND s.account_id = ${actor.id}
      LEFT JOIN classroom.attendance_presence p ON p.classroom_id = l.classroom_id
        AND p.student_id = s.id AND p.attendance_date = l.lesson_date
      LEFT JOIN classroom.attendance a ON a.classroom_id = l.classroom_id
        AND a.student_id = s.id AND a.attendance_date = l.lesson_date
      WHERE s.archived_at IS NULL AND c.archived_at IS NULL AND l.cancelled_at IS NULL
        AND l.lesson_date = (NOW() AT TIME ZONE 'Asia/Bangkok')::date
      ORDER BY l.starts_at, c.name
    `;
  })
  .post("/classrooms/:classroomId/attendance/presence", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireStudent(request);
    if (!validCalendarDate(body.lessonDate)) throw new HttpError(422, "วันที่ไม่ถูกต้อง");

    const result = await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${"presence-account:" + actor.id}, 0))`;
      const [lesson] = await tx<{ startsAt: Date; endsAt: Date; finalizedAt: Date | null }[]>`
        SELECT starts_at AS "startsAt", ends_at AS "endsAt", finalized_at AS "finalizedAt"
        FROM classroom.lessons
        WHERE classroom_id = ${params.classroomId} AND lesson_date = ${body.lessonDate}::date
          AND cancelled_at IS NULL
        FOR UPDATE
      `;
      const [member] = lesson ? await tx<{ studentId: string }[]>`
        SELECT s.id AS "studentId" FROM classroom.students s
        JOIN classroom.classrooms c ON c.id = s.classroom_id
        WHERE s.classroom_id = ${params.classroomId} AND s.account_id = ${actor.id}
          AND s.archived_at IS NULL AND c.archived_at IS NULL
        FOR SHARE OF s, c
      ` : [];
      if (!lesson || !member) throw new HttpError(404, "ไม่พบคาบเรียนนี้หรือไม่มีสิทธิ์เข้าเรียน");
      const { studentId } = member;
      await lockAttendanceDay(tx, params.classroomId, studentId, body.lessonDate);
      const [presence] = await tx<{ activeView: string | null; lastSequence: number; lastHeartbeatEpoch: number | null }[]>`
        SELECT active_view AS "activeView", last_sequence AS "lastSequence",
          EXTRACT(EPOCH FROM last_heartbeat_at)::float8 AS "lastHeartbeatEpoch"
        FROM classroom.attendance_presence WHERE student_id = ${studentId} AND attendance_date = ${body.lessonDate}::date
      `;
      const [{ at, now }] = await tx<{ at: string; now: number }[]>`
        SELECT time::text AS at, EXTRACT(EPOCH FROM time)::float8 AS now FROM (SELECT clock_timestamp() AS time) measured
      `;
      const sameView = presence?.activeView === body.viewId;
      const heartbeat = presence?.lastHeartbeatEpoch;
      const gap = heartbeat == null ? Infinity : now - heartbeat;
      const liveLease = !!presence?.activeView && gap <= 45;
      const arriving = body.active || body.checkIn;
      if (arriving) {
        if (lesson.finalizedAt || now * 1000 < +lesson.startsAt || now * 1000 >= +lesson.endsAt) {
          throw new HttpError(409, "ขณะนี้อยู่นอกเวลาเช็กชื่อของคาบเรียน");
        }
        const [other] = await tx`
          SELECT 1 FROM classroom.attendance_presence p
          JOIN classroom.students s ON s.id = p.student_id AND s.classroom_id = p.classroom_id
          JOIN classroom.classrooms c ON c.id = p.classroom_id
          WHERE s.account_id = ${actor.id} AND s.archived_at IS NULL AND c.archived_at IS NULL
            AND p.active_view IS NOT NULL AND p.last_heartbeat_at > ${at}::timestamptz - INTERVAL '45 seconds'
            AND NOT (p.student_id = ${studentId} AND p.attendance_date = ${body.lessonDate}::date)
        `;
        if (other) return { accepted: false, reason: "another-classroom" };
        if (liveLease && !sameView && !body.checkIn) return { accepted: false, reason: "another-window" };
        if (sameView && (presence?.lastSequence ?? 0) >= body.sequence && !body.checkIn) {
          return { accepted: false, reason: "stale" };
        }
        if (!presence) {
          await recordArrival(tx, params.classroomId, studentId, body.lessonDate, at, body.checkIn ? "check-in" : "browser");
        }
      } else if (!sameView || (presence?.lastSequence ?? 0) >= body.sequence) {
        return { accepted: false, reason: "stale" };
      }

      if (!body.checkIn) {
        const credited = sameView && heartbeat != null && gap <= 45
          ? Math.max(0, Math.floor(Math.min(now, +lesson.endsAt / 1000) - heartbeat)) : 0;
        await tx`
          UPDATE classroom.attendance_presence SET visible_seconds = visible_seconds + ${credited},
            last_seen_at = LEAST(${at}::timestamptz, ${lesson.endsAt}::timestamptz),
            active_view = ${body.active ? body.viewId : null}::uuid,
            last_sequence = ${body.sequence}, last_heartbeat_at = ${at}::timestamptz
          WHERE student_id = ${studentId} AND attendance_date = ${body.lessonDate}::date
        `;
      }

      const [current] = await tx<{ firstArrivalAt: string; lastSeenAt: string | null; visibleSeconds: number; arrivalSource: string; attendanceStatus: string | null }[]>`
        SELECT p.first_arrival_at AS "firstArrivalAt", p.last_seen_at AS "lastSeenAt",
          p.visible_seconds AS "visibleSeconds", p.arrival_source AS "arrivalSource", a.status AS "attendanceStatus"
        FROM classroom.attendance_presence p
        LEFT JOIN classroom.attendance a ON a.student_id = p.student_id AND a.attendance_date = p.attendance_date
        WHERE p.student_id = ${studentId} AND p.attendance_date = ${body.lessonDate}::date
      `;
      return { accepted: true, ...current };
    });
    return result;
  }, { body: t.Object({
    lessonDate: t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
    viewId: t.String({ format: "uuid" }),
    sequence: t.Integer({ minimum: 1, maximum: 2147483647 }),
    active: t.Boolean(),
    checkIn: t.Optional(t.Literal(true)),
  }) });
