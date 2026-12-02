import { linkApprovedRosterRows, rosterRoomsForEmail } from "../roster-linking";
import { classroomEntryPath } from "../classroom-entry";
import { studentQuizPath } from "../quiz-links";
import { timingSafeEqual } from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import { Elysia } from "elysia";
import { createStudentSession, sessionCookie } from "../auth/session";
import { sql } from "../db/client";
import { HttpError } from "../http-error";
import { googleWorkspaceDomain, normalizeEmail } from "../security";

const google = new OAuth2Client();
const appUrl = process.env.APP_URL ?? "http://localhost:3000";
const clientId = () => process.env.GOOGLE_CLIENT_ID?.trim() ?? "";
const contentPath = /^\/(?:(?:worksheets|activities\/live)\/[0-9a-f-]{36}|lessons\/[0-9a-f-]{36}(?:\/classrooms\/[0-9a-f-]{36})?)\/?$/i;

function studentDestination(path: string) {
  return contentPath.test(path) || classroomEntryPath.test(path) || studentQuizPath.test(path) ? path : "/";
}

function loginRedirect(reason: "config" | "signin" | "domain" | "roster", returnPath = "/") {
  const url = new URL(studentDestination(returnPath), appUrl);
  url.searchParams.set("role", "student");
  url.searchParams.set("error", reason);
  return new Response(null, { status: 303, headers: { Location: url.href } });
}

function csrfMatches(request: Request, submitted: string) {
  const cookie = request.headers.get("cookie")?.split(";").map((item) => item.trim())
    .find((item) => item.startsWith("g_csrf_token="))?.slice("g_csrf_token=".length);
  if (!cookie || !submitted) return false;
  try {
    const cookieBytes = Buffer.from(decodeURIComponent(cookie));
    const submittedBytes = Buffer.from(submitted);
    return cookieBytes.length === submittedBytes.length && timingSafeEqual(cookieBytes, submittedBytes);
  } catch { return false; }
}

export const studentAuthRoutes = new Elysia({ prefix: "/api/auth/student" })
  .get("/config", () => ({
    enabled: Boolean(clientId()),
    clientId: clientId() || null,
    domain: googleWorkspaceDomain(),
    loginUri: new URL("/api/auth/student/google", appUrl).href,
  }))
  .post("/google", async ({ request }) => {
    const audience = clientId();
    if (!audience) return loginRedirect("config");
    if (Number(request.headers.get("content-length") ?? 0) > 32 * 1024) return loginRedirect("signin");
    const form = await request.formData().catch(() => null);
    const returnPath = String(form?.get("state") ?? "/");
    if (!form || !csrfMatches(request, String(form.get("g_csrf_token") ?? ""))) return loginRedirect("signin", returnPath);

    let payload;
    try {
      const ticket = await google.verifyIdToken({ idToken: String(form.get("credential") ?? ""), audience });
      payload = ticket.getPayload();
    } catch { return loginRedirect("signin", returnPath); }

    const domain = googleWorkspaceDomain();
    const email = normalizeEmail(payload?.email);
    const audiences = Array.isArray(payload?.aud) ? payload.aud : [payload?.aud];
    if (!payload?.sub || !email || payload.email_verified !== true || payload.hd?.toLowerCase() !== domain
      || !audiences.includes(audience)
      || !email.endsWith(`@${domain}`)
      || !["accounts.google.com", "https://accounts.google.com"].includes(payload.iss ?? "")
      || !payload.exp || payload.exp <= Math.floor(Date.now() / 1000)) return loginRedirect("domain", returnPath);

    let signedIn: { id: string; email: string };
    try {
      signedIn = await sql.begin(async (tx) => {
        const lockKeys = [`email:${email}`, `google:${payload!.sub!}`].sort();
        for (const key of lockKeys) await tx`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
        const [bySubject] = await tx<{ id: string; email: string; googleSubject: string | null }[]>`
          SELECT id, email, google_subject AS "googleSubject" FROM classroom.student_accounts
          WHERE google_subject = ${payload!.sub} AND test_classroom_id IS NULL FOR UPDATE
        `;
        const [byEmail] = await tx<{ id: string; email: string; googleSubject: string | null }[]>`
          SELECT id, email, google_subject AS "googleSubject" FROM classroom.student_accounts
          WHERE email = ${email} AND test_classroom_id IS NULL FOR UPDATE
        `;
        if (bySubject && byEmail && bySubject.id !== byEmail.id) throw new HttpError(409, "Google identity conflict");
        let account = bySubject ?? byEmail;
        if (account?.googleSubject && account.googleSubject !== payload!.sub) throw new HttpError(409, "Google identity conflict");
        const rooms = await rosterRoomsForEmail(tx, email);
        const matches = await tx<{ id: string; accountId: string | null }[]>`
          SELECT s.id, s.account_id AS "accountId"
          FROM classroom.students s JOIN classroom.classrooms c ON c.id = s.classroom_id
          WHERE s.email = ${email} AND s.archived_at IS NULL AND c.id = ANY(${rooms}::uuid[])
            AND (c.registration_mode = 'roster' OR s.registration_approved_email = ${email})
          FOR UPDATE OF s
        `;
        if (matches.some((student) => student.accountId && student.accountId !== account?.id)) {
          throw new HttpError(409, "Google identity conflict");
        }
        if (!account && !matches.length) throw new HttpError(403, "No active roster match");
        if (!account) {
          [account] = await tx<{ id: string; email: string; googleSubject: string | null }[]>`
            INSERT INTO classroom.student_accounts (email, google_subject)
            VALUES (${email}, ${payload!.sub})
            RETURNING id, email, google_subject AS "googleSubject"
          `;
        } else {
          await tx`UPDATE classroom.student_accounts SET email = ${email}, google_subject = ${payload!.sub} WHERE id = ${account.id}`;
        }
        await linkApprovedRosterRows(tx, account.id, email, rooms);
        const [membership] = await tx<{ displayName: string }[]>`
          SELECT s.display_name AS "displayName" FROM classroom.students s
          JOIN classroom.classrooms c ON c.id = s.classroom_id
          WHERE s.account_id = ${account.id} AND s.archived_at IS NULL AND c.archived_at IS NULL AND NOT c.is_test
          ORDER BY s.created_at LIMIT 1
        `;
        if (!membership) throw new HttpError(403, "No active roster match");
        return { id: account.id, email };
      });
    } catch (error) {
      if (error instanceof HttpError && (error.status === 403 || error.status === 409)) return loginRedirect("roster", returnPath);
      throw error;
    }
    const token = await createStudentSession(signedIn.id);
    return new Response(null, {
      status: 303,
      headers: { Location: new URL(studentDestination(returnPath), appUrl).href, "Set-Cookie": sessionCookie(token) },
    });
  })
  .post("/login", () => { throw new HttpError(410, "Student password login was retired. Use Google sign-in."); })
  .post("/invite/status", () => { throw new HttpError(410, "Student invitations were retired. Use Google sign-in."); })
  .post("/invite/accept", () => { throw new HttpError(410, "Student invitations were retired. Use Google sign-in."); })
  .post("/password-reset/request", () => { throw new HttpError(410, "Student password recovery was retired. Use Google sign-in."); })
  .post("/password-reset/confirm", () => { throw new HttpError(410, "Student password recovery was retired. Use Google sign-in."); });
