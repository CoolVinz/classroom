import { linkApprovedRosterRows, rosterRoomsForEmail } from "../roster-linking";
import { lockAttendanceDay, recordArrival } from "../attendance-arrival";
import { wioSketchMediaType, type WioLabId } from "../wio-labs";
import { teachableImageMediaType } from "../teachable-image";
import { Elysia, t } from "elysia";
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { requireStudent } from "../auth/session";
import { sql } from "../db/client";
import { HttpError } from "../http-error";
import { checkRequestOrigin, googleWorkspaceDomain } from "../security";
import { deleteStoredFile, maxStoredBytes, saveFileThumbnail, saveStudentWorkingFile, storedFilePath, uploadRoot, uploadThumbnailPath, validateMaterialUpload, validateStudentUpload, validateThumbnail, validateWorkingFile } from "../file-storage";

async function activeMembership(classroomId: string, assignmentId: string, accountId: string) {
  const [membership] = await sql<{ studentId: string }[]>`
    SELECT s.id AS "studentId"
    FROM classroom.students s
    JOIN classroom.classrooms c ON c.id = s.classroom_id
    JOIN classroom.assignments a ON a.classroom_id = c.id
    WHERE s.account_id = ${accountId} AND s.classroom_id = ${classroomId}
      AND s.archived_at IS NULL AND c.archived_at IS NULL
      AND a.id = ${assignmentId} AND a.archived_at IS NULL
  `;
  if (!membership) throw new HttpError(404, "ไม่พบงานนี้");
  return membership.studentId;
}

export const studentCourseworkRoutes = new Elysia({ prefix: "/api/student" })
  .post("/classrooms/refresh", async ({ request }) => {
    checkRequestOrigin(request);
    const actor = await requireStudent(request);
    return sql.begin(async (tx) => {
      // Read the current Google identity under the same account lock used at sign-in.
      const [account] = await tx<{ email: string }[]>`
        SELECT email FROM classroom.student_accounts
        WHERE id = ${actor.id} AND google_subject IS NOT NULL AND test_classroom_id IS NULL FOR NO KEY UPDATE
      `;
      if (account?.email.endsWith(`@${googleWorkspaceDomain()}`)) {
        const rooms = await rosterRoomsForEmail(tx, account.email);
        await linkApprovedRosterRows(tx, actor.id, account.email, rooms);
      }
      return tx`
        SELECT c.id AS "classroomId", c.name AS "classroomName"
        FROM classroom.students AS s JOIN classroom.classrooms AS c ON c.id = s.classroom_id
        WHERE s.account_id = ${actor.id} AND s.archived_at IS NULL AND c.archived_at IS NULL
        ORDER BY c.name, c.id
      `;
    });
  })
  .get("/assignments", async ({ request }) => {
    const actor = await requireStudent(request);
    return sql`
      SELECT a.id AS "assignmentId", a.title, a.instructions, a.submission_checklist AS "submissionChecklist", a.wio_lab AS "wioLab", a.teachable_image_lab AS "teachableImageLab",
        gs.id AS "groupSetId", g.name AS "groupName",
        c.id AS "classroomId", c.name AS "classroomName",
        a.created_at AS "createdAt", a.due_on::text AS "dueOn", q.published_score AS "publishedScore",
        q.published_max_score AS "publishedMaxScore", q.published_feedback AS "publishedFeedback",
        q.published_at AS "publishedAt",
        CASE WHEN q.published_score IS NULL THEN NULL ELSE a.rubric END AS "publishedRubric",
        q.published_criterion_scores AS "publishedCriterionScores",
        (SELECT COUNT(*)::int FROM classroom.files f WHERE f.assignment_id = a.id
          AND f.student_id = s.id AND f.submitted_by_account_id = ${actor.id}
          AND f.kind IN ('model', 'submission')) AS "submissionCount",
        (SELECT MIN(f.created_at) FROM classroom.files f WHERE f.assignment_id = a.id
          AND f.student_id = s.id AND f.kind IN ('model', 'submission')) AS "firstSubmissionAt",
        (a.due_on IS NOT NULL AND EXISTS (SELECT 1 FROM classroom.files f WHERE f.assignment_id = a.id
          AND f.student_id = s.id AND f.kind IN ('model', 'submission')
          GROUP BY f.assignment_id HAVING (MIN(f.created_at) AT TIME ZONE 'Asia/Bangkok')::date > a.due_on)) AS "firstSubmissionLate",
        EXISTS (SELECT 1 FROM classroom.files newer
          WHERE newer.assignment_id = a.id AND newer.student_id = s.id
            AND newer.kind IN ('model', 'submission')
            AND NOT (newer.id = ANY(COALESCE(q.published_reviewed_file_ids, ARRAY[]::uuid[])))) AS "newWork"
      FROM classroom.students s
      JOIN classroom.classrooms c ON c.id = s.classroom_id
      JOIN classroom.assignments a ON a.classroom_id = c.id
      LEFT JOIN classroom.group_sets gs ON gs.id = a.group_set_id AND gs.status IN ('open', 'locked')
      LEFT JOIN classroom.group_memberships gm ON gm.group_set_id = gs.id AND gm.student_id = s.id
      LEFT JOIN classroom.student_groups g ON g.group_set_id = gm.group_set_id AND g.id = gm.group_id
      LEFT JOIN classroom.assignment_assessments q ON q.assignment_id = a.id AND q.student_id = s.id
      WHERE s.account_id = ${actor.id} AND s.archived_at IS NULL
        AND c.archived_at IS NULL AND a.archived_at IS NULL
      ORDER BY c.name, a.created_at DESC
    `;
  })
  .get("/classrooms/:classroomId/assignments/:assignmentId/files", async ({ params, request }) => {
    const actor = await requireStudent(request);
    const studentId = await activeMembership(params.classroomId, params.assignmentId, actor.id);
    return sql`
      SELECT f.id, f.assignment_id AS "assignmentId", f.student_id AS "studentId",
        f.kind, f.original_name AS "originalName", f.media_type AS "mediaType", f.material_storage_name IS NOT NULL AS "materialAvailable",
        f.size_bytes AS "sizeBytes", f.created_at AS "createdAt",
        (f.kind IN ('model', 'submission') AND f.submitted_by_account_id = ${actor.id}) AS "studentSubmission",
        f.thumbnail_size_bytes IS NOT NULL AS "thumbnailAvailable",
        (a.due_on IS NOT NULL AND (f.created_at AT TIME ZONE 'Asia/Bangkok')::date > a.due_on) AS late
      FROM classroom.files f
      JOIN classroom.assignments a ON a.id = f.assignment_id
      WHERE f.classroom_id = ${params.classroomId} AND f.assignment_id = ${params.assignmentId}
        AND f.kind <> 'journal' AND (f.kind = 'worksheet' OR f.student_id = ${studentId})
      ORDER BY f.created_at DESC
    `;
  })
  .put("/classrooms/:classroomId/assignments/:assignmentId/working-file", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireStudent(request);
    const valid = await validateWorkingFile(body.file);
    const studentId = await activeMembership(params.classroomId, params.assignmentId, actor.id);
    return saveStudentWorkingFile({
      classroomId: params.classroomId, assignmentId: params.assignmentId, studentId, accountId: actor.id,
      file: body.file, originalName: basename(valid.originalName), expectedFileId: body.replaceFileId ?? null,
    });
  }, { body: t.Object({ file: t.File(), replaceFileId: t.Optional(t.Nullable(t.String({ format: "uuid" }))) }) })
  .delete("/files/:fileId", async ({ params, request }) => {
    checkRequestOrigin(request);
    const actor = await requireStudent(request);
    return deleteStoredFile(params.fileId, { studentAccountId: actor.id });
  })
  .post("/classrooms/:classroomId/assignments/:assignmentId/files", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireStudent(request);
    const studentId = await activeMembership(params.classroomId, params.assignmentId, actor.id);
    const valid = await validateStudentUpload(body.file);
    const material = body.materialFile ? await validateMaterialUpload(body.materialFile, body.file.size) : null;
    if (material && (valid.kind !== "model" || !valid.originalName.toLowerCase().endsWith(".obj"))) throw new HttpError(422, "ไฟล์ MTL ใช้คู่กับไฟล์ OBJ เท่านั้น");
    const originalName = basename(valid.originalName);
    const id = randomUUID();
    const storageName = id;
    const materialStorageName = material ? id + ".mtl" : null;
    const root = uploadRoot();
    await mkdir(root, { recursive: true, mode: 0o750 });
    const tempPath = resolve(root, id + ".upload");
    const materialTempPath = material ? resolve(root, id + ".mtl.upload") : null;
    const storedPath = resolve(root, storageName);
    const materialStoredPath = materialStorageName ? resolve(root, materialStorageName) : null;
    let renamed = false;
    let materialRenamed = false;
    try {
      await Bun.write(tempPath, body.file);
      if (materialTempPath && body.materialFile) await Bun.write(materialTempPath, body.materialFile);
      await sql.begin(async (tx) => {
        await tx.unsafe("SELECT pg_advisory_xact_lock(870010022)");
        const [{ receivedAt }] = await tx<{ receivedAt: string }[]>`SELECT clock_timestamp()::text AS "receivedAt"`;
        const [lesson] = await tx<{ date: string }[]>`
          SELECT to_char(lesson_date, 'YYYY-MM-DD') AS date FROM classroom.lessons
          WHERE classroom_id = ${params.classroomId}
            AND lesson_date = (${receivedAt}::timestamptz AT TIME ZONE 'Asia/Bangkok')::date
            AND starts_at <= ${receivedAt}::timestamptz AND ends_at > ${receivedAt}::timestamptz
            AND cancelled_at IS NULL AND finalized_at IS NULL
          FOR UPDATE
        `;
        const [membership] = await tx<{ wioLab: WioLabId | null; teachableImageLab: boolean }[]>`
          SELECT a.wio_lab AS "wioLab", a.teachable_image_lab AS "teachableImageLab"
          FROM classroom.students s
          JOIN classroom.classrooms c ON c.id = s.classroom_id
          JOIN classroom.assignments a ON a.classroom_id = c.id
          WHERE s.id = ${studentId} AND s.account_id = ${actor.id}
            AND s.classroom_id = ${params.classroomId} AND s.archived_at IS NULL
            AND c.archived_at IS NULL AND a.id = ${params.assignmentId} AND a.archived_at IS NULL
          FOR SHARE OF s, c, a
        `;
        if (!membership) throw new HttpError(404, "ไม่พบงานนี้");
        if (valid.mediaType === wioSketchMediaType && !membership.wioLab) {
          throw new HttpError(422, "ส่งไฟล์ .ino ได้เฉพาะงาน Wio Terminal");
        }
        if (valid.mediaType === teachableImageMediaType && !membership.teachableImageLab) {
          throw new HttpError(422, "ส่งโมเดลนี้ได้เฉพาะงาน Teachable Machine");
        }
        const [usage] = await tx<{ used: string }[]>`
          SELECT ((SELECT COALESCE(SUM(size_bytes + COALESCE(material_size_bytes, 0) + COALESCE(thumbnail_size_bytes, 0)), 0) FROM classroom.files) +
            (SELECT COALESCE(SUM(size_bytes), 0) FROM classroom.lesson_page_images) +
            (SELECT COALESCE(SUM(size_bytes), 0) FROM classroom.quiz_images))::text AS used
        `;
        if (Number(usage.used) + body.file.size + (body.materialFile?.size ?? 0) > maxStoredBytes()) throw new HttpError(413, "พื้นที่จัดเก็บไฟล์เต็มแล้ว");
        await rename(tempPath, storedPath);
        renamed = true;
        if (materialTempPath && materialStoredPath) { await rename(materialTempPath, materialStoredPath); materialRenamed = true; }
        await tx`
          INSERT INTO classroom.files
            (id, classroom_id, assignment_id, student_id, submitted_by_account_id,
              uploaded_by, kind, original_name, storage_name, media_type, size_bytes, material_storage_name, material_original_name, material_size_bytes, created_at)
          VALUES (${id}, ${params.classroomId}, ${params.assignmentId}, ${studentId},
            ${actor.id}, NULL, ${valid.kind === "model" ? "model" : "submission"},
            ${originalName}, ${storageName}, ${valid.mediaType}, ${body.file.size}, ${materialStorageName}, ${material?.originalName ?? null}, ${body.materialFile?.size ?? null}, ${receivedAt}::timestamptz)
        `;
        if (lesson) {
          await lockAttendanceDay(tx, params.classroomId, studentId, lesson.date);
          await recordArrival(tx, params.classroomId, studentId, lesson.date, receivedAt, "submission");
        }
      });
      return { id, originalName, mediaType: valid.mediaType, sizeBytes: body.file.size, materialAvailable: Boolean(material) };
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => {});
      if (materialTempPath) await rm(materialTempPath, { force: true }).catch(() => {});
      if (renamed) {
        try {
          const [record] = await sql<{ id: string }[]>`SELECT id FROM classroom.files WHERE id = ${id}`;
          if (!record) { await rm(storedPath, { force: true }); if (materialRenamed && materialStoredPath) await rm(materialStoredPath, { force: true }); }
        } catch { /* Startup reconciliation removes orphaned files when the commit result is unknown. */ }
      }
      throw error;
    }
  }, { body: t.Object({ file: t.File(), materialFile: t.Optional(t.File()) }) })
  .get("/files/:fileId/content", async ({ params, request }) => {
    const actor = await requireStudent(request);
    const [record] = await sql<{ storageName: string; mediaType: string; originalName: string }[]>`
      SELECT f.storage_name AS "storageName", f.media_type AS "mediaType", f.original_name AS "originalName"
      FROM classroom.files f
      JOIN classroom.classrooms c ON c.id = f.classroom_id
      JOIN classroom.assignments a ON a.id = f.assignment_id
      WHERE f.id = ${params.fileId} AND c.archived_at IS NULL AND a.archived_at IS NULL
        AND EXISTS (SELECT 1 FROM classroom.students s
          WHERE s.account_id = ${actor.id} AND s.classroom_id = f.classroom_id
            AND s.archived_at IS NULL
            AND (f.kind = 'worksheet' OR f.student_id = s.id))
    `;
    if (!record) throw new HttpError(404, "ไม่พบไฟล์นี้");
    const path = await storedFilePath(record.storageName);
    const disposition = record.mediaType === "application/pdf" || record.mediaType.startsWith("image/") ? "inline" : "attachment";
    return new Response(Bun.file(path), { headers: {
      "content-type": record.mediaType,
      "content-disposition": disposition + "; filename*=UTF-8''" + encodeURIComponent(record.originalName),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    } });
  })
  .get("/files/:fileId/material", async ({ params, request }) => {
    const actor = await requireStudent(request);
    const [record] = await sql<{ storageName: string; originalName: string }[]>`SELECT f.material_storage_name AS "storageName", f.material_original_name AS "originalName" FROM classroom.files f JOIN classroom.classrooms c ON c.id=f.classroom_id JOIN classroom.assignments a ON a.id=f.assignment_id WHERE f.id=${params.fileId} AND c.archived_at IS NULL AND a.archived_at IS NULL AND lower(f.original_name) ~ '\\.obj$' AND f.material_storage_name IS NOT NULL AND EXISTS (SELECT 1 FROM classroom.students s WHERE s.account_id=${actor.id} AND s.classroom_id=f.classroom_id AND s.archived_at IS NULL AND (f.kind='worksheet' OR f.student_id=s.id))`;
    if (!record) throw new HttpError(404, "ไม่พบไฟล์วัสดุนี้");
    const path = await storedFilePath(record.storageName);
    return new Response(Bun.file(path), { headers: { "content-type": "text/plain; charset=utf-8", "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(record.originalName), "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
  })
  .get("/files/:fileId/thumbnail", async ({ params, request }) => {
    const actor = await requireStudent(request);
    const [record] = await sql`SELECT f.thumbnail_size_bytes, f.thumbnail_media_type AS "thumbnailMediaType" FROM classroom.files f
      JOIN classroom.classrooms c ON c.id = f.classroom_id
      JOIN classroom.assignments a ON a.id = f.assignment_id
      WHERE f.id = ${params.fileId} AND c.archived_at IS NULL AND a.archived_at IS NULL
        AND EXISTS (SELECT 1 FROM classroom.students s
          WHERE s.account_id = ${actor.id} AND s.classroom_id = f.classroom_id AND s.archived_at IS NULL
            AND (f.kind = 'worksheet' OR f.student_id = s.id))`;
    if (!record || record.thumbnail_size_bytes === null || !record.thumbnailMediaType) throw new HttpError(404, "ยังไม่มีภาพตัวอย่าง");
    const path = await storedFilePath("thumbnails/" + params.fileId + (record.thumbnailMediaType === "image/webp" ? ".webp" : ".png"));
    return new Response(Bun.file(path), { headers: { "content-type": record.thumbnailMediaType, "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
  })
  .put("/files/:fileId/thumbnail", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireStudent(request);
    await saveFileThumbnail(params.fileId, await validateThumbnail(body.file), "student", actor.id);
    return { ok: true };
  }, { body: t.Object({ file: t.File({ type: "image/png", minSize: 57, maxSize: "256k" }) }) });
