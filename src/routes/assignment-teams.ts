import { Elysia, t } from "elysia";
import type postgres from "postgres";
import { requireActor } from "../auth/session";
import { hasTwoDecimalPlaces, totalAssignmentScore } from "../assignment-score";
import { sql } from "../db/client";
import { HttpError } from "../http-error";
import { checkRequestOrigin } from "../security";

type Scope = { classroomId: string; assignmentId: string };
type TeamScope = Scope & { teamId: string };
type Rubric = { name: string; maxPoints: number }[];
type Mark = { score: number; criterionScores?: number[] };
type Override = Mark & { studentId: string };
type Draft = Mark & { feedback: string; reviewedFileIds: string[]; overrides: Override[] };
type Assignment = { graded: boolean; groupSetId: string; maxScore: number; rubric: Rubric | null };
const path = "/classrooms/:classroomId/assignments/:assignmentId/teams";
const uuid = t.String({ format: "uuid" });
const scope = { classroomId: uuid, assignmentId: uuid };
const teamParams = t.Object({ ...scope, teamId: uuid });
const revision = t.Integer({ minimum: 0 });
const mark = { score: t.Number({ minimum: 0, maximum: 9999999999.99 }),
  criterionScores: t.Optional(t.Array(t.Number({ minimum: 0, maximum: 9999999999.99 }), { maxItems: 20 })) };

async function assignment(db: postgres.ISql, params: Scope, ownerId: string, lock = false) {
  const [row] = await db<Assignment[]>`
    SELECT a.group_set_id AS "groupSetId", a.max_score::float8 AS "maxScore", a.rubric, a.graded
    FROM classroom.assignments a JOIN classroom.classrooms c ON c.id = a.classroom_id
    WHERE a.id = ${params.assignmentId} AND c.id = ${params.classroomId} AND c.owner_id = ${ownerId}
      AND c.archived_at IS NULL AND a.team_submission
      ${lock ? db`AND a.archived_at IS NULL FOR UPDATE OF a FOR SHARE OF c` : db``}
  `;
  if (!row) throw new HttpError(404, "ไม่พบงานกลุ่มนี้");
  return row;
}

async function team(db: postgres.ISql, params: TeamScope, expectedRevision: number) {
  const [row] = await db<{ revision: number; draft: Draft | null; published: Draft | null }[]>`
    SELECT revision, draft, published FROM classroom.assignment_teams
    WHERE id = ${params.teamId} AND assignment_id = ${params.assignmentId}
  `;
  if (!row) throw new HttpError(404, "ไม่พบกลุ่มนี้");
  if (row.revision !== expectedRevision) throw new HttpError(409, "ข้อมูลกลุ่มถูกแก้ไขแล้ว กรุณาโหลดใหม่");
  return row;
}

function validatedMark(mark: Mark, { maxScore, rubric }: Assignment) {
  const criterionScores = mark.criterionScores ?? [];
  if (!hasTwoDecimalPlaces(mark.score) || mark.score < 0 || mark.score > maxScore) {
    throw new HttpError(422, "คะแนนต้องอยู่ในช่วงคะแนนเต็มและใช้ทศนิยมไม่เกินสองตำแหน่ง");
  }
  if (rubric ? criterionScores.length !== rubric.length ||
      criterionScores.some((value, index) => !hasTwoDecimalPlaces(value) || value < 0 || value > rubric[index]!.maxPoints) ||
      totalAssignmentScore(criterionScores) !== mark.score : criterionScores.length > 0) {
    throw new HttpError(422, "ตรวจสอบคะแนนแต่ละเกณฑ์และผลรวม");
  }
  return { score: mark.score, criterionScores };
}

async function memberIds(tx: postgres.TransactionSql, teamId: string) {
  const members = await tx<{ id: string; archived: boolean }[]>`
    SELECT s.id, s.archived_at IS NOT NULL AS archived
    FROM classroom.assignment_team_members m JOIN classroom.students s ON s.id = m.student_id
    WHERE m.team_id = ${teamId} ORDER BY s.id FOR SHARE OF s
  `;
  return members;
}

async function verifyFiles(tx: postgres.TransactionSql, teamId: string, reviewed: string[]) {
  const files = await tx<{ id: string }[]>`SELECT id FROM classroom.files WHERE assignment_team_id = ${teamId}`;
  const selected = new Set(reviewed);
  if (selected.size !== reviewed.length || files.length !== selected.size || files.some(({ id }) => !selected.has(id))) {
    throw new HttpError(409, "ไฟล์งานเปลี่ยนไป กรุณาโหลดและตรวจไฟล์ล่าสุด");
  }
}

export const assignmentTeamRoutes = new Elysia({ prefix: "/api" })
  .get(path, async ({ params, request, set }) => {
    const actor = await requireActor(request);
    const item = await assignment(sql, params, actor.id);
    set.headers["cache-control"] = "no-store";
    const teams = await sql`
      SELECT g.id, g.name, g.representative_id AS "representativeId", g.revision, g.draft, g.published,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name, 'number', s.student_number,
          'archived', s.archived_at IS NOT NULL) ORDER BY s.student_number NULLS LAST, s.display_name, s.id)
          FROM classroom.assignment_team_members m JOIN classroom.students s ON s.id = m.student_id
          WHERE m.team_id = g.id), '[]'::jsonb) AS members,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'originalName', f.original_name,
          'mediaType', f.media_type, 'sizeBytes', f.size_bytes, 'createdAt', f.created_at,
          'late', (f.created_at AT TIME ZONE 'Asia/Bangkok')::date > a.due_on,
          'thumbnailAvailable', f.thumbnail_size_bytes IS NOT NULL, 'materialAvailable', f.material_storage_name IS NOT NULL)
          ORDER BY f.work_version DESC) FROM classroom.files f WHERE f.assignment_team_id = g.id), '[]'::jsonb) AS files
      FROM classroom.assignment_teams g JOIN classroom.assignments a ON a.id = g.assignment_id
      WHERE g.assignment_id = ${params.assignmentId} ORDER BY g.name, g.id
    `;
    const [source] = teams.length ? [] : await sql<{ revision: number; status: string }[]>`
      SELECT revision, status FROM classroom.group_sets WHERE id = ${item.groupSetId}
    `;
    return { teams, source };
  }, { params: t.Object(scope) })
  .post(path + "/confirm", async ({ params, request, body }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    return sql.begin(async (tx) => {
      const selected = await assignment(tx, params, actor.id);
      const [source] = await tx<{ revision: number }[]>`
        SELECT revision FROM classroom.group_sets WHERE id = ${selected.groupSetId} AND status IN ('open', 'locked') FOR SHARE
      `;
      const item = await assignment(tx, params, actor.id, true);
      if (!source || source.revision !== body.revision || item.groupSetId !== selected.groupSetId) {
        throw new HttpError(409, "ชุดกลุ่มเปลี่ยนไปแล้ว กรุณาโหลดใหม่");
      }
      const [existing] = await tx`SELECT id FROM classroom.assignment_teams WHERE assignment_id = ${params.assignmentId} LIMIT 1`;
      if (existing) throw new HttpError(409, "ยืนยันกลุ่มสำหรับงานนี้แล้ว");
      const rows = await tx<{ groupId: string; name: string; studentId: string }[]>`
        SELECT g.id AS "groupId", g.name, s.id AS "studentId"
        FROM classroom.group_memberships m
        JOIN classroom.student_groups g ON g.id = m.group_id
        JOIN classroom.students s ON s.id = m.student_id
        WHERE m.group_set_id = ${item.groupSetId} AND s.archived_at IS NULL FOR SHARE OF s
      `;
      if (!rows.length) throw new HttpError(422, "ชุดกลุ่มนี้ยังไม่มีสมาชิก");
      const groups = new Map<string, (typeof rows)[number][]>();
      for (const row of rows) {
        const members = groups.get(row.groupId);
        if (members) members.push(row);
        else groups.set(row.groupId, [row]);
      }
      for (const members of groups.values()) {
        const [created] = await tx<{ id: string }[]>`
          INSERT INTO classroom.assignment_teams (classroom_id, assignment_id, name)
          VALUES (${params.classroomId}, ${params.assignmentId}, ${members[0]!.name}) RETURNING id
        `;
        await tx`
          INSERT INTO classroom.assignment_team_members (team_id, assignment_id, classroom_id, student_id)
          SELECT ${created.id}::uuid, ${params.assignmentId}::uuid, ${params.classroomId}::uuid, unnest(${members.map((row) => row.studentId)}::uuid[])
        `;
      }
      return { ok: true };
    });
  }, { params: t.Object(scope), body: t.Object({ revision }) })
  .put(path + "/:teamId/representative", async ({ params, request, body }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    return sql.begin(async (tx) => {
      await assignment(tx, params, actor.id, true);
      await team(tx, params, body.revision);
      const members = await memberIds(tx, params.teamId);
      if (!members.some((member) => member.id === body.studentId && !member.archived)) throw new HttpError(422, "เลือกรายชื่อนักเรียนที่กำลังเรียนและอยู่ในกลุ่มนี้");
      await tx`UPDATE classroom.assignment_teams SET representative_id = ${body.studentId}, revision = revision + 1 WHERE id = ${params.teamId}`;
      return { ok: true };
    });
  }, { params: teamParams, body: t.Object({ revision, studentId: uuid }) })
  .put(path + "/:teamId/assessment", async ({ params, request, body }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    return sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(870010022)`;
      const item = await assignment(tx, params, actor.id, true);
      if (!item.graded) throw new HttpError(409, "งานนี้ไม่คิดคะแนน");
      await team(tx, params, body.revision);
      await verifyFiles(tx, params.teamId, body.reviewedFileIds);
      const members = await memberIds(tx, params.teamId);
      const ids = new Set(members.map(({ id }) => id));
      if (new Set(body.overrides.map(({ studentId }) => studentId)).size !== body.overrides.length ||
          body.overrides.some(({ studentId }) => !ids.has(studentId))) throw new HttpError(422, "ตรวจสอบรายชื่อนักเรียนที่แก้คะแนน");
      const draft = { ...validatedMark(body, item), feedback: body.feedback.trim(), reviewedFileIds: body.reviewedFileIds,
        overrides: body.overrides.map((override) => ({ studentId: override.studentId, ...validatedMark(override, item) })) };
      await tx`UPDATE classroom.assignment_teams SET draft = ${tx.json(draft)}, revision = revision + 1 WHERE id = ${params.teamId}`;
      await tx`UPDATE classroom.assignments SET rubric_locked_at = COALESCE(rubric_locked_at, NOW()) WHERE id = ${params.assignmentId}`;
      return { ok: true };
    });
  }, { params: teamParams, body: t.Object({ revision, ...mark, feedback: t.String({ maxLength: 5000 }),
    reviewedFileIds: t.Array(uuid), overrides: t.Array(t.Object({ studentId: uuid, ...mark }), { maxItems: 400 }) }) })
  .post(path + "/:teamId/assessment/publish", async ({ params, request, body }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    return sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(870010022)`;
      const item = await assignment(tx, params, actor.id, true);
      if (!item.graded) throw new HttpError(409, "งานนี้ไม่คิดคะแนน");
      const current = await team(tx, params, body.revision);
      const draft = current.draft;
      if (!draft) throw new HttpError(409, "บันทึกคะแนนกลุ่มก่อนเผยแพร่");
      await verifyFiles(tx, params.teamId, draft.reviewedFileIds);
      const members = await memberIds(tx, params.teamId);
      const exceptions = new Map(draft.overrides.map((override) => [override.studentId, override]));
      const grades = members.map(({ id }) => {
        const grade = exceptions.get(id) ?? draft;
        return { id, score: grade.score, criteria: grade.criterionScores ?? [] };
      });
      const next = current.revision + 1;
      await tx`
        INSERT INTO classroom.assignment_assessments (
          assignment_id, classroom_id, student_id, published_score, published_max_score, published_feedback,
          published_reviewed_file_ids, published_criterion_scores, published_revision, published_at
        )
        SELECT ${params.assignmentId}::uuid, ${params.classroomId}::uuid, grade.id, grade.score, ${item.maxScore},
          ${draft.feedback}, ${draft.reviewedFileIds}::uuid[], grade.criteria, ${next}, NOW()
        FROM jsonb_to_recordset(${tx.json(grades)}::jsonb) AS grade(id uuid, score numeric, criteria jsonb)
        ON CONFLICT (assignment_id, student_id) DO UPDATE SET
          published_score = EXCLUDED.published_score, published_max_score = EXCLUDED.published_max_score,
          published_feedback = EXCLUDED.published_feedback, published_reviewed_file_ids = EXCLUDED.published_reviewed_file_ids,
          published_criterion_scores = EXCLUDED.published_criterion_scores, published_revision = EXCLUDED.published_revision,
          published_at = EXCLUDED.published_at
      `;
      await tx`UPDATE classroom.assignment_teams SET published = draft, revision = ${next} WHERE id = ${params.teamId}`;
      return { ok: true };
    });
  }, { params: teamParams, body: t.Object({ revision }) });
