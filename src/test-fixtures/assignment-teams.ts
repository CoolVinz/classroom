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
  const { gradebookRoutes } = await import("../routes/gradebook");
  const app = new Elysia().onError(handleAppError).use(classroomRoutes).use(courseworkRoutes)
    .use(studentCourseworkRoutes).use(assignmentTeamRoutes).use(gradebookRoutes);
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
    const upload = (session: string, name = "work.pdf", path = files) => {
      const form = new FormData();
      form.set("file", new File(["%PDF-1.7\ncontent"], name, { type: "application/pdf" }));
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
    const first = (await sent.json()).id;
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
    const next = await upload(peer, "revision.pdf");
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

    const individual = await ok(school + "/assignments", teacher, "POST", { title: "Individual", groupSetId: set });
    const individualPath = "/student" + school + "/assignments/" + individual.id + "/files";
    expect((await upload(other, "individual.pdf", individualPath)).status).toBe(200);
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
