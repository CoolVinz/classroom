import { StudioIcon } from "./StudioIcon";
import type * as React from "react";
import { FormEvent, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { ClassroomWork } from "./ClassroomWork";
import { StudentRosterImport } from "./StudentRosterImport";
import { classroomEntryPath, type StudentAuthMode } from "../../src/classroom-entry";
import { studentQuizPath } from "../../src/quiz-links";
import { ClassroomQrButton } from "./ClassroomQrButton";
import { ClassroomRegistration, ClassroomRegistrationQueue } from "./ClassroomRegistration";
import { ClassroomPasswordReset, StudentPasswordResetLink } from "./ClassroomPassword";
import { TestStudentAccess, TestStudentLogin } from "./TestStudentAccess";
import { ClassroomEntryNotice, StudentPortal } from "./StudentPortal";
import { ClassroomGroups } from "./ClassroomGroups";
import { AttendanceTimetable } from "./AttendanceTimetable";
import { LessonLibrary } from "./LessonLibrary";
import { PublicLessonPage } from "./PublicLessonPage";
import { QuizLibrary } from "./QuizLibrary";
import { StudentQuizPage } from "./StudentQuizPage";
import { WorksheetActivity } from "./WorksheetActivity";
import { WorksheetLibrary } from "./WorksheetLibrary";
import { StudentAttendance } from "./StudentAttendance";
import "./learning.css";
import { enterGalleryFullscreen } from "./gallery-fullscreen";
import { ClassGradebook } from "./ClassGradebook";
import { MissingWorkReport } from "./MissingWorkReport";
import { TeacherLiveActivities, liveActivityPath } from "./LiveActivityLinks";
import { ClassroomLearning, type LearningTarget } from "./ClassroomLearning";
const LiveActivityPage = lazy(() => import("./LiveActivityPage"));
const RandomPicker = lazy(() => import("./RandomPicker"));
const ClassroomUtilities = lazy(() => import("./ClassroomUtilities"));

const GalleryWorld = lazy(() => import("./GalleryWorld").then((module) => ({ default: module.GalleryWorld })));

type TeacherUser = { id: string; username: string; displayName: string; role: "owner" | "teacher" };
type User = TeacherUser | { id: string; username: string; displayName: string; role: "student"; isTester?: boolean };
type Classroom = { id: string; name: string; studentCount: number; isTest: boolean; studentAuthMode?: StudentAuthMode };
type Status = "present" | "absent" | "late" | "excused";
type Student = { id: string; studentCode: string | null; studentNumber: number | null; displayName: string; email?: string | null; googleLinked?: boolean; registrationApproved?: boolean; passwordReady?: boolean; archived?: boolean; status?: Status | null; source?: "manual" | "automatic" | null; firstArrivalAt?: string | null; lastSeenAt?: string | null; visibleSeconds?: number | null; tracking?: boolean };
type AttendanceStudent = Omit<Student, "id"> & {
  studentId: string;
  arrivalSource: "browser" | "check-in" | "submission" | null;
  inClassSubmissionAt: string | null;
};
type View = "home" | "classes" | "summary" | "teachers" | "lessons" | "quizzes" | "worksheets" | "tools";
type ClassTab = "attendance" | "students" | "groups" | "assignments" | "gradebook" | "missing-work" | "summary" | "world" | "live" | "learning" | "random";
const statuses: Status[] = ["present", "absent", "late", "excused"];
const labels: Record<Status, string> = { present: "มาเรียน", absent: "ขาด", late: "สาย", excused: "ลา" };
const bangkokDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" });
const bangkokTime = new Intl.DateTimeFormat("th-TH", { timeStyle: "short", timeZone: "Asia/Bangkok" });
const today = bangkokDate.format(new Date());
const showDate = (date: string) => new Intl.DateTimeFormat("th-TH", { dateStyle: "long", timeZone: "Asia/Bangkok" }).format(new Date(date + "T12:00:00+07:00"));

function Button(props: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "primary" | "quiet" | "danger" }) {
  const { tone = "primary", className = "", ...rest } = props;
  return <button className={"button button-" + tone + " " + className} {...rest} />;
}

function Login({ onLogin, studentOnly = false }: { onLogin: (user: User) => void; studentOnly?: boolean }) {
  const [mode, setMode] = useState<"teacher" | "student">(() => studentOnly || new URLSearchParams(window.location.search).get("role") === "student" ? "student" : "teacher");
  const [username, setUsername] = useState(""); const [password, setPassword] = useState("");
  const [error, setError] = useState(() => ({ config: "Google sign-in is not configured yet.", signin: "Google sign-in could not be verified. Please try again.", domain: "Use your verified @banjan.ac.th school Google account.", roster: "Your school account is not linked to an active classroom roster. Ask your teacher to check your student ID and email." } as Record<string, string>)[new URLSearchParams(window.location.search).get("error") ?? ""] ?? "");
  const [busy, setBusy] = useState(false);
  const [googleConfig, setGoogleConfig] = useState<{ enabled: boolean; clientId: string | null; domain: string; loginUri: string } | null>(null);
  const [googleConfigFailed, setGoogleConfigFailed] = useState(false);
  useEffect(() => { api<{ enabled: boolean; clientId: string | null; domain: string; loginUri: string }>("/auth/student/config").then(setGoogleConfig).catch(() => setGoogleConfigFailed(true)); }, []);
  useEffect(() => {
    if (mode !== "student" || !googleConfig?.enabled || document.getElementById("google-identity-script")) return;
    const script = document.createElement("script");
    script.id = "google-identity-script"; script.src = "https://accounts.google.com/gsi/client"; script.async = true; script.defer = true;
    script.onerror = () => setError("Google Sign-In could not load. Please check your connection and try again.");
    document.head.append(script);
    return () => { script.remove(); };
  }, [mode, googleConfig]);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const result = await api<{ user: User }>("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }); onLogin(result.user);
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : "เข้าสู่ระบบไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  return <main className="login-page"><section className="login-card"><div className="brand-mark large"><StudioIcon name="mark"/></div><p className="eyebrow">จัดการชั้นเรียน</p><h1>ยินดีต้อนรับกลับ</h1><p className="muted">เลือกประเภทบัญชีเพื่อเข้าสู่ระบบ</p>
    {!studentOnly && <div className="login-mode"><button type="button" className={mode === "teacher" ? "selected" : ""} onClick={() => { setMode("teacher"); setError(""); }}>คุณครู</button><button type="button" className={mode === "student" ? "selected" : ""} onClick={() => { setMode("student"); setError(""); }}>นักเรียน</button></div>}
    {mode === "teacher" ? <form className="form-stack login-form" onSubmit={submit}><label>ชื่อผู้ใช้<input autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required /></label><label>รหัสผ่าน<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>{error && <p className="form-error" role="alert">{error}</p>}<Button disabled={busy}>{busy ? "กำลังเข้าสู่ระบบ…" : "เข้าสู่ระบบ"}</Button></form> : <div className="google-login"><p className="muted">หากห้องเรียนใช้รหัสนักเรียนและรหัสผ่าน ให้เปิดลิงก์หรือ QR ของห้องเรียน</p>{error && <p className="form-error" role="alert">{error}</p>}{googleConfigFailed ? <p className="muted" role="alert">โหลดการตั้งค่า Google ไม่สำเร็จ กรุณาลองใหม่</p> : !googleConfig ? <p className="muted">กำลังโหลด Google Sign-In…</p> : !googleConfig.enabled ? <p className="muted">Google Sign-In ยังไม่ได้ตั้งค่า กรุณาติดต่อครู</p> : <><div id="g_id_onload" data-client_id={googleConfig.clientId!} data-login_uri={googleConfig.loginUri} data-ux_mode="redirect" data-hd={googleConfig.domain} data-state={studentOnly ? window.location.pathname : "/"}/><div className="g_id_signin" data-type="standard" data-size="large" data-theme="outline" data-text="signin_with" data-shape="rectangular" data-width="320"/></>}</div>}
    {mode === "teacher" && <p className="login-footer">พื้นที่ทำงานสำหรับคุณครูและผู้ดูแล</p>}
  </section></main>;
}

function App() {
  const [user, setUser] = useState<User | null>(null); const [ready, setReady] = useState(false);
  const [pathname, setPathname] = useState(window.location.pathname);
  const [view, setView] = useState<View>("home"); const [selected, setSelected] = useState<Classroom | null>(null);
  const [classTab, setClassTab] = useState<ClassTab>("attendance");
  const [learningEditor, setLearningEditor] = useState<LearningTarget | null>(null);
  const [lessonDirty, setLessonDirty] = useState(false);
  const [rooms, setRooms] = useState<Classroom[]>([]); const [stats, setStats] = useState<Record<string, number | string> | null>(null);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    if (!user || user.role === "student") return;
    try { const [nextRooms, nextStats] = await Promise.all([api<Classroom[]>("/classrooms"), api<Record<string, number | string>>("/overview")]); setRooms(nextRooms); setStats(nextStats); if (selected) setSelected(nextRooms.find((room) => room.id === selected.id) ?? null); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "โหลดข้อมูลไม่สำเร็จ"); }
  }, [user, selected?.id]);
  useEffect(() => { api<{ user: User | null }>("/auth/me").then((result) => setUser(result.user)).catch(() => {}).finally(() => setReady(true)); }, []);
  useEffect(() => { const update = () => setPathname(window.location.pathname); window.addEventListener("popstate", update); return () => window.removeEventListener("popstate", update); }, []);
  useEffect(() => { if (user && user.role !== "student") void refresh(); }, [user, refresh]);
  async function createRoom(name: string, isTest = false, studentAuthMode: StudentAuthMode = "google") {
    setBusy(true); setError("");
    try { const room = await api<Classroom>("/classrooms", { method: "POST", body: JSON.stringify({ name, isTest, studentAuthMode }) }); setView("classes"); openClass(room); await refresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "สร้างห้องเรียนไม่สำเร็จ"); throw reason; }
    finally { setBusy(false); }
  }
  function confirmLessonLeave() {
    if (lessonDirty && !window.confirm("ออกจากหน้าที่กำลังแก้ไขโดยไม่บันทึกหรือไม่?")) return false;
    setLessonDirty(false);
    return true;
  }
  function openClass(room: Classroom) {
    setClassTab("attendance");
    setLearningEditor(null);
    setSelected(room);
  }
  function switchView(next: View) {
    if ((view === next && !selected) || !confirmLessonLeave()) return;
    setLearningEditor(null);
    setSelected(null);
    setView(next);
  }
  function navigate(path: string) { window.history.pushState(null, "", path); setPathname(path); }
  function requestGalleryFullscreen() { void enterGalleryFullscreen(); }
  function openWorld(classroomId: string) {
    requestGalleryFullscreen();
    navigate(`/world/${classroomId}`);
  }
  async function logout() { if (!confirmLessonLeave()) return; try { await api("/auth/logout", { method: "POST" }); } catch { /* Clear the local view even when the network is unavailable. */ } setUser(null); setSelected(null); setLearningEditor(null); setView("home"); }
  if (!ready) return <div className="loading"><span className="spinner" />กำลังเปิดห้องเรียนของคุณ…</div>;
  if (pathname === "/student/password-setup") return <ClassroomPasswordReset/>;
  if (pathname === "/tester") return <TestStudentLogin signedIn={!!user}/>;
  const lessonMatch = pathname.match(/^\/lessons\/([0-9a-f-]{36})(?:\/classrooms\/([0-9a-f-]{36}))?\/?$/i);
  const worksheetMatch = pathname.match(/^\/worksheets\/([0-9a-f-]{36})\/?$/i);
  const studentLogin = user ? <main className="public-lesson-page"><section className="panel learning-panel"><h1>สำหรับนักเรียน</h1><p>กรุณาเข้าสู่ระบบด้วยบัญชี Google ของโรงเรียน</p><Button onClick={() => void logout()}>ออกจากระบบ</Button></section></main> : <Login studentOnly onLogin={setUser} />;
  if (/^\/classrooms\/[^/]*\/join\/?$/i.test(pathname)) {
    const classroomId = pathname.match(classroomEntryPath)?.[1]?.toLowerCase();
    if (!classroomId) return <ClassroomEntryNotice />;
    const fallback = <ClassroomEntryNotice />;
    return user?.role === "student"
      ? <StudentPortal key={classroomId} user={user} initialClassroomId={classroomId} logout={() => void logout()} openWorld={openWorld}
          enrollment={user.isTester ? undefined : (retry) =>
            <ClassroomRegistration classroomId={classroomId} retryAccess={retry} fallback={<ClassroomEntryNotice retry={retry}/>}/>} />
      : <ClassroomRegistration key={classroomId} classroomId={classroomId} login={studentLogin} fallback={fallback}/>;
  }
  if (lessonMatch) return <PublicLessonPage key={pathname} id={lessonMatch[1]} classroomId={lessonMatch[2]} studentId={user?.role === "student" ? user.id : undefined} login={studentLogin} />;
  if (worksheetMatch) return user?.role === "student" ? <main className="public-lesson-page"><div className="public-lesson-brand"><a href="/">ห้องเรียน</a></div><StudentAttendance /><WorksheetActivity key={worksheetMatch[1]} roundId={worksheetMatch[1]} /></main> : studentLogin;
  const liveMatch = pathname.match(/^\/activities\/live\/([0-9a-f-]{36})\/?$/i);
  if (liveMatch) return user ? <Suspense fallback={<p className="loading">กำลังเปิดกิจกรรมสด…</p>}><LiveActivityPage key={liveMatch[1]} id={liveMatch[1].toLowerCase()} student={user.role === "student"}
    returnToClassroom={selected && classTab === "learning" ? () => navigate("/") : undefined}/></Suspense> : studentLogin;
  const worldMatch = pathname.match(/^\/world\/([0-9a-f-]{36})\/?$/i);
  if (worldMatch) return user ? <div className="world-page"><Suspense fallback={<div className="loading"><span className="spinner"/>กำลังเปิดโลกเสมือน…</div>}><GalleryWorld classroomId={worldMatch[1]} user={user} close={() => navigate("/")} logout={() => void logout()} /></Suspense></div> : <Login studentOnly onLogin={setUser} />;
  const quizMatch = pathname.match(studentQuizPath);
  if (quizMatch) return user?.role === "student" ? <StudentQuizPage key={pathname} student={user} quizId={quizMatch[1].toLowerCase()} classroomId={quizMatch[2]?.toLowerCase()} exactRoundId={quizMatch[3]?.toLowerCase()} /> : user ? <main className="public-lesson-page"><section className="panel"><h1>แบบทดสอบสำหรับนักเรียน</h1><p>กรุณาออกจากบัญชีครูและเข้าสู่ระบบด้วย Google ของนักเรียน</p><Button onClick={() => void logout()}>ออกจากระบบ</Button></section></main> : studentLogin;
  if (!user) return <Login onLogin={setUser} />;
  if (user.role === "student") return <StudentPortal user={user} logout={() => void logout()} openWorld={openWorld} />;
  const regularRooms = rooms.filter((room) => !room.isTest);
  const pageNames: Record<View, string> = { home: "ภาพรวม", classes: "ห้องเรียน", lessons: "บทเรียน", quizzes: "แบบทดสอบ", worksheets: "ใบงานกิจกรรม", tools: "เครื่องมือครู", summary: "สรุปการเข้าเรียน", teachers: "จัดการบัญชีครู" };
  return <div className="app-shell"><aside className="sidebar"><div className="brand"><div className="brand-mark"><StudioIcon name="mark"/></div><div><strong>ห้องเรียน</strong><span>พื้นที่ของคุณครู</span></div></div><p className="side-caption">เมนู</p>
    <nav className="side-nav" aria-label="เมนูหลัก">
      {(Object.keys(pageNames) as View[]).filter((item) => item !== "teachers" || user.role === "owner").map((item) =>
        <button key={item} className={(selected ? "classes" : view) === item ? "active" : ""} aria-current={(selected ? "classes" : view) === item ? "page" : undefined}
          onClick={() => switchView(item)}><StudioIcon name={item}/>{pageNames[item]}</button>)}
    </nav>
    <div className="sidebar-bottom"><div className="profile"><div className="avatar">{user.displayName.slice(0, 1)}</div><div className="profile-copy"><strong>{user.displayName}</strong><span>{user.role === "owner" ? "ผู้ดูแล" : "คุณครู"}</span></div><button className="icon-button" onClick={logout} aria-label="ออกจากระบบ" title="ออกจากระบบ">↗</button></div></div>
  </aside><main className="main-area"><header className="topbar"><div className="breadcrumb">ห้องเรียน <span>/</span> {selected?.name ?? pageNames[view]}</div><div className="date-pill"><i />{showDate(today)}</div></header><div className="page-content">{error && <div className="notice" role="alert">{error}<button onClick={() => setError("")} aria-label="ปิด">×</button></div>}
    {selected && learningEditor ? <>
      <button className="back-link" type="button" onClick={() => { if (confirmLessonLeave()) setLearningEditor(null); }}>‹ กลับห้องเรียน {selected.name}</button>
      {learningEditor.kind === "lessons" && <LessonLibrary teacherId={user.id} initialId={learningEditor.id} initialClassroomId={selected.id} onError={setError} onDirtyChange={setLessonDirty} />}
      {learningEditor.kind === "quizzes" && <QuizLibrary classrooms={rooms} initialId={learningEditor.id} initialClassroomId={selected.id} initialRoundId={learningEditor.roundId} onError={setError} onDirtyChange={setLessonDirty} />}
      {learningEditor.kind === "worksheets" && <WorksheetLibrary classrooms={rooms} initialId={learningEditor.id} initialClassroomId={selected.id} initialRoundId={learningEditor.roundId} onError={setError} onDirtyChange={setLessonDirty} />}
    </> : selected ? <ClassDetail key={selected.id} room={selected} user={user} refresh={refresh} back={() => setSelected(null)} onOpenWorld={requestGalleryFullscreen} logout={() => void logout()} onError={setError}
      tab={classTab} setTab={setClassTab} openLearning={setLearningEditor} openLive={(id) => navigate(liveActivityPath(id))} /> : view === "home" ? <Dashboard user={user} rooms={regularRooms} stats={stats} create={createRoom} open={openClass} browse={() => setView("classes")} busy={busy} /> : null}
    {!selected && view === "classes" && <ClassList rooms={rooms} allowTest={user.role === "owner"} create={createRoom} open={openClass} busy={busy} onError={setError} />}{!selected && view === "summary" && <SummaryPage rooms={regularRooms} />}{!selected && view === "teachers" && user.role === "owner" && <TeacherAdmin onError={setError} />}{!selected && view === "lessons" && <LessonLibrary teacherId={user.id} onError={setError} onDirtyChange={setLessonDirty} />}{!selected && view === "quizzes" && <QuizLibrary classrooms={rooms} onError={setError} onDirtyChange={setLessonDirty} />}{!selected && view === "worksheets" && <WorksheetLibrary classrooms={rooms} onError={setError} onDirtyChange={setLessonDirty} />}
    {!selected && view === "tools" && <Suspense fallback={<p className="inline-loading" role="status">กำลังเปิดเครื่องมือครู…</p>}><ClassroomUtilities rooms={rooms} teacherId={user.id} /></Suspense>}
  </div></main></div>;
}

function PageHeading({ eyebrow, title, detail, action }: { eyebrow: string; title: string; detail?: string; action?: React.ReactNode }) {
  return <div className="page-heading"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1>{detail && <p className="muted page-description">{detail}</p>}</div>{action}</div>;
}
function Empty({ icon, title, detail, action }: { icon: string; title: string; detail: string; action?: React.ReactNode }) {
  return <div className="empty"><span>{icon}</span><h3>{title}</h3><p>{detail}</p>{action}</div>;
}
function Stat({ title, value, note, icon, tone }: { title: string; value: number | string; note: string; icon: string; tone: string }) {
  return <article className="stat"><span className={"stat-icon " + tone}>{icon}</span><p>{title}</p><strong>{value}</strong><small>{note}</small></article>;
}
function RoomCard({ room, index, open }: { room: Classroom; index: number; open: (room: Classroom) => void }) {
  return <button className={"room-card room-tone-" + (index % 3)} onClick={() => open(room)}><span className="room-letter"><StudioIcon name="classes"/></span><span><strong>{room.name}</strong><small>{room.isTest ? "ห้องเรียนทดสอบ · " : ""}{room.studentCount} นักเรียน</small></span><b>↗</b></button>;
}
function NewRoomModal({ close, create, busy, onError, isTest = false }: { close: () => void; create: (name: string, isTest?: boolean, studentAuthMode?: StudentAuthMode) => Promise<void>; busy: boolean; onError: (message: string) => void; isTest?: boolean }) {
  const [name, setName] = useState("");
  const [studentAuthMode, setStudentAuthMode] = useState<StudentAuthMode>("google");
  const title = isTest ? "สร้างห้องเรียนทดสอบ" : "สร้างห้องเรียน";
  async function submit(event: FormEvent) { event.preventDefault(); try { await create(name, isTest, studentAuthMode); close(); } catch (reason) { onError(reason instanceof Error ? reason.message : "สร้างห้องเรียนไม่สำเร็จ"); } }
  return <div className="modal-scrim" onMouseDown={(event) => event.target === event.currentTarget && close()}><section className="modal" role="dialog" aria-modal="true" aria-label={title}><header><h2>{title}</h2><button className="icon-button" onClick={close} aria-label="ปิด">×</button></header><form className="form-stack" onSubmit={submit}><label>ชื่อห้องเรียน<input autoFocus placeholder={isTest ? "เช่น ห้องทดสอบของฉัน" : "เช่น ป.4/1"} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} required /></label>{!isTest && <label>วิธีเข้าสู่ระบบของนักเรียน
    <select value={studentAuthMode} onChange={(event) => setStudentAuthMode(event.target.value as StudentAuthMode)}>
      <option value="google">บัญชี Google โรงเรียน</option><option value="password">รหัสนักเรียนและรหัสผ่าน</option>
    </select>
  </label>}<div className="modal-actions"><Button type="button" tone="quiet" onClick={close}>ยกเลิก</Button><Button disabled={busy || !name.trim()}>บันทึกห้องเรียน</Button></div></form></section></div>;
}
function Dashboard({ user, rooms, stats, create, open, browse, busy }: { user: User; rooms: Classroom[]; stats: Record<string, number | string> | null; create: (name: string, isTest?: boolean, studentAuthMode?: StudentAuthMode) => Promise<void>; open: (room: Classroom) => void; browse: () => void; busy: boolean }) {
  const [showNew, setShowNew] = useState(false); const [error, setError] = useState("");
  return <><PageHeading eyebrow={showDate(today)} title={"สวัสดี " + user.displayName} detail="ดูภาพรวมและบันทึกการเข้าเรียนของวันนี้" action={<Button onClick={() => setShowNew(true)}>＋ สร้างห้องเรียน</Button>} />{error && <div className="notice">{error}</div>}
    <div className="stats-grid"><Stat title="ห้องเรียน" value={stats?.classrooms ?? "—"} note="ห้องที่กำลังดูแล" icon="▦" tone="teal"/><Stat title="นักเรียน" value={stats?.students ?? "—"} note="ในห้องเรียนของคุณ" icon="♙" tone="blue"/><Stat title="มาเรียนวันนี้" value={stats?.present ?? "—"} note="บันทึกแล้ว" icon="✓" tone="green"/><Stat title="ขาดวันนี้" value={stats?.absent ?? "—"} note="บันทึกแล้ว" icon="–" tone="amber"/></div>
    <section className="section"><div className="section-heading"><div><p className="eyebrow">พื้นที่ดูแลของคุณ</p><h2>ห้องเรียนของฉัน</h2></div><button className="text-button" onClick={browse}>ดูทั้งหมด ›</button></div>{rooms.length ? <div className="room-grid">{rooms.slice(0, 3).map((room, index) => <RoomCard key={room.id} room={room} index={index} open={open}/>)}</div> : <Empty icon="▦" title="เริ่มต้นด้วยห้องเรียนแรก" detail="สร้างห้องเรียน แล้วเพิ่มรายชื่อนักเรียนเพื่อเริ่มบันทึกการเข้าเรียน" action={<Button onClick={() => setShowNew(true)}>＋ สร้างห้องเรียน</Button>}/>}</section>
    <section className="today-hint"><span>◷</span><div><strong>บันทึกการเข้าเรียนประจำวัน</strong><p>เปิดห้องเรียนเพื่อบันทึก มาเรียน ขาด สาย หรือลา สำหรับวันนี้</p></div><button className="text-button" onClick={() => rooms[0] && open(rooms[0])} disabled={!rooms.length}>เปิดห้องเรียน ›</button></section>{showNew && <NewRoomModal close={() => setShowNew(false)} create={create} busy={busy} onError={setError}/>}
  </>;
}

function ClassList({ rooms, create, open, busy, onError, allowTest }: {
  rooms: Classroom[]; create: (name: string, isTest?: boolean, studentAuthMode?: StudentAuthMode) => Promise<void>;
  open: (room: Classroom) => void; busy: boolean; onError: (message: string) => void; allowTest: boolean;
}) {
  const [newRoom, setNewRoom] = useState<"regular" | "test" | null>(null);
  return <>
    <PageHeading eyebrow="พื้นที่ดูแลของคุณ" title="ห้องเรียน" detail="จัดการรายชื่อและบันทึกการเข้าเรียนในแต่ละห้อง"
      action={<div className="room-detail-actions">
        <Button onClick={() => setNewRoom("regular")}>＋ สร้างห้องเรียน</Button>
        {allowTest && <Button tone="quiet" onClick={() => setNewRoom("test")}>สร้างห้องเรียนทดสอบ</Button>}
      </div>}/>
    {rooms.length ? <div className="room-grid room-grid-all">
      {rooms.map((room, index) => <RoomCard key={room.id} room={room} index={index} open={open}/>)}
    </div> : <Empty icon="▦" title="ยังไม่มีห้องเรียน" detail="สร้างห้องเรียนแรกของคุณเพื่อเริ่มต้นเพิ่มรายชื่อนักเรียน"/>}
    {newRoom && <NewRoomModal close={() => setNewRoom(null)} create={create} busy={busy} onError={onError} isTest={newRoom === "test"}/>}
  </>;
}

const classSections = [
  { label: "การสอน", items: [["learning", "บทเรียนและกิจกรรม"], ["assignments", "งานและไฟล์"], ["live", "กิจกรรมสด"], ["world", "โลกเสมือน"]] },
  { label: "นักเรียน", items: [["attendance", "บันทึกการเข้าเรียน"], ["students", "รายชื่อนักเรียน"], ["groups", "จัดกลุ่ม"], ["random", "สุ่มนักเรียนและกลุ่ม"]] },
  { label: "รายงาน", items: [["gradebook", "สมุดคะแนน"], ["missing-work", "งานที่ยังไม่ส่ง"], ["summary", "สรุปผล"]] },
] as const;

function ClassNavigation({ tab, select }: { tab: ClassTab; select: (value: ClassTab) => void }) {
  return <nav className="class-navigation" aria-label="เมนูห้องเรียน">
    <select aria-label="เลือกหน้าห้องเรียน" value={tab} onChange={(event) => select(event.target.value as ClassTab)}>
      {classSections.map(({ label, items }) => <optgroup label={label} key={label}>
        {items.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </optgroup>)}
    </select>
    {classSections.map(({ label, items }) => <div key={label} className="class-nav-group">
      <strong>{label}</strong><div>{items.map(([id, name]) => <button key={id} type="button"
        aria-current={tab === id ? "page" : undefined} onClick={() => select(id)}>{name}</button>)}</div>
    </div>)}
  </nav>;
}

function ClassDetail({ room, user, refresh, back, onOpenWorld, logout, onError, tab, setTab, openLearning, openLive }: {
  room: Classroom; user: User; refresh: () => Promise<void>; back: () => void; onOpenWorld: () => void; logout: () => void; onError: (message: string) => void;
  tab: ClassTab; setTab: (tab: ClassTab) => void; openLearning: (target: LearningTarget) => void; openLive: (id: string) => void;
}) {
  const [name, setName] = useState(room.name); const [editing, setEditing] = useState(false);
  async function archive() { if (!window.confirm("เก็บห้องเรียนนี้เข้าคลังหรือไม่? ประวัติและรายชื่อจะยังอยู่")) return; try { await api("/classrooms/" + room.id, { method: "PATCH", body: JSON.stringify({ archived: true }) }); await refresh(); back(); } catch (reason) { onError(reason instanceof Error ? reason.message : "เก็บห้องเรียนไม่สำเร็จ"); } }
  async function rename(event: FormEvent) { event.preventDefault(); try { await api("/classrooms/" + room.id, { method: "PATCH", body: JSON.stringify({ name }) }); setEditing(false); await refresh(); } catch (reason) { onError(reason instanceof Error ? reason.message : "เปลี่ยนชื่อไม่สำเร็จ"); } }
  return <><button className="back-link" onClick={back}>‹ ห้องเรียนทั้งหมด</button><div className="room-detail-heading"><div className="room-emblem">{room.name.slice(0, 1)}</div><div className="room-detail-copy"><p className="eyebrow">{room.isTest ? "ห้องเรียนทดสอบ" : "พื้นที่ดูแลของคุณ"}</p>{editing ? <form className="rename-form" onSubmit={rename}><input value={name} onChange={(e) => setName(e.target.value)} autoFocus/><Button>บันทึก</Button><Button tone="quiet" type="button" onClick={() => setEditing(false)}>ยกเลิก</Button></form> : <><h1>{room.name}</h1><p className="muted">{room.studentCount} นักเรียน</p></>}</div><div className="room-detail-actions">{!room.isTest && <ClassroomQrButton classroomId={room.id} name={room.name} passwordMode={room.studentAuthMode === "password"} />}<button className="text-button" onClick={() => setEditing(true)}>เปลี่ยนชื่อ</button><Button tone="quiet" onClick={archive}>เก็บห้องเรียน</Button></div></div>
    <ClassNavigation tab={tab} select={(next) => { if (next === "world") onOpenWorld(); setTab(next); }}/>
    {tab === "missing-work" && <MissingWorkReport classroomId={room.id}/>}
    {tab === "attendance" && <Attendance room={room} onError={onError}/ >}{tab === "students" && <Roster room={room} refresh={refresh} onError={onError}/ >}{tab === "groups" && <ClassroomGroups classroomId={room.id} onError={onError}/ >}{tab === "random" && <Suspense fallback={<p className="inline-loading">กำลังเปิดตัวสุ่ม…</p>}><RandomPicker key={room.id} classroomId={room.id} classroomName={room.name} teacherId={user.id}/></Suspense>}{tab === "assignments" && <ClassroomWork teacherId={user.id} room={room} onError={onError}/ >}{tab === "learning" && <ClassroomLearning classroomId={room.id} openItem={openLearning} openLive={openLive}/> }{tab === "gradebook" && <ClassGradebook classroomId={room.id} onError={onError}/ >}{tab === "summary" && <RoomSummary room={room}/ >}{tab === "live" && <TeacherLiveActivities key={room.id} classroomId={room.id}/ >}{tab === "world" && <Suspense fallback={<p className="inline-loading"><i className="spinner"/>กำลังเปิดโลกเสมือน…</p>}><GalleryWorld classroomId={room.id} user={user} close={() => setTab("attendance")} logout={logout}/></Suspense>}</>;
}

function Attendance({ room, onError }: { room: Classroom; onError: (message: string) => void }) {
  const [currentDate, setCurrentDate] = useState(() => bangkokDate.format(new Date()));
  const [chosenDate, setDate] = useState("");
  const date = chosenDate || currentDate;
  const [students, setStudents] = useState<AttendanceStudent[]>([]); const [lesson, setLesson] = useState<{ startsAt: string; endsAt: string; cancelledAt: string | null; finalizedAt: string | null } | null>(null); const [edited, setEdited] = useState<Set<string>>(new Set()); const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false); const [saved, setSaved] = useState(false);
  useEffect(() => {
    const update = () => {
      if (!edited.size) setCurrentDate(bangkokDate.format(new Date()));
    };
    update();
    window.addEventListener("focus", update);
    const timer = setInterval(update, 15000);
    return () => { window.removeEventListener("focus", update); clearInterval(timer); };
  }, [edited.size]);
  const loadRequest = useRef(0);
  const load = useCallback(async (force = false) => {
    if (edited.size && !force) return;
    const request = ++loadRequest.current;
    setLoading(true);
    try {
      const result = await api<{ students: AttendanceStudent[]; lesson: typeof lesson }>("/classrooms/" + room.id + "/attendance?date=" + date);
      if (request !== loadRequest.current) return;
      setStudents(result.students);
      setLesson(result.lesson);
      setEdited(new Set());
      setSaved(false);
    } catch (reason) {
      if (request === loadRequest.current) onError(reason instanceof Error ? reason.message : "โหลดรายชื่อไม่สำเร็จ");
    } finally {
      if (request === loadRequest.current) setLoading(false);
    }
  }, [room.id, date, edited, onError]);
  useEffect(() => {
    void load(true);
    return () => { loadRequest.current++; };
  }, [room.id, date]);
  useEffect(() => {
    if (date !== currentDate || !lesson || lesson.cancelledAt) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15000);
    return () => clearInterval(timer);
  }, [date, currentDate, lesson?.startsAt, lesson?.endsAt, lesson?.cancelledAt, load]);
  const counts = useMemo(() => { const result: Record<Status, number> = { present: 0, absent: 0, late: 0, excused: 0 }; students.forEach((student) => { if (student.status) result[student.status]++; }); return result; }, [students]);
  function mark(studentId: string, status: Status | null) { setSaved(false); setEdited((current) => new Set(current).add(studentId)); setStudents((all) => all.map((s) => s.studentId === studentId ? { ...s, status } : s)); }
  async function save() { setSaving(true); try { await api("/classrooms/" + room.id + "/attendance", { method: "PUT", body: JSON.stringify({ date, partial: true, entries: students.filter((student) => edited.has(student.studentId)).map((s) => ({ studentId: s.studentId, status: s.status ?? null })) }) }); setSaved(true); await load(true); } catch (reason) { onError(reason instanceof Error ? reason.message : "บันทึกไม่สำเร็จ"); } finally { setSaving(false); } }
  async function reset(student: AttendanceStudent) { try { await api(`/classrooms/${room.id}/attendance/${date}/students/${student.studentId}/reset`, { method: "POST" }); await load(true); } catch (reason) { onError(reason instanceof Error ? reason.message : "คืนค่าการเช็กชื่ออัตโนมัติไม่สำเร็จ"); } }
  async function finalize() { if (!window.confirm("ยืนยันการเช็กชื่อวันนี้หรือไม่? นักเรียนที่ไม่มีเวลาเข้าและยังไม่มีสถานะจะถูกบันทึกว่าขาด")) return; try { await api(`/classrooms/${room.id}/attendance/${date}/finalize`, { method: "POST" }); await load(true); } catch (reason) { onError(reason instanceof Error ? reason.message : "ยืนยันการเช็กชื่อไม่สำเร็จ"); } }
  const lessonEnded = Boolean(lesson && Date.parse(lesson.endsAt) <= Date.now());
  return <><section className="panel"><header className="panel-heading"><div><p className="eyebrow">เช็กชื่อรายวัน</p><h2>บันทึกการเข้าเรียน</h2><p className="muted">เลือกสถานะของแต่ละคน แล้วกดบันทึก</p>{lesson && !lesson.cancelledAt && <p className="lesson-window">เวลาเรียน {new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(new Date(lesson.startsAt))}–{new Intl.DateTimeFormat("th-TH", { timeStyle: "short", timeZone: "Asia/Bangkok" }).format(new Date(lesson.endsAt))}</p>}</div><div className="attendance-toolbar"><label className="date-control">วันที่<input type="date" max={currentDate} value={date} onChange={(e) => setDate(e.target.value === currentDate ? "" : e.target.value)}/></label><button className="text-button" disabled={loading || !students.length} onClick={() => { setSaved(false); setEdited(new Set(students.map((student) => student.studentId))); setStudents((all) => all.map((student) => ({ ...student, status: "present" }))); }}>มาเรียนทุกคน</button></div></header><div className="count-chips">{statuses.map((status) => <span key={status} className={"count-chip " + status}><b>{counts[status]}</b>{labels[status]}</span>)}</div>
    {loading ? <p className="inline-loading"><i className="spinner"/>กำลังโหลดรายชื่อ…</p> : students.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>เลขที่</th><th>นักเรียน</th><th>รหัส</th><th>เข้าเรียนและเวลาเปิดหน้า</th><th>สถานะการเข้าเรียน</th></tr></thead><tbody>{students.map((student) => <tr key={student.studentId}><td className="row-number">{student.studentNumber ?? "—"}</td><td><strong>{student.displayName}</strong></td><td className="muted">{student.studentCode || "—"}</td><td className="attendance-presence-cell">{student.firstArrivalAt ? <>
      <strong>{bangkokTime.format(new Date(student.firstArrivalAt))}</strong>
      {student.arrivalSource === "submission" && <small>เช็กชื่อจากการส่งงาน</small>}
      {student.arrivalSource === "check-in" && <small>นักเรียนกดเช็กชื่อ</small>}
      {student.lastSeenAt && <small>{Math.floor(Number(student.visibleSeconds ?? 0) / 60)} นาที · {student.tracking ? "กำลังใช้งาน" : "หยุดแล้ว"}</small>}
    </> : student.inClassSubmissionAt ? <>
      <strong>{bangkokTime.format(new Date(student.inClassSubmissionAt))}</strong>
      <small>ส่งงานในคาบ · ใช้ตรวจสอบการเข้าเรียน</small>
    </> : <span className="muted">ยังไม่บันทึกการเช็กชื่อ</span>}</td><td><div className="status-buttons">{statuses.map((status) => <button key={status} className={"status-button " + status + (student.status === status ? " chosen" : "")} aria-pressed={student.status === status} onClick={() => mark(student.studentId, student.status === status ? null : status)}>{labels[status]}</button>)}{student.source === "manual" && student.firstArrivalAt && <button className="text-button reset-attendance" onClick={() => void reset(student)}>คืนค่าอัตโนมัติ</button>}</div></td></tr>)}</tbody></table></div> : <Empty icon="♙" title="ยังไม่มีรายชื่อนักเรียน" detail="เพิ่มนักเรียนในแท็บรายชื่อก่อนบันทึกการเข้าเรียน"/>}
    <footer className="panel-footer"><span className="muted">{lesson?.finalizedAt ? "ยืนยันการเช็กชื่อแล้ว" : saved ? "บันทึกการเข้าเรียนแล้ว" : "เวลาใช้งานเป็นค่าประมาณ นับเฉพาะตอนหน้าเว็บแสดงและพร้อมใช้งาน"}</span><div><Button tone="quiet" disabled={loading || saving} onClick={() => void load(true)}>โหลดใหม่</Button><Button disabled={loading || saving || !edited.size} onClick={() => void save()}>{saving ? "กำลังบันทึก…" : "บันทึกการแก้ไข"}</Button>{lesson && !lesson.cancelledAt && lessonEnded && !lesson.finalizedAt && <Button onClick={() => void finalize()}>ยืนยันการเช็กชื่อ</Button>}</div></footer>
  </section><AttendanceTimetable classroomId={room.id} onError={onError}/></>;
}

function Roster({ room, refresh, onError }: { room: Classroom; refresh: () => Promise<void>; onError: (message: string) => void }) {
  const passwordMode = room.studentAuthMode === "password";
  const [students, setStudents] = useState<Student[]>([]); const [name, setName] = useState(""); const [code, setCode] = useState(""); const [number, setNumber] = useState(""); const [email, setEmail] = useState(""); const [saving, setSaving] = useState(false);
  const [editId, setEditId] = useState(""); const [editName, setEditName] = useState(""); const [editCode, setEditCode] = useState(""); const [editNumber, setEditNumber] = useState(""); const [editEmail, setEditEmail] = useState("");
  const load = useCallback(async () => { try { setStudents(await api<Student[]>("/classrooms/" + room.id + "/students")); } catch (reason) { onError(reason instanceof Error ? reason.message : "โหลดรายชื่อไม่สำเร็จ"); } }, [room.id, onError]);
  useEffect(() => { void load(); }, [load]);
  async function add(event: FormEvent) {
    event.preventDefault(); setSaving(true);
    const studentNumber = number ? Number(number) : null;
    const body = room.isTest ? { displayName: name, studentNumber } : { displayName: name, studentCode: code, studentNumber, email };
    try { await api("/classrooms/" + room.id + (room.isTest ? "/testers" : "/students"), { method: "POST", body: JSON.stringify(body) }); setName(""); setCode(""); setNumber(""); setEmail(""); await load(); await refresh(); }
    catch (reason) { onError(reason instanceof Error ? reason.message : "เพิ่มรายชื่อไม่สำเร็จ"); } finally { setSaving(false); }
  }
  async function update(student: Student, body: Record<string, unknown>) {
    try { await api("/classrooms/" + room.id + "/students/" + student.id, { method: "PATCH", body: JSON.stringify(body) }); setEditId(""); await load(); await refresh(); }
    catch (reason) { onError(reason instanceof Error ? reason.message : "บันทึกไม่สำเร็จ"); }
  }
  async function remove(student: Student) {
    const schoolId = student.studentCode || "—";
    if (!window.confirm(`ลบนักเรียนถาวรจากห้อง “${room.name}” หรือไม่?\n\n${student.displayName} (รหัส ${schoolId})\n\nประวัติการเข้าเรียนและไฟล์ของนักเรียนคนนี้ในห้องนี้จะถูกลบถาวร`)) return;
    try {
      const result = await api<{ cleanupPending: boolean }>("/classrooms/" + room.id + "/students/" + student.id, { method: "DELETE" });
      setEditId(""); await load(); await refresh();
      if (result.cleanupPending) window.alert("ลบข้อมูลนักเรียนแล้ว แต่ไฟล์บางส่วนยังลบไม่สำเร็จ ระบบจะตรวจเก็บไฟล์ค้างเมื่อเริ่มแอปอีกครั้งหลังผ่านไป 24 ชั่วโมง");
    } catch (reason) { onError(reason instanceof Error ? reason.message : "ลบนักเรียนไม่สำเร็จ"); }
  }
  return <>
    {!room.isTest && <ClassroomRegistrationQueue classroomId={room.id} onApproved={async () => { await load(); await refresh(); }}/> }
    <section className="panel">
      <header className="panel-heading compact"><div>
        <p className="eyebrow">รายชื่อห้องเรียน</p>
        <h2>{room.isTest ? "นักเรียนทดสอบ" : "นักเรียน"} <span className="small-count">{students.filter((student) => !student.archived).length} คน</span></h2>
        {room.isTest && <p className="muted">เปิดลิงก์ทดสอบในหน้าต่างไม่ระบุตัวตนเพื่อเก็บหน้าครูไว้ในหน้าต่างเดิม</p>}
      </div></header>
      <form className="add-student" onSubmit={add}>
        <label>ชื่อนักเรียน<input placeholder="ชื่อและนามสกุล" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120}/></label>
        <label>เลขที่ <small>(ไม่บังคับ)</small><input type="number" min={1} max={2147483647} step={1} value={number} onChange={(e) => setNumber(e.target.value)}/></label>
        {!room.isTest && <>
          <label>รหัสนักเรียน <small>(ไม่บังคับ)</small><input placeholder="เช่น 64001" value={code} onChange={(e) => setCode(e.target.value)} maxLength={50}/></label>
          {!passwordMode && <label>อีเมล <small>(ถ้าว่างและรหัสเป็นตัวเลข ระบบจะสร้าง @banjan.ac.th)</small><input type="email" value={email} onChange={(e) => setEmail(e.target.value)}/></label>}
        </>}
        <Button disabled={saving || !name.trim()}>{room.isTest ? "＋ เพิ่มนักเรียนทดสอบ" : "＋ เพิ่มรายชื่อ"}</Button>
      </form>
      {students.length ? <div className="table-scroll"><table className="data-table">
        <thead><tr><th>เลขที่</th><th>นักเรียน</th>{!room.isTest && <><th>รหัสนักเรียน</th>{!passwordMode && <th>อีเมล</th>}</>}<th>สถานะ</th><th></th></tr></thead>
        <tbody>{students.map((student) => <tr key={student.id} className={student.archived ? "archived-row" : ""}>{editId === student.id ? <>
          <td><input className="table-input" type="number" min={1} max={2147483647} step={1} value={editNumber} onChange={(e) => setEditNumber(e.target.value)}/></td>
          <td><input className="table-input" value={editName} onChange={(e) => setEditName(e.target.value)}/></td>
          {!room.isTest && <>
            <td><input className="table-input" value={editCode} onChange={(e) => setEditCode(e.target.value)}/></td>
            {!passwordMode && <td><input className="table-input" type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)}/></td>}
          </>}
          <td>{student.archived ? "เก็บแล้ว" : "กำลังเรียน"}</td>
          <td className="row-actions">
            <button className="text-button" onClick={() => void update(student, {
              displayName: editName, studentNumber: editNumber ? Number(editNumber) : null,
              ...(!room.isTest && { studentCode: editCode, email: editEmail }),
            })}>บันทึก</button>
            <button className="text-button subdued" onClick={() => setEditId("")}>ยกเลิก</button>
          </td>
        </> : <>
          <td>{student.studentNumber ?? "—"}</td><td><strong>{student.displayName}</strong></td>
          {!room.isTest && <><td>{student.studentCode || "—"}</td>{!passwordMode && <td>{student.email || "—"}</td>}</>}
          <td><span className={"student-state " + (student.archived ? "inactive" : "")}>
            {student.archived ? "เก็บแล้ว" : room.isTest ? "บัญชีทดสอบ" : passwordMode ? student.passwordReady ? "บัญชีรหัสผ่านพร้อมใช้งาน" : "รอสมัครผ่านลิงก์ห้องเรียน" : student.googleLinked ? "Google เชื่อมแล้ว" : student.registrationApproved ? "อนุมัติแล้ว · รอเข้าสู่ระบบ" : student.email ? "ยังไม่เคยเข้าสู่ระบบ" : "ต้องเพิ่มอีเมล"}
          </span></td>
          <td className="row-actions">
            <button className="text-button" onClick={() => { setEditId(student.id); setEditName(student.displayName); setEditCode(student.studentCode ?? ""); setEditNumber(student.studentNumber === null ? "" : String(student.studentNumber)); setEditEmail(student.email ?? ""); }}>แก้ไข</button>
            <button className="text-button subdued" onClick={() => void update(student, { archived: !student.archived })}>{student.archived ? "นำกลับมา" : "เก็บรายชื่อ"}</button>
            <button className="text-button danger" onClick={() => void remove(student)}>ลบนักเรียนถาวร</button>
            {passwordMode && student.passwordReady && !student.archived && <StudentPasswordResetLink
              classroomId={room.id} studentId={student.id} name={student.displayName} onError={onError}/>}
            {room.isTest && !student.archived && <TestStudentAccess classroomId={room.id} studentId={student.id} name={student.displayName} onError={onError}/>}
          </td>
        </>}</tr>)}</tbody>
      </table></div> : <Empty icon="♙" title="ยังไม่มีรายชื่อนักเรียน"
        detail={room.isTest ? "เพิ่มนักเรียนทดสอบจากแบบฟอร์มด้านบน" : "เพิ่มชื่อและรหัสนักเรียนจากแบบฟอร์มด้านบน"}/>}
    </section>
    {!room.isTest && <StudentRosterImport classroomId={room.id} students={students} onImported={async () => { await load(); await refresh(); }} onError={onError}/>}
  </>;
}

function SummaryPage({ rooms }: { rooms: Classroom[] }) {
  const [roomId, setRoomId] = useState(""); const room = rooms.find((item) => item.id === roomId);
  return <><PageHeading eyebrow="ภาพรวมการมาเรียน" title="สรุปการเข้าเรียน" detail="ดูบันทึกของนักเรียนในช่วงเวลาที่เลือก"/>{rooms.length ? <><label className="room-select">ห้องเรียน<select value={roomId} onChange={(e) => setRoomId(e.target.value)}><option value="">เลือกห้องเรียน</option>{rooms.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>{room && <RoomSummary room={room}/>}</> : <Empty icon="▦" title="ยังไม่มีห้องเรียน" detail="สร้างห้องเรียนและเพิ่มรายชื่อนักเรียนก่อนดูสรุป"/>}</>;
}
type SummaryStudent = { studentId: string; studentCode: string | null; studentNumber: number | null; displayName: string; present: number; absent: number; late: number; excused: number; visibleSeconds: number; archived: boolean };
function RoomSummary({ room }: { room: Classroom }) {
  const [from, setFrom] = useState(today); const [to, setTo] = useState(today); const [rows, setRows] = useState<SummaryStudent[]>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setRows([]); setError("");
    void api<{ students: SummaryStudent[] }>("/classrooms/" + room.id + "/summary?from=" + from + "&to=" + to, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setRows(result.students); })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "โหลดสรุปไม่สำเร็จ"); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [room.id, from, to, retry]);
  return <section className="panel"><header className="panel-heading"><div><p className="eyebrow">{room.name}</p><h2>สรุปผลการเข้าเรียน</h2><p className="muted">แสดงจำนวนรายการและเวลาเปิดหน้าเรียนในช่วงวันที่เลือก</p></div><div className="date-range"><label>ตั้งแต่<input type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)}/></label><label>ถึง<input type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)}/></label></div></header>{loading ? <p className="inline-loading"><i className="spinner"/>กำลังคำนวณ…</p> : error ? <p className="form-error" role="alert">{error} <button className="text-button" onClick={() => setRetry((value) => value + 1)}>ลองอีกครั้ง</button></p> : rows.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>เลขที่</th><th>นักเรียน</th><th>มาเรียน</th><th>ขาด</th><th>สาย</th><th>ลา</th><th>บันทึกแล้ว</th><th>เวลาเปิดหน้า (ชม.)</th></tr></thead><tbody>{rows.map((student) => <tr key={student.studentId}><td>{student.studentNumber ?? "—"}</td><td><strong>{student.displayName}</strong>{student.archived && <small> · เก็บรายชื่อแล้ว</small>}</td><td>{student.present}</td><td>{student.absent}</td><td>{student.late}</td><td>{student.excused}</td><td>{student.present + student.absent + student.late + student.excused}</td><td>{(Number(student.visibleSeconds) / 3600).toFixed(1)}</td></tr>)}</tbody></table></div> : <Empty icon="▤" title="ยังไม่มีข้อมูลในช่วงนี้" detail="เมื่อบันทึกการเข้าเรียนแล้ว สรุปจะแสดงที่นี่"/>}</section>;
}

type Teacher = { id: string; username: string; displayName: string; active: boolean };
function TeacherAdmin({ onError }: { onError: (message: string) => void }) {
  const [teachers, setTeachers] = useState<Teacher[]>([]); const [name, setName] = useState(""); const [username, setUsername] = useState(""); const [password, setPassword] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setTeachers(await api<Teacher[]>("/teachers")); } catch (reason) { onError(reason instanceof Error ? reason.message : "โหลดบัญชีไม่สำเร็จ"); } }, [onError]); useEffect(() => { void load(); }, [load]);
  async function create(event: FormEvent) { event.preventDefault(); setBusy(true); try { await api("/teachers", { method: "POST", body: JSON.stringify({ displayName: name, username, password }) }); setName(""); setUsername(""); setPassword(""); await load(); } catch (reason) { onError(reason instanceof Error ? reason.message : "สร้างบัญชีไม่สำเร็จ"); } finally { setBusy(false); } }
  async function active(teacher: Teacher) { try { await api("/teachers/" + teacher.id, { method: "PATCH", body: JSON.stringify({ active: !teacher.active }) }); await load(); } catch (reason) { onError(reason instanceof Error ? reason.message : "เปลี่ยนสถานะไม่สำเร็จ"); } }
  async function reset(teacher: Teacher) { const next = window.prompt("ตั้งรหัสผ่านใหม่ให้ " + teacher.displayName + " (อย่างน้อย 12 ตัวอักษร)"); if (!next) return; try { await api("/teachers/" + teacher.id + "/reset-password", { method: "POST", body: JSON.stringify({ password: next }) }); window.alert("เปลี่ยนรหัสผ่านแล้ว ครูต้องเข้าสู่ระบบใหม่"); } catch (reason) { onError(reason instanceof Error ? reason.message : "เปลี่ยนรหัสผ่านไม่สำเร็จ"); } }
  return <><PageHeading eyebrow="บัญชีผู้ใช้งาน" title="จัดการบัญชีครู" detail="สร้างบัญชีครูและดูแลการเข้าใช้งาน"/><section className="panel"><header className="panel-heading compact"><div><h2>เพิ่มบัญชีครู</h2><p className="muted">ส่งชื่อผู้ใช้และรหัสผ่านเริ่มต้นให้ครู</p></div></header><form className="teacher-form" onSubmit={create}><label>ชื่อที่แสดง<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required/></label><label>ชื่อผู้ใช้<input value={username} onChange={(e) => setUsername(e.target.value)} minLength={3} maxLength={40} required/></label><label>รหัสผ่านเริ่มต้น<input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={12} required/></label><Button disabled={busy || password.length < 12}>＋ สร้างบัญชีครู</Button></form></section><section className="panel"><header className="panel-heading compact"><div><p className="eyebrow">บัญชีที่สร้างแล้ว</p><h2>ครูในระบบ <small>{teachers.length} คน</small></h2></div></header>{teachers.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>ชื่อ</th><th>ชื่อผู้ใช้</th><th>สถานะ</th><th></th></tr></thead><tbody>{teachers.map((teacher) => <tr key={teacher.id}><td><strong>{teacher.displayName}</strong></td><td>{teacher.username}</td><td><span className={"student-state " + (teacher.active ? "" : "inactive")}>{teacher.active ? "ใช้งาน" : "ปิดบัญชี"}</span></td><td className="row-actions"><button className="text-button" onClick={() => void reset(teacher)}>ตั้งรหัสผ่านใหม่</button><button className="text-button subdued" onClick={() => void active(teacher)}>{teacher.active ? "ปิดบัญชี" : "เปิดบัญชี"}</button></td></tr>)}</tbody></table></div> : <Empty icon="♙" title="ยังไม่มีบัญชีครูเพิ่ม" detail="เพิ่มบัญชีจากแบบฟอร์มด้านบน"/>}</section></>;
}

export { App };
