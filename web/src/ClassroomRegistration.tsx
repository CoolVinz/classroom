import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ClassroomPasswordLogin } from "./ClassroomPassword";
import type { RegistrationMode, StudentAuthMode } from "../../src/classroom-entry";
import { api, ApiError } from "./api";
import "./classroom-registration.css";

type PublicRegistration = { mode: RegistrationMode; authMode?: StudentAuthMode; name?: string };
type Application = {
  id: string;
  studentCode: string;
  displayName: string;
  schoolEmail: string;
  createdAt: string;
  rosterMatch: { id: string; displayName: string; studentNumber: number | null; email: string | null; archived: boolean } | null;
};
type ReviewQueue = { mode: RegistrationMode; authMode: StudentAuthMode; requests: Application[] };

const errorMessage = (error: unknown) => error instanceof ApiError ? error.message : "เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่";
const applicationTime = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" });

export function ClassroomRegistration({ classroomId, login, retryAccess, fallback }: {
  classroomId: string; login?: ReactNode; retryAccess?: () => void; fallback: ReactNode;
}) {
  const path = `/public/classrooms/${classroomId}/registration`;
  const [info, setInfo] = useState<PublicRegistration | null>(null);
  const [status, setStatus] = useState<"loading" | "missing" | "ready" | "error">("loading");
  const [displayName, setName] = useState("");
  const [studentCode, setCode] = useState("");
  const [showLogin, setShowLogin] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const passwordMode = info?.authMode === "password";
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setStatus("loading");
    api<PublicRegistration>(path, { signal: controller.signal }).then((data) => {
      setInfo(data);
      if (data.mode === "paused" && data.authMode === "password") setShowLogin(true);
      setStatus("ready");
    }).catch((reason) => {
      if (!controller.signal.aborted) setStatus(reason instanceof ApiError && reason.status === 404 ? "missing" : "error");
    });
    return () => controller.abort();
  }, [path, attempt]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (passwordMode && password !== confirmation) { setError("รหัสผ่านที่กรอกไม่ตรงกัน"); return; }
    setError("");
    setBusy(true);
    try {
      await api(path, { method: "POST", body: JSON.stringify({ displayName, studentCode: studentCode.trim(), ...(passwordMode && { password }) }) });
      setPassword("");
      setConfirmation("");
      setSent(true);
    } catch (reason) {
      setError(errorMessage(reason));
      if (reason instanceof ApiError && reason.status === 409) setAttempt((index) => index + 1);
    } finally { setBusy(false); }
  }

  if (status === "missing") return fallback;
  if (status === "ready" && info?.mode === "roster") return login ?? fallback;
  if (showLogin && login && !passwordMode) return <>
    <div className="registration-back"><button className="back-link" type="button" onClick={() => setShowLogin(false)}>‹ กลับหน้าสมัคร</button></div>
    {login}
  </>;
  return <main className="public-lesson-page classroom-registration"><section className="panel learning-panel">
    <p className="eyebrow">สมัครเข้าห้องเรียน</p>
    <h1>{info?.name ?? "เข้าห้องเรียน"}</h1>
    {status === "loading" && <p role="status">กำลังโหลดข้อมูลห้องเรียน…</p>}
    {status === "error" && <p className="notice" role="alert">โหลดข้อมูลห้องเรียนไม่สำเร็จ <button className="text-button" type="button" onClick={() => setAttempt((index) => index + 1)}>ลองอีกครั้ง</button></p>}
    {status === "ready" && <>
      {new URLSearchParams(location.search).get("error") === "roster" && <p className="notice" role="alert">ยังเข้าห้องเรียนไม่ได้ กรุณาตรวจสอบการอนุมัติและบัญชี Google โรงเรียนกับคุณครู</p>}
      {passwordMode && showLogin ? <ClassroomPasswordLogin classroomId={classroomId}/>
        : sent ? <p className="registration-sent" role="status">ส่งคำขอแล้ว เมื่อครูอนุมัติ ให้กลับมาที่ลิงก์นี้แล้วเข้าสู่ระบบด้วย{passwordMode ? "รหัสนักเรียนและรหัสผ่านที่ตั้งไว้" : " Google ของโรงเรียน"}</p>
        : info?.mode === "open" ? <form className="form-stack registration-form" onSubmit={submit}>
          <label>ชื่อและนามสกุล<input autoComplete="name" maxLength={120} required value={displayName} onChange={(event) => setName(event.target.value)}/></label>
          <label>รหัสนักเรียน<input type="text" inputMode="numeric" pattern="[0-9]+" autoComplete="off"
            maxLength={50} required value={studentCode} onChange={(event) => setCode(event.target.value)}/></label>
          {passwordMode && <>
            <label>ตั้งรหัสผ่าน<input type="password" autoComplete="new-password" minLength={12} maxLength={200}
              required value={password} onChange={(event) => setPassword(event.target.value)}/><small>อย่างน้อย 12 ตัวอักษร</small></label>
            <label>ยืนยันรหัสผ่าน<input type="password" autoComplete="new-password" minLength={12} maxLength={200}
              required value={confirmation} onChange={(event) => setConfirmation(event.target.value)}/></label>
          </>}
          <button className="button button-primary" type="submit" disabled={busy || !displayName.trim()}>ส่งคำขอเข้าห้องเรียน</button>
        </form> : <p>ห้องเรียนนี้ปิดรับคำขอชั่วคราว</p>}
      {error && <p className="notice" role="alert">{error}</p>}
      <div className="registration-access">
        {passwordMode ? <button className="button button-quiet" type="button" onClick={() => { setError(""); setShowLogin(!showLogin); }}>
          {showLogin ? "‹ กลับหน้าสมัคร" : "อนุมัติแล้ว · เข้าสู่ระบบด้วยรหัสนักเรียน"}
        </button> : login && <button className="button button-quiet" type="button" onClick={() => setShowLogin(true)}>อนุมัติแล้ว · เข้าสู่ระบบด้วย Google</button>}
        {!passwordMode && retryAccess && <button className="button button-quiet" type="button" onClick={retryAccess}>ตรวจสอบสิทธิ์อีกครั้ง</button>}
        <a className="text-button" href="/">กลับหน้าหลัก</a>
      </div>
    </>}
  </section></main>;
}

export function ClassroomRegistrationQueue({ classroomId, onApproved }: { classroomId: string; onApproved: () => Promise<void> }) {
  const path = `/classrooms/${classroomId}/registration`;
  const [queue, setQueue] = useState<ReviewQueue | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    try { setQueue(await api<ReviewQueue>(path, { signal })); }
    catch (reason) { if (!signal?.aborted) setError(errorMessage(reason)); }
  }, [path]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function toggle(open: boolean) {
    setBusy(true);
    setError("");
    try {
      const { mode } = await api<{ mode: RegistrationMode }>(path, { method: "PUT", body: JSON.stringify({ open }) });
      setQueue((current) => current && { ...current, mode });
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }

  async function enablePassword() {
    if (!window.confirm("เปลี่ยนห้องเรียนนี้ให้ใช้รหัสนักเรียนและรหัสผ่านหรือไม่? หลังเปลี่ยน คุณครูเปิดรับสมัครได้จากหน้านี้")) return;
    setBusy(true);
    setError("");
    try {
      await api(path + "/enable-password", { method: "POST" });
      await load();
      await onApproved();
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }

  async function review(application: Application, approve: boolean) {
    if (!approve && !window.confirm(`ปฏิเสธคำขอของ “${application.displayName}” หรือไม่? นักเรียนสามารถส่งคำขอใหม่ได้`)) return;
    const passwordMode = queue?.authMode === "password";
    if (approve && passwordMode && !window.confirm(`ยืนยันว่าได้ตรวจสอบตัวตนของ “${application.displayName}” (รหัส ${application.studentCode}) กับผู้ส่งด้วยตนเองแล้วหรือไม่?`)) return;
    setBusy(true);
    setError("");
    const { rosterMatch } = application;
    const body = approve ? { approve, rosterMatch: rosterMatch && { id: rosterMatch.id, email: rosterMatch.email }, ...(passwordMode && { identityConfirmed: true }) } : { approve };
    try {
      await api(path + "/" + application.id, { method: "POST", body: JSON.stringify(body) });
      setQueue((current) => current && { ...current, requests: current.requests.filter(({ id }) => id !== application.id) });
      if (approve) await onApproved();
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }

  const title = queue?.mode === "open" ? "เปิดรับคำขอ" : queue?.mode === "paused" ? "พักรับคำขอ" : "ใช้รายชื่อที่ครูเพิ่ม";
  return <section className="panel registration-queue">
    <header className="panel-heading compact"><div>
      <h2>คำขอเข้าห้องเรียน {queue?.mode !== "roster" && !!queue?.requests.length && <span className="small-count">{queue.requests.length}</span>}</h2>
      {queue && <p className="muted">{title} · {queue.authMode === "password" ? "รหัสนักเรียนและรหัสผ่าน" : "บัญชี Google โรงเรียน"}</p>}
    </div><div className="registration-actions">
      {queue?.authMode === "google" && <button className="button button-quiet" type="button" disabled={busy}
        onClick={() => void enablePassword()}>ใช้รหัสนักเรียนและรหัสผ่าน</button>}
      {queue && <button className="button button-primary" type="button" disabled={busy} onClick={() => void toggle(queue.mode !== "open")}>
        {queue.mode === "open" ? "พักรับสมัคร" : queue.mode === "paused" ? "เปิดรับสมัครอีกครั้ง" : "เปิดรับสมัครเข้าห้องเรียน"}
      </button>}
      {queue?.mode !== "roster" && <button className="button button-quiet" type="button" disabled={busy} onClick={async () => {
        setBusy(true); setError(""); await load(); setBusy(false);
      }}>โหลดคำขอใหม่</button>}
    </div></header>
    <div className="registration-queue-body">
      {error && <p className="notice" role="alert">{error}</p>}
      {!queue ? !error && <p role="status">กำลังโหลดคำขอ…</p> : queue.mode === "roster"
        ? <p className="muted">เมื่อเปิดรับสมัคร นักเรียนใหม่ต้องได้รับอนุมัติก่อนเข้าห้องเรียน แชร์ลิงก์หรือ QR จากด้านบนของห้องเรียน</p>
        : queue.requests.length ? <ul className="registration-requests">{queue.requests.map((application) => <li key={application.id}>
          <div><strong>{application.displayName}</strong>
            <p>รหัส {application.studentCode} · {applicationTime.format(new Date(application.createdAt))}</p>
            {queue.authMode === "google" && <p className="muted">{application.schoolEmail}</p>}
            {application.rosterMatch ? <p className="muted">รายชื่อในห้อง {application.rosterMatch.displayName}
              {application.rosterMatch.studentNumber != null && ` · เลขที่ ${application.rosterMatch.studentNumber}`}
              {application.rosterMatch.archived && " · กู้คืนรายชื่อจากคลังก่อนอนุมัติ"}</p>
              : <p className="muted">เพิ่มรายชื่อใหม่เมื่ออนุมัติ</p>}
          </div>
          <div className="registration-actions">
            <button className="button button-primary" type="button" disabled={busy || application.rosterMatch?.archived}
              onClick={() => void review(application, true)}>อนุมัติ</button>
            <button className="button button-quiet" type="button" disabled={busy} onClick={() => void review(application, false)}>ปฏิเสธ</button>
          </div>
        </li>)}</ul> : <p className="muted">ยังไม่มีคำขอที่รอตรวจสอบ</p>}
    </div>
  </section>;
}
