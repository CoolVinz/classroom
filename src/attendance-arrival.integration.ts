import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Elysia } from "elysia";

const database = process.env.CLASSROOM_TEST_DATABASE_URL;

test.skipIf(!database)("records backup and explicit arrivals while preserving existing marks and history", async () => {
  process.env.DATABASE_URL = database!;
  process.env.DATABASE_SSL = "disable";
  process.env.APP_URL = "http://localhost:3000";
  const uploadDir = await mkdtemp(join(tmpdir(), "classroom-attendance-"));
  process.env.UPLOAD_DIR = uploadDir;
  const { sql } = await import("./db/client");
  const { createSession, createStudentSession } = await import("./auth/session");
  const { classroomRoutes } = await import("./routes/classrooms");
  const { studentAttendanceRoutes } = await import("./routes/student-attendance");
  const { studentCourseworkRoutes } = await import("./routes/student-coursework");
  const { handleAppError } = await import("./error-handler");
  const { recordArrival } = await import("./attendance-arrival");
  const app = new Elysia().onError(handleAppError).use(classroomRoutes).use(studentAttendanceRoutes).use(studentCourseworkRoutes);

  const teacher = randomUUID(), room = randomUUID(), assignment = randomUUID();
  const students = Array.from({ length: 5 }, () => ({ id: randomUUID(), account: randomUUID() }));
  const [submitter, checkInStudent, lateStudent, manualStudent, historyStudent] = students;
  try {
    const [{ today, yesterday }] = await sql<{ today: string; yesterday: string }[]>`
      SELECT d::text AS today, (d - 1)::text AS yesterday FROM (SELECT (NOW() AT TIME ZONE 'Asia/Bangkok')::date AS d) day
    `;
    await sql`INSERT INTO classroom.teachers (id,username,display_name,password_hash) VALUES (${teacher},${teacher},'Teacher','unused')`;
    await sql`INSERT INTO classroom.classrooms (id,owner_id,name) VALUES (${room},${teacher},'Attendance QA')`;
    await sql`INSERT INTO classroom.assignments (id,classroom_id,title) VALUES (${assignment},${room},'Assignment')`;
    await sql`INSERT INTO classroom.lessons (classroom_id,lesson_date,starts_at,ends_at,grace_minutes) VALUES
      (${room},${today}::date,NOW()-INTERVAL '5 minutes',NOW()+INTERVAL '10 minutes',10),
      (${room},${yesterday}::date,NOW()-INTERVAL '25 hours',NOW()-INTERVAL '24 hours',10)`;
    for (const student of students) {
      await sql`INSERT INTO classroom.student_accounts (id,email) VALUES (${student.account},${student.account + "@banjan.ac.th"})`;
      await sql`INSERT INTO classroom.students (id,account_id,classroom_id,display_name) VALUES (${student.id},${student.account},${room},'Synthetic Student')`;
    }

    const request = (token: string, path: string, init?: RequestInit) => app.handle(new Request("http://localhost/api" + path, {
      ...init, headers: { cookie: "classroom_session=" + token, origin: "http://localhost:3000", ...init?.headers },
    }));
    const teacherToken = await createSession(teacher);
    const tokens = await Promise.all(students.map((student) => createStudentSession(student.account)));
    async function attendance(date = today) {
      const result = await request(teacherToken, `/classrooms/${room}/attendance?date=${date}`);
      expect(result.status).toBe(200);
      return (await result.json()).students as { studentId: string }[];
    }
    function upload(token: string, content = "%PDF-1.4 synthetic") {
      const body = new FormData();
      body.set("file", new File([content], "work.pdf", { type: "application/pdf" }));
      return request(token, `/student/classrooms/${room}/assignments/${assignment}/files`, { method: "POST", body });
    }

    const failed = await upload(tokens[0], "bad data");
    expect(failed.status).toBe(422);
    expect((await attendance()).find((row) => row.studentId === submitter.id)).toMatchObject({ firstArrivalAt: null });
    expect((await upload(tokens[0])).status).toBe(200);
    const first = (await attendance()).find((row) => row.studentId === submitter.id);
    expect(first).toMatchObject({ arrivalSource: "submission", status: "present", visibleSeconds: 0, lastSeenAt: null });
    expect((await upload(tokens[0])).status).toBe(200);
    expect((await attendance()).find((row) => row.studentId === submitter.id)).toMatchObject(first!);

    const pulse = (token: string, body: object) => request(token, `/student/classrooms/${room}/attendance/presence`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const viewId = randomUUID();
    expect(await (await pulse(tokens[1], { lessonDate: today, viewId, sequence: 1, active: false, checkIn: true })).json())
      .toMatchObject({ accepted: true, arrivalSource: "check-in", visibleSeconds: 0, lastSeenAt: null });
    expect(await (await pulse(tokens[1], { lessonDate: today, viewId, sequence: 2, active: true })).json())
      .toMatchObject({ accepted: true, arrivalSource: "check-in", lastSeenAt: expect.any(String), visibleSeconds: 0 });
    await sql`UPDATE classroom.attendance_presence SET last_heartbeat_at = NOW() - INTERVAL '1 minute'
      WHERE student_id = ${checkInStudent.id} AND attendance_date = ${today}::date`;
    expect(await (await pulse(tokens[1], { lessonDate: today, viewId, sequence: 3, active: true })).json())
      .toMatchObject({ accepted: true, visibleSeconds: 0 });
    const [lesson] = await (await request(tokens[1], "/student/lessons")).json();
    expect(lesson.serverNow).toBeGreaterThan(0);

    await sql`INSERT INTO classroom.attendance (classroom_id,student_id,attendance_date,status)
      VALUES (${room},${manualStudent.id},${today}::date,'excused')`;
    await sql`UPDATE classroom.lessons SET grace_minutes=0 WHERE classroom_id=${room} AND lesson_date=${today}::date`;
    expect((await upload(tokens[3])).status).toBe(200);
    const concurrent = await Promise.all([
      upload(tokens[2]),
      pulse(tokens[2], { lessonDate: today, viewId: randomUUID(), sequence: 1, active: true }),
    ]);
    expect(concurrent.map((response) => response.status)).toEqual([200, 200]);
    const rows = await attendance();
    expect(rows.find((row) => row.studentId === lateStudent.id)).toMatchObject({ status: "late", visibleSeconds: 0 });
    expect(rows.find((row) => row.studentId === manualStudent.id)).toMatchObject({ status: "excused", source: "manual", arrivalSource: "submission" });

    await sql.begin(async (tx) => {
      const [past] = await tx<{ cutoff: string }[]>`
        SELECT (starts_at+INTERVAL '10 minutes')::text AS cutoff FROM classroom.lessons
        WHERE classroom_id=${room} AND lesson_date=${yesterday}::date FOR UPDATE
      `;
      await recordArrival(tx, room, lateStudent.id, yesterday, past.cutoff, "check-in");
    });
    expect((await attendance(yesterday)).find((row) => row.studentId === lateStudent.id)).toMatchObject({ status: "present" });
    const historicalUpload = await upload(tokens[4]);
    expect(historicalUpload.status).toBe(200);
    const fileId = (await historicalUpload.json()).id;
    await sql`DELETE FROM classroom.attendance WHERE student_id=${historyStudent.id}`;
    await sql`DELETE FROM classroom.attendance_presence WHERE student_id=${historyStudent.id}`;
    await sql`UPDATE classroom.files SET created_at = l.starts_at FROM classroom.lessons l
      WHERE l.classroom_id=${room} AND l.lesson_date=${yesterday}::date AND files.id=${fileId}`;
    expect((await attendance(yesterday)).find((row) => row.studentId === historyStudent.id)).toMatchObject({
      inClassSubmissionAt: expect.any(String), status: null, firstArrivalAt: null,
    });
    await sql`UPDATE classroom.lessons SET starts_at=NOW()+INTERVAL '1 minute',ends_at=NOW()+INTERVAL '10 minutes'
      WHERE classroom_id=${room} AND lesson_date=${today}::date`;
    expect((await upload(tokens[4])).status).toBe(200);
    expect((await attendance()).find((row) => row.studentId === historyStudent.id)).toMatchObject({ firstArrivalAt: null, inClassSubmissionAt: null });
    await sql`UPDATE classroom.lessons SET starts_at=NOW()-INTERVAL '10 minutes',ends_at=NOW()-INTERVAL '1 minute'
      WHERE classroom_id=${room} AND lesson_date=${today}::date`;
    expect((await upload(tokens[4])).status).toBe(200);
    expect((await attendance()).find((row) => row.studentId === historyStudent.id)).toMatchObject({ firstArrivalAt: null, inClassSubmissionAt: null });
    expect((await pulse(tokens[4], { lessonDate: today, viewId, sequence: 3, active: false, checkIn: true })).status).toBe(409);
  } finally {
    await sql`DELETE FROM classroom.files WHERE classroom_id=${room}`;
    await sql`DELETE FROM classroom.attendance WHERE classroom_id=${room}`;
    await sql`DELETE FROM classroom.lessons WHERE classroom_id=${room}`;
    await sql`DELETE FROM classroom.students WHERE classroom_id=${room}`;
    await sql`DELETE FROM classroom.assignments WHERE classroom_id=${room}`;
    await sql`DELETE FROM classroom.classrooms WHERE id=${room}`;
    await sql`DELETE FROM classroom.teachers WHERE id=${teacher}`;
    await sql`DELETE FROM classroom.student_accounts WHERE id = ANY(${students.map((student) => student.account)}::uuid[])`;
    await sql.end();
    await rm(uploadDir, { recursive: true, force: true });
  }
});
