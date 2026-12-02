import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "./api";

const message = (error: unknown) => error instanceof ApiError ? error.message : "เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่";

export function ClassroomPasswordLogin({ classroomId }: { classroomId: string }) {
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await api(`/auth/student/classrooms/${classroomId}/password`, {
        method: "POST", body: JSON.stringify({ studentCode: code, password }),
      });
      location.reload();
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  return <form className="form-stack registration-form" onSubmit={submit}>
    <label>รหัสนักเรียน<input type="text" inputMode="numeric" pattern="[0-9]+" autoComplete="username"
      maxLength={50} required value={code} onChange={(event) => setCode(event.target.value)}/></label>
    <label>รหัสผ่าน<input type="password" autoComplete="current-password" maxLength={200} required
      value={password} onChange={(event) => setPassword(event.target.value)}/></label>
    {error && <p className="notice" role="alert">{error}</p>}
    <button className="button button-primary" type="submit" disabled={busy}>{busy ? "กำลังเข้าสู่ระบบ…" : "เข้าสู่ห้องเรียน"}</button>
    <p className="muted">หากลืมรหัสผ่าน ให้ขอลิงก์ตั้งรหัสใหม่จากคุณครู</p>
  </form>;
}

export function ClassroomPasswordReset() {
  const [token] = useState(() => location.hash.slice(1));
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [classroomId, setClassroomId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { if (location.hash) history.replaceState(null, "", location.pathname); }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (password !== confirmation) { setError("รหัสผ่านที่กรอกไม่ตรงกัน"); return; }
    setError("");
    setBusy(true);
    try {
      const result = await api<{ classroomId: string }>("/auth/student/classroom-password-reset", {
        method: "POST", body: JSON.stringify({ token, password }),
      });
      setPassword("");
      setConfirmation("");
      setClassroomId(result.classroomId);
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  return <main className="login-page"><section className="login-card">
    <h1>ตั้งรหัสผ่านใหม่</h1>
    {classroomId ? <>
      <p role="status">บันทึกรหัสผ่านใหม่แล้ว</p>
      <a className="button button-primary" href={`/classrooms/${classroomId}/join`}>กลับไปเข้าสู่ห้องเรียน</a>
    </> : !/^[A-Za-z0-9_-]{43}$/.test(token) ? <p role="alert">กรุณาเปิดลิงก์ตั้งรหัสผ่านที่ได้รับจากคุณครู</p>
      : <form className="form-stack registration-form" onSubmit={submit}>
        <label>รหัสผ่านใหม่<input type="password" autoComplete="new-password" minLength={12} maxLength={200} required
          value={password} onChange={(event) => setPassword(event.target.value)}/><small>อย่างน้อย 12 ตัวอักษร</small></label>
        <label>ยืนยันรหัสผ่านใหม่<input type="password" autoComplete="new-password" minLength={12} maxLength={200} required
          value={confirmation} onChange={(event) => setConfirmation(event.target.value)}/></label>
        {error && <p className="notice" role="alert">{error}</p>}
        <button className="button button-primary" type="submit" disabled={busy}>{busy ? "กำลังบันทึก…" : "บันทึกรหัสผ่านใหม่"}</button>
      </form>}
  </section></main>;
}

export function StudentPasswordResetLink({ classroomId, studentId, name, onError }: {
  classroomId: string; studentId: string; name: string; onError: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function issue() {
    if (!window.confirm(`ยืนยันว่าตรวจสอบตัวตนของ “${name}” แล้วและต้องการสร้างลิงก์ตั้งรหัสผ่านใหม่หรือไม่?`)) return;
    setBusy(true);
    try {
      const { path } = await api<{ path: string }>(`/classrooms/${classroomId}/students/${studentId}/password-reset-link`, { method: "POST" });
      setUrl(location.origin + path);
      dialog.current?.showModal();
    } catch (reason) { onError(message(reason)); }
    finally { setBusy(false); }
  }

  return <>
    <button className="text-button" type="button" disabled={busy} onClick={() => void issue()}>สร้างลิงก์ตั้งรหัสผ่านใหม่</button>
    <dialog className="classroom-qr-dialog" ref={dialog} aria-label="ลิงก์ตั้งรหัสผ่านใหม่" onClose={() => { setUrl(""); setCopied(false); }}>
      <h2>{name}</h2>
      <p>ส่งลิงก์นี้ให้นักเรียนคนนี้โดยตรง ลิงก์ใช้ได้ครั้งเดียวภายใน 30 นาที</p>
      <label className="classroom-qr-link">ลิงก์ตั้งรหัสผ่านใหม่<input readOnly value={url} onFocus={(event) => event.currentTarget.select()}/></label>
      <div className="classroom-qr-actions">
        <button className="button button-quiet" type="button" onClick={async () => {
          try { await navigator.clipboard.writeText(url); setCopied(true); }
          catch { dialog.current?.querySelector("input")?.select(); }
        }}>{copied ? "คัดลอกแล้ว" : "คัดลอกลิงก์"}</button>
        <form method="dialog"><button className="button button-primary">ปิด</button></form>
      </div>
    </dialog>
  </>;
}
