import { Elysia, t } from "elysia";
import type { ISql } from "postgres";
import { requireActor, requireStudent } from "../auth/session";
import { sql } from "../db/client";
import { HttpError } from "../http-error";
import { checkRequestOrigin, cleanText, validCalendarDate } from "../security";

const uuid = t.String({ format: "uuid" });
const params = t.Object({ classroomId: uuid });
const input = t.Object({
  attendanceDate: t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
  title: t.String({ minLength: 1, maxLength: 120 }), instructions: t.Optional(t.String({ maxLength: 2000 })),
  studentIds: t.Array(uuid, { minItems: 1, maxItems: 400 }), assignmentIds: t.Array(uuid, { maxItems: 200 }), lessonIds: t.Array(uuid, { maxItems: 200 }),
});
const editInput = t.Object({
  attendanceDate: t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
  title: t.String({ minLength: 1, maxLength: 120 }), instructions: t.Optional(t.String({ maxLength: 2000 })),
  studentIds: t.Array(uuid, { minItems: 1, maxItems: 400 }), assignmentIds: t.Array(uuid, { maxItems: 200 }), lessonIds: t.Array(uuid, { maxItems: 200 }),
  revision: t.Integer({ minimum: 1 }),
});

async function verifySelections(db: ISql, classroomId: string, body: { attendanceDate: string; studentIds: string[]; assignmentIds: string[]; lessonIds: string[] }) {
  if (!validCalendarDate(body.attendanceDate)) throw new HttpError(422, "วันที่ไม่ถูกต้อง");
  for (const [values, label] of [[body.studentIds, "นักเรียน"], [body.assignmentIds, "งาน"], [body.lessonIds, "บทเรียน"]] as const) {
    if (new Set(values).size !== values.length) throw new HttpError(422, `รายการ${label}ซ้ำกัน`);
  }
  const students = await db`SELECT id FROM classroom.students WHERE classroom_id = ${classroomId}
    AND archived_at IS NULL AND id = ANY(${body.studentIds}::uuid[])`;
  const assignments = body.assignmentIds.length ? await db`SELECT id FROM classroom.assignments WHERE classroom_id = ${classroomId}
    AND archived_at IS NULL AND id = ANY(${body.assignmentIds}::uuid[])` : [];
  const lessons = body.lessonIds.length ? await db`SELECT l.lesson_id AS id FROM classroom.classroom_lessons l
    JOIN classroom.lesson_pages p ON p.id = l.lesson_id
    WHERE l.classroom_id = ${classroomId} AND l.lesson_id = ANY(${body.lessonIds}::uuid[])
      AND p.published_blocks IS NOT NULL AND p.trashed_at IS NULL` : [];
  if (students.length !== body.studentIds.length || assignments.length !== body.assignmentIds.length || lessons.length !== body.lessonIds.length) {
    throw new HttpError(422, "เลือกนักเรียน งาน หรือบทเรียนที่ยังใช้งานได้ในห้องนี้เท่านั้น");
  }
}

async function replaceSelections(db: ISql, cardId: string, classroomId: string, body: { studentIds: string[]; assignmentIds: string[]; lessonIds: string[] }) {
  await db`DELETE FROM classroom.catch_up_card_recipients WHERE card_id = ${cardId}`;
  await db`DELETE FROM classroom.catch_up_card_items WHERE card_id = ${cardId}`;
  if (body.studentIds.length) await db`INSERT INTO classroom.catch_up_card_recipients (card_id, classroom_id, student_id)
    SELECT ${cardId}, ${classroomId}, id FROM classroom.students WHERE classroom_id = ${classroomId}
      AND archived_at IS NULL AND id = ANY(${body.studentIds}::uuid[])`;
  for (const assignmentId of body.assignmentIds) await db`INSERT INTO classroom.catch_up_card_items (card_id, classroom_id, assignment_id)
    VALUES (${cardId}, ${classroomId}, ${assignmentId})`;
  for (const lessonId of body.lessonIds) await db`INSERT INTO classroom.catch_up_card_items (card_id, classroom_id, lesson_id)
    VALUES (${cardId}, ${classroomId}, ${lessonId})`;
}

export const catchUpCardRoutes = new Elysia({ prefix: "/api" })
  .get("/classrooms/:classroomId/tools/catch-up", async ({ params, query, request, set }) => {
    const actor = await requireActor(request);
    if (!validCalendarDate(query.day)) throw new HttpError(422, "วันที่ไม่ถูกต้อง");
    const [room] = await sql`SELECT id FROM classroom.classrooms WHERE id = ${params.classroomId}
      AND owner_id = ${actor.id} AND archived_at IS NULL`;
    if (!room) throw new HttpError(404, "ไม่พบห้องเรียนนี้");
    set.headers["cache-control"] = "no-store";
    const [students, assignments, lessons, cards] = await Promise.all([
      sql`SELECT s.id, s.display_name AS name, s.student_number AS number,
        EXISTS (SELECT 1 FROM classroom.attendance a WHERE a.classroom_id = s.classroom_id AND a.student_id = s.id
          AND a.attendance_date = ${query.day}::date AND a.status = 'absent') AS absent
        FROM classroom.students s WHERE s.classroom_id = ${params.classroomId} AND s.archived_at IS NULL
        ORDER BY s.student_number NULLS LAST, s.display_name, s.id`,
      sql`SELECT id, title FROM classroom.assignments WHERE classroom_id = ${params.classroomId} AND archived_at IS NULL ORDER BY created_at DESC`,
      sql`SELECT p.id, p.published_title AS title FROM classroom.classroom_lessons l JOIN classroom.lesson_pages p ON p.id = l.lesson_id
        WHERE l.classroom_id = ${params.classroomId} AND p.published_blocks IS NOT NULL AND p.trashed_at IS NULL ORDER BY p.published_title, p.id`,
      sql`SELECT c.id, c.attendance_date::text AS "attendanceDate", c.title, c.instructions, c.revision, c.withdrawn_at AS "withdrawnAt",
        COALESCE((SELECT json_agg(r.student_id) FROM classroom.catch_up_card_recipients r WHERE r.card_id = c.id), '[]'::json) AS "studentIds",
        COALESCE((SELECT json_agg(i.assignment_id) FROM classroom.catch_up_card_items i WHERE i.card_id = c.id AND i.assignment_id IS NOT NULL), '[]'::json) AS "assignmentIds",
        COALESCE((SELECT json_agg(i.lesson_id) FROM classroom.catch_up_card_items i WHERE i.card_id = c.id AND i.lesson_id IS NOT NULL), '[]'::json) AS "lessonIds"
        FROM classroom.catch_up_cards c WHERE c.classroom_id = ${params.classroomId}
        ORDER BY c.withdrawn_at NULLS FIRST, c.created_at DESC`])
    return { students, assignments, lessons, cards };
  }, { params, query: t.Object({ day: t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }) }) })
  .post("/classrooms/:classroomId/tools/catch-up", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    const title = cleanText(body.title, 120);
    if (!title) throw new HttpError(422, "กรอกชื่อบัตรติดตามงาน");
    return sql.begin(async (tx) => {
      const [room] = await tx`SELECT id FROM classroom.classrooms WHERE id = ${params.classroomId}
        AND owner_id = ${actor.id} AND archived_at IS NULL FOR SHARE`;
      if (!room) throw new HttpError(404, "ไม่พบห้องเรียนนี้");
      await verifySelections(tx, params.classroomId, body);
      const [card] = await tx`INSERT INTO classroom.catch_up_cards (classroom_id, attendance_date, title, instructions)
        VALUES (${params.classroomId}, ${body.attendanceDate}::date, ${title}, ${body.instructions?.trim() ?? ""}) RETURNING id`;
      await replaceSelections(tx, card.id, params.classroomId, body);
      return { id: card.id };
    });
  }, { params, body: input })
  .put("/classrooms/:classroomId/tools/catch-up/:cardId", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    const title = cleanText(body.title, 120);
    if (!title) throw new HttpError(422, "กรอกชื่อบัตรติดตามงาน");
    return sql.begin(async (tx) => {
      const [card] = await tx`SELECT c.id FROM classroom.catch_up_cards c JOIN classroom.classrooms r ON r.id = c.classroom_id
        WHERE c.id = ${params.cardId} AND c.classroom_id = ${params.classroomId} AND r.owner_id = ${actor.id}
          AND r.archived_at IS NULL AND c.withdrawn_at IS NULL AND c.revision = ${body.revision} FOR UPDATE OF c`;
      if (!card) throw new HttpError(409, "บัตรติดตามงานเปลี่ยนแล้ว กรุณาโหลดใหม่");
      await verifySelections(tx, params.classroomId, body);
      await tx`UPDATE classroom.catch_up_cards SET attendance_date = ${body.attendanceDate}::date,
        title = ${title}, instructions = ${body.instructions?.trim() ?? ""}, revision = revision + 1, updated_at = NOW() WHERE id = ${card.id}`;
      await replaceSelections(tx, card.id, params.classroomId, body);
      return { ok: true };
    });
  }, { params: t.Object({ classroomId: uuid, cardId: uuid }), body: editInput })
  .delete("/classrooms/:classroomId/tools/catch-up/:cardId", async ({ params, request }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    const [card] = await sql`UPDATE classroom.catch_up_cards c SET withdrawn_at = NOW(), revision = revision + 1, updated_at = NOW()
      FROM classroom.classrooms r WHERE c.classroom_id = r.id AND c.id = ${params.cardId}
        AND c.classroom_id = ${params.classroomId} AND r.owner_id = ${actor.id} AND r.archived_at IS NULL AND c.withdrawn_at IS NULL RETURNING c.id`;
    if (!card) throw new HttpError(404, "ไม่พบบัตรติดตามงานที่เปิดอยู่");
    return { ok: true };
  }, { params: t.Object({ classroomId: uuid, cardId: uuid }) })
  .get("/student/catch-up-cards", async ({ request, set }) => {
    const actor = await requireStudent(request);
    set.headers["cache-control"] = "no-store";
    return sql`SELECT c.id, c.classroom_id AS "classroomId", r.name AS "classroomName", c.attendance_date::text AS "attendanceDate",
      c.title, c.instructions, c.created_at AS "createdAt",
      COALESCE((SELECT json_agg(json_build_object('kind', 'assignment', 'id', a.id, 'title', a.title) ORDER BY a.title)::jsonb
        FROM classroom.catch_up_card_items i JOIN classroom.assignments a ON a.id = i.assignment_id
        WHERE i.card_id = c.id AND a.archived_at IS NULL), '[]'::jsonb) ||
      COALESCE((SELECT json_agg(json_build_object('kind', 'lesson', 'id', p.id, 'title', p.published_title) ORDER BY p.published_title)::jsonb
        FROM classroom.catch_up_card_items i JOIN classroom.lesson_pages p ON p.id = i.lesson_id
        WHERE i.card_id = c.id AND p.published_blocks IS NOT NULL AND p.trashed_at IS NULL), '[]'::jsonb) AS items
      FROM classroom.catch_up_cards c JOIN classroom.catch_up_card_recipients rec ON rec.card_id = c.id
      JOIN classroom.classrooms r ON r.id = c.classroom_id
      JOIN classroom.students s ON s.id = rec.student_id AND s.account_id = ${actor.id}
      WHERE s.archived_at IS NULL AND r.archived_at IS NULL AND c.withdrawn_at IS NULL
      ORDER BY c.attendance_date DESC, c.created_at DESC`;
  });
