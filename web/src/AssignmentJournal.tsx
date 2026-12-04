import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "./api";

type Image = { id: string; name: string };
type Entry = { id: string; body: string; createdAt: string; updatedAt: string; images: Image[] };
const dateLabel = (value: string) => new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(new Date(value));

export function StudentAssignmentJournal({ classroomId, assignmentId, disabled }: { classroomId: string; assignmentId: string; disabled: boolean }) {
  const path = `/student/classrooms/${classroomId}/assignments/${assignmentId}/journal`;
  const [entries, setEntries] = useState<Entry[]>([]);
  const [body, setBody] = useState("");
  const [editing, setEditing] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setEntries(await api<Entry[]>(path)); setError(""); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "โหลดสมุดงานไม่สำเร็จ"); }
  }, [path]);
  useEffect(() => { void load(); }, [load]);
  async function save(event: FormEvent) {
    event.preventDefault(); if (!body.trim() || disabled) return; setBusy(true); setError("");
    try {
      await api(editing ? `${path}/${editing}` : path, { method: editing ? "PUT" : "POST", body: JSON.stringify({ body }) });
      setBody(""); setEditing(""); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "บันทึกไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  async function upload(entryId: string, input: HTMLInputElement) {
    const files = Array.from(input.files ?? []); if (!files.length) return;
    if (files.some((file) => file.size > 5 * 1024 * 1024 || !/\.(png|jpe?g)$/i.test(file.name))) { setError("เลือกรูป PNG หรือ JPEG ขนาดไม่เกิน 5 MB"); input.value = ""; return; }
    setBusy(true); setError("");
    try {
      for (const file of files) { const form = new FormData(); form.set("file", file); await api(`${path}/${entryId}/images`, { method: "POST", body: form }); }
      input.value = ""; await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "แนบรูปไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  async function remove(entry: Entry) {
    if (!window.confirm("ลบบันทึกความคืบหน้านี้และรูปแนบถาวรหรือไม่? ครูจะเปิดดูรายการนี้ไม่ได้")) return;
    setBusy(true); setError("");
    try { await api(`${path}/${entry.id}`, { method: "DELETE" }); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "ลบรายการไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  return <section className="student-submission-groups assignment-journal"><h3>สมุดบันทึกความคืบหน้า · เห็นเฉพาะคุณและครูประจำชั้น</h3>
    {error && <p className="form-error" role="alert">{error}</p>}
    <form className="tool-stack" onSubmit={(event) => void save(event)}><label>บันทึกสิ่งที่ทำหรือสิ่งที่ติดขัด<textarea rows={3} maxLength={5000} value={body} disabled={busy || disabled} onChange={(event) => setBody(event.target.value)} required/></label><div className="tool-inline"><button className="button button-primary" disabled={busy || disabled || !body.trim()}>{editing ? "บันทึกการแก้ไข" : "เพิ่มบันทึก"}</button>{editing && <button type="button" className="button button-quiet" disabled={busy} onClick={() => { setEditing(""); setBody(""); }}>ยกเลิก</button>}</div></form>
    {!entries.length && <p className="muted">ยังไม่มีบันทึกความคืบหน้า</p>}
    {entries.map((entry) => <article className="tool-equipment" key={entry.id}><small>{dateLabel(entry.createdAt)}{entry.updatedAt !== entry.createdAt ? ` · แก้ไข ${dateLabel(entry.updatedAt)}` : ""}</small><p className="assignment-instructions">{entry.body}</p><div className="journal-images">{entry.images.map((image) => <a href={`/api/student/files/${image.id}/content`} target="_blank" rel="noreferrer" key={image.id}><img src={`/api/student/files/${image.id}/content`} alt={image.name}/><span>{image.name}</span></a>)}</div><div className="tool-inline"><label className="text-button">แนบรูป<input type="file" accept=".png,.jpg,.jpeg" multiple disabled={busy || disabled} onChange={(event) => void upload(entry.id, event.currentTarget)}/></label><button type="button" className="text-button" disabled={busy || disabled} onClick={() => { setEditing(entry.id); setBody(entry.body); }}>แก้ไข</button><button type="button" className="text-button subdued" disabled={busy || disabled} onClick={() => void remove(entry)}>ลบ</button></div></article>)}
  </section>;
}

export function TeacherAssignmentJournal({ classroomId, assignmentId, studentId }: { classroomId: string; assignmentId: string; studentId: string }) {
  const path = `/classrooms/${classroomId}/assignments/${assignmentId}/students/${studentId}/journal`;
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { const controller = new AbortController(); void api<Entry[]>(path, { signal: controller.signal }).then(setEntries).catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "โหลดสมุดงานไม่สำเร็จ"); }); return () => controller.abort(); }, [path]);
  return <section className="teacher-journal"><h4>สมุดบันทึกความคืบหน้า</h4>{error && <p role="alert" className="form-error">{error}</p>}{!entries.length && !error && <p className="muted">ยังไม่มีบันทึก</p>}{entries.map((entry) => <article key={entry.id}><small>{dateLabel(entry.createdAt)}</small><p>{entry.body}</p><div className="journal-images">{entry.images.map((image) => <a href={`/api/files/${image.id}/content`} target="_blank" rel="noreferrer" key={image.id}><img src={`/api/files/${image.id}/content`} alt={image.name}/></a>)}</div></article>)}</section>;
}
