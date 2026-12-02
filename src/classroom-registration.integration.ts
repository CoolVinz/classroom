import { expect, spyOn, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Elysia } from "elysia";
import { OAuth2Client } from "google-auth-library";

const database = process.env.CLASSROOM_TEST_DATABASE_URL;
test.skipIf(!database)("allows anonymous classroom applications and gates both Google linking paths on teacher approval", async () => {
  process.env.DATABASE_URL = database!;
  process.env.DATABASE_SSL = "disable";
  process.env.APP_URL = "http://localhost:3000";
  process.env.GOOGLE_CLIENT_ID = "classroom-registration-test";
  process.env.GOOGLE_WORKSPACE_DOMAIN = "banjan.ac.th";
  const { sql } = await import("./db/client");
  const { createSession, createStudentSession } = await import("./auth/session");
  const { classroomRoutes } = await import("./routes/classrooms");
  const { classroomRegistrationRoutes } = await import("./routes/classroom-registration");
  const { studentAuthRoutes } = await import("./routes/student-auth");
  const { studentCourseworkRoutes } = await import("./routes/student-coursework");
  const { handleAppError } = await import("./error-handler");
  const app = new Elysia().onError(handleAppError).use(classroomRoutes).use(classroomRegistrationRoutes).use(studentAuthRoutes).use(studentCourseworkRoutes);
  const [teacher, otherTeacher, room, legacyRoom, otherRoom, testRoom, newAssignment, importedStudent, existingAccount, memberAccount] = Array.from({ length: 10 }, () => randomUUID());
  const code = "00" + BigInt("0x" + room.slice(0, 8)).toString();
  const importedEmail = `roster-${room.slice(0, 8)}@banjan.ac.th`;
  const newEmail = `${code}@banjan.ac.th`;
  const existingEmail = `existing-${room.slice(0, 8)}@banjan.ac.th`;
  const roomPath = "/classrooms/" + room;
  const queuePath = roomPath + "/registration";
  const publicPath = "/public" + queuePath;
  const rooms = [room, legacyRoom, otherRoom, testRoom];
  const identities = new Map<string, { email: string; sub: string }>();
  const mockVerify = spyOn(OAuth2Client.prototype, "verifyIdToken").mockImplementation(async ({ idToken }) => {
    const identity = identities.get(idToken);
    if (!identity) throw new Error("Unexpected identity");
    return { getPayload: () => ({
      ...identity, hd: "banjan.ac.th", email_verified: true, iss: "https://accounts.google.com",
      aud: process.env.GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600,
    }) } as never;
  });

  const request = (path: string, method = "GET", body?: unknown, cookie = "", origin = "http://localhost:3000") =>
    app.handle(new Request("http://localhost/api" + path, {
      method, headers: { cookie, origin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
    }));
  function google(email: string, subject: string) {
    const token = randomUUID();
    identities.set(token, { email, sub: subject });
    return app.handle(new Request("http://localhost/api/auth/student/google", {
      method: "POST", headers: { cookie: "g_csrf_token=registration", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ credential: token, g_csrf_token: "registration", state: roomPath + "/join" }),
    }));
  }

  try {
    await sql`INSERT INTO classroom.teachers (id,username,display_name,password_hash) VALUES
      (${teacher},${teacher},'Teacher','unused'),(${otherTeacher},${otherTeacher},'Other teacher','unused')`;
    await sql`INSERT INTO classroom.classrooms (id,owner_id,name,is_test,registration_mode) VALUES
      (${room},${teacher},'Registration room',false,'roster'),(${legacyRoom},${teacher},'Existing room',false,'roster'),
      (${otherRoom},${teacher},'Other approval room',false,'open'),(${testRoom},${teacher},'Test room',true,'roster')`;
    await sql`INSERT INTO classroom.student_accounts (id,email,google_subject) VALUES
      (${existingAccount},${importedEmail},${existingAccount}),(${memberAccount},${existingEmail},${memberAccount})`;
    await sql`INSERT INTO classroom.students (id,classroom_id,display_name,student_number,student_code,email,account_id) VALUES
      (${importedStudent},${room},'Roster name',7,'00123',${importedEmail},NULL),
      (gen_random_uuid(),${legacyRoom},'Roster name',1,'00123',${importedEmail},${existingAccount}),
      (gen_random_uuid(),${room},'Existing member',2,'00124',${existingEmail},${memberAccount}),
      (gen_random_uuid(),${otherRoom},'Other room row',NULL,${code},${newEmail},NULL)`;
    await sql`INSERT INTO classroom.assignments (id,classroom_id,title) VALUES (${newAssignment},${room},'Assignment')`;
    await sql`INSERT INTO classroom.attendance (classroom_id,student_id,attendance_date,status) VALUES
      (${room},${importedStudent},'2025-01-03','present')`;

    const ownerCookie = "classroom_session=" + await createSession(teacher);
    const otherTeacherCookie = "classroom_session=" + await createSession(otherTeacher);
    const existingCookie = "classroom_session=" + await createStudentSession(existingAccount);
    const memberCookie = "classroom_session=" + await createStudentSession(memberAccount);
    const loadQueue = async () => (await request(queuePath, "GET", undefined, ownerCookie)).json();
    const apply = (studentCode: string, displayName = "นักเรียน ตัวอย่าง") => request(publicPath, "POST", { studentCode, displayName });
    const decide = (id: string, body: object, cookie = ownerCookie) => request(queuePath + "/" + id, "POST", body, cookie);
    const refresh = (cookie: string) => request("/student/classrooms/refresh", "POST", undefined, cookie);
    const assignmentFiles = `/student/classrooms/${room}/assignments/${newAssignment}/files`;

    expect(await (await request(publicPath)).json()).toEqual({ mode: "roster" });
    expect((await apply(code)).status).toBe(409);
    expect((await request(queuePath, "GET", undefined, otherTeacherCookie)).status).toBe(404);
    expect((await request(queuePath, "PUT", { open: true }, existingCookie)).status).toBe(401);
    expect((await request(`/classrooms/${testRoom}/registration`, "PUT", { open: true }, ownerCookie)).status).toBe(404);
    expect(await (await request(queuePath, "PUT", { open: true }, ownerCookie)).json()).toEqual({ mode: "open" });
    expect(await (await request(publicPath)).json()).toEqual({ mode: "open", name: "Registration room" });
    expect((await apply("1e6")).status).toBe(422);
    expect((await request(publicPath, "POST", { studentCode: code, displayName: "Name" }, "", "https://not-classroom.invalid")).status).toBe(403);
    const submissions = await Promise.all([apply(code), apply(code), apply("00123", "Name from form")]);
    expect(submissions.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(await Promise.all(submissions.map((response) => response.json()))).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    let { requests } = await loadQueue();
    expect(requests).toHaveLength(2);
    const imported = requests.find((row: { studentCode: string }) => row.studentCode === "00123");
    const newRequest = requests.find((row: { studentCode: string }) => row.studentCode === code);
    expect(imported.rosterMatch).toMatchObject({ id: importedStudent, displayName: "Roster name", studentNumber: 7, email: importedEmail });
    expect((await decide(imported.id, { approve: true, rosterMatch: null }, otherTeacherCookie)).status).toBe(404);
    expect((await decide(imported.id, { approve: true, rosterMatch: null })).status).toBe(409);
    expect((await request(assignmentFiles, "GET", undefined, existingCookie)).status).toBe(404);
    expect((await request(assignmentFiles, "GET", undefined, memberCookie)).status).toBe(200);
    expect(await (await refresh(existingCookie)).json()).toMatchObject([{ classroomId: legacyRoom }]);

    const pendingLogin = await google(importedEmail, existingAccount);
    const pendingCookie = pendingLogin.headers.get("set-cookie")!.split(";")[0];
    expect((await request(assignmentFiles, "GET", undefined, pendingCookie)).status).toBe(404);
    const applicantLogin = await google(newEmail, code);
    expect(applicantLogin.headers.get("set-cookie")).toBeNull();
    expect(new URL(applicantLogin.headers.get("location")!).searchParams.get("error")).toBe("roster");

    expect((await decide(newRequest.id, { approve: false })).status).toBe(200);
    expect((await apply(code)).status).toBe(200);
    ({ requests } = await loadQueue());
    const corrected = requests.find((row: { studentCode: string }) => row.studentCode === code);
    expect(corrected.id).not.toBe(newRequest.id);
    expect(await (await request(queuePath, "PUT", { open: false }, ownerCookie)).json()).toEqual({ mode: "paused" });
    expect((await apply("90001")).status).toBe(409);
    expect((await decide(imported.id, { approve: true, rosterMatch: { id: importedStudent, email: importedEmail } })).status).toBe(200);
    expect((await decide(corrected.id, { approve: true, rosterMatch: null })).status).toBe(200);
    expect(await sql`SELECT display_name, student_number, registration_approved_email FROM classroom.students WHERE id=${importedStudent}`)
      .toMatchObject([{ display_name: "Roster name", student_number: 7, registration_approved_email: importedEmail }]);
    expect(await sql`SELECT status FROM classroom.attendance WHERE student_id=${importedStudent}`).toMatchObject([{ status: "present" }]);
    expect(await (await refresh(existingCookie)).json()).toContainEqual(expect.objectContaining({ classroomId: room }));
    expect((await request(assignmentFiles, "GET", undefined, existingCookie)).status).toBe(200);

    const approvedLogin = await google(newEmail, code);
    const newCookie = approvedLogin.headers.get("set-cookie")!.split(";")[0];
    expect(new URL(approvedLogin.headers.get("location")!).pathname).toBe(roomPath + "/join");
    expect(await (await refresh(newCookie)).json()).toMatchObject([{ classroomId: room }]);
    expect(await sql`SELECT account_id FROM classroom.students WHERE classroom_id=${otherRoom} AND student_code=${code}`)
      .toMatchObject([{ account_id: null }]);
    expect(await sql`SELECT student_code FROM classroom.students WHERE classroom_id=${room} AND email=${newEmail}`)
      .toMatchObject([{ student_code: code }]);
    expect((await loadQueue()).requests).toEqual([]);

    await request(queuePath, "PUT", { open: true }, ownerCookie);
    await sql`INSERT INTO classroom.students (classroom_id,display_name,student_code,email)
      VALUES (${room},'Conflicting row','119990','119991@banjan.ac.th')`;
    expect((await apply("119991")).status).toBe(200);
    const [conflict] = (await loadQueue()).requests;
    expect((await decide(conflict.id, { approve: true, rosterMatch: null })).status).toBe(409);
    expect((await loadQueue()).requests).toHaveLength(1);

    const [archived] = await sql<{ id: string }[]>`INSERT INTO classroom.students (classroom_id,display_name,student_code,archived_at)
      VALUES (${room},'Archived student','119980',NOW()) RETURNING id`;
    expect((await apply("119980")).status).toBe(200);
    const archivedRequest = (await loadQueue()).requests.find((row: { studentCode: string }) => row.studentCode === "119980");
    const archivedDecision = { approve: true, rosterMatch: { id: archived.id, email: null } };
    expect((await decide(archivedRequest.id, archivedDecision)).status).toBe(409);
    expect((await request(roomPath + "/students/" + archived.id, "PATCH", { archived: false }, ownerCookie)).status).toBe(200);
    expect((await decide(archivedRequest.id, archivedDecision)).status).toBe(200);
    expect(await sql`SELECT registration_approved_email FROM classroom.students WHERE id=${archived.id}`)
      .toMatchObject([{ registration_approved_email: "119980@banjan.ac.th" }]);

    await sql`UPDATE classroom.classrooms SET registration_window_count=120, registration_window_started_at=NOW() WHERE id=${room}`;
    expect((await apply("119992")).status).toBe(429);
    expect((await apply("119991")).status).toBe(429);
    await sql`UPDATE classroom.classrooms SET registration_window_started_at=NOW()-INTERVAL '2 minutes' WHERE id=${room}`;
    await sql`INSERT INTO classroom.registration_requests (classroom_id,student_code,display_name)
      SELECT ${room}, number::text, 'Synthetic applicant' FROM generate_series(1,199) number`;
    expect((await apply("119992")).status).toBe(429);
  } finally {
    mockVerify.mockRestore();
    await sql`DELETE FROM classroom.attendance WHERE classroom_id=ANY(${rooms}::uuid[])`;
    await sql`DELETE FROM classroom.students WHERE classroom_id=ANY(${rooms}::uuid[])`;
    await sql`DELETE FROM classroom.assignments WHERE classroom_id=ANY(${rooms}::uuid[])`;
    await sql`DELETE FROM classroom.classrooms WHERE id=ANY(${rooms}::uuid[])`;
    await sql`DELETE FROM classroom.student_accounts WHERE id IN (${existingAccount},${memberAccount}) OR email=${newEmail}`;
    await sql`DELETE FROM classroom.teachers WHERE id IN (${teacher},${otherTeacher})`;
    await sql.end();
  }
});
