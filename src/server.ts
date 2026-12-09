import { Elysia, file } from "elysia";
import { existsSync } from "node:fs";
import { resolve, sep } from "node:path";
import { sql } from "./db/client";
import { bootstrapDatabase } from "./db/bootstrap";
import { authRoutes } from "./routes/auth";
import { classroomRegistrationRoutes } from "./routes/classroom-registration";
import { classroomRoutes } from "./routes/classrooms";
import { teacherRoutes } from "./routes/teachers";
import { HttpError } from "./http-error";
import { handleAppError } from "./error-handler";
import { cleanupUnusedLessonImages, ensureUploadRoot, maxUploadBytes } from "./file-storage";
import { assignmentTeamRoutes } from "./routes/assignment-teams";
import { courseworkRoutes } from "./routes/coursework";
import { assignmentToolRoutes } from "./routes/assignment-tools";
import { catchUpCardRoutes } from "./routes/catch-up-cards";
import { journalRoutes } from "./routes/journals";
import { studentPasswordRoutes } from "./routes/student-password";
import { studentAuthRoutes } from "./routes/student-auth";
import { testStudentRoutes } from "./routes/test-students";
import { submissionDuplicateRoutes } from "./routes/submission-duplicates";
import { studentCourseworkRoutes } from "./routes/student-coursework";
import { attendanceScheduleRoutes } from "./routes/attendance-schedule";
import { studentAttendanceRoutes } from "./routes/student-attendance";
import { lessonPageApiRoutes } from "./routes/lesson-pages";
import { quizRoutes, studentQuizRoutes } from "./routes/quizzes";
import { aiImportRoutes } from "./routes/ai-imports";
import { worksheetRoutes, studentWorksheetRoutes } from "./routes/worksheets";
import { appFramePolicy } from "./content-security-policy";
import { galleryRoutes } from "./routes/gallery";
import { liveActivityRoutes } from "./routes/live-activities";
import { gradebookRoutes } from "./routes/gradebook";
import { groupSetRoutes } from "./routes/group-sets";
import { teacherToolRoutes } from "./routes/teacher-tools";
import { classroomSupportRoutes } from "./routes/classroom-support";
import { rosterToolRoutes } from "./routes/roster-tools";

const port = Number(process.env.PORT ?? 3000);
const appUrl = process.env.APP_URL ?? "http://localhost:3000";
if (process.env.NODE_ENV === "production" && !appUrl.startsWith("https://")) {
  throw new Error("Set APP_URL to the HTTPS domain used by the production app.");
}

await bootstrapDatabase();
await ensureUploadRoot();
await cleanupUnusedLessonImages();
const webRoot = resolve(import.meta.dir, "../web/dist");
const indexFile = resolve(webRoot, "index.html");

const app = new Elysia({ serve: { maxRequestBodySize: maxUploadBytes() + 1024 * 1024 } })
  .onError(handleAppError)
  .get("/health/live", () => ({ ok: true }))
  .get("/health/ready", async () => {
    await sql.unsafe("SELECT 1");
    return { ok: true };
  })
  .use(authRoutes)
  .use(studentAuthRoutes)
  .use(studentPasswordRoutes)
  .use(testStudentRoutes)
  .use(classroomRoutes)
  .use(classroomRegistrationRoutes)
  .use(attendanceScheduleRoutes)
  .use(courseworkRoutes)
  .use(assignmentTeamRoutes)
  .use(assignmentToolRoutes)
  .use(catchUpCardRoutes)
  .use(journalRoutes)
  .use(studentCourseworkRoutes)
  .use(submissionDuplicateRoutes)
  .use(studentAttendanceRoutes)
  .use(quizRoutes)
  .use(aiImportRoutes)
  .use(studentQuizRoutes)
  .use(worksheetRoutes)
  .use(studentWorksheetRoutes)
  .use(galleryRoutes)
  .use(liveActivityRoutes)
  .use(gradebookRoutes)
  .use(groupSetRoutes)
  .use(teacherToolRoutes)
  .use(classroomSupportRoutes)
  .use(rosterToolRoutes)
  .use(lessonPageApiRoutes)
  .use(teacherRoutes)
  .get("/student/password-setup", ({ set }) => {
    set.headers["cache-control"] = "no-store";
    set.headers["referrer-policy"] = "no-referrer";
    set.headers["content-security-policy"] = appFramePolicy;
    return file(indexFile);
  })
  .get("/student/*", () => new Response(null, { status: 302, headers: { Location: "/?role=student" } }))
  .get("/tester", ({ set }) => {
    set.headers["cache-control"] = "no-store";
    set.headers["referrer-policy"] = "no-referrer";
    set.headers["content-security-policy"] = appFramePolicy;
    return file(indexFile);
  })
  .get("/", ({ set }) => { set.headers["content-security-policy"] = appFramePolicy; return file(indexFile); })
  .get("/assets/*", ({ request }) => {
    let pathname: string;
    try { pathname = decodeURIComponent(new URL(request.url).pathname); }
    catch { return new Response("Not found", { status: 404 }); }
    const assetPath = resolve(webRoot, "." + pathname);
    if (!assetPath.startsWith(webRoot + sep) || !existsSync(assetPath)) return new Response("Not found", { status: 404 });
    return file(assetPath);
  })
  .get("/*", ({ set }) => { set.headers["content-security-policy"] = appFramePolicy; return file(indexFile); })
  .listen({ port, hostname: "0.0.0.0" });

console.log("Classroom server listening on " + app.server?.hostname + ":" + app.server?.port);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    app.stop();
    await sql.end({ timeout: 5 });
    process.exit(0);
  });
}
