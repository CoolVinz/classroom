import { useState } from "react";
import { api } from "./api";

type Duplicate = { id: string; originalName: string; createdAt: string; keepName: string; keepCreatedAt: string };
type Preview = { files: Duplicate[]; protectedCount: number };
const date = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" });

export function SubmissionDuplicates({ classroomId, assignmentId, studentId, teamId, student = false, disabled, onRemoved }: {
  classroomId: string; assignmentId: string; studentId?: string; teamId?: string; student?: boolean;
  disabled?: boolean; onRemoved: () => void | Promise<unknown>;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const path = (student ? "/student" : "") + `/classrooms/${classroomId}/assignments/${assignmentId}/submission-duplicates`;
  const options = (removeIds?: string[]) => ({ method: "POST", body: JSON.stringify({ studentId, teamId, removeIds }) });

  async function check() {
    setBusy(true); setMessage(""); setError(""); setPreview(null);
    try { setPreview(await api<Preview>(path, options())); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "ตรวจสอบไฟล์ซ้ำไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (!preview?.files.length) return;
    setBusy(true); setError("");
    try {
      const result = await api<{ removed: string[]; cleanupPending: boolean }>(path, options(preview.files.map(({ id }) => id)));
      setPreview(null);
      setMessage(`ลบไฟล์ซ้ำแล้ว ${result.removed.length} ไฟล์` + (result.cleanupPending ? " · ระบบจะเก็บกวาดไฟล์ที่ค้างเมื่อเริ่มระบบใหม่" : ""));
      await onRemoved();
    } catch (reason) {
      setPreview(null);
      setError(reason instanceof Error ? reason.message : "ลบไฟล์ซ้ำไม่สำเร็จ");
    } finally { setBusy(false); }
  }

  return <div className="submission-duplicates">
    <button type="button" className="button button-quiet" disabled={disabled || busy} onClick={() => void check()}>ลบไฟล์ซ้ำ</button>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {preview && <div className="assessment-published">
      {preview.protectedCount > 0 && <p>เก็บไฟล์ที่ใช้ในการตรวจงานหรือนิทรรศการไว้ {preview.protectedCount} ไฟล์</p>}
      {preview.files.length ? <>
        <p>ตรวจสอบ {preview.files.length} ไฟล์ที่จะลบถาวร</p>
        <ul>{preview.files.map((file) => <li key={file.id}>
          ลบ {file.originalName} · {date.format(new Date(file.createdAt))}<br/>
          เก็บ {file.keepName} · {date.format(new Date(file.keepCreatedAt))}
        </li>)}</ul>
        <div className="assignment-actions">
          <button type="button" className="button button-danger" disabled={disabled || busy} onClick={() => void remove()}>ยืนยันลบไฟล์ซ้ำ</button>
          <button type="button" className="button button-quiet" disabled={busy} onClick={() => setPreview(null)}>ยกเลิก</button>
        </div>
      </> : <p role="status">ไม่พบไฟล์ซ้ำที่ลบได้</p>}
    </div>}
  </div>;
}
