import { randomUUID } from "node:crypto";
import { mkdir, rename, rm } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";
import { cleanupUnusedLessonImages, maxStoredBytes, maxUploadBytes, storedFilePath, uploadRoot } from "../file-storage";
import type { WorksheetPage } from "../worksheet-layout";
import { Elysia, t } from "elysia";
import type postgres from "postgres";
import { requireActor, requireStudent } from "../auth/session";
import { sql } from "../db/client";
import { HttpError } from "../http-error";
import { checkRequestOrigin, cleanText } from "../security";
import { gradeWorksheet, normalizeWorksheetQuestions, validateWorksheetAnswers, worksheetPrompts, type WorksheetAnswers, type WorksheetQuestion } from "../worksheet-core";

const id = t.String({ format: "uuid" });
const idParams = t.Object({ id });
const classParams = t.Object({ classroomId: id });
const roundParams = t.Object({ classroomId: id, roundId: id });
const titleSchema = t.String({ minLength: 1, maxLength: 120 });
type Attempt = { answers: WorksheetAnswers; revision: number; submittedAt: string | null; score: number | null };
type Round = { id: string; classroomId: string; classroomName: string; studentId: string; title: string; status: string; maxScore: number; questions: WorksheetQuestion[]; pages: WorksheetPage[] | null };

function worksheetTitle(value: string) {
  const title = cleanText(value, 120);
  if (!title) throw new HttpError(422, "กรุณาระบุชื่อใบงาน");
  return title;
}

async function studentRound(db: postgres.ISql, roundId: string, account: string, lock = false) {
  const [round] = await db<Round[]>`SELECT r.id, r.classroom_id AS "classroomId", c.name AS "classroomName",
      s.id AS "studentId", r.title, r.status, r.max_score AS "maxScore", r.questions, r.pages
    FROM classroom.worksheet_rounds r JOIN classroom.classrooms c ON c.id = r.classroom_id
    JOIN classroom.students s ON s.classroom_id = c.id AND s.account_id = ${account} AND s.archived_at IS NULL
    WHERE r.id = ${roundId} AND c.archived_at IS NULL AND r.status <> 'awaiting_open' AND r.trashed_at IS NULL
    ${lock ? db`FOR SHARE OF r, c, s` : db``}`;
  if (!round) throw new HttpError(404, "ไม่พบใบงานสำหรับห้องเรียนของคุณ");
  return round;
}

async function readAttempt(db: postgres.ISql, round: Round, lock = false) {
  const [attempt] = await db<Attempt[]>`SELECT answers, revision, submitted_at AS "submittedAt", score
    FROM classroom.worksheet_attempts WHERE round_id = ${round.id} AND student_id = ${round.studentId}
    ${lock ? db`FOR UPDATE` : db``}`;
  return attempt ?? null;
}

function studentView(round: Round, attempt: Attempt | null) {
  return { id: round.id, title: round.title, classroomName: round.classroomName, status: round.status,
    maxScore: round.maxScore, pages: attempt ? round.pages : null, questions: attempt ? worksheetPrompts(round.questions) : [], attempt };
}

async function requireLessonLink(tx: postgres.ISql, ownerId: string, classroomId: string, lessonId: string | null) {
  if (!lessonId) return;
  const [lesson] = await tx`SELECT l.id FROM classroom.lesson_pages l
    JOIN classroom.classroom_lessons a ON a.lesson_id = l.id
    WHERE l.id = ${lessonId} AND l.owner_id = ${ownerId} AND a.classroom_id = ${classroomId}
      AND l.trashed_at IS NULL AND l.published_blocks IS NOT NULL FOR SHARE OF l`;
  if (!lesson) throw new HttpError(422, "เลือกบทเรียนที่เผยแพร่และมอบหมายให้ห้องนี้แล้ว");
}

async function pageImage(storageName: string) {
  return new Response(Bun.file(await storedFilePath(storageName)), { headers: {
    "content-type": "image/webp", "cache-control": "private, no-store", "x-content-type-options": "nosniff",
  } });
}

const pageParams = t.Object({ id, pageId: id });

async function optimizeWorksheetPage(file: File) {
  const image = sharp(Buffer.from(await file.arrayBuffer()), { failOn: "error", limitInputPixels: 40_000_000 });
  const meta = await image.metadata();
  if (!meta.width || !meta.height || (meta.pages ?? 1) > 1 || !["png", "jpeg"].includes(meta.format ?? "")) throw new Error("Invalid image");
  return image.rotate().resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 88 }).toBuffer({ resolveWithObject: true });
}

export const worksheetRoutes = new Elysia({ prefix: "/api" })
  .get("/worksheets", async ({ request, query }) => {
    const actor = await requireActor(request);
    return sql`SELECT id, title, published_title AS "publishedTitle", trashed_at IS NOT NULL AS trashed,
        draft_pages IS NOT NULL AS visual FROM classroom.worksheets
      WHERE owner_id = ${actor.id} AND (trashed_at IS NOT NULL) = ${query.trash === "true"} ORDER BY updated_at DESC, id`;
  }, { query: t.Object({ trash: t.Optional(t.Literal("true")) }) })
  .post("/worksheets", async ({ request, body }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    const [item] = await sql`INSERT INTO classroom.worksheets (owner_id, title, draft_pages)
      VALUES (${actor.id}, ${worksheetTitle(body.title)}, ${body.visual ? sql.json([]) : null}) RETURNING id`;
    return item;
  }, { body: t.Object({ title: titleSchema, visual: t.Optional(t.Boolean()) }) })
  .get("/worksheets/:id", async ({ params, request }) => {
    const actor = await requireActor(request);
    const [worksheet] = await sql`SELECT id, title, draft_questions AS questions, revision,
          published_title AS "publishedTitle", draft_pages AS pages, trashed_at IS NOT NULL AS trashed
      FROM classroom.worksheets WHERE id = ${params.id} AND owner_id = ${actor.id}`;
    if (!worksheet) throw new HttpError(404, "ไม่พบใบงาน");
    const rounds = await sql`SELECT r.id, r.classroom_id AS "classroomId", c.name AS "classroomName",
        r.lesson_id AS "lessonId", l.published_title AS "lessonTitle", r.title, r.status, r.max_score AS "maxScore", r.created_at AS "createdAt", r.trashed_at IS NOT NULL AS trashed,
        (SELECT COUNT(*)::int FROM classroom.worksheet_attempts WHERE round_id = r.id) AS "startedCount",
        (SELECT COUNT(*)::int FROM classroom.worksheet_attempts WHERE round_id = r.id AND submitted_at IS NOT NULL) AS "submittedCount"
      FROM classroom.worksheet_rounds r JOIN classroom.classrooms c ON c.id = r.classroom_id
      LEFT JOIN classroom.lesson_pages l ON l.id = r.lesson_id
      WHERE r.worksheet_id = ${params.id} AND c.owner_id = ${actor.id} AND c.archived_at IS NULL
      ORDER BY r.created_at DESC, r.id`;
    return { ...worksheet, rounds };
  }, { params: idParams })
  .put("/worksheets/:id", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    const title = worksheetTitle(body.title);
    const questions = normalizeWorksheetQuestions(body.questions, body.publish);
    return sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(870010022)`;
      const [current] = await tx<{ visual: boolean; revision: number }[]>`SELECT draft_pages IS NOT NULL AS visual, revision
        FROM classroom.worksheets WHERE id = ${params.id} AND owner_id = ${actor.id} AND trashed_at IS NULL FOR UPDATE`;
      if (!current) throw new HttpError(404, "ไม่พบใบงาน");
      if (current.revision !== body.expectedRevision) throw new HttpError(409, "ใบงานถูกแก้ไขแล้ว กรุณาโหลดใหม่ก่อนบันทึก");
      let pages: WorksheetPage[] | null = null;
      if (current.visual) {
        const input = body.pages ?? [];
        const available = await tx<{ id: string; width: number; height: number }[]>`
          SELECT id, width, height FROM classroom.worksheet_page_images WHERE worksheet_id = ${params.id} AND id = ANY(${input.map((page) => page.id)}::uuid[])`;
        const byId = new Map(available.map((page) => [page.id, page]));
        if (input.length !== byId.size || (body.publish && (!input.length || input.some((page) => !page.label.trim()))) ||
            questions.some((question) => !question.placement || !byId.has(question.placement.pageId))) {
          throw new HttpError(422, "ตรวจสอบรูปหน้าใบงาน คำอธิบาย และตำแหน่งคำตอบ");
        }
        pages = input.map((page) => ({ ...byId.get(page.id)!, label: cleanText(page.label, 200) }));
      } else if (body.pages || questions.some((question) => question.placement)) {
        throw new HttpError(422, "ใบงานนี้ใช้รูปแบบรายการคำถาม");
      }
      const [item] = await tx`UPDATE classroom.worksheets SET title = ${title}, draft_questions = ${sql.json(questions)},
          draft_pages = ${pages ? sql.json(pages) : null}, revision = revision + 1, updated_at = NOW(),
          published_title = CASE WHEN ${body.publish} THEN ${title} ELSE published_title END,
          published_questions = CASE WHEN ${body.publish} THEN ${sql.json(questions)}::jsonb ELSE published_questions END,
          published_pages = CASE WHEN ${body.publish} THEN ${pages ? sql.json(pages) : null}::jsonb ELSE published_pages END
        WHERE id = ${params.id}
        RETURNING id, title, draft_questions AS questions, draft_pages AS pages, revision, published_title AS "publishedTitle", FALSE AS trashed`;
      return item;
    });
  }, { params: idParams, body: t.Object({ title: titleSchema, questions: t.Unknown(), expectedRevision: t.Integer({ minimum: 0 }),
    publish: t.Boolean(), pages: t.Optional(t.Array(t.Object({ id, label: t.String({ maxLength: 200 }) }), { maxItems: 10 })) }) })
  .patch("/worksheets/:id/trash", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    const [row] = await sql`UPDATE classroom.worksheets SET trashed_at = CASE
        WHEN ${body.trashed} THEN COALESCE(trashed_at, NOW()) ELSE NULL END, revision = revision + 1, updated_at = NOW()
      WHERE id = ${params.id} AND owner_id = ${actor.id} AND revision = ${body.expectedRevision} RETURNING id`;
    if (!row) throw new HttpError(409, "ใบงานเปลี่ยนแล้ว กรุณาโหลดใหม่");
    return { ok: true };
  }, { params: idParams, body: t.Object({ trashed: t.Boolean(), expectedRevision: t.Integer({ minimum: 0 }) }) })
  .post("/worksheets/:id/pages", async ({ params, request, body }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    const [owned] = await sql`SELECT id FROM classroom.worksheets WHERE id = ${params.id} AND owner_id = ${actor.id}
      AND draft_pages IS NOT NULL AND trashed_at IS NULL`;
    if (!owned) throw new HttpError(404, "ไม่พบใบงานแบบโต้ตอบ");
    if (!body.file.size || body.file.size > Math.min(maxUploadBytes(), 20 * 1024 * 1024)) throw new HttpError(413, "ภาพมีขนาดเกินกำหนด");
    let image: Awaited<ReturnType<typeof optimizeWorksheetPage>>;
    try { image = await optimizeWorksheetPage(body.file); }
    catch { throw new HttpError(422, "กรุณาเลือกภาพ PNG หรือ JPEG ที่เปิดได้"); }
    const pageId = randomUUID();
    const root = uploadRoot();
    await mkdir(root, { recursive: true, mode: 0o750 });
    const destination = resolve(root, pageId);
    const temporary = destination + ".upload";
    let renamed = false;
    try {
      await Bun.write(temporary, image.data);
      await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(870010022)`;
        const [active] = await tx`SELECT id FROM classroom.worksheets WHERE id = ${params.id} AND owner_id = ${actor.id}
          AND draft_pages IS NOT NULL AND trashed_at IS NULL FOR SHARE`;
        if (!active) throw new HttpError(404, "ไม่พบใบงานแบบโต้ตอบ");
        const [usage] = await tx<{ used: string }[]>`SELECT (
          (SELECT COALESCE(SUM(size_bytes + COALESCE(material_size_bytes, 0) + COALESCE(thumbnail_size_bytes, 0)), 0) FROM classroom.files)
          + (SELECT COALESCE(SUM(size_bytes), 0) FROM classroom.lesson_page_images)
          + (SELECT COALESCE(SUM(size_bytes), 0) FROM classroom.quiz_images)
          + (SELECT COALESCE(SUM(size_bytes), 0) FROM classroom.worksheet_page_images)
        )::text AS used`;
        if (Number(usage.used) + image.data.length > maxStoredBytes()) throw new HttpError(413, "พื้นที่จัดเก็บไฟล์เต็มแล้ว");
        await rename(temporary, destination);
        renamed = true;
        await tx`INSERT INTO classroom.worksheet_page_images (id, worksheet_id, storage_name, size_bytes, width, height)
          VALUES (${pageId}, ${params.id}, ${pageId}, ${image.data.length}, ${image.info.width}, ${image.info.height})`;
      });
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => {});
      if (renamed) {
        const registered = await sql`SELECT id FROM classroom.worksheet_page_images WHERE id = ${pageId}`.catch(() => null);
        if (registered && !registered.length) await rm(destination, { force: true }).catch(() => {});
      }
      throw error;
    }
    void cleanupUnusedLessonImages().catch(() => {});
    return { id: pageId, width: image.info.width, height: image.info.height, label: cleanText(body.file.name, 200) };
  }, { params: idParams, body: t.Object({ file: t.File() }) })
  .get("/worksheets/:id/pages/:pageId", async ({ params, request }) => {
    const actor = await requireActor(request);
    const [page] = await sql<{ storageName: string }[]>`SELECT i.storage_name AS "storageName"
      FROM classroom.worksheet_page_images i JOIN classroom.worksheets w ON w.id = i.worksheet_id
      WHERE i.id = ${params.pageId} AND w.id = ${params.id} AND w.owner_id = ${actor.id}`;
    if (!page) throw new HttpError(404, "ไม่พบหน้าใบงาน");
    return pageImage(page.storageName);
  }, { params: pageParams })
  .get("/classrooms/:classroomId/worksheets", async ({ request, params, set }) => {
    const actor = await requireActor(request);
    const [room] = await sql`SELECT id FROM classroom.classrooms
      WHERE id = ${params.classroomId} AND owner_id = ${actor.id} AND archived_at IS NULL`;
    if (!room) throw new HttpError(404, "ไม่พบห้องเรียนนี้");
    set.headers["cache-control"] = "no-store";
    return sql`SELECT r.id, r.worksheet_id AS "worksheetId", r.title, r.status, r.created_at AS "createdAt",
        CASE WHEN l.trashed_at IS NULL THEN COALESCE(l.published_title, l.title) END AS "lessonTitle"
      FROM classroom.worksheet_rounds r LEFT JOIN classroom.lesson_pages l ON l.id = r.lesson_id
      WHERE r.classroom_id = ${room.id} AND r.trashed_at IS NULL ORDER BY r.created_at DESC, r.id`;
  }, { params: classParams })
  .post("/classrooms/:classroomId/worksheets", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    return sql.begin(async (tx) => {
      const [source] = await tx<{ title: string | null; questions: WorksheetQuestion[] | null; pages: WorksheetPage[] | null }[]>`
        SELECT w.published_title AS title, w.published_questions AS questions, w.published_pages AS pages FROM classroom.worksheets w
        JOIN classroom.classrooms c ON c.id = ${params.classroomId} AND c.owner_id = w.owner_id AND c.archived_at IS NULL
        WHERE w.id = ${body.worksheetId} AND w.owner_id = ${actor.id} AND w.trashed_at IS NULL FOR SHARE OF w`;
      if (!source) throw new HttpError(404, "ไม่พบใบงานหรือห้องเรียน");
      if (!source.title || !source.questions) throw new HttpError(422, "เผยแพร่ใบงานก่อนมอบหมาย");
      await requireLessonLink(tx, actor.id, params.classroomId, body.lessonId);
      const maxScore = source.questions.reduce((sum, question) => sum + question.points, 0);
      const [round] = await tx`INSERT INTO classroom.worksheet_rounds (classroom_id, worksheet_id, lesson_id, title, questions, max_score, pages)
        VALUES (${params.classroomId}, ${body.worksheetId}, ${body.lessonId}, ${source.title},
          ${sql.json(source.questions)}, ${maxScore}, ${source.pages ? sql.json(source.pages) : null}) RETURNING id`;
      return round;
    });
  }, { params: classParams, body: t.Object({ worksheetId: id, lessonId: t.Nullable(id) }) })
  .patch("/classrooms/:classroomId/worksheets/:roundId", async ({ request, params, body }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    return sql.begin(async (tx) => {
      if (body.action === "attach") await requireLessonLink(tx, actor.id, params.classroomId, body.lessonId);
      const [round] = await tx`SELECT r.status, r.trashed_at FROM classroom.worksheet_rounds r
        JOIN classroom.classrooms c ON c.id = r.classroom_id AND c.owner_id = ${actor.id} AND c.archived_at IS NULL
        WHERE r.id = ${params.roundId} AND r.classroom_id = ${params.classroomId} FOR UPDATE OF r`;
      if (!round) throw new HttpError(404, "ไม่พบกิจกรรมใบงาน");
      if (body.action === "trash" || body.action === "restore") {
        await tx`UPDATE classroom.worksheet_rounds SET trashed_at = CASE WHEN ${body.action === "trash"}
          THEN COALESCE(trashed_at, NOW()) ELSE NULL END WHERE id = ${params.roundId}`;
        return { ok: true };
      }
      if (round.trashed_at) throw new HttpError(409, "กู้คืนกิจกรรมก่อนแก้ไข");
      if (body.action === "attach") {
        await tx`UPDATE classroom.worksheet_rounds SET lesson_id = ${body.lessonId} WHERE id = ${params.roundId}`;
      } else {
        const status = body.action === "open" ? "open" : "closed";
        if (status === round.status) return { ok: true };
        if (body.action === "open" && round.status !== "awaiting_open" || body.action === "close" && round.status !== "open")
          throw new HttpError(409, "สถานะกิจกรรมเปลี่ยนแล้ว กรุณาโหลดใหม่");
        await tx`UPDATE classroom.worksheet_rounds SET status = ${status} WHERE id = ${params.roundId}`;
      }
      return { ok: true };
    });
  }, { params: roundParams, body: t.Union([
    t.Object({ action: t.Literal("trash") }), t.Object({ action: t.Literal("restore") }),
    t.Object({ action: t.Literal("open") }), t.Object({ action: t.Literal("close") }),
    t.Object({ action: t.Literal("attach"), lessonId: t.Nullable(id) }),
  ]) })
  .get("/classrooms/:classroomId/worksheets/:roundId/results", async ({ request, params, set }) => {
    set.headers["cache-control"] = "no-store";
    const actor = await requireActor(request);
    const [round] = await sql`SELECT r.title, r.status, r.questions, r.max_score AS "maxScore"
      FROM classroom.worksheet_rounds r JOIN classroom.classrooms c ON c.id = r.classroom_id
      WHERE r.id = ${params.roundId} AND r.classroom_id = ${params.classroomId} AND c.owner_id = ${actor.id} AND c.archived_at IS NULL`;
    if (!round) throw new HttpError(404, "ไม่พบกิจกรรมใบงาน");
    const students = await sql`SELECT s.id, s.display_name AS "displayName", s.student_number AS "studentNumber",
        a.started_at AS "startedAt", a.submitted_at AS "submittedAt", a.score,
        CASE WHEN a.submitted_at IS NOT NULL THEN a.answers END AS answers
      FROM classroom.students s LEFT JOIN classroom.worksheet_attempts a ON a.student_id = s.id AND a.round_id = ${params.roundId}
      WHERE s.classroom_id = ${params.classroomId} AND (s.archived_at IS NULL OR a.started_at IS NOT NULL)
      ORDER BY s.student_number NULLS LAST, s.display_name, s.id`;
    return { ...round, students };
  }, { params: roundParams });

const editBody = t.Object({ answers: t.Unknown(), expectedRevision: t.Integer({ minimum: 0 }) });

async function editAttempt(request: Request, id: string, body: { answers: unknown; expectedRevision: number }, submit: boolean) {
  checkRequestOrigin(request);
  const account = (await requireStudent(request)).id;
  return sql.begin(async (tx) => {
    const round = await studentRound(tx, id, account, true);
    const attempt = await readAttempt(tx, round, true);
    if (!attempt) throw new HttpError(409, "เริ่มทำใบงานก่อนบันทึกคำตอบ");
    if (submit && attempt.submittedAt) return studentView(round, attempt);
    if (round.status !== "open" || attempt.submittedAt) throw new HttpError(409, "ใบงานปิดรับคำตอบแล้ว");
    if (body.expectedRevision !== attempt.revision) throw new HttpError(409, "คำตอบมีการแก้ไขจากหน้าต่างอื่น กรุณาโหลดข้อมูลล่าสุด");
    const answers = validateWorksheetAnswers(round.questions, body.answers);
    const [updated] = await tx<Attempt[]>`UPDATE classroom.worksheet_attempts SET answers = ${sql.json(answers)}, revision = revision + 1,
        submitted_at = CASE WHEN ${submit} THEN NOW() ELSE NULL END, score = ${submit ? gradeWorksheet(round.questions, answers) : null}
      WHERE round_id = ${round.id} AND student_id = ${round.studentId}
      RETURNING answers, revision, submitted_at AS "submittedAt", score`;
    return studentView(round, updated);
  });
}

export const studentWorksheetRoutes = new Elysia({ prefix: "/api/student" })
  .get("/worksheets", async ({ request, set }) => {
    set.headers["cache-control"] = "no-store";
    const account = (await requireStudent(request)).id;
    return sql`SELECT r.id, r.classroom_id AS "classroomId", c.name AS "classroomName", r.title, r.status,
        r.max_score AS "maxScore", r.created_at AS "createdAt", a.started_at AS "startedAt", a.score, a.submitted_at AS "submittedAt"
      FROM classroom.worksheet_rounds r JOIN classroom.classrooms c ON c.id = r.classroom_id AND c.archived_at IS NULL
      JOIN classroom.students s ON s.classroom_id = c.id AND s.account_id = ${account} AND s.archived_at IS NULL
      LEFT JOIN classroom.worksheet_attempts a ON a.round_id = r.id AND a.student_id = s.id
      WHERE r.trashed_at IS NULL AND r.status IN ('open', 'closed') ORDER BY r.created_at DESC, r.id`;
  })
  .get("/worksheet-rounds/:id", async ({ params, request, set }) => {
    set.headers["cache-control"] = "no-store";
    const round = await studentRound(sql, params.id, (await requireStudent(request)).id);
    return studentView(round, await readAttempt(sql, round));
  }, { params: idParams })
  .get("/worksheet-rounds/:id/pages/:pageId", async ({ params, request }) => {
    const account = (await requireStudent(request)).id;
    const [page] = await sql<{ storageName: string }[]>`SELECT i.storage_name AS "storageName"
      FROM classroom.worksheet_rounds r JOIN classroom.classrooms c ON c.id = r.classroom_id AND c.archived_at IS NULL
      JOIN classroom.students s ON s.classroom_id = c.id AND s.account_id = ${account} AND s.archived_at IS NULL
      JOIN classroom.worksheet_attempts a ON a.round_id = r.id AND a.student_id = s.id
      JOIN classroom.worksheet_page_images i ON i.worksheet_id = r.worksheet_id AND i.id = ${params.pageId}
      WHERE r.id = ${params.id} AND r.trashed_at IS NULL AND r.status <> 'awaiting_open'
        AND r.pages @> jsonb_build_array(jsonb_build_object('id', i.id))`;
    if (!page) throw new HttpError(404, "ไม่พบหน้าใบงาน");
    return pageImage(page.storageName);
  }, { params: pageParams })
  .post("/worksheet-rounds/:id/start", async ({ params, request }) => {
    checkRequestOrigin(request);
    const account = (await requireStudent(request)).id;
    return sql.begin(async (tx) => {
      const round = await studentRound(tx, params.id, account, true);
      const existing = await readAttempt(tx, round);
      if (existing) return studentView(round, existing);
      if (round.status !== "open") throw new HttpError(409, "ใบงานปิดรับคำตอบแล้ว");
      await tx`INSERT INTO classroom.worksheet_attempts (round_id, classroom_id, student_id)
        VALUES (${round.id}, ${round.classroomId}, ${round.studentId}) ON CONFLICT DO NOTHING`;
      return studentView(round, await readAttempt(tx, round));
    });
  }, { params: idParams })
  .put("/worksheet-rounds/:id/answers", ({ params, request, body }) => editAttempt(request, params.id, body, false), { params: idParams, body: editBody })
  .post("/worksheet-rounds/:id/submit", ({ params, request, body }) => editAttempt(request, params.id, body, true), { params: idParams, body: editBody });
