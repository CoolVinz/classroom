import { randomBytes } from "node:crypto";
import { Elysia, t } from "elysia";
import { createStudentSession, hashToken, requireActor, sessionCookie } from "../auth/session";
import { sql } from "../db/client";
import { HttpError } from "../http-error";
import { checkRequestOrigin } from "../security";
import { hashStudentPassword, studentIdPattern, verifyStudentPassword } from "../student-password";

const uuid = t.String({ format: "uuid" });
const attempts = new Map<string, { count: number; expires: number }>();
const invalidLogin = () => new HttpError(401, "รหัสนักเรียนหรือรหัสผ่านไม่ถูกต้อง");
const invalidReset = () => new HttpError(404, "ลิงก์หมดอายุหรือถูกใช้แล้ว กรุณาขอลิงก์ใหม่จากครู");

function throttle(key: string, max: number, duration: number) {
  const now = Date.now();
  let entry = attempts.get(key);
  if (!entry || entry.expires <= now) {
    if (attempts.size >= 4096) {
      for (const [id, record] of attempts) if (record.expires <= now) attempts.delete(id);
      if (attempts.size >= 4096 && !attempts.has(key)) throw new HttpError(429, "กรุณาลองใหม่ในอีกสักครู่");
    }
    entry = { count: 0, expires: now + duration };
    attempts.set(key, entry);
  }
  if (entry.count >= max) throw new HttpError(429, "ลองเข้าสู่ระบบอีกครั้งในอีกสักครู่");
  entry.count++;
}

export const studentPasswordRoutes = new Elysia({ prefix: "/api" })
  .post("/auth/student/classrooms/:classroomId/password", async ({ params, request, body, set }) => {
    checkRequestOrigin(request);
    const classroomId = params.classroomId.toLowerCase();
    const code = body.studentCode.trim();
    if (!studentIdPattern.test(code)) throw invalidLogin();
    const [room] = await sql`SELECT 1 FROM classroom.classrooms
      WHERE id = ${classroomId} AND archived_at IS NULL AND student_auth_mode = 'password'`;
    if (!room) throw invalidLogin();
    throttle(classroomId, 120, 60_000);
    const key = classroomId + ":" + code;
    throttle(key, 5, 5 * 60_000);
    const [credential] = await sql<{ accountId: string; passwordHash: string }[]>`
      SELECT a.id AS "accountId", a.password_hash AS "passwordHash"
      FROM classroom.students s JOIN classroom.student_accounts a ON a.id = s.account_id AND a.password_classroom_id = s.classroom_id
      WHERE s.classroom_id = ${classroomId} AND s.student_code = ${code} AND s.archived_at IS NULL
    `;
    const matches = await verifyStudentPassword(body.password, credential?.passwordHash);
    if (!credential || !matches) throw invalidLogin();

    const token = await sql.begin(async (tx) => {
      const [student] = await tx`
        SELECT s.id FROM classroom.students s JOIN classroom.classrooms c ON c.id = s.classroom_id
        WHERE s.classroom_id = ${classroomId} AND s.student_code = ${code} AND s.account_id = ${credential.accountId}
          AND s.archived_at IS NULL AND c.archived_at IS NULL AND c.student_auth_mode = 'password'
        FOR SHARE OF s, c
      `;
      if (!student) throw invalidLogin();
      const [account] = await tx`SELECT id FROM classroom.student_accounts
        WHERE id = ${credential.accountId} AND password_hash = ${credential.passwordHash} FOR SHARE`;
      if (!account) throw invalidLogin();
      return createStudentSession(credential.accountId, tx);
    });
    attempts.delete(key);
    set.headers["set-cookie"] = sessionCookie(token);
    set.headers["cache-control"] = "no-store";
    return { ok: true };
  }, { params: t.Object({ classroomId: uuid }), body: t.Object({
    studentCode: t.String({ minLength: 1, maxLength: 50 }),
    password: t.String({ minLength: 1, maxLength: 200 }),
  }) })
  .post("/classrooms/:classroomId/students/:studentId/password-reset-link", async ({ params, request, set }) => {
    checkRequestOrigin(request);
    const teacher = await requireActor(request);
    const token = randomBytes(32).toString("base64url");
    await sql.begin(async (tx) => {
      const [student] = await tx<{ accountId: string }[]>`
        SELECT a.id AS "accountId" FROM classroom.students s JOIN classroom.classrooms c ON c.id = s.classroom_id
        JOIN classroom.student_accounts a ON a.id = s.account_id AND a.password_classroom_id = c.id
        WHERE c.id = ${params.classroomId} AND s.id = ${params.studentId} AND c.owner_id = ${teacher.id}
          AND c.archived_at IS NULL AND s.archived_at IS NULL AND c.student_auth_mode = 'password'
        FOR UPDATE OF s FOR SHARE OF c
      `;
      if (!student) throw new HttpError(404, "ไม่พบบัญชีนักเรียนนี้");
      await tx`INSERT INTO classroom.student_password_reset_links (account_id, token_hash, expires_at)
        VALUES (${student.accountId}, ${hashToken(token)}, clock_timestamp() + INTERVAL '30 minutes')
        ON CONFLICT (account_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at`;
    });
    set.headers["cache-control"] = "no-store";
    return { path: "/student/password-setup#" + token };
  }, { params: t.Object({ classroomId: uuid, studentId: uuid }) })
  .post("/auth/student/classroom-password-reset", async ({ body, request, set }) => {
    checkRequestOrigin(request);
    const tokenHash = hashToken(body.token);
    const [link] = await sql<{ accountId: string }[]>`
      SELECT account_id AS "accountId" FROM classroom.student_password_reset_links
      WHERE token_hash = ${tokenHash} AND expires_at > clock_timestamp()
    `;
    if (!link) throw invalidReset();
    const hash = await hashStudentPassword(body.password);
    const classroomId = await sql.begin(async (tx) => {
      const [student] = await tx<{ classroomId: string }[]>`
        SELECT c.id AS "classroomId" FROM classroom.students s JOIN classroom.classrooms c ON c.id = s.classroom_id
        JOIN classroom.student_accounts a ON a.id = s.account_id AND a.password_classroom_id = c.id
        WHERE s.account_id = ${link.accountId} AND s.archived_at IS NULL AND c.archived_at IS NULL AND c.student_auth_mode = 'password'
        FOR UPDATE OF s FOR SHARE OF c
      `;
      if (!student) throw invalidReset();
      const [consumed] = await tx`DELETE FROM classroom.student_password_reset_links
        WHERE account_id = ${link.accountId} AND token_hash = ${tokenHash} AND expires_at > clock_timestamp() RETURNING account_id`;
      if (!consumed) throw invalidReset();
      await tx`UPDATE classroom.student_accounts SET password_hash = ${hash} WHERE id = ${link.accountId}`;
      await tx`DELETE FROM classroom.student_sessions WHERE account_id = ${link.accountId}`;
      await tx`UPDATE classroom.attendance_presence SET active_view = NULL
        WHERE student_id IN (SELECT id FROM classroom.students WHERE account_id = ${link.accountId})`;
      return student.classroomId;
    });
    set.headers["cache-control"] = "no-store";
    return { classroomId };
  }, { body: t.Object({ token: t.String({ pattern: "^[A-Za-z0-9_-]{43}$" }), password: t.String({ minLength: 12, maxLength: 200 }) }) });
