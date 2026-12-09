import { materialLinks, normalizeMaterialLinks } from "../assignment-materials";
import { wioLabIds } from "../wio-labs";
import { hasTwoDecimalPlaces, totalAssignmentScore } from "../assignment-score";
import { Elysia, t } from "elysia";
import type postgres from "postgres";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { sql } from "../db/client";
import { requireActor } from "../auth/session";
import { HttpError } from "../http-error";
import { checkRequestOrigin, cleanText, normalizeEmail, studentEmailForCode, validCalendarDate } from "../security";
import { deleteStoredFile, maxStoredBytes, saveFileThumbnail, storedFilePath, uploadRoot, validateMaterialUpload, validateThumbnail, validateUpload, type UploadKind } from "../file-storage";

async function ownedClassroom(classroomId: string, ownerId: string, includeArchived = false) {
  const [room] = await sql<{ id: string }[]>`
    SELECT id FROM classroom.classrooms
    WHERE id = ${classroomId} AND owner_id = ${ownerId}
      AND (${includeArchived} OR archived_at IS NULL)
  `;
  if (!room) throw new HttpError(404, "ไม่พบห้องเรียนนี้");
}

async function ownedAssignment(classroomId: string, assignmentId: string, ownerId: string, includeArchived = false) {
  const [assignment] = await sql<{ id: string }[]>`
    SELECT a.id FROM classroom.assignments a
    JOIN classroom.classrooms c ON c.id = a.classroom_id
    WHERE a.id = ${assignmentId} AND a.classroom_id = ${classroomId}
      AND c.owner_id = ${ownerId} AND c.archived_at IS NULL
      AND (${includeArchived} OR a.archived_at IS NULL)
  `;
  if (!assignment) throw new HttpError(404, "ไม่พบงานนี้");
}

const importRow = t.Object({ studentCode: t.String({ minLength: 1, maxLength: 50 }), studentNumber: t.Optional(t.Nullable(t.Integer({ minimum: 1, maximum: 2147483647 }))), displayName: t.Optional(t.String({ minLength: 1, maxLength: 120 })), email: t.Optional(t.String({ maxLength: 254 })) });
const maximumScore = t.Number({ minimum: 0.01, maximum: 9999999999.99 });

type RubricCriterion = { name: string; maxPoints: number };
function normalizeRubric(value: RubricCriterion[] | null | undefined, maxScore: number) {
  if (value == null) return null;
  if (value.length < 1 || value.length > 20) throw new HttpError(422, "เกณฑ์คะแนนต้องมี 1–20 ข้อ");
  const rubric = value.map((criterion) => ({ name: cleanText(criterion.name, 120), maxPoints: criterion.maxPoints }));
  if (rubric.some((criterion) => !criterion.name || !hasTwoDecimalPlaces(criterion.maxPoints) || criterion.maxPoints <= 0) ||
      new Set(rubric.map((criterion) => criterion.name.toLocaleLowerCase())).size !== rubric.length) {
    throw new HttpError(422, "ตรวจชื่อเกณฑ์และคะแนนเต็มของแต่ละข้อ");
  }
  if (totalAssignmentScore(rubric.map((criterion) => criterion.maxPoints)) !== maxScore) throw new HttpError(422, "ผลรวมคะแนนเกณฑ์ต้องเท่ากับคะแนนเต็มของงาน");
  return rubric;
}

async function bulkAssessmentPreview(db: postgres.ISql, classroomId: string, assignmentId: string, teacherId: string, lock = false) {
  const [assignment] = await db<{ maxScore: string; title: string }[]>`
    SELECT a.max_score::text AS "maxScore", a.title FROM classroom.assignments a
    JOIN classroom.classrooms c ON c.id = a.classroom_id
    WHERE a.id = ${assignmentId} AND c.id = ${classroomId} AND c.owner_id = ${teacherId}
      AND a.archived_at IS NULL AND c.archived_at IS NULL AND NOT a.team_submission AND a.graded
    ${lock ? db`FOR UPDATE OF a FOR SHARE OF c` : db``}
  `;
  if (!assignment) throw new HttpError(404, "ไม่พบงานนี้");
  const rows = await db<{ studentId: string; revision: number; state: "alreadyPublished" | "noScore" | "newWork" | "ready" }[]>`
    SELECT s.id AS "studentId", q.draft_revision AS revision,
      CASE WHEN q.published_score IS NOT NULL THEN 'alreadyPublished'
        WHEN q.draft_score IS NULL THEN 'noScore'
        WHEN EXISTS (
          SELECT 1 FROM classroom.files f WHERE f.assignment_id = ${assignmentId}
            AND f.student_id = s.id AND f.kind IN ('model', 'submission')
            AND NOT (f.id = ANY(q.draft_reviewed_file_ids))
        ) THEN 'newWork'
        ELSE 'ready' END AS state
    FROM classroom.students s
    LEFT JOIN classroom.assignment_assessments q ON q.student_id = s.id AND q.assignment_id = ${assignmentId}
    WHERE s.classroom_id = ${classroomId} AND s.archived_at IS NULL
    ORDER BY s.id
    ${lock ? db`FOR SHARE OF s` : db``}
  `;
  const candidates = rows.filter((row) => row.state === "ready");
  const counts = { ready: 0, alreadyPublished: 0, noScore: 0, newWork: 0 };
  for (const row of rows) counts[row.state]++;
  const token = createHash("sha256").update(JSON.stringify([
    classroomId, assignmentId, assignment.title, assignment.maxScore, counts,
    candidates.map(({ studentId, revision }) => [studentId, revision]),
  ])).digest("hex");
  return { assignment, counts, token, studentIds: candidates.map((row) => row.studentId) };
}

const wioLab = t.Optional(t.Nullable(t.Union(wioLabIds.map((id) => t.Literal(id)))));
const assignmentParams = t.Object({ classroomId: t.String({ format: "uuid" }), assignmentId: t.String({ format: "uuid" }) });
const teachableImageLab = t.Optional(t.Boolean());
const groupSetId = t.Optional(t.Nullable(t.String({ format: "uuid" })));
const teamSubmission = t.Optional(t.Boolean());
const submissionChecklist = t.Optional(t.Array(t.String({ maxLength: 120 }), { maxItems: 12 }));
const checklistItems = (items: string[]) => [...new Set(items.map((item) => item.trim()).filter(Boolean))];

async function verifyGroupSet(tx: postgres.TransactionSql, classroomId: string, id: string) {
  const [set] = await tx`SELECT id FROM classroom.group_sets
    WHERE id = ${id} AND classroom_id = ${classroomId} AND status IN ('open', 'locked') FOR SHARE`;
  if (!set) throw new HttpError(422, "เลือกชุดกลุ่มที่เปิดหรือปิดรับสมาชิกแล้วในห้องเรียนนี้");
}

export const courseworkRoutes = new Elysia({ prefix: "/api" })
  .get("/classrooms/:classroomId/missing-work", async ({ params, request, set }) => {
    const actor = await requireActor(request);
    const [report] = await sql`
      WITH room AS (
        SELECT id FROM classroom.classrooms
        WHERE id = ${params.classroomId} AND owner_id = ${actor.id} AND archived_at IS NULL
      ), assignments AS (
        SELECT a.id, a.title, a.created_at FROM classroom.assignments a
        JOIN room ON a.classroom_id = room.id WHERE a.archived_at IS NULL
      ), roster AS (
        SELECT s.id, s.display_name, s.student_number, s.student_code FROM classroom.students s
        JOIN room ON s.classroom_id = room.id WHERE s.archived_at IS NULL
      ), submitted AS (
        SELECT DISTINCT f.student_id, f.assignment_id FROM classroom.files f
        JOIN room ON f.classroom_id = room.id
        JOIN assignments a ON f.assignment_id = a.id
        JOIN roster s ON f.student_id = s.id
        WHERE f.kind IN ('model', 'submission')
        UNION
        SELECT m.student_id, f.assignment_id FROM classroom.files f
        JOIN assignments a ON a.id = f.assignment_id
        JOIN classroom.assignment_team_members m ON m.team_id = f.assignment_team_id
        JOIN roster s ON s.id = m.student_id
      ), missing AS (
        SELECT s.id AS student_id, array_agg(a.id ORDER BY a.created_at DESC, a.id) AS assignment_ids
        FROM roster s CROSS JOIN assignments a
        LEFT JOIN submitted f ON f.student_id = s.id AND f.assignment_id = a.id
        WHERE f.assignment_id IS NULL
        GROUP BY s.id
      )
      SELECT (SELECT COUNT(*)::int FROM roster) AS "activeStudentCount",
        COALESCE((
          SELECT json_agg(json_build_object('id', a.id, 'title', a.title) ORDER BY a.created_at DESC, a.id)
          FROM assignments a
        ), '[]'::json) AS assignments,
        COALESCE((
          SELECT json_agg(json_build_object(
            'studentId', s.id, 'studentNumber', s.student_number, 'studentCode', s.student_code,
            'displayName', s.display_name, 'missingAssignmentIds', m.assignment_ids
          ) ORDER BY s.student_number NULLS LAST, s.display_name, s.id)
          FROM roster s JOIN missing m ON m.student_id = s.id
        ), '[]'::json) AS students
      FROM room
    `;
    if (!report) throw new HttpError(404, "ไม่พบห้องเรียนนี้");
    set.headers["cache-control"] = "no-store";
    return report;
  }, { params: t.Object({ classroomId: t.String({ format: "uuid" }) }) })
  .get("/classrooms/:classroomId/assignments", async ({ params, request }) => {
    const actor = await requireActor(request);
    await ownedClassroom(params.classroomId, actor.id);
    return sql`
      SELECT a.id, a.title, a.instructions, a.submission_checklist AS "submissionChecklist", a.wio_lab AS "wioLab", a.teachable_image_lab AS "teachableImageLab", a.group_set_id AS "groupSetId", a.team_submission AS "teamSubmission", a.graded, a.material_links AS "materialLinks",
        EXISTS (SELECT 1 FROM classroom.assignment_teams g WHERE g.assignment_id = a.id) AS "teamsConfirmed", a.max_score AS "maxScore", a.due_on::text AS "dueOn", a.rubric, a.rubric_locked_at AS "rubricLockedAt", a.archived_at IS NOT NULL AS archived,
        a.created_at AS "createdAt", COUNT(f.id) FILTER (WHERE f.kind <> 'working')::int AS "fileCount"
      FROM classroom.assignments a
      LEFT JOIN classroom.files f ON f.assignment_id = a.id
      WHERE a.classroom_id = ${params.classroomId}
      GROUP BY a.id ORDER BY a.archived_at NULLS FIRST, a.created_at DESC
    `;
  })
  .post("/classrooms/:classroomId/assignments", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    await ownedClassroom(params.classroomId, actor.id);
    const maxScore = body.maxScore ?? 100;
    if (body.dueOn && !validCalendarDate(body.dueOn)) throw new HttpError(422, "วันที่กำหนดส่งไม่ถูกต้อง");
    const rubric = normalizeRubric(body.rubric, maxScore);
    if (!hasTwoDecimalPlaces(maxScore)) throw new HttpError(422, "คะแนนเต็มต้องใช้ทศนิยมไม่เกิน 2 ตำแหน่ง");
    if (body.teachableImageLab && body.wioLab) throw new HttpError(422, "เลือกแล็บได้หนึ่งรูปแบบต่องาน");
    if (body.teamSubmission && (!body.groupSetId || body.wioLab || body.teachableImageLab)) {
      throw new HttpError(422, "งานกลุ่มต้องเลือกชุดกลุ่มและใช้รูปแบบงานทั่วไป");
    }
    return sql.begin(async (tx) => {
      if (body.groupSetId) await verifyGroupSet(tx, params.classroomId, body.groupSetId);
      const [assignment] = await tx`
        INSERT INTO classroom.assignments (classroom_id, title, instructions, max_score, wio_lab, teachable_image_lab, group_set_id, team_submission, submission_checklist, due_on, rubric, graded, material_links)
        VALUES (${params.classroomId}, ${cleanText(body.title, 120)}, ${body.instructions?.trim() ?? ""}, ${maxScore}, ${body.wioLab ?? null}, ${body.teachableImageLab ?? false}, ${body.groupSetId ?? null}, ${body.teamSubmission ?? false}, ${checklistItems(body.submissionChecklist ?? [])}::text[], ${body.dueOn ?? null}::date, ${rubric ? sql.json(rubric) : null}, ${body.graded ?? true}, ${sql.json(normalizeMaterialLinks(body.materialLinks ?? []))})
        RETURNING id, title, instructions, wio_lab AS "wioLab", teachable_image_lab AS "teachableImageLab",
          group_set_id AS "groupSetId", team_submission AS "teamSubmission", graded, material_links AS "materialLinks", max_score AS "maxScore", created_at AS "createdAt", submission_checklist AS "submissionChecklist", due_on::text AS "dueOn", rubric, rubric_locked_at AS "rubricLockedAt"`;
      return assignment;
    });
  }, { body: t.Object({ title: t.String({ minLength: 1, maxLength: 120 }), instructions: t.Optional(t.String({ maxLength: 5000 })), maxScore: t.Optional(maximumScore), dueOn: t.Optional(t.Nullable(t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }))), rubric: t.Optional(t.Nullable(t.Array(t.Object({ name: t.String({ minLength: 1, maxLength: 120 }), maxPoints: maximumScore }), { minItems: 1, maxItems: 20 }))), wioLab, teachableImageLab, groupSetId, teamSubmission, submissionChecklist, graded: t.Optional(t.Boolean()), materialLinks }) })
  .patch("/classrooms/:classroomId/assignments/:assignmentId", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    await sql.begin(async (tx) => {
      const [assignment] = await tx<{ teamSubmission: boolean; graded: boolean; groupSetId: string | null; wioLab: string | null; teachableImageLab: boolean; maxScore: number; rubric: RubricCriterion[] | null; rubricLockedAt: string | null }[]>`
        SELECT a.group_set_id AS "groupSetId", a.team_submission AS "teamSubmission", a.graded, a.wio_lab AS "wioLab", a.teachable_image_lab AS "teachableImageLab",
          a.max_score AS "maxScore", a.rubric, a.rubric_locked_at AS "rubricLockedAt"
        FROM classroom.assignments a
        JOIN classroom.classrooms c ON c.id = a.classroom_id
        WHERE a.id = ${params.assignmentId} AND a.classroom_id = ${params.classroomId}
          AND c.owner_id = ${actor.id} AND c.archived_at IS NULL
          AND (${body.archived === false} OR a.archived_at IS NULL) FOR UPDATE OF a`;
      if (!assignment) throw new HttpError(404, "ไม่พบงานนี้");
      if (body.dueOn && !validCalendarDate(body.dueOn)) throw new HttpError(422, "วันที่กำหนดส่งไม่ถูกต้อง");
      const nextMaxScore = body.maxScore ?? assignment.maxScore;
      const nextRubric = body.rubric === undefined ? assignment.rubric : normalizeRubric(body.rubric, nextMaxScore);
      if (assignment.rubricLockedAt && body.rubric !== undefined) throw new HttpError(409, "เกณฑ์คะแนนล็อกแล้วหลังบันทึกคะแนนแรก");
      if (body.maxScore !== undefined && nextRubric) normalizeRubric(nextRubric, nextMaxScore);
      const nextWioLab = body.wioLab === undefined ? assignment.wioLab : body.wioLab;
      const nextTeachableLab = body.teachableImageLab ?? assignment.teachableImageLab;
      if (nextTeachableLab && nextWioLab) throw new HttpError(422, "เลือกแล็บได้หนึ่งรูปแบบต่องาน");
      const nextTeamSubmission = body.teamSubmission ?? assignment.teamSubmission;
      const nextGroupSet = body.groupSetId === undefined ? assignment.groupSetId : body.groupSetId;
      if (nextTeamSubmission && (!nextGroupSet || nextWioLab || nextTeachableLab)) {
        throw new HttpError(422, "งานกลุ่มต้องเลือกชุดกลุ่มและใช้รูปแบบงานทั่วไป");
      }
      if (nextTeamSubmission !== assignment.teamSubmission || (assignment.teamSubmission && nextGroupSet !== assignment.groupSetId)) {
        const [state] = await tx`SELECT
          EXISTS (SELECT 1 FROM classroom.files WHERE assignment_id = ${params.assignmentId} AND kind <> 'worksheet')
          OR EXISTS (SELECT 1 FROM classroom.assignment_assessments WHERE assignment_id = ${params.assignmentId})
          OR EXISTS (SELECT 1 FROM classroom.assignment_teams WHERE assignment_id = ${params.assignmentId}) AS locked`;
        if (state.locked) throw new HttpError(409, "เปลี่ยนรูปแบบส่งงานไม่ได้หลังยืนยันกลุ่มหรือมีงานของนักเรียนแล้ว");
      }
      if (body.groupSetId && body.groupSetId !== assignment.groupSetId) {
        await verifyGroupSet(tx, params.classroomId, body.groupSetId);
      }
      if (assignment.graded && body.graded === false) {
        const [marks] = await tx`SELECT
          EXISTS (SELECT 1 FROM classroom.assignment_assessments WHERE assignment_id = ${params.assignmentId})
          OR EXISTS (SELECT 1 FROM classroom.assignment_teams WHERE assignment_id = ${params.assignmentId}
            AND (draft IS NOT NULL OR published IS NOT NULL)) AS present`;
        if (marks.present) throw new HttpError(409, "งานนี้มีคะแนนที่บันทึกแล้ว จึงเปลี่ยนเป็นงานไม่คิดคะแนนไม่ได้");
      }
      if (body.maxScore !== undefined) {
        if (!hasTwoDecimalPlaces(body.maxScore)) throw new HttpError(422, "คะแนนเต็มต้องใช้ทศนิยมไม่เกิน 2 ตำแหน่ง");
        const [scores] = await tx<{ highest: number }[]>`
          SELECT GREATEST(COALESCE(MAX(draft_score), 0), COALESCE(MAX(published_score), 0)) AS highest
          FROM (
            SELECT draft_score, published_score FROM classroom.assignment_assessments WHERE assignment_id = ${params.assignmentId}
            UNION ALL
            SELECT (draft->>'score')::numeric, (published->>'score')::numeric
            FROM classroom.assignment_teams WHERE assignment_id = ${params.assignmentId}
            UNION ALL
            SELECT (adjustment->>'score')::numeric, NULL::numeric FROM classroom.assignment_teams g
            CROSS JOIN LATERAL jsonb_array_elements(g.draft->'overrides') AS adjustment
            WHERE g.assignment_id = ${params.assignmentId}
          ) scores
        `;
        if (body.maxScore < scores.highest) throw new HttpError(422, "คะแนนเต็มต้องไม่น้อยกว่าคะแนนที่บันทึกไว้");
      }
      await tx`
        UPDATE classroom.assignments SET
          title = COALESCE(${body.title === undefined ? null : cleanText(body.title, 120)}, title),
          instructions = COALESCE(${body.instructions ?? null}, instructions),
          submission_checklist = COALESCE(${body.submissionChecklist ? checklistItems(body.submissionChecklist) : null}::text[], submission_checklist),
          wio_lab = ${nextWioLab}, teachable_image_lab = ${nextTeachableLab},
          max_score = COALESCE(${body.maxScore ?? null}, max_score),
          graded = COALESCE(${body.graded ?? null}, graded),
          material_links = COALESCE(${body.materialLinks ? sql.json(normalizeMaterialLinks(body.materialLinks)) : null}, material_links),
          due_on = CASE WHEN ${body.dueOn === undefined} THEN due_on ELSE ${body.dueOn ?? null}::date END,
          rubric = CASE WHEN ${body.rubric === undefined} THEN rubric ELSE ${nextRubric ? sql.json(nextRubric) : null} END,
          group_set_id = ${nextGroupSet}, team_submission = ${nextTeamSubmission},
          archived_at = CASE WHEN ${body.archived === undefined} THEN archived_at
            WHEN ${body.archived === true} THEN NOW() ELSE NULL END
        WHERE id = ${params.assignmentId} AND classroom_id = ${params.classroomId}
      `;
    });
    return { ok: true };
  }, { body: t.Object({ title: t.Optional(t.String({ minLength: 1, maxLength: 120 })), instructions: t.Optional(t.String({ maxLength: 5000 })), maxScore: t.Optional(maximumScore), dueOn: t.Optional(t.Nullable(t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }))), rubric: t.Optional(t.Nullable(t.Array(t.Object({ name: t.String({ minLength: 1, maxLength: 120 }), maxPoints: maximumScore }), { minItems: 1, maxItems: 20 }))), wioLab, teachableImageLab, groupSetId, teamSubmission, submissionChecklist, graded: t.Optional(t.Boolean()), materialLinks, archived: t.Optional(t.Boolean()) }) })
  .get("/classrooms/:classroomId/assignments/:assignmentId/assessments", async ({ params, query, request }) => {
    const actor = await requireActor(request);
    await ownedAssignment(params.classroomId, params.assignmentId, actor.id, true);
    const page = query.page ?? 1;
    const [count] = await sql<{ total: number }[]>`
      SELECT COUNT(*)::int AS total FROM classroom.students WHERE classroom_id = ${params.classroomId}
    `;
    const students = await sql`
      SELECT s.id AS "studentId", s.display_name AS "studentName", s.student_code AS "studentCode",
        s.student_number AS "studentNumber", s.archived_at IS NOT NULL AS archived,
        COALESCE(work.submission_count, 0)::int AS "submissionCount",
        latest.id AS "latestFileId", latest.kind AS "latestFileKind", latest.original_name AS "latestFileName",
        latest.media_type AS "latestMediaType", latest.size_bytes AS "latestFileSize", latest.created_at AS "latestFileCreatedAt",
        latest.submitted_by_account_id IS NOT NULL AS "latestStudentSubmission",
        latest.thumbnail_size_bytes IS NOT NULL AS "latestThumbnailAvailable",
        latest.material_storage_name IS NOT NULL AS "latestMaterialAvailable",
        first_work."firstSubmissionAt", (a.due_on IS NOT NULL AND first_work."firstSubmissionAt" IS NOT NULL
          AND (first_work."firstSubmissionAt" AT TIME ZONE 'Asia/Bangkok')::date > a.due_on) AS "firstSubmissionLate",
        q.draft_score AS "draftScore", COALESCE(q.draft_feedback, '') AS "draftFeedback",
        q.draft_criterion_scores AS "draftCriterionScores",
        COALESCE(q.draft_revision, 0)::int AS "draftRevision", q.draft_updated_at AS "draftUpdatedAt",
        q.published_score AS "publishedScore", q.published_max_score AS "publishedMaxScore",
        q.published_feedback AS "publishedFeedback", q.published_revision AS "publishedRevision", q.published_at AS "publishedAt",
        q.published_criterion_scores AS "publishedCriterionScores",
        (q.draft_updated_at IS NOT NULL AND EXISTS (
          SELECT 1 FROM classroom.files f WHERE f.assignment_id = ${params.assignmentId}
            AND f.student_id = s.id AND f.kind IN ('model', 'submission')
            AND NOT (f.id = ANY(COALESCE(q.draft_reviewed_file_ids, ARRAY[]::uuid[])))
        )) AS "draftHasNewWork",
        (q.published_at IS NOT NULL AND EXISTS (
          SELECT 1 FROM classroom.files f WHERE f.assignment_id = ${params.assignmentId}
            AND f.student_id = s.id AND f.kind IN ('model', 'submission')
            AND NOT (f.id = ANY(COALESCE(q.published_reviewed_file_ids, ARRAY[]::uuid[])))
        )) AS "publishedHasNewWork"
      FROM classroom.students s
      JOIN classroom.assignments a ON a.id = ${params.assignmentId} AND a.classroom_id = s.classroom_id
      LEFT JOIN classroom.assignment_assessments q
        ON q.assignment_id = ${params.assignmentId} AND q.student_id = s.id
      LEFT JOIN LATERAL (
        SELECT MIN(f.created_at) AS "firstSubmissionAt" FROM classroom.files f
        WHERE f.assignment_id = ${params.assignmentId} AND f.student_id = s.id AND f.kind IN ('model', 'submission')
      ) first_work ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*) AS submission_count FROM classroom.files f
        WHERE f.assignment_id = ${params.assignmentId} AND f.student_id = s.id AND f.kind IN ('model', 'submission')
      ) work ON TRUE
      LEFT JOIN LATERAL (
        SELECT f.id, f.kind, f.original_name, f.media_type, f.size_bytes, f.created_at,
          f.submitted_by_account_id, f.thumbnail_size_bytes, f.material_storage_name FROM classroom.files f
        WHERE f.assignment_id = ${params.assignmentId} AND f.student_id = s.id AND f.kind IN ('model', 'submission')
        ORDER BY f.work_version DESC LIMIT 1
      ) latest ON TRUE
      WHERE s.classroom_id = ${params.classroomId}
      ORDER BY s.archived_at NULLS FIRST, s.student_number NULLS LAST, s.display_name, s.id
      LIMIT 20 OFFSET ${(page - 1) * 20}
    `;
    const [assignment] = await sql<{ maxScore: number; dueOn: string | null; rubric: RubricCriterion[] | null; rubricLockedAt: string | null }[]>`SELECT max_score AS "maxScore", due_on::text AS "dueOn", rubric, rubric_locked_at AS "rubricLockedAt" FROM classroom.assignments WHERE id = ${params.assignmentId}`;
    return {
      maxScore: assignment!.maxScore, dueOn: assignment!.dueOn, rubric: assignment!.rubric, rubricLockedAt: assignment!.rubricLockedAt, page, pageSize: 20, total: count.total,
      students: students.map((student) => ({
        studentId: student.studentId, studentName: student.studentName, studentCode: student.studentCode,
        studentNumber: student.studentNumber, archived: student.archived, submissionCount: student.submissionCount,
        latestFile: student.latestFileId ? {
          id: student.latestFileId, studentId: student.studentId, studentName: student.studentName,
          kind: student.latestFileKind, originalName: student.latestFileName, mediaType: student.latestMediaType,
          sizeBytes: student.latestFileSize, createdAt: student.latestFileCreatedAt,
          studentSubmission: student.latestStudentSubmission, thumbnailAvailable: student.latestThumbnailAvailable, materialAvailable: student.latestMaterialAvailable,
        } : null,
        firstSubmissionAt: student.firstSubmissionAt,
        firstSubmissionLate: student.firstSubmissionLate,
        draftScore: student.draftScore, draftFeedback: student.draftFeedback, draftCriterionScores: student.draftCriterionScores, draftRevision: student.draftRevision,
        draftUpdatedAt: student.draftUpdatedAt, draftHasNewWork: student.draftHasNewWork,
        publishedScore: student.publishedScore, publishedMaxScore: student.publishedMaxScore,
        publishedFeedback: student.publishedFeedback, publishedCriterionScores: student.publishedCriterionScores, publishedRevision: student.publishedRevision, publishedAt: student.publishedAt,
        publishedHasNewWork: student.publishedHasNewWork,
      })),
    };
  }, { query: t.Object({ page: t.Optional(t.Integer({ minimum: 1, maximum: 10000 })) }) })
  .get("/classrooms/:classroomId/assignments/:assignmentId/assessments/publish-preview", async ({ params, request, set }) => {
    const actor = await requireActor(request);
    const preview = await bulkAssessmentPreview(sql, params.classroomId, params.assignmentId, actor.id);
    set.headers["cache-control"] = "no-store";
    return { title: preview.assignment.title, counts: preview.counts, token: preview.token };
  }, { params: assignmentParams })
  .post("/classrooms/:classroomId/assignments/:assignmentId/assessments/publish", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    return sql.begin(async (tx) => {
      // Uploads from teachers and students take the same lock before registering new work.
      await tx`SELECT pg_advisory_xact_lock(870010022)`;
      const preview = await bulkAssessmentPreview(tx, params.classroomId, params.assignmentId, actor.id, true);
      const stale = "รายการคะแนนที่จะเผยแพร่เปลี่ยนแล้ว กรุณาตรวจสอบรายการใหม่";
      if (preview.token !== body.token) throw new HttpError(409, stale);
      if (!preview.counts.ready) return { published: 0 };
      const results = await tx`
        UPDATE classroom.assignment_assessments
        SET published_score = draft_score, published_max_score = ${preview.assignment.maxScore}::numeric,
          published_feedback = draft_feedback, published_reviewed_file_ids = draft_reviewed_file_ids,
          published_criterion_scores = draft_criterion_scores,
          published_revision = draft_revision, published_at = NOW()
        WHERE assignment_id = ${params.assignmentId} AND classroom_id = ${params.classroomId}
          AND student_id = ANY(${preview.studentIds}::uuid[]) AND published_score IS NULL
        RETURNING student_id
      `;
      if (results.length !== preview.counts.ready) throw new HttpError(409, stale);
      return { published: results.length };
    });
  }, { params: assignmentParams, body: t.Object({ token: t.String({ pattern: "^[a-f0-9]{64}$" }) }) })
  .put("/classrooms/:classroomId/assignments/:assignmentId/students/:studentId/assessment", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    if (!hasTwoDecimalPlaces(body.score)) throw new HttpError(422, "คะแนนต้องใช้ทศนิยมไม่เกิน 2 ตำแหน่ง");
    const revision = await sql.begin(async (tx) => {
      const [assignment] = await tx<{ maxScore: number; rubric: RubricCriterion[] | null }[]>`
        SELECT a.max_score AS "maxScore", a.rubric FROM classroom.assignments a
        JOIN classroom.classrooms c ON c.id = a.classroom_id
        WHERE a.id = ${params.assignmentId} AND a.classroom_id = ${params.classroomId}
          AND c.owner_id = ${actor.id} AND c.archived_at IS NULL AND NOT a.team_submission AND a.graded FOR UPDATE OF a
      `;
      if (!assignment) throw new HttpError(404, "ไม่พบงานนี้");
      let score = body.score;
      let criterionScores: number[] = [];
      if (assignment.rubric) {
        if (!body.criterionScores || body.criterionScores.length !== assignment.rubric.length ||
          body.criterionScores.some((value, index) => !hasTwoDecimalPlaces(value) || value < 0 || value > assignment.rubric![index]!.maxPoints)) {
          throw new HttpError(422, "กรอกคะแนนทุกเกณฑ์ให้ถูกต้อง");
        }
        criterionScores = body.criterionScores;
        score = totalAssignmentScore(criterionScores);
        if (score !== body.score) throw new HttpError(422, "ผลรวมคะแนนเกณฑ์ไม่ตรงกับคะแนนรวม");
      } else if (body.criterionScores?.length) throw new HttpError(422, "งานนี้ไม่มีเกณฑ์คะแนน");
      if (score > assignment.maxScore) throw new HttpError(422, "คะแนนต้องไม่เกินคะแนนเต็ม");
      const [student] = await tx`SELECT id FROM classroom.students WHERE id = ${params.studentId} AND classroom_id = ${params.classroomId}`;
      if (!student) throw new HttpError(404, "ไม่พบนักเรียนนี้");
      const [current] = await tx<{ draftRevision: number }[]>`
        SELECT draft_revision AS "draftRevision" FROM classroom.assignment_assessments
        WHERE assignment_id = ${params.assignmentId} AND student_id = ${params.studentId} FOR UPDATE
      `;
      if ((!current && body.revision !== 0) || (current && current.draftRevision !== body.revision)) {
        throw new HttpError(409, "งานถูกแก้ไขจากหน้าจออื่น กรุณาโหลดข้อมูลใหม่");
      }
      if (new Set(body.reviewedFileIds).size !== body.reviewedFileIds.length) throw new HttpError(422, "รายการไฟล์ที่ตรวจซ้ำกัน");
      const [reviewed] = await tx<{ ids: string[] }[]>`
        SELECT COALESCE(array_agg(id ORDER BY work_version), ARRAY[]::uuid[]) AS ids
        FROM classroom.files WHERE assignment_id = ${params.assignmentId} AND student_id = ${params.studentId}
          AND kind IN ('model', 'submission') AND id = ANY(${body.reviewedFileIds}::uuid[])
      `;
      if (reviewed.ids.length !== body.reviewedFileIds.length) throw new HttpError(409, "ไฟล์งานเปลี่ยนไปแล้ว กรุณาโหลดใหม่ก่อนบันทึก");
      const [saved] = await tx<{ draftRevision: number }[]>`
        INSERT INTO classroom.assignment_assessments
          (assignment_id, classroom_id, student_id, draft_score, draft_feedback, draft_reviewed_file_ids, draft_criterion_scores, draft_revision, draft_updated_at)
        VALUES (${params.assignmentId}, ${params.classroomId}, ${params.studentId}, ${score}, ${body.feedback.trim()}, ${reviewed.ids}, ${sql.json(criterionScores)}, 1, NOW())
        ON CONFLICT (assignment_id, student_id) DO UPDATE SET
          draft_score = EXCLUDED.draft_score, draft_feedback = EXCLUDED.draft_feedback,
          draft_reviewed_file_ids = EXCLUDED.draft_reviewed_file_ids,
          draft_criterion_scores = EXCLUDED.draft_criterion_scores,
          draft_revision = classroom.assignment_assessments.draft_revision + 1, draft_updated_at = NOW()
        WHERE classroom.assignment_assessments.draft_revision = ${body.revision}
        RETURNING draft_revision AS "draftRevision"
      `;
      if (!saved) throw new HttpError(409, "งานถูกแก้ไขจากหน้าจออื่น กรุณาโหลดข้อมูลใหม่");
      await tx`UPDATE classroom.assignments SET rubric_locked_at = COALESCE(rubric_locked_at, NOW()) WHERE id = ${params.assignmentId}`;
      return saved.draftRevision;
    });
    return { ok: true, revision };
  }, { body: t.Object({ score: t.Number({ minimum: 0, maximum: 9999999999.99 }), criterionScores: t.Optional(t.Array(t.Number({ minimum: 0, maximum: 9999999999.99 }), { maxItems: 20 })), feedback: t.String({ maxLength: 5000 }), revision: t.Integer({ minimum: 0 }), reviewedFileIds: t.Array(t.String({ format: "uuid" })) }) })
  .post("/classrooms/:classroomId/assignments/:assignmentId/students/:studentId/assessment/publish", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    const publishedAt = await sql.begin(async (tx) => {
      const [assignment] = await tx<{ maxScore: number }[]>`
        SELECT a.max_score AS "maxScore" FROM classroom.assignments a
        JOIN classroom.classrooms c ON c.id = a.classroom_id
        WHERE a.id = ${params.assignmentId} AND a.classroom_id = ${params.classroomId}
          AND c.owner_id = ${actor.id} AND c.archived_at IS NULL AND NOT a.team_submission AND a.graded FOR SHARE OF a
      `;
      if (!assignment) throw new HttpError(404, "ไม่พบงานนี้");
      const [published] = await tx<{ publishedAt: string }[]>`
        UPDATE classroom.assignment_assessments SET
          published_score = draft_score, published_max_score = ${assignment.maxScore},
          published_feedback = draft_feedback, published_reviewed_file_ids = draft_reviewed_file_ids,
          published_criterion_scores = draft_criterion_scores,
          published_revision = ${body.revision}, published_at = NOW()
        WHERE assignment_id = ${params.assignmentId} AND classroom_id = ${params.classroomId}
          AND student_id = ${params.studentId} AND draft_revision = ${body.revision} AND draft_score IS NOT NULL
        RETURNING published_at AS "publishedAt"
      `;
      if (!published) throw new HttpError(409, "ยังไม่มีฉบับร่างล่าสุดให้เผยแพร่");
      return published.publishedAt;
    });
    return { ok: true, publishedAt };
  }, { body: t.Object({ revision: t.Integer({ minimum: 0 }) }) })
  .post("/classrooms/:classroomId/assignments/:assignmentId/students/:studentId/assessment/unpublish", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    await ownedAssignment(params.classroomId, params.assignmentId, actor.id, true);
    const [result] = await sql`
      UPDATE classroom.assignment_assessments q SET published_score = NULL, published_max_score = NULL,
        published_feedback = NULL, published_reviewed_file_ids = NULL, published_criterion_scores = NULL, published_revision = NULL, published_at = NULL
      FROM classroom.classrooms c WHERE q.assignment_id = ${params.assignmentId}
        AND q.classroom_id = ${params.classroomId} AND q.student_id = ${params.studentId}
        AND c.id = q.classroom_id AND c.owner_id = ${actor.id} AND c.archived_at IS NULL
        AND q.published_revision = ${body.revision}
        AND EXISTS (SELECT 1 FROM classroom.assignments a WHERE a.id = q.assignment_id AND NOT a.team_submission AND a.graded)
      RETURNING q.student_id
    `;
    if (!result) throw new HttpError(409, "ผลคะแนนเปลี่ยนไปแล้ว กรุณาโหลดข้อมูลใหม่");
    return { ok: true };
  }, { body: t.Object({ revision: t.Integer({ minimum: 0 }) }) })
  .get("/classrooms/:classroomId/assignments/:assignmentId/files", async ({ params, query, request }) => {
    const actor = await requireActor(request);
    await ownedAssignment(params.classroomId, params.assignmentId, actor.id, true);
    return sql`
      SELECT f.id, f.assignment_id AS "assignmentId", f.student_id AS "studentId",
        s.display_name AS "studentName", f.kind, f.original_name AS "originalName",
        f.media_type AS "mediaType", f.size_bytes AS "sizeBytes", f.material_storage_name IS NOT NULL AS "materialAvailable", f.created_at AS "createdAt",
        f.submitted_by_account_id IS NOT NULL AS "studentSubmission",
        f.thumbnail_size_bytes IS NOT NULL AS "thumbnailAvailable",
        (a.due_on IS NOT NULL AND (f.created_at AT TIME ZONE 'Asia/Bangkok')::date > a.due_on) AS late
      FROM classroom.files f LEFT JOIN classroom.students s ON s.id = f.student_id
      JOIN classroom.assignments a ON a.id = f.assignment_id
      WHERE f.classroom_id = ${params.classroomId} AND f.assignment_id = ${params.assignmentId}
        AND f.kind <> 'journal'
        AND (${query.studentId ?? null}::uuid IS NULL OR f.student_id = ${query.studentId ?? null})
        AND (${query.kind ?? null}::text IS NULL OR f.kind = ${query.kind ?? null})
      ORDER BY f.created_at DESC
    `;
  }, { query: t.Object({ studentId: t.Optional(t.String({ format: "uuid" })), kind: t.Optional(t.Union([t.Literal("worksheet"), t.Literal("model"), t.Literal("submission"), t.Literal("working")])) }) })
  .post("/classrooms/:classroomId/files", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    const kind = body.kind as UploadKind;
    const valid = await validateUpload(body.file, kind);
    const material = body.materialFile ? await validateMaterialUpload(body.materialFile, body.file.size) : null;
    if (material && (kind !== "model" || !valid.originalName.toLowerCase().endsWith(".obj"))) throw new HttpError(422, "ไฟล์ MTL ใช้คู่กับไฟล์ OBJ เท่านั้น");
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
        const [context] = await tx<{ id: string; student: string | null }[]>`
      SELECT a.id,
            CASE WHEN ${body.studentId ?? null}::uuid IS NULL THEN NULL ELSE s.id END AS student
          FROM classroom.assignments a
          JOIN classroom.classrooms c ON c.id = a.classroom_id
          LEFT JOIN classroom.students s ON s.id = ${body.studentId ?? null}
            AND s.classroom_id = a.classroom_id AND s.archived_at IS NULL
          WHERE a.id = ${body.assignmentId} AND a.classroom_id = ${params.classroomId}
            AND a.archived_at IS NULL AND c.owner_id = ${actor.id} AND c.archived_at IS NULL
            AND (${kind} = 'worksheet' OR NOT a.team_submission) FOR SHARE OF a
        `;
        if (!context || (kind === "model" && !context.student) || (kind === "worksheet" && body.studentId)) {
          throw new HttpError(422, "ห้องเรียน งาน หรือนักเรียนไม่ถูกต้อง");
        }
        const [usage] = await tx<{ used: string }[]>`
          SELECT ((SELECT COALESCE(SUM(size_bytes + COALESCE(material_size_bytes, 0) + COALESCE(thumbnail_size_bytes, 0)), 0) FROM classroom.files) +
            (SELECT COALESCE(SUM(size_bytes), 0) FROM classroom.lesson_page_images) +
            (SELECT COALESCE(SUM(size_bytes), 0) FROM classroom.quiz_images) +
          (SELECT COALESCE(SUM(size_bytes), 0) FROM classroom.worksheet_page_images))::text AS used
        `;
        if (Number(usage.used) + body.file.size + (body.materialFile?.size ?? 0) > maxStoredBytes()) throw new HttpError(413, "พื้นที่จัดเก็บไฟล์เต็มแล้ว");
        await rename(tempPath, storedPath);
        renamed = true;
        if (materialTempPath && materialStoredPath) { await rename(materialTempPath, materialStoredPath); materialRenamed = true; }
        await tx`
          INSERT INTO classroom.files
            (id, classroom_id, assignment_id, student_id, uploaded_by, kind, original_name, storage_name, media_type, size_bytes, material_storage_name, material_original_name, material_size_bytes)
          VALUES (${id}, ${params.classroomId}, ${body.assignmentId}, ${context.student}, ${actor.id}, ${kind}, ${originalName}, ${storageName}, ${valid.mediaType}, ${body.file.size}, ${materialStorageName}, ${material?.originalName ?? null}, ${body.materialFile?.size ?? null})
        `;
      });
      return { id, originalName, mediaType: valid.mediaType, sizeBytes: body.file.size, materialAvailable: Boolean(material) };
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => {}); if (materialTempPath) await rm(materialTempPath, { force: true }).catch(() => {});
      if (renamed) {
        try {
          const [record] = await sql<{ id: string }[]>`SELECT id FROM classroom.files WHERE id = ${id}`;
          if (!record) { await rm(storedPath, { force: true }); if (materialRenamed && materialStoredPath) await rm(materialStoredPath, { force: true }); }
        } catch { /* Startup reconciliation removes orphaned files when the commit result is unknown. */ }
      }
      throw error;
    }
  }, { body: t.Object({ file: t.File(), materialFile: t.Optional(t.File()), assignmentId: t.String({ format: "uuid" }), kind: t.Union([t.Literal("worksheet"), t.Literal("model")]), studentId: t.Optional(t.String({ format: "uuid" })) }) })
  .get("/files/:fileId/content", async ({ params, request }) => {
    const actor = await requireActor(request);
    const [record] = await sql<{ storageName: string; mediaType: string; originalName: string }[]>`
      SELECT f.storage_name AS "storageName", f.media_type AS "mediaType", f.original_name AS "originalName"
      FROM classroom.files f JOIN classroom.classrooms c ON c.id = f.classroom_id
      WHERE f.id = ${params.fileId} AND c.owner_id = ${actor.id}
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
    const actor = await requireActor(request);
    const [record] = await sql<{ storageName: string; originalName: string }[]>`SELECT f.material_storage_name AS "storageName", f.material_original_name AS "originalName" FROM classroom.files f JOIN classroom.classrooms c ON c.id=f.classroom_id WHERE f.id=${params.fileId} AND c.owner_id=${actor.id} AND lower(f.original_name) ~ '\\.obj$' AND f.material_storage_name IS NOT NULL`;
    if (!record) throw new HttpError(404, "ไม่พบไฟล์วัสดุนี้");
    const path = await storedFilePath(record.storageName);
    return new Response(Bun.file(path), { headers: { "content-type": "text/plain; charset=utf-8", "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(record.originalName), "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
  })
  .get("/files/:fileId/thumbnail", async ({ params, request }) => {
    const actor = await requireActor(request);
    const [record] = await sql`SELECT f.thumbnail_size_bytes, f.thumbnail_media_type AS "thumbnailMediaType" FROM classroom.files f
      JOIN classroom.classrooms c ON c.id = f.classroom_id
      WHERE f.id = ${params.fileId} AND c.owner_id = ${actor.id}`;
    if (!record || record.thumbnail_size_bytes === null || !record.thumbnailMediaType) throw new HttpError(404, "ยังไม่มีภาพตัวอย่าง");
    const path = await storedFilePath("thumbnails/" + params.fileId + (record.thumbnailMediaType === "image/webp" ? ".webp" : ".png"));
    return new Response(Bun.file(path), { headers: { "content-type": record.thumbnailMediaType, "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
  })
  .put("/files/:fileId/thumbnail", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    await saveFileThumbnail(params.fileId, await validateThumbnail(body.file), "teacher", actor.id);
    return { ok: true };
  }, { body: t.Object({ file: t.File({ type: "image/png", minSize: 57, maxSize: "256k" }) }) })
  .delete("/files/:fileId", async ({ params, request }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    return deleteStoredFile(params.fileId, { teacherId: actor.id });
  })
  .post("/classrooms/:classroomId/roster/import", async ({ params, body, request }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    await ownedClassroom(params.classroomId, actor.id);
    const seen = new Set<string>();
    const seenEmails = new Set<string>();
    const rows = body.students.map((row) => {
      const studentCode = cleanText(row.studentCode, 50);
      if (!studentCode || seen.has(studentCode)) throw new HttpError(422, "ไฟล์มีรหัสนักเรียนซ้ำหรือว่าง");
      seen.add(studentCode);
      return { studentCode, studentNumber: row.studentNumber ?? null, displayName: row.displayName === undefined ? null : cleanText(row.displayName, 120), email: row.email };
    });
    return sql.begin(async (tx) => {
      const [room] = await tx<{ id: string; isTest: boolean; passwordRoom: boolean }[]>`SELECT id, is_test AS "isTest",
        student_auth_mode = 'password' AS "passwordRoom" FROM classroom.classrooms WHERE id = ${params.classroomId} AND owner_id = ${actor.id} AND archived_at IS NULL FOR UPDATE`;
      if (!room) throw new HttpError(404, "ไม่พบห้องเรียนนี้");
      if (room.isTest) throw new HttpError(422, "ใช้เมนูเพิ่มนักเรียนทดสอบในห้องนี้");
      const assignedNumbers = await tx<{ studentNumber: number }[]>`
        SELECT student_number AS "studentNumber" FROM classroom.students
        WHERE classroom_id = ${params.classroomId} AND archived_at IS NULL AND student_number IS NOT NULL
      `;
      const claimedNumbers = new Set(assignedNumbers.map(({ studentNumber }) => studentNumber));
      let added = 0;
      let updated = 0;
      let skipped = 0;
      for (const row of rows) {
        const [existing] = await tx<{ id: string; archived: boolean; studentNumber: number | null }[]>`
          SELECT id, archived_at IS NOT NULL AS archived, student_number AS "studentNumber"
          FROM classroom.students WHERE classroom_id = ${params.classroomId} AND student_code = ${row.studentCode} FOR UPDATE
        `;
        if (existing) {
          if (existing.archived || existing.studentNumber !== null || row.studentNumber === null) { skipped++; continue; }
          if (claimedNumbers.has(row.studentNumber)) throw new HttpError(409, "เลขที่ซ้ำในห้องเรียน");
          await tx`UPDATE classroom.students SET student_number = ${row.studentNumber} WHERE id = ${existing.id}`;
          claimedNumbers.add(row.studentNumber); updated++;
          continue;
        }
        if (!row.displayName) throw new HttpError(422, "นักเรียนใหม่ต้องมีชื่อ");
        if (row.studentNumber !== null && claimedNumbers.has(row.studentNumber)) throw new HttpError(409, "เลขที่ซ้ำในห้องเรียน");
        const email = room.passwordRoom ? null : normalizeEmail(row.email) ?? studentEmailForCode(row.studentCode);
        if (email && seenEmails.has(email)) throw new HttpError(422, "อีเมลนักเรียนซ้ำในไฟล์");
        if (email) seenEmails.add(email);
        await tx`
          INSERT INTO classroom.students (classroom_id, student_code, student_number, display_name, email)
          VALUES (${params.classroomId}, ${row.studentCode}, ${row.studentNumber}, ${row.displayName}, ${email})
        `;
        if (row.studentNumber !== null) claimedNumbers.add(row.studentNumber);
        added++;
      }
      return { added, updated, skipped };
    }).catch((error) => {
      if (error && typeof error === "object" && "code" in error && error.code === "23505") {
        throw new HttpError(409, "รหัส อีเมล หรือเลขที่นักเรียนนี้มีอยู่ในห้องเรียนแล้ว");
      }
      throw error;
    });
  }, { body: t.Object({ students: t.Array(importRow, { minItems: 1, maxItems: 1000 }) }) });
