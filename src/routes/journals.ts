import { Elysia, t } from "elysia";
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { requireActor, requireStudent } from "../auth/session";
import { sql } from "../db/client";
import { HttpError } from "../http-error";
import { checkRequestOrigin } from "../security";
import { maxStoredBytes, maxUploadBytes, uploadRoot, validateUpload } from "../file-storage";

const params = t.Object({ classroomId: t.String({ format: "uuid" }), assignmentId: t.String({ format: "uuid" }) });

async function activeMembership(classroomId: string, assignmentId: string, accountId: string) {
  const [row] = await sql<{ studentId: string }[]>`SELECT s.id AS "studentId" FROM classroom.students s
    JOIN classroom.classrooms c ON c.id = s.classroom_id JOIN classroom.assignments a ON a.classroom_id = c.id
    WHERE s.classroom_id = ${classroomId} AND s.account_id = ${accountId} AND s.archived_at IS NULL
      AND c.archived_at IS NULL AND a.id = ${assignmentId} AND a.archived_at IS NULL`;
  if (!row) throw new HttpError(404, "ไม่พบงานนี้");
  return row.studentId;
}

export const journalRoutes = new Elysia({ prefix: "/api" })
  .get("/classrooms/:classroomId/assignments/:assignmentId/students/:studentId/journal", async ({ params, request, set }) => {
    const actor = await requireActor(request);
    const [room] = await sql`SELECT 1 FROM classroom.classrooms c JOIN classroom.assignments a ON a.classroom_id = c.id
      JOIN classroom.students s ON s.classroom_id = c.id WHERE c.id = ${params.classroomId} AND a.id = ${params.assignmentId}
      AND s.id = ${params.studentId} AND c.owner_id = ${actor.id}`;
    if (!room) throw new HttpError(404, "ไม่พบสมุดงานนี้");
    set.headers["cache-control"] = "no-store";
    return sql`SELECT e.id, e.body, e.created_at AS "createdAt", e.updated_at AS "updatedAt",
      COALESCE((SELECT json_agg(json_build_object('id', f.id, 'name', f.original_name) ORDER BY f.created_at, f.id)
        FROM classroom.assignment_journal_images ji JOIN classroom.files f ON f.id = ji.file_id WHERE ji.entry_id = e.id), '[]'::json) AS images
      FROM classroom.assignment_journal_entries e WHERE e.classroom_id = ${params.classroomId}
        AND e.assignment_id = ${params.assignmentId} AND e.student_id = ${params.studentId}
      ORDER BY e.created_at DESC, e.id`;
  }, { params: t.Object({ ...params.properties, studentId: t.String({ format: "uuid" }) }) })
  .get("/student/classrooms/:classroomId/assignments/:assignmentId/journal", async ({ params, request, set }) => {
    const actor = await requireStudent(request);
    const studentId = await activeMembership(params.classroomId, params.assignmentId, actor.id);
    set.headers["cache-control"] = "no-store";
    return sql`SELECT e.id, e.body, e.created_at AS "createdAt", e.updated_at AS "updatedAt",
      COALESCE((SELECT json_agg(json_build_object('id', f.id, 'name', f.original_name) ORDER BY f.created_at, f.id)
        FROM classroom.assignment_journal_images ji JOIN classroom.files f ON f.id = ji.file_id WHERE ji.entry_id = e.id), '[]'::json) AS images
      FROM classroom.assignment_journal_entries e WHERE e.classroom_id = ${params.classroomId}
        AND e.assignment_id = ${params.assignmentId} AND e.student_id = ${studentId}
      ORDER BY e.created_at DESC, e.id`;
  }, { params })
  .post("/student/classrooms/:classroomId/assignments/:assignmentId/journal", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireStudent(request);
    const studentId = await activeMembership(params.classroomId, params.assignmentId, actor.id);
    const text = body.body.trim();
    if (!text) throw new HttpError(422, "บันทึกข้อความความคืบหน้าก่อน");
    const [entry] = await sql`INSERT INTO classroom.assignment_journal_entries (classroom_id, assignment_id, student_id, body)
      VALUES (${params.classroomId}, ${params.assignmentId}, ${studentId}, ${text}) RETURNING id`;
    return entry;
  }, { params, body: t.Object({ body: t.String({ minLength: 1, maxLength: 5000 }) }) })
  .put("/student/classrooms/:classroomId/assignments/:assignmentId/journal/:entryId", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireStudent(request);
    const studentId = await activeMembership(params.classroomId, params.assignmentId, actor.id);
    const [entry] = await sql`UPDATE classroom.assignment_journal_entries SET body = ${body.body.trim()}, updated_at = NOW()
      WHERE id = ${params.entryId} AND classroom_id = ${params.classroomId} AND assignment_id = ${params.assignmentId}
        AND student_id = ${studentId} AND length(trim(${body.body})) > 0 RETURNING id`;
    if (!entry) throw new HttpError(404, "ไม่พบรายการบันทึกนี้");
    return { ok: true };
  }, { params: t.Object({ ...params.properties, entryId: t.String({ format: "uuid" }) }), body: t.Object({ body: t.String({ maxLength: 5000 }) }) })
  .post("/student/classrooms/:classroomId/assignments/:assignmentId/journal/:entryId/images", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireStudent(request);
    if (body.file.size > 5 * 1024 * 1024) throw new HttpError(413, "รูปสมุดงานต้องไม่เกิน 5 MB");
    if (!/\.(?:png|jpe?g)$/i.test(body.file.name) || body.file.size > maxUploadBytes()) throw new HttpError(422, "รองรับเฉพาะ PNG หรือ JPEG");
    const valid = await validateUpload(body.file, "worksheet");
    if (!valid.mediaType.startsWith("image/")) throw new HttpError(422, "รองรับเฉพาะ PNG หรือ JPEG");
    const studentId = await activeMembership(params.classroomId, params.assignmentId, actor.id);
    const id = randomUUID(); const root = uploadRoot(); await mkdir(root, { recursive: true, mode: 0o750 });
    const temp = resolve(root, id + ".upload"); const target = resolve(root, id); let renamed = false;
    try {
      await Bun.write(temp, body.file);
      await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(870010022)`;
        const [entry] = await tx`SELECT id FROM classroom.assignment_journal_entries WHERE id = ${params.entryId}
          AND classroom_id = ${params.classroomId} AND assignment_id = ${params.assignmentId} AND student_id = ${studentId} FOR UPDATE`;
        if (!entry) throw new HttpError(404, "ไม่พบรายการบันทึกนี้");
        const [count] = await tx<{ total: number }[]>`SELECT COUNT(*)::int AS total FROM classroom.assignment_journal_images WHERE entry_id = ${entry.id}`;
        if (count.total >= 5) throw new HttpError(422, "แนบรูปได้ไม่เกิน 5 รูปต่อบันทึก");
        const [usage] = await tx<{ used: string }[]>`SELECT ((SELECT COALESCE(SUM(size_bytes + COALESCE(material_size_bytes, 0) + COALESCE(thumbnail_size_bytes, 0)), 0) FROM classroom.files) +
          (SELECT COALESCE(SUM(size_bytes), 0) FROM classroom.lesson_page_images) + (SELECT COALESCE(SUM(size_bytes), 0) FROM classroom.quiz_images) +
          (SELECT COALESCE(SUM(size_bytes), 0) FROM classroom.worksheet_page_images))::text AS used`;
        if (Number(usage.used) + body.file.size > maxStoredBytes()) throw new HttpError(413, "พื้นที่จัดเก็บไฟล์เต็มแล้ว");
        await rename(temp, target); renamed = true;
        await tx`INSERT INTO classroom.files (id, classroom_id, assignment_id, student_id, submitted_by_account_id, kind,
          original_name, storage_name, media_type, size_bytes)
          VALUES (${id}, ${params.classroomId}, ${params.assignmentId}, ${studentId}, ${actor.id}, 'journal',
            ${valid.originalName}, ${id}, ${valid.mediaType}, ${body.file.size})`;
        await tx`INSERT INTO classroom.assignment_journal_images (entry_id, file_id, classroom_id, assignment_id, student_id)
          VALUES (${entry.id}, ${id}, ${params.classroomId}, ${params.assignmentId}, ${studentId})`;
      });
      return { id, name: valid.originalName };
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {});
      if (renamed) {
        const [file] = await sql`SELECT id FROM classroom.files WHERE id = ${id}`.catch(() => []);
        if (!file) await rm(target, { force: true }).catch(() => {});
      }
      throw error;
    }
  }, { params: t.Object({ ...params.properties, entryId: t.String({ format: "uuid" }) }), body: t.Object({ file: t.File() }) })
  .delete("/student/classrooms/:classroomId/assignments/:assignmentId/journal/:entryId", async ({ params, request }) => {
    checkRequestOrigin(request);
    const actor = await requireStudent(request);
    const studentId = await activeMembership(params.classroomId, params.assignmentId, actor.id);
    const root = uploadRoot(); const staged: { storageName: string; original: string; tombstone: string }[] = [];
    try {
      await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(870010022)`;
        const [entry] = await tx`SELECT id FROM classroom.assignment_journal_entries WHERE id = ${params.entryId}
          AND classroom_id = ${params.classroomId} AND assignment_id = ${params.assignmentId} AND student_id = ${studentId} FOR UPDATE`;
        if (!entry) throw new HttpError(404, "ไม่พบรายการบันทึกนี้");
        const images = await tx<{ storageName: string }[]>`SELECT f.storage_name AS "storageName" FROM classroom.assignment_journal_images ji
          JOIN classroom.files f ON f.id = ji.file_id WHERE ji.entry_id = ${entry.id} FOR UPDATE OF f`;
        for (const image of images) {
          const original = resolve(root, image.storageName); const tombstone = original + ".deleting";
          try { await rename(original, tombstone); } catch (error) { if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error; }
          staged.push({ storageName: image.storageName, original, tombstone });
        }
        const fileIds = await tx<{ id: string }[]>`SELECT file_id AS id FROM classroom.assignment_journal_images WHERE entry_id = ${entry.id}`;
        if (fileIds.length) await tx`DELETE FROM classroom.files WHERE id = ANY(${fileIds.map((file) => file.id)}::uuid[])`;
        await tx`DELETE FROM classroom.assignment_journal_entries WHERE id = ${entry.id}`;
      });
    } catch (error) {
      for (const image of staged) {
        const [file] = await sql`SELECT id FROM classroom.files WHERE storage_name = ${image.storageName}`.catch(() => []);
        if (file) await rename(image.tombstone, image.original).catch(() => {});
        else await rm(image.tombstone, { force: true }).catch(() => {});
      }
      throw error;
    }
    const cleanup = await Promise.all(staged.map((image) => rm(image.tombstone, { force: true }).then(() => false, () => true)));
    return { ok: true, cleanupPending: cleanup.some(Boolean) };
  }, { params: t.Object({ ...params.properties, entryId: t.String({ format: "uuid" }) }) });
