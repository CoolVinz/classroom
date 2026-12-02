import { expect, spyOn, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Elysia } from "elysia";
import { OAuth2Client } from "google-auth-library";

const database = process.env.CLASSROOM_TEST_DATABASE_URL;
test.skipIf(!database)("password enrollment and recovery use classroom-scoped accounts", async () => {
  process.env.DATABASE_URL = database!;
  process.env.DATABASE_SSL = "disable";
  process.env.APP_URL = "http://localhost:3000";
  process.env.GOOGLE_CLIENT_ID = "classroom-password-test";
  process.env.GOOGLE_WORKSPACE_DOMAIN = "banjan.ac.th";
  const { sql } = await import("./db/client");
  const { createSession, createStudentSession, hashToken } = await import("./auth/session");
  const { classroomRoutes } = await import("./routes/classrooms");
  const { classroomRegistrationRoutes } = await import("./routes/classroom-registration");
  const { studentPasswordRoutes } = await import("./routes/student-password");
  const { studentAuthRoutes } = await import("./routes/student-auth");
  const { studentCourseworkRoutes } = await import("./routes/student-coursework");
  const { authRoutes } = await import("./routes/auth");
  const { handleAppError } = await import("./error-handler");
  const app = new Elysia().onError(handleAppError).use(authRoutes).use(classroomRoutes).use(classroomRegistrationRoutes)
    .use(studentPasswordRoutes).use(studentAuthRoutes).use(studentCourseworkRoutes);
  const teacher = randomUUID(), outsider = randomUUID(), googleRoom = randomUUID(), googleAccount = randomUUID();
  const rosterId = randomUUID(), assignmentId = randomUUID(), privateAssignment = randomUUID();
  const code = "00" + BigInt("0x" + rosterId.slice(0, 8)).toString();
  const email = code + "@banjan.ac.th";
  const rooms = [googleRoom];
  const password = "synthetic-first-password", duplicatePassword = "synthetic-other-password", newPassword = "synthetic-reset-password";
  const verification = spyOn(OAuth2Client.prototype, "verifyIdToken").mockImplementation(async () => ({
    getPayload: () => ({
      sub: googleAccount, email, hd: "banjan.ac.th", email_verified: true, iss: "https://accounts.google.com",
      aud: process.env.GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600,
    }),
  }) as never);

  const request = (path: string, method = "GET", body?: unknown, cookie = "", origin = "http://localhost:3000") =>
    app.handle(new Request("http://localhost/api" + path, {
      method, headers: { cookie, origin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
    }));
  const checkCookie = (response: Response) => response.headers.get("set-cookie")?.split(";")[0] ?? "";
  try {
    await sql`INSERT INTO classroom.teachers (id,username,display_name,password_hash) VALUES
      (${teacher},${teacher},'Teacher','unused'),(${outsider},${outsider},'Other teacher','unused')`;
    const ownerCookie = "classroom_session=" + await createSession(teacher);
    const outsiderCookie = "classroom_session=" + await createSession(outsider);
    const create = async (name: string, studentAuthMode?: string) => {
      const response = await request("/classrooms", "POST", { name, studentAuthMode }, ownerCookie);
      expect(response.status).toBe(200);
      const { id } = await response.json();
      rooms.push(id);
      return id as string;
    };
    const room = await create("Password classroom", "password");
    const second = await create("Second password classroom", "password");
    const toConvert = await create("Unlinked regular classroom");
    await sql`INSERT INTO classroom.classrooms (id,owner_id,name) VALUES (${googleRoom},${teacher},'Google room')`;
    await sql`INSERT INTO classroom.student_accounts (id,email,google_subject)
      VALUES (${googleAccount},${email},${googleAccount})`;
    await sql`INSERT INTO classroom.students (classroom_id,display_name,student_code,email,account_id)
      VALUES (${googleRoom},'Google student',${code},${email},${googleAccount})`;
    await sql`INSERT INTO classroom.students (id,classroom_id,display_name,student_number,student_code,email)
      VALUES (${rosterId},${room},'Existing roster name',4,${code},${email})`;
    await sql`INSERT INTO classroom.assignments (id,classroom_id,title) VALUES
      (${assignmentId},${room},'Own classroom task'),(${privateAssignment},${second},'Other classroom task')`;
    await sql`INSERT INTO classroom.attendance (classroom_id,student_id,attendance_date,status)
      VALUES (${room},${rosterId},'2025-01-03','present')`;

    const roomPath = "/classrooms/" + room;
    const queuePath = roomPath + "/registration";
    const publicPath = "/public" + queuePath;
    const login = (pass: string, id = room) => request(`/auth/student/classrooms/${id}/password`, "POST", { studentCode: code, password: pass });
    const submit = (pass?: string, path = publicPath) => request(path, "POST", { studentCode: code, displayName: "Submitted name", password: pass });
    const me = async (cookie: string) => (await request("/auth/me", "GET", undefined, cookie)).json();
    const refresh = async (cookie: string) => (await request("/student/classrooms/refresh", "POST", undefined, cookie)).json();
    const issue = (cookie: string) => request(roomPath + "/students/" + rosterId + "/password-reset-link", "POST", undefined, cookie);
    const reset = (token: string) => request("/auth/student/classroom-password-reset", "POST", { token, password: newPassword });
    const googleCookie = "classroom_session=" + await createStudentSession(googleAccount);

    expect(await (await request(publicPath)).json()).toMatchObject({ mode: "paused", authMode: "password" });
    expect((await submit(password)).status).toBe(409);
    expect((await request(`/classrooms/${googleRoom}/registration/enable-password`, "POST", undefined, ownerCookie)).status).toBe(409);
    expect((await request(`/classrooms/${toConvert}/registration/enable-password`, "POST", undefined, outsiderCookie)).status).toBe(404);
    expect((await request(`/classrooms/${toConvert}/registration/enable-password`, "POST", undefined, ownerCookie)).status).toBe(200);
    expect(await (await request(`/public/classrooms/${toConvert}/registration`)).json()).toMatchObject({ mode: "paused", authMode: "password" });
    expect((await request(queuePath, "PUT", { open: true }, ownerCookie)).status).toBe(200);
    expect((await submit()).status).toBe(422);
    expect((await submit("short")).status).toBe(422);
    expect((await submit(password)).status).toBe(200);
    expect((await submit(duplicatePassword)).status).toBe(200);
    expect((await login(password)).status).toBe(401);
    expect(await refresh(googleCookie)).toMatchObject([{ classroomId: googleRoom }]);
    const googleResponse = await app.handle(new Request("http://localhost/api/auth/student/google", {
      method: "POST", headers: { cookie: "g_csrf_token=synthetic", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ credential: "test", g_csrf_token: "synthetic", state: roomPath + "/join" }),
    }));
    expect(await refresh(checkCookie(googleResponse))).toMatchObject([{ classroomId: googleRoom }]);
    const { requests } = await (await request(queuePath, "GET", undefined, ownerCookie)).json();
    expect(requests).toHaveLength(1);
    expect(requests[0]).not.toHaveProperty("passwordHash");
    const approvePath = queuePath + "/" + requests[0].id;
    const approve = { approve: true, rosterMatch: { id: rosterId, email } };
    expect((await request(approvePath, "POST", approve, ownerCookie)).status).toBe(409);
    expect((await request(approvePath, "POST", { ...approve, identityConfirmed: true }, ownerCookie)).status).toBe(200);
    expect(await sql`SELECT display_name,student_number FROM classroom.students WHERE id=${rosterId}`)
      .toMatchObject([{ display_name: "Existing roster name", student_number: 4 }]);
    expect(await sql`SELECT status FROM classroom.attendance WHERE student_id=${rosterId}`).toMatchObject([{ status: "present" }]);
    expect((await login(duplicatePassword)).status).toBe(401);
    const signedIn = await login(password);
    expect(signedIn.status).toBe(200);
    const cookie = checkCookie(signedIn);
    const { user } = await me(cookie);
    expect(user).toMatchObject({ username: code, displayName: "Existing roster name" });
    expect(await sql`SELECT email, google_subject, password_classroom_id FROM classroom.student_accounts WHERE id=${user.id}`)
      .toMatchObject([{ email: null, google_subject: null, password_classroom_id: room }]);
    expect(await refresh(cookie)).toMatchObject([{ classroomId: room }]);
    expect((await request(`/student/classrooms/${second}/assignments/${privateAssignment}/files`, "GET", undefined, cookie)).status).toBe(404);
    await expect(Promise.resolve(sql`INSERT INTO classroom.students (classroom_id, student_code, display_name, account_id)
      VALUES (${second},${code},'Wrong classroom',${user.id})`)).rejects.toMatchObject({ code: "23514" });
    expect((await login(password, second)).status).toBe(401);
    expect((await login(password, googleRoom)).status).toBe(401);
    const secondQueue = `/classrooms/${second}/registration`;
    expect((await request(secondQueue, "PUT", { open: true }, ownerCookie)).status).toBe(200);
    expect((await submit(duplicatePassword, "/public" + secondQueue)).status).toBe(200);
    const secondRequest = (await (await request(secondQueue, "GET", undefined, ownerCookie)).json()).requests[0];
    expect((await request(secondQueue + "/" + secondRequest.id, "POST", {
      approve: true, identityConfirmed: true, rosterMatch: null,
    }, ownerCookie)).status).toBe(200);
    expect((await login(password, second)).status).toBe(401);
    expect(await refresh(checkCookie(await login(duplicatePassword, second)))).toMatchObject([{ classroomId: second }]);

    expect((await issue(cookie)).status).toBe(401);
    expect((await issue(outsiderCookie)).status).toBe(404);
    const expiredToken = (await (await issue(ownerCookie)).json()).path.split("#")[1];
    await sql`UPDATE classroom.student_password_reset_links SET expires_at=NOW()-INTERVAL '1 second' WHERE token_hash=${hashToken(expiredToken)}`;
    expect((await reset(expiredToken)).status).toBe(404);
    const freshToken = (await (await issue(ownerCookie)).json()).path.split("#")[1];
    const resets = await Promise.all([reset(freshToken), reset(freshToken)]);
    expect(resets.map(({ status }) => status).sort()).toEqual([200, 404]);
    expect(await me(cookie)).toEqual({ user: null });
    expect((await login(password)).status).toBe(401);
    const afterReset = checkCookie(await login(newPassword));
    expect(await me(afterReset)).toMatchObject({ user: { username: code } });
    expect((await request(roomPath + "/students/" + rosterId, "PATCH", { archived: true }, ownerCookie)).status).toBe(200);
    expect((await login(newPassword)).status).toBe(401);
    expect(await me(afterReset)).toEqual({ user: null });
    expect((await issue(ownerCookie)).status).toBe(404);

    const tryUnknown = () => request(`/auth/student/classrooms/${second}/password`, "POST", {
      studentCode: "99997", password: "wrong-student-password",
    });
    for (let i = 0; i < 5; i++) expect((await tryUnknown()).status).toBe(401);
    expect((await tryUnknown()).status).toBe(429);
  } finally {
    verification.mockRestore();
    await sql`DELETE FROM classroom.attendance WHERE classroom_id=ANY(${rooms}::uuid[])`;
    await sql`DELETE FROM classroom.students WHERE classroom_id=ANY(${rooms}::uuid[])`;
    await sql`DELETE FROM classroom.assignments WHERE classroom_id=ANY(${rooms}::uuid[])`;
    await sql`DELETE FROM classroom.student_accounts WHERE id=${googleAccount} OR password_classroom_id=ANY(${rooms}::uuid[])`;
    await sql`DELETE FROM classroom.classrooms WHERE id=ANY(${rooms}::uuid[])`;
    await sql`DELETE FROM classroom.teachers WHERE id IN (${teacher},${outsider})`;
    await sql.end();
  }
}, 30_000);
