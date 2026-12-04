import { Elysia, t } from "elysia";
import { requireActor, requireStudent } from "../auth/session";
import { sql } from "../db/client";
import { HttpError } from "../http-error";
import { checkRequestOrigin, cleanText } from "../security";
import { toolClassParams, toolConflict, toolRoom, toolUuid } from "./teacher-tools";

const idParams = t.Object({ id: toolUuid });
const revision = t.Integer({ minimum: 1 });
const snippetFields = { title: t.String({ minLength: 1, maxLength: 120 }), feedback: t.String({ minLength: 1, maxLength: 5000 }) };
const requestParams = t.Object({ classroomId: toolUuid, requestId: toolUuid });

function snippetInput(body: { title: string; feedback: string }) {
  const title = cleanText(body.title, 120);
  const feedback = body.feedback.trim();
  if (!title || !feedback) throw new HttpError(422, "กรอกชื่อและความคิดเห็นก่อนบันทึก");
  return { title, feedback };
}

export const classroomSupportRoutes = new Elysia({ prefix: "/api" })
  .get("/teacher-tools/feedback", async ({ request, set }) => {
    const { id } = await requireActor(request);
    set.headers["cache-control"] = "no-store";
    return sql`SELECT id, title, feedback, revision FROM classroom.feedback_snippets
      WHERE teacher_id = ${id} ORDER BY title, id`;
  })
  .post("/teacher-tools/feedback", async ({ request, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    const { title, feedback } = snippetInput(body);
    const [item] = await sql`INSERT INTO classroom.feedback_snippets (teacher_id, title, feedback)
      VALUES (${id}, ${title}, ${feedback}) RETURNING id, title, feedback, revision`;
    return item;
  }, { body: t.Object(snippetFields) })
  .put("/teacher-tools/feedback/:id", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    const { title, feedback } = snippetInput(body);
    const [item] = await sql`UPDATE classroom.feedback_snippets
      SET title = ${title}, feedback = ${feedback}, revision = revision + 1
      WHERE id = ${params.id} AND teacher_id = ${id} AND revision = ${body.revision}
      RETURNING id, title, feedback, revision`;
    return item ?? toolConflict();
  }, { params: idParams, body: t.Object({ ...snippetFields, revision }) })
  .delete("/teacher-tools/feedback/:id", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    const [removed] = await sql`DELETE FROM classroom.feedback_snippets
      WHERE id = ${params.id} AND teacher_id = ${id} AND revision = ${body.revision} RETURNING id`;
    if (!removed) toolConflict();
    return { ok: true };
  }, { params: idParams, body: t.Object({ revision }) })
  .get("/classrooms/:classroomId/tools/help", async ({ request, params, set }) => {
    const { id } = await requireActor(request);
    await toolRoom(id, params.classroomId);
    set.headers["cache-control"] = "no-store";
    const [queue] = await sql`SELECT is_open AS open FROM classroom.help_queues WHERE classroom_id = ${params.classroomId}`;
    const requests = await sql`
      SELECT h.id, h.status, h.created_at AS "createdAt", s.display_name AS "displayName", s.student_number AS "studentNumber"
      FROM classroom.help_requests h JOIN classroom.students s ON s.id = h.student_id AND s.classroom_id = h.classroom_id
      WHERE h.classroom_id = ${params.classroomId} AND h.status IN ('waiting', 'helping') AND s.archived_at IS NULL
      ORDER BY h.created_at, h.id`;
    return { open: queue?.open ?? false, requests };
  }, { params: toolClassParams })
  .put("/classrooms/:classroomId/tools/help", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    const [queue] = await sql`INSERT INTO classroom.help_queues (classroom_id, is_open)
      SELECT id, ${body.open}::boolean FROM classroom.classrooms
      WHERE id = ${params.classroomId} AND owner_id = ${id} AND archived_at IS NULL
      ON CONFLICT (classroom_id) DO UPDATE SET is_open = EXCLUDED.is_open RETURNING is_open AS open`;
    if (!queue) throw new HttpError(404, "ไม่พบห้องเรียนนี้");
    return queue;
  }, { params: toolClassParams, body: t.Object({ open: t.Boolean() }) })
  .patch("/classrooms/:classroomId/tools/help/:requestId", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const { id } = await requireActor(request);
    const [changed] = await sql`UPDATE classroom.help_requests h SET status = ${body.status}
      FROM classroom.classrooms c, classroom.students s
      WHERE h.id = ${params.requestId} AND h.classroom_id = ${params.classroomId}
        AND h.classroom_id = c.id AND c.owner_id = ${id} AND c.archived_at IS NULL
        AND s.id = h.student_id AND s.archived_at IS NULL AND h.status IN ('waiting', 'helping')
        AND (h.status = 'waiting' OR ${body.status} = 'resolved') RETURNING h.id`;
    if (!changed) toolConflict();
    return { ok: true };
  }, { params: requestParams, body: t.Object({ status: t.Union([t.Literal("helping"), t.Literal("resolved")]) }) })
  .get("/student/classrooms/:classroomId/help", async ({ request, params, set }) => {
    const { id } = await requireStudent(request);
    const [row] = await sql`
      SELECT COALESCE(q.is_open, false) AS open, h.status,
        CASE WHEN h.status = 'waiting' THEN (
          SELECT COUNT(*)::int + 1 FROM classroom.help_requests ahead
          JOIN classroom.students active ON active.id = ahead.student_id AND active.archived_at IS NULL
          WHERE ahead.classroom_id = c.id AND ahead.status = 'waiting'
            AND (ahead.created_at, ahead.id) < (h.created_at, h.id)
        ) END AS position
      FROM classroom.students s JOIN classroom.classrooms c ON c.id = s.classroom_id
      LEFT JOIN classroom.help_queues q ON q.classroom_id = c.id
      LEFT JOIN classroom.help_requests h ON h.classroom_id = c.id AND h.student_id = s.id AND h.status IN ('waiting', 'helping')
      WHERE c.id = ${params.classroomId} AND s.account_id = ${id} AND s.archived_at IS NULL AND c.archived_at IS NULL`;
    if (!row) throw new HttpError(404, "ไม่พบห้องเรียนนี้");
    set.headers["cache-control"] = "no-store";
    return row;
  }, { params: toolClassParams })
  .post("/student/classrooms/:classroomId/help", async ({ request, params }) => {
    checkRequestOrigin(request);
    const { id } = await requireStudent(request);
    return sql.begin(async (tx) => {
      const [student] = await tx`SELECT s.id FROM classroom.students s JOIN classroom.classrooms c ON c.id = s.classroom_id
        WHERE c.id = ${params.classroomId} AND s.account_id = ${id} AND s.archived_at IS NULL AND c.archived_at IS NULL
        FOR SHARE OF s, c`;
      if (!student) throw new HttpError(404, "ไม่พบห้องเรียนนี้");
      const [queue] = await tx`SELECT is_open FROM classroom.help_queues WHERE classroom_id = ${params.classroomId} FOR SHARE`;
      if (!queue?.is_open) throw new HttpError(409, "ครูยังไม่ได้เปิดคิวขอความช่วยเหลือ");
      await tx`INSERT INTO classroom.help_requests (classroom_id, student_id) VALUES (${params.classroomId}, ${student.id})
        ON CONFLICT (classroom_id, student_id) WHERE status IN ('waiting', 'helping') DO NOTHING`;
      return { ok: true };
    });
  }, { params: toolClassParams })
  .delete("/student/classrooms/:classroomId/help", async ({ request, params }) => {
    checkRequestOrigin(request);
    const { id } = await requireStudent(request);
    const [row] = await sql`UPDATE classroom.help_requests h SET status = 'withdrawn'
      FROM classroom.students s, classroom.classrooms c
      WHERE h.student_id = s.id AND c.id = h.classroom_id AND h.classroom_id = ${params.classroomId}
        AND s.account_id = ${id} AND s.archived_at IS NULL AND c.archived_at IS NULL
        AND h.status IN ('waiting', 'helping') RETURNING h.id`;
    if (!row) toolConflict();
    return { ok: true };
  }, { params: toolClassParams });
