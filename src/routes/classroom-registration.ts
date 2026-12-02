import { Elysia, t } from "elysia";
import type postgres from "postgres";
import { requireActor } from "../auth/session";
import type { RegistrationMode } from "../classroom-entry";
import { sql } from "../db/client";
import { HttpError } from "../http-error";
import { checkRequestOrigin, cleanText, googleWorkspaceDomain } from "../security";

const uuid = t.String({ pattern: "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$" });
const classroomParams = t.Object({ classroomId: uuid });
const publicPath = "/public/classrooms/:classroomId/registration";
const requestsPath = "/classrooms/:classroomId/registration";
const limitPerMinute = 120;
const pendingLimit = 200;

async function registrationRoom(db: postgres.ISql, id: string, ownerId?: string, lock?: "share" | "write") {
  const [room] = await db<{ name: string; mode: RegistrationMode; rateLimited: boolean }[]>`
    SELECT name, registration_mode AS mode,
      COALESCE(registration_window_started_at > statement_timestamp() - INTERVAL '1 minute'
        AND registration_window_count >= ${limitPerMinute}, false) AS "rateLimited"
    FROM classroom.classrooms
    WHERE id = ${id} AND archived_at IS NULL AND NOT is_test
      ${ownerId ? db`AND owner_id = ${ownerId}` : db``}
    ${lock === "write" ? db`FOR NO KEY UPDATE` : lock === "share" ? db`FOR SHARE` : db``}
  `;
  if (!room) throw new HttpError(404, "ไม่พบห้องเรียนนี้");
  return room;
}

export const classroomRegistrationRoutes = new Elysia({ prefix: "/api" })
  .get(publicPath, async ({ params, set }) => {
    set.headers["cache-control"] = "no-store";
    const room = await registrationRoom(sql, params.classroomId);
    return room.mode === "roster" ? { mode: room.mode } : { mode: room.mode, name: room.name };
  }, { params: classroomParams })
  .post(publicPath, async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const displayName = cleanText(body.displayName, 120);
    const code = body.studentCode.trim();
    if (!/^[0-9]{1,50}$/.test(code)) throw new HttpError(422, "กรุณากรอกรหัสนักเรียนเป็นตัวเลข");
    const classroomId = params.classroomId;
    return sql.begin(async (tx) => {
      // The classroom row serializes submissions and keeps the minute limit independent of reviews.
      const room = await registrationRoom(tx, classroomId, undefined, "write");
      if (room.mode !== "open") throw new HttpError(409, "ห้องเรียนนี้ปิดรับคำขอเข้าห้องเรียน");
      const [{ count }] = await tx<{ count: number }[]>`
        SELECT count(*)::int AS count FROM classroom.registration_requests WHERE classroom_id = ${classroomId}
      `;
      if (room.rateLimited || count >= pendingLimit) throw new HttpError(429, "รับคำขอไม่ได้ชั่วคราว กรุณาลองใหม่ในอีกสักครู่หรือติดต่อคุณครู");
      const [duplicate] = await tx`
        SELECT 1 FROM classroom.registration_requests WHERE classroom_id = ${classroomId} AND student_code = ${code}
        UNION ALL
        SELECT 1 FROM classroom.students WHERE classroom_id = ${classroomId} AND student_code = ${code}
          AND archived_at IS NULL AND (account_id IS NOT NULL OR registration_approved_email = email)
        LIMIT 1
      `;
      if (duplicate) return { ok: true };
      await tx`INSERT INTO classroom.registration_requests (classroom_id, student_code, display_name)
        VALUES (${classroomId}, ${code}, ${displayName})`;
      await tx`UPDATE classroom.classrooms SET
        registration_window_count = CASE WHEN registration_window_started_at > statement_timestamp() - INTERVAL '1 minute'
          THEN registration_window_count + 1 ELSE 1 END,
        registration_window_started_at = CASE WHEN registration_window_started_at > statement_timestamp() - INTERVAL '1 minute'
          THEN registration_window_started_at ELSE statement_timestamp() END
        WHERE id = ${classroomId}`;
      return { ok: true };
    });
  }, { params: classroomParams, body: t.Object({
    displayName: t.String({ minLength: 1, maxLength: 120 }),
    studentCode: t.String({ minLength: 1, maxLength: 50 }),
  }) })
  .get(requestsPath, async ({ params, request, set }) => {
    const teacher = await requireActor(request);
    set.headers["cache-control"] = "no-store";
    return sql.begin(async (tx) => {
      const room = await registrationRoom(tx, params.classroomId, teacher.id, "share");
      const requests = await tx`
        SELECT r.id, r.display_name AS "displayName", r.student_code AS "studentCode", r.created_at AS "createdAt",
          COALESCE(s.email, r.student_code || '@' || ${googleWorkspaceDomain()}) AS "schoolEmail",
          CASE WHEN s.id IS NOT NULL THEN jsonb_build_object(
            'id', s.id, 'displayName', s.display_name, 'studentNumber', s.student_number, 'archived', s.archived_at IS NOT NULL,
            'email', s.email
          ) END AS "rosterMatch"
        FROM classroom.registration_requests r
        LEFT JOIN classroom.students s ON s.classroom_id = r.classroom_id AND s.student_code = r.student_code
        WHERE r.classroom_id = ${params.classroomId} ORDER BY r.created_at, r.id
      `;
      return { mode: room.mode, requests };
    });
  }, { params: classroomParams })
  .put(requestsPath, async ({ params, request, body }) => {
    checkRequestOrigin(request);
    const teacher = await requireActor(request);
    return sql.begin(async (tx) => {
      const room = await registrationRoom(tx, params.classroomId, teacher.id, "write");
      if (room.mode === "roster" && !body.open) throw new HttpError(409, "ห้องเรียนนี้ยังไม่เปิดรับสมัคร");
      const mode: RegistrationMode = body.open ? "open" : "paused";
      await tx`UPDATE classroom.classrooms SET registration_mode = ${mode} WHERE id = ${params.classroomId}`;
      return { mode };
    });
  }, { params: classroomParams, body: t.Object({ open: t.Boolean() }) })
  .post(requestsPath + "/:requestId", async ({ params, request, body }) => {
    checkRequestOrigin(request);
    const teacher = await requireActor(request);
    const { classroomId, requestId } = params;
    try {
      return await sql.begin(async (tx) => {
        const room = await registrationRoom(tx, classroomId, teacher.id, "share");
        if (room.mode === "roster") throw new HttpError(409, "ห้องเรียนนี้ยังไม่เปิดรับสมัคร");
        const [application] = await tx<{ displayName: string; studentCode: string }[]>`
          SELECT display_name AS "displayName", student_code AS "studentCode" FROM classroom.registration_requests
          WHERE classroom_id = ${classroomId} AND id = ${requestId} FOR UPDATE
        `;
        if (!application) throw new HttpError(404, "ไม่พบคำขอนี้ อาจมีการตรวจสอบแล้ว");
        if (body.approve) {
          const [student] = await tx<{ id: string; email: string | null; archived: boolean; accountId: string | null; accountEmail: string | null }[]>`
            SELECT s.id, s.email, s.archived_at IS NOT NULL AS archived, s.account_id AS "accountId", a.email AS "accountEmail"
            FROM classroom.students s LEFT JOIN classroom.student_accounts a ON a.id = s.account_id
            WHERE s.classroom_id = ${classroomId} AND s.student_code = ${application.studentCode} FOR UPDATE OF s
          `;
          if (student?.archived) throw new HttpError(409, "กู้คืนรายชื่อนักเรียนจากคลังก่อนอนุมัติ");
          const expected = body.rosterMatch;
          if ((student?.id ?? null) !== (expected?.id ?? null) || (student?.email ?? null) !== (expected?.email ?? null)) {
            throw new HttpError(409, "รายชื่อนักเรียนเปลี่ยนแล้ว กรุณาโหลดคำขอใหม่ก่อนอนุมัติ");
          }
          const domain = googleWorkspaceDomain();
          const email = student?.email ?? `${application.studentCode}@${domain}`;
          if (!email.endsWith("@" + domain) || (student?.accountId && student.accountEmail !== email)) {
            throw new HttpError(409, "ตรวจสอบอีเมลโรงเรียนหรือบัญชีที่เชื่อมกับรายชื่อนักเรียนก่อนอนุมัติ");
          }
          if (student) {
            await tx`UPDATE classroom.students SET email = ${email}, registration_approved_email = ${email} WHERE id = ${student.id}`;
          } else {
            await tx`INSERT INTO classroom.students (classroom_id, student_code, display_name, email, registration_approved_email)
              VALUES (${classroomId}, ${application.studentCode}, ${application.displayName}, ${email}, ${email})`;
          }
        }
        await tx`DELETE FROM classroom.registration_requests WHERE classroom_id = ${classroomId} AND id = ${requestId}`;
        return { ok: true };
      });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "23505") {
        throw new HttpError(409, "รหัสนักเรียนหรืออีเมลซ้ำในห้องเรียน กรุณาตรวจสอบรายชื่อก่อนอนุมัติ");
      }
      throw error;
    }
  }, {
    params: t.Object({ classroomId: uuid, requestId: uuid }),
    body: t.Union([
      t.Object({ approve: t.Literal(true), rosterMatch: t.Nullable(t.Object({ id: uuid, email: t.Nullable(t.String({ maxLength: 254 })) })) }),
      t.Object({ approve: t.Literal(false) }),
    ]),
  });
