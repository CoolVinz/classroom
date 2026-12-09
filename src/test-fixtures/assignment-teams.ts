import { expect } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Elysia } from "elysia";

export async function checkAssignmentTeams(database: string) {
  process.env.DATABASE_URL = database;
  process.env.DATABASE_SSL = process.env.CLASSROOM_TEST_DATABASE_SSL ?? "disable";
  process.env.APP_URL = "http://localhost:3000";
  const storage = await mkdtemp(join(tmpdir(), "assignment-teams-"));
  const priorUploadDir = process.env.UPLOAD_DIR;
  process.env.UPLOAD_DIR = storage;
  const { sql } = await import("../db/client");
  const { createSession, createStudentSession } = await import("../auth/session");
  const { handleAppError } = await import("../error-handler");
  const { classroomRoutes } = await import("../routes/classrooms");
  const { courseworkRoutes } = await import("../routes/coursework");
  const { studentCourseworkRoutes } = await import("../routes/student-coursework");
  const { assignmentTeamRoutes } = await import("../routes/assignment-teams");
  const { submissionDuplicateRoutes } = await import("../routes/submission-duplicates");
  const { assignmentToolRoutes } = await import("../routes/assignment-tools");
  const { gradebookRoutes } = await import("../routes/gradebook");
  const app = new Elysia().onError(handleAppError).use(classroomRoutes).use(courseworkRoutes)
    .use(studentCourseworkRoutes).use(assignmentTeamRoutes).use(gradebookRoutes).use(submissionDuplicateRoutes).use(assignmentToolRoutes);
  const owner = randomUUID(), outsider = randomUUID(), room = randomUUID();
  const set = randomUUID(), blue = randomUUID(), red = randomUUID();
  const [repId, peerId, otherId] = [randomUUID(), randomUUID(), randomUUID()];
  const [repAccount, peerAccount, otherAccount] = [randomUUID(), randomUUID(), randomUUID()];
  try {
    await sql`INSERT INTO classroom.teachers(id, username, display_name, password_hash)
      VALUES (${owner}, ${owner}, 'Teacher', 'unused'), (${outsider}, ${outsider}, 'Other teacher', 'unused')`;
    await sql`INSERT INTO classroom.classrooms(id, owner_id, name, student_auth_mode)
      VALUES (${room}, ${owner}, 'Team assignments QA', 'password')`;
    await sql`INSERT INTO classroom.student_accounts(id, password_classroom_id, password_hash)
      VALUES (${repAccount}, ${room}, 'unused'), (${peerAccount}, ${room}, 'unused'), (${otherAccount}, ${room}, 'unused')`;
    await sql`INSERT INTO classroom.students(id, classroom_id, account_id, display_name, student_code)
      VALUES (${repId}, ${room}, ${repAccount}, 'Representative', '001'),
        (${peerId}, ${room}, ${peerAccount}, 'Peer', '002'), (${otherId}, ${room}, ${otherAccount}, 'Different team', '003')`;
    await sql`INSERT INTO classroom.group_sets(id, classroom_id, title, status, student_limit) VALUES (${set}, ${room}, 'Lab teams', 'locked', 5)`;
    await sql`INSERT INTO classroom.student_groups(id, classroom_id, group_set_id, name)
      VALUES (${blue}, ${room}, ${set}, 'Blue'), (${red}, ${room}, ${set}, 'Red')`;
    await sql`INSERT INTO classroom.group_memberships(group_set_id, classroom_id, group_id, student_id)
      VALUES (${set}, ${room}, ${blue}, ${repId}), (${set}, ${room}, ${blue}, ${peerId}), (${set}, ${room}, ${red}, ${otherId})`;
    await sql`INSERT INTO classroom.lessons(classroom_id, lesson_date, starts_at, ends_at, grace_minutes)
      VALUES (${room}, (NOW() AT TIME ZONE 'Asia/Bangkok')::date, NOW() - INTERVAL '2 minutes', NOW() + INTERVAL '30 minutes', 10)`;
    await sql`INSERT INTO classroom.gallery_worlds(classroom_id) VALUES (${room})`;
    const teacher = await createSession(owner), wrongTeacher = await createSession(outsider);
    const rep = await createStudentSession(repAccount), peer = await createStudentSession(peerAccount), other = await createStudentSession(otherAccount);
    const school = `/classrooms/${room}`;
    const request = (url: string, session: string, method = "GET", body?: object, origin = "http://localhost:3000") =>
      app.handle(new Request("http://localhost/api" + url, {
        method, headers: { cookie: "classroom_session=" + session, origin,
          ...(body && !(body instanceof FormData) ? { "content-type": "application/json" } : {}) },
        body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
      }));
    async function ok(url: string, session: string, method = "GET", body?: object) {
      const response = await request(url, session, method, body);
      const content = await response.json();
      expect({ status: response.status, error: content.error }).toEqual({ status: 200, error: undefined });
      return content;
    }
    const created = await ok(school + "/assignments", teacher, "POST", {
      title: "One team file", groupSetId: set, teamSubmission: true, maxScore: 10, dueOn: "2001-01-01",
      rubric: [{ name: "Content", maxPoints: 6 }, { name: "Presentation", maxPoints: 4 }],
    });
    const assignment = school + "/assignments/" + created.id;
    const teams = assignment + "/teams";
    const files = "/student" + assignment + "/files";
    const upload = (session: string, name = "work.pdf", path = files, content = "content") => {
      const form = new FormData();
      form.set("file", new File(["%PDF-1.7\n" + content], name, { type: "application/pdf" }));
      return request(path, session, "POST", form);
    };
    expect((await upload(rep)).status).toBe(403);
    expect((await request(teams, wrongTeacher)).status).toBe(404);
    expect((await request(teams, peer)).status).toBe(401);
    expect((await request(teams + "/confirm", teacher, "POST", { revision: 0 }, "https://example.invalid")).status).toBe(403);
    const source = (await ok(teams, teacher)).source;
    await ok(teams + "/confirm", teacher, "POST", { revision: source.revision });
    expect((await request(teams + "/confirm", teacher, "POST", { revision: source.revision })).status).toBe(409);
    const blueTeam = (await ok(teams, teacher)).teams.find((row: { name: string }) => row.name === "Blue");
    const detail = teams + "/" + blueTeam.id;
    const pick = (studentId: string, revision: number) => request(detail + "/representative", teacher, "PUT", { studentId, revision });
    expect((await pick(otherId, 0)).status).toBe(422);
    expect((await pick(repId, 0)).status).toBe(200);
    expect((await request(assignment, teacher, "PATCH", { teamSubmission: false })).status).toBe(409);
    await sql`UPDATE classroom.group_memberships SET group_id = ${red} WHERE student_id = ${peerId}`;
    expect((await upload(peer)).status).toBe(403);
    expect((await upload(other)).status).toBe(403);
    const sent = await upload(rep);
    expect(sent.status).toBe(200);
    const firstReceipt = await sent.json();
    const first = firstReceipt.id;
    expect(firstReceipt.alreadySubmitted).toBe(false);
    const retry = await upload(rep, "different-name.pdf");
    expect(await retry.json()).toMatchObject({ id: first, alreadySubmitted: true, originalName: "work.pdf" });
    const read = (id: string, session: string) => request("/student/files/" + id + "/content", session);
    expect(await (await read(first, peer)).text()).toBe("%PDF-1.7\ncontent");
    expect((await read(first, other)).status).toBe(404);
    expect(await ok(files, peer)).toMatchObject([{ id: first, teamFile: true, late: true, studentSubmission: false }]);
    expect(await ok(files, other)).toEqual([]);
    const getAssignment = async (session: string) => (await ok("/student/assignments", session)).find((item: { assignmentId: string }) => item.assignmentId === created.id);
    expect(await getAssignment(peer)).toMatchObject({ groupName: "Blue", representativeName: "Representative",
      canSubmitForTeam: false, submissionCount: 1, firstSubmissionLate: true, publishedScore: null });
    const missing = await ok(school + "/missing-work", teacher);
    expect(missing.students.map(({ studentId }: { studentId: string }) => studentId)).toEqual([otherId]);
    expect(await sql`SELECT id FROM classroom.gallery_display_models WHERE id = ${first}`).toHaveLength(0);
    const entry = await sql<{ required_assignment_id: string | null }[]>`
      SELECT required_assignment_id FROM classroom.gallery_student_entry WHERE classroom_id = ${room}`;
    expect(entry.map((row) => row.required_assignment_id)).toEqual([null, null, null]);
    const attendance = await sql<{ student_id: string }[]>`
      SELECT student_id FROM classroom.attendance_presence WHERE classroom_id = ${room}`;
    expect(attendance.map((row) => row.student_id)).toEqual([repId]);

    const grade = (revision: number, score: number, criterionScores: number[], reviewedFileIds: string[],
      overrides: { studentId: string; score: number; criterionScores: number[] }[]) =>
      request(detail + "/assessment", teacher, "PUT", { revision, score, criterionScores, reviewedFileIds, overrides, feedback: "Nice work" });
    const adjusted = [{ studentId: peerId, score: 9, criterionScores: [6, 3] }];
    expect((await grade(1, 11, [6, 5], [first], adjusted)).status).toBe(422);
    const saves = await Promise.all([grade(1, 8, [5, 3], [first], adjusted), grade(1, 8, [5, 3], [first], adjusted)]);
    expect(saves.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(await getAssignment(peer)).toMatchObject({ publishedScore: null, publishedFeedback: null });
    const publish = (revision: number) => request(detail + "/assessment/publish", teacher, "POST", { revision });
    expect((await request(assignment, teacher, "PATCH", { graded: false })).status).toBe(409);
    expect((await publish(2)).status).toBe(200);
    expect(Number((await getAssignment(rep)).publishedScore)).toBe(8);
    expect(Number((await getAssignment(peer)).publishedScore)).toBe(9);
    const gradebook = await ok(school + "/gradebook", teacher);
    expect(gradebook.scores).toEqual(expect.arrayContaining([
      expect.objectContaining({ studentId: repId, itemId: created.id, score: 8 }),
      expect.objectContaining({ studentId: peerId, itemId: created.id, score: 9 }),
    ]));
    expect((await pick(peerId, 3)).status).toBe(200);
    expect((await upload(rep)).status).toBe(403);
    const next = await upload(peer, "work.pdf", files, "new version");
    expect(next.status).toBe(200);
    const second = (await next.json()).id;
    expect(await getAssignment(peer)).toMatchObject({ newWork: true, submissionCount: 2 });
    expect((await publish(4)).status).toBe(409);
    expect((await grade(4, 7, [4, 3], [first, second], adjusted)).status).toBe(200);
    expect(Number((await getAssignment(rep)).publishedScore)).toBe(8);
    expect((await publish(5)).status).toBe(200);
    expect(Number((await getAssignment(peer)).publishedScore)).toBe(9);
    expect((await grade(6, 7, [4, 3], [first, second], [])).status).toBe(200);
    expect((await publish(7)).status).toBe(200);
    expect(Number((await getAssignment(peer)).publishedScore)).toBe(7);
    expect((await request(school + "/students/" + repId, teacher, "DELETE")).status).toBe(200);
    expect((await read(first, peer)).status).toBe(200);
    expect(Number((await getAssignment(peer)).publishedScore)).toBe(7);
    expect(await sql`SELECT id FROM classroom.student_accounts WHERE id = ${repAccount}`).toHaveLength(0);

    const materialLinks = [{ title: "Materials", url: "https://example.test/material?week=1#intro" }];
    const invalidLink = await request(school + "/assignments", teacher, "POST", {
      title: "Unsafe link", materialLinks: [{ title: "Unsafe", url: "https://user:pass@example.test/" }],
    });
    expect(invalidLink.status).toBe(422);
    const individual = await ok(school + "/assignments", teacher, "POST", {
      title: "Ungraded", groupSetId: set, graded: false, materialLinks,
    });
    const individualAssignment = school + "/assignments/" + individual.id;
    expect((await ok("/student/assignments", other)).find(({ assignmentId }: { assignmentId: string }) =>
      assignmentId === individual.id)).toMatchObject({ graded: false, materialLinks, publishedScore: null });
    expect((await ok(school + "/gradebook", teacher)).items.some(({ id }: { id: string }) => id === individual.id)).toBe(false);
    expect((await request(individualAssignment + "/students/" + otherId + "/assessment", teacher, "PUT",
      { score: 5, revision: 0, feedback: "", reviewedFileIds: [] })).status).toBe(404);
    const copy = await ok(individualAssignment + "/duplicate", teacher, "POST", { title: "Practice copy" });
    expect((await ok(school + "/assignments", teacher)).find(({ id }: { id: string }) => id === copy.id))
      .toMatchObject({ graded: false, materialLinks });
    const ungradedTeam = await ok(school + "/assignments", teacher, "POST", {
      title: "Ungraded team", groupSetId: set, teamSubmission: true, graded: false,
    });
    const ungradedTeamsPath = school + "/assignments/" + ungradedTeam.id + "/teams";
    await ok(ungradedTeamsPath + "/confirm", teacher, "POST", { revision: (await ok(ungradedTeamsPath, teacher)).source.revision });
    const ungradedTeamRow = (await ok(ungradedTeamsPath, teacher)).teams.find(({ name }: { name: string }) => name === "Red");
    await ok(ungradedTeamsPath + "/" + ungradedTeamRow.id + "/representative", teacher, "PUT", { revision: 0, studentId: otherId });
    const ungradedTeamPath = school + "/assignments/" + ungradedTeam.id;
    const practice = await upload(other, "team-practice.pdf", "/student" + ungradedTeamPath + "/files");
    expect(practice.status).toBe(200);
    const practiceId = (await practice.json()).id;
    const extraTeamCopy = randomUUID();
    const bytes = "%PDF-1.7\ncontent";
    await Bun.write(join(storage, extraTeamCopy), bytes);
    await sql`INSERT INTO classroom.files (
      id, classroom_id, assignment_id, assignment_team_id, submitted_by_account_id, kind, original_name, storage_name, media_type, size_bytes)
      VALUES (${extraTeamCopy}, ${room}, ${ungradedTeam.id}, ${ungradedTeamRow.id}, ${otherAccount},
        'submission', 'extra-team.pdf', ${extraTeamCopy}, 'application/pdf', ${Buffer.byteLength(bytes)})`;
    expect((await request("/student" + ungradedTeamPath + "/submission-duplicates", peer, "POST", {})).status).toBe(403);
    expect(await ok("/student" + ungradedTeamPath + "/submission-duplicates", other, "POST", {}))
      .toMatchObject({ files: [{ id: extraTeamCopy }] });
    expect(await ok(ungradedTeamPath + "/submission-duplicates", teacher, "POST", {
      teamId: ungradedTeamRow.id, removeIds: [extraTeamCopy],
    })).toMatchObject({ removed: [extraTeamCopy] });
    expect((await read(practiceId, other)).status).toBe(200);
    expect((await request(ungradedTeamsPath + "/" + ungradedTeamRow.id + "/assessment", teacher, "PUT",
      { score: 5, revision: 1, feedback: "", reviewedFileIds: [], overrides: [] })).status).toBe(409);
    const individualPath = "/student" + school + "/assignments/" + individual.id + "/files";
    const concurrent = await Promise.all([upload(other, "individual.pdf", individualPath), upload(other, "individual.pdf", individualPath)]);
    const receipts = await Promise.all(concurrent.map((response) => response.json()));
    expect(receipts.map((result) => result.alreadySubmitted).sort()).toEqual([false, true]);
    const keep = receipts[0].id;
    expect(receipts[1].id).toBe(keep);
    const legacy = randomUUID(), protectedId = randomUUID();
    for (const id of [legacy, protectedId]) {
      await Bun.write(join(storage, id), "%PDF-1.7\ncontent");
      await sql`INSERT INTO classroom.files(
        id, classroom_id, assignment_id, student_id, submitted_by_account_id, kind, original_name, storage_name, media_type, size_bytes)
        VALUES (${id}, ${room}, ${individual.id}, ${otherId}, ${otherAccount}, 'submission', 'legacy.pdf', ${id}, 'application/pdf', ${Buffer.byteLength("%PDF-1.7\ncontent")})`;
    }
    await sql`INSERT INTO classroom.gallery_hidden_models(classroom_id, file_id, hidden_by) VALUES (${room}, ${protectedId}, ${owner})`;
    const cleanup = individualAssignment + "/submission-duplicates";
    expect((await request(cleanup, wrongTeacher, "POST", { studentId: otherId })).status).toBe(404);
    expect(await ok("/student" + cleanup, peer, "POST", {})).toEqual({ files: [], protectedCount: 0 });
    expect(await ok(cleanup, teacher, "POST", { studentId: otherId })).toMatchObject({ files: [{ id: legacy }], protectedCount: 1 });
    expect((await request("/student" + cleanup, other, "POST", { removeIds: [legacy, keep] })).status).toBe(409);
    expect(await ok("/student" + cleanup, other, "POST", { removeIds: [legacy] })).toMatchObject({ removed: [legacy] });
    expect((await read(legacy, other)).status).toBe(404);
    expect((await read(keep, other)).status).toBe(200);
    expect((await read(protectedId, other)).status).toBe(200);

    async function uploadObj(color: string) {
      const form = new FormData();
      form.set("file", new File(["v 0 0 0\nv 2 0 0\nv 1 1 0\nusemtl color\nf 1 2 3\n"], "shape.obj"));
      form.set("materialFile", new File([`newmtl color\nKd ${color}\n`], "shape.mtl"));
      return ok(individualPath, other, "POST", form);
    }
    const redObj = await uploadObj("1 0 0");
    const blueObj = await uploadObj("0 0 1");
    expect(blueObj.id).not.toBe(redObj.id);
    expect(await uploadObj("1 0 0")).toMatchObject({ id: redObj.id, alreadySubmitted: true });
    expect((await request(school + "/assignments/" + individual.id, teacher, "PATCH", { teamSubmission: true })).status).toBe(409);
  } finally {
    await sql.begin(async (tx) => {
      await tx`DELETE FROM classroom.files WHERE classroom_id = ${room}`;
      await tx`DELETE FROM classroom.assignments WHERE classroom_id = ${room}`;
      await tx`DELETE FROM classroom.attendance_presence WHERE classroom_id = ${room}`;
      await tx`DELETE FROM classroom.attendance WHERE classroom_id = ${room}`;
      await tx`DELETE FROM classroom.lessons WHERE classroom_id = ${room}`;
      await tx`DELETE FROM classroom.students WHERE classroom_id = ${room}`;
      await tx`DELETE FROM classroom.student_accounts WHERE password_classroom_id = ${room}`;
      await tx`DELETE FROM classroom.classrooms WHERE id = ${room}`;
      await tx`DELETE FROM classroom.teachers WHERE id IN (${owner}, ${outsider})`;
    });
    if (priorUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = priorUploadDir;
    await rm(storage, { recursive: true, force: true });
  }
}
