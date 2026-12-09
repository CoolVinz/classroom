import { Elysia, t } from "elysia";
import { copyFile, mkdir, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { requireActor } from "../auth/session";
import { sql } from "../db/client";
import { HttpError } from "../http-error";
import { checkRequestOrigin, cleanText, validCalendarDate } from "../security";
import { maxStoredBytes, storedFilePath, uploadRoot } from "../file-storage";

type RubricCriterion = { name: string; maxPoints: number };

export const assignmentToolRoutes = new Elysia({ prefix: "/api" })
  .post("/classrooms/:classroomId/assignments/:assignmentId/duplicate", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    const title = cleanText(body.title, 120);
    if (!title) throw new HttpError(422, "กรอกชื่องานใหม่");
    if (body.dueOn && !validCalendarDate(body.dueOn)) throw new HttpError(422, "วันที่กำหนดส่งไม่ถูกต้อง");
    const root = uploadRoot();
    await mkdir(root, { recursive: true, mode: 0o750 });
    const copied: { id: string; temp: string; target: string }[] = [];
    try {
      const result = await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(870010022)`;
        const [source] = await tx<{ id: string; instructions: string; maxScore: number; wioLab: string | null; teachableImageLab: boolean; checklist: string[]; rubric: RubricCriterion[] | null; graded: boolean; links: { title: string; url: string }[] }[]>`
          SELECT a.id, a.instructions, a.max_score AS "maxScore", a.wio_lab AS "wioLab",
            a.teachable_image_lab AS "teachableImageLab", a.submission_checklist AS checklist, a.rubric, a.graded, a.material_links AS links
          FROM classroom.assignments a JOIN classroom.classrooms c ON c.id = a.classroom_id
          WHERE a.id = ${params.assignmentId} AND a.classroom_id = ${params.classroomId}
            AND c.owner_id = ${actor.id} AND c.archived_at IS NULL AND a.archived_at IS NULL FOR SHARE OF a
        `;
        if (!source) throw new HttpError(404, "ไม่พบงานนี้");
        const worksheets = await tx<{ id: string; storageName: string; originalName: string; mediaType: string; sizeBytes: number }[]>`
          SELECT id, storage_name AS "storageName", original_name AS "originalName", media_type AS "mediaType", size_bytes AS "sizeBytes"
          FROM classroom.files WHERE assignment_id = ${source.id} AND kind = 'worksheet' ORDER BY created_at, id FOR SHARE
        `;
        const bytesToCopy = worksheets.reduce((sum, file) => sum + Number(file.sizeBytes), 0);
        const [usage] = await tx<{ used: string }[]>`
          SELECT ((SELECT COALESCE(SUM(size_bytes + COALESCE(material_size_bytes, 0) + COALESCE(thumbnail_size_bytes, 0)), 0) FROM classroom.files) +
            (SELECT COALESCE(SUM(size_bytes), 0) FROM classroom.lesson_page_images) +
            (SELECT COALESCE(SUM(size_bytes), 0) FROM classroom.quiz_images) +
          (SELECT COALESCE(SUM(size_bytes), 0) FROM classroom.worksheet_page_images))::text AS used
        `;
        if (Number(usage.used) + bytesToCopy > maxStoredBytes()) throw new HttpError(413, "การทำสำเนาจะใช้พื้นที่เกินโควตาที่เหลือ");
        const [assignment] = await tx<{ id: string }[]>`
          INSERT INTO classroom.assignments
            (classroom_id, title, instructions, max_score, wio_lab, teachable_image_lab, group_set_id, submission_checklist, due_on, rubric, graded, material_links)
          VALUES (${params.classroomId}, ${title}, ${source.instructions}, ${source.maxScore}, ${source.wioLab},
            ${source.teachableImageLab}, NULL, ${source.checklist}::text[], ${body.dueOn ?? null}::date,
            ${source.rubric ? sql.json(source.rubric) : null}, ${source.graded}, ${sql.json(source.links)})
          RETURNING id
        `;
        for (const file of worksheets) {
          const id = randomUUID();
          const target = resolve(root, id);
          const temp = target + ".upload";
          const original = await storedFilePath(file.storageName);
          copied.push({ id, temp, target });
          await copyFile(original, temp);
          await rename(temp, target);
          const [stored] = await tx`INSERT INTO classroom.files
            (id, classroom_id, assignment_id, uploaded_by, kind, original_name, storage_name, media_type, size_bytes)
            VALUES (${id}, ${params.classroomId}, ${assignment.id}, ${actor.id}, 'worksheet',
              ${file.originalName}, ${id}, ${file.mediaType}, ${file.sizeBytes}) RETURNING id`;
          if (!stored) throw new Error("คัดลอกใบงานไม่สำเร็จ");
        }
        return assignment;
      });
      return result;
    } catch (error) {
      for (const file of copied) {
        await rm(file.temp, { force: true }).catch(() => {});
        const [registered] = await sql`SELECT id FROM classroom.files WHERE id = ${file.id}`.catch(() => []);
        if (!registered) await rm(file.target, { force: true }).catch(() => {});
      }
      throw error;
    }
  }, { body: t.Object({ title: t.String({ minLength: 1, maxLength: 120 }), dueOn: t.Optional(t.Nullable(t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }))) }) });
