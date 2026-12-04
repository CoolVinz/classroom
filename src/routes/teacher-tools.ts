import { Elysia, t } from "elysia";
import type { ISql } from "postgres";
import { requireActor } from "../auth/session";
import { sql } from "../db/client";
import { HttpError } from "../http-error";
import { validateQrLink } from "../qr-link";
import { checkRequestOrigin, cleanText } from "../security";

export const toolUuid = t.String({ format: "uuid" });
export const toolClassParams = t.Object({ classroomId: toolUuid });
const idParams = t.Object({ id: toolUuid });
const revision = t.Integer({ minimum: 1 });
const qrFields = { title: t.String({ maxLength: 120 }), destination: t.String({ maxLength: 4000 }) };
const boardFields = { title: t.String({ maxLength: 120 }), agenda: t.String({ maxLength: 4000 }),
  instructions: t.String({ maxLength: 4000 }), prompt: t.String({ maxLength: 1000 }) };

export async function toolRoom(teacherId: string, classroomId: string, db: ISql = sql) {
  const [room] = await db`SELECT id FROM classroom.classrooms
    WHERE id = ${classroomId} AND owner_id = ${teacherId} AND archived_at IS NULL`;
  if (!room) throw new HttpError(404, "ไม่พบห้องเรียนนี้");
}

export function toolConflict(): never {
  throw new HttpError(409, "ข้อมูลถูกแก้ไขแล้ว กรุณาโหลดใหม่ก่อนบันทึก");
}

function qrInput(body: { title: string; destination: string }) {
  let destination: string;
  try { destination = validateQrLink(body.destination); }
  catch (error) { throw new HttpError(422, (error as Error).message); }
  return { title: cleanText(body.title, 120) || new URL(destination).hostname.slice(0, 120), destination };
}

export const teacherToolRoutes = new Elysia({ prefix: "/api" })
  .get("/teacher-tools/qr-codes", async ({ request, set }) => {
    const actor = await requireActor(request);
    set.headers["cache-control"] = "no-store";
    return sql`SELECT id, title, destination, revision FROM classroom.saved_qr_codes WHERE teacher_id = ${actor.id}
      ORDER BY updated_at DESC, id DESC`;
  })
  .post("/teacher-tools/qr-codes", async ({ request, body }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    const { title, destination } = qrInput(body);
    const [row] = await sql`INSERT INTO classroom.saved_qr_codes (teacher_id, title, destination)
      VALUES (${actor.id}, ${title}, ${destination}) RETURNING id, title, destination, revision`;
    return row;
  }, { body: t.Object(qrFields) })
  .put("/teacher-tools/qr-codes/:id", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    const { title, destination } = qrInput(body);
    const [row] = await sql`UPDATE classroom.saved_qr_codes
      SET title = ${title}, destination = ${destination}, revision = revision + 1, updated_at = NOW()
      WHERE id = ${params.id} AND teacher_id = ${actor.id} AND revision = ${body.revision}
      RETURNING id, title, destination, revision`;
    return row ?? toolConflict();
  }, { params: idParams, body: t.Object({ ...qrFields, revision }) })
  .delete("/teacher-tools/qr-codes/:id", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    const [row] = await sql`DELETE FROM classroom.saved_qr_codes
      WHERE id = ${params.id} AND teacher_id = ${actor.id} AND revision = ${body.revision} RETURNING id`;
    if (!row) toolConflict();
    return { ok: true };
  }, { params: idParams, body: t.Object({ revision }) })
  .get("/classrooms/:classroomId/tools/board", async ({ request, params, set }) => {
    const actor = await requireActor(request);
    await toolRoom(actor.id, params.classroomId);
    set.headers["cache-control"] = "no-store";
    const [board] = await sql`SELECT title, agenda, instructions, prompt, revision FROM classroom.projector_boards
      WHERE classroom_id = ${params.classroomId}`;
    return board ?? { title: "", agenda: "", instructions: "", prompt: "", revision: 0 };
  }, { params: toolClassParams })
  .put("/classrooms/:classroomId/tools/board", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    return sql.begin(async (tx) => {
      const [room] = await tx`SELECT id FROM classroom.classrooms WHERE id = ${params.classroomId}
        AND owner_id = ${actor.id} AND archived_at IS NULL FOR SHARE`;
      if (!room) throw new HttpError(404, "ไม่พบห้องเรียนนี้");
      const { title, agenda, instructions, prompt } = body;
      const [board] = body.revision === 0
        ? await tx`INSERT INTO classroom.projector_boards (classroom_id, title, agenda, instructions, prompt)
          VALUES (${params.classroomId}, ${title.trim()}, ${agenda.trim()}, ${instructions.trim()}, ${prompt.trim()})
          ON CONFLICT DO NOTHING RETURNING title, agenda, instructions, prompt, revision`
        : await tx`UPDATE classroom.projector_boards
          SET title = ${title.trim()}, agenda = ${agenda.trim()}, instructions = ${instructions.trim()},
            prompt = ${prompt.trim()}, revision = revision + 1
          WHERE classroom_id = ${params.classroomId} AND revision = ${body.revision}
          RETURNING title, agenda, instructions, prompt, revision`;
      return board ?? toolConflict();
    });
  }, { params: toolClassParams, body: t.Object({ ...boardFields, revision: t.Integer({ minimum: 0 }) }) });
