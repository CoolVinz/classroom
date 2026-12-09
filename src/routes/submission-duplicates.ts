import { Elysia, t } from "elysia";
import type postgres from "postgres";
import { requireActor, requireStudent } from "../auth/session";
import { sql } from "../db/client";
import { deleteStoredFiles, type StoredRemoval } from "../file-storage";
import { HttpError } from "../http-error";
import { checkRequestOrigin } from "../security";
import { storedSubmissionFingerprint, submissionColumns, type Submission } from "../submission-fingerprint";

type Scope = { classroomId: string; assignmentId: string };
type Requester = { teacherId: string; studentId?: string; teamId?: string } | { accountId: string };
type Candidate = Submission & StoredRemoval & { ownerAccountId: string | null };
const uuid = t.String({ format: "uuid" });
const paramsSchema = t.Object({ classroomId: uuid, assignmentId: uuid });
const remove = { removeIds: t.Optional(t.Array(uuid, { minItems: 1, maxItems: 500 })) };
const path = "/classrooms/:classroomId/assignments/:assignmentId/submission-duplicates";

async function duplicateCandidates(tx: postgres.TransactionSql, params: Scope, requester: Requester, verify: boolean) {
  const teacher = "teacherId" in requester ? requester : null;
  const [assignment] = await tx<{ teamSubmission: boolean }[]>`
    SELECT a.team_submission AS "teamSubmission" FROM classroom.assignments a
    JOIN classroom.classrooms c ON c.id = a.classroom_id
    WHERE a.id = ${params.assignmentId} AND c.id = ${params.classroomId} AND c.archived_at IS NULL
      AND (${teacher !== null} OR a.archived_at IS NULL)
      AND (${teacher?.teacherId ?? null}::uuid IS NULL OR c.owner_id = ${teacher?.teacherId ?? null})
    FOR UPDATE OF a FOR SHARE OF c
  `;
  if (!assignment) throw new HttpError(404, "ไม่พบงานนี้");
  let studentId = teacher?.studentId ?? null, teamId = teacher?.teamId ?? null;
  const accountId = "accountId" in requester ? requester.accountId : null;
  if (accountId) {
    const [student] = await tx<{ id: string; teamId: string | null }[]>`
      SELECT s.id, g.id AS "teamId" FROM classroom.students s
      LEFT JOIN classroom.assignment_teams g ON g.assignment_id = ${params.assignmentId} AND g.representative_id = s.id
      WHERE s.classroom_id = ${params.classroomId} AND s.account_id = ${accountId} AND s.archived_at IS NULL FOR SHARE OF s
    `;
    if (!student || (assignment.teamSubmission && !student.teamId)) throw new HttpError(403, "เฉพาะเจ้าของงานหรือตัวแทนกลุ่มที่ครูเลือกเท่านั้น");
    studentId = assignment.teamSubmission ? null : student.id;
    teamId = student.teamId;
  }
  if (assignment.teamSubmission ? !teamId || studentId : !studentId || teamId) {
    throw new HttpError(422, "เลือกนักเรียนหรือกลุ่มสำหรับงานนี้");
  }
  const files = await tx<Candidate[]>`
    SELECT ${submissionColumns(tx)}, f.thumbnail_media_type AS "thumbnailMediaType", f.submitted_by_account_id AS "ownerAccountId"
    FROM classroom.files f WHERE f.classroom_id = ${params.classroomId} AND f.assignment_id = ${params.assignmentId}
      AND f.kind IN ('model', 'submission')
      AND (f.assignment_team_id = ${teamId} OR (f.student_id = ${studentId} AND f.submitted_by_account_id IS NOT NULL
        AND (${accountId}::uuid IS NULL OR f.submitted_by_account_id = ${accountId})))
    ORDER BY f.created_at, f.work_version, f.id FOR UPDATE OF f
  `;
  const possible = new Map<string, Candidate[]>();
  for (const file of files) {
    const key = JSON.stringify([teamId ? null : file.ownerAccountId, file.mediaType, file.sizeBytes, file.materialSizeBytes]);
    const batch = possible.get(key);
    if (batch) batch.push(file);
    else possible.set(key, [file]);
  }
  const matches = new Map<string, Candidate[]>();
  for (const [key, batch] of possible) {
    if (batch.length < 2) continue;
    for (const file of batch) {
      const fingerprint = await storedSubmissionFingerprint(tx, file, verify);
      if (!fingerprint) continue;
      const group = matches.get(key + fingerprint);
      if (group) group.push(file);
      else matches.set(key + fingerprint, [file]);
    }
  }
  const repeated = [...matches.values()].flatMap((group) => group.slice(1));
  const ids = repeated.map(({ id }) => id);
  if (!ids.length) return { candidates: [], preview: [], protectedCount: 0 };
  const protectedRows = await tx<{ id: string }[]>`
    SELECT f.id FROM classroom.files f WHERE f.id = ANY(${ids}::uuid[]) AND (
      EXISTS (SELECT 1 FROM classroom.assignment_assessments q WHERE q.assignment_id = f.assignment_id
        AND (f.id = ANY(q.draft_reviewed_file_ids) OR f.id = ANY(q.published_reviewed_file_ids)))
      OR EXISTS (SELECT 1 FROM classroom.assignment_teams g WHERE g.id = f.assignment_team_id
        AND ((g.draft->'reviewedFileIds') ? f.id::text OR (g.published->'reviewedFileIds') ? f.id::text))
      OR EXISTS (SELECT 1 FROM classroom.gallery_likes l WHERE l.file_id = f.id)
      OR EXISTS (SELECT 1 FROM classroom.gallery_hidden_models h WHERE h.file_id = f.id)
    )
  `;
  const protectedIds = new Set(protectedRows.map(({ id }) => id));
  const candidates = repeated.filter(({ id }) => !protectedIds.has(id)).slice(0, 500);
  const allowed = new Set(candidates.map(({ id }) => id));
  const preview = [...matches.values()].flatMap(([keeper, ...duplicates]) => duplicates
    .filter(({ id }) => allowed.has(id)).map(({ id, originalName, createdAt }) => ({
      id, originalName, createdAt, keepName: keeper!.originalName, keepCreatedAt: keeper!.createdAt,
    })));
  return { candidates, preview, protectedCount: protectedIds.size };
}

async function manage(params: Scope, requester: Requester, removeIds?: string[]) {
  if (removeIds) {
    return deleteStoredFiles(async (tx) => {
      const { candidates } = await duplicateCandidates(tx, params, requester, true);
      const available = new Set(candidates.map(({ id }) => id));
      const requested = new Set(removeIds);
      if (requested.size !== removeIds.length || removeIds.some((id) => !available.has(id))) {
        throw new HttpError(409, "รายการไฟล์ซ้ำเปลี่ยนแล้ว กรุณาตรวจสอบอีกครั้ง");
      }
      return candidates.filter(({ id }) => requested.has(id));
    });
  }
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(870010022)`;
    const { preview, protectedCount } = await duplicateCandidates(tx, params, requester, false);
    return { files: preview, protectedCount };
  });
}

export const submissionDuplicateRoutes = new Elysia({ prefix: "/api" })
  .post(path, async ({ params, request, body }) => {
    checkRequestOrigin(request);
    const actor = await requireActor(request);
    return manage(params, { teacherId: actor.id, studentId: body.studentId, teamId: body.teamId }, body.removeIds);
  }, { params: paramsSchema, body: t.Object({ studentId: t.Optional(uuid), teamId: t.Optional(uuid), ...remove }) })
  .post("/student" + path, async ({ params, request, body }) => {
    checkRequestOrigin(request);
    const actor = await requireStudent(request);
    return manage(params, { accountId: actor.id }, body.removeIds);
  }, { params: paramsSchema, body: t.Object(remove) });
