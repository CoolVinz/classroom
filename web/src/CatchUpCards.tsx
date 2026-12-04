import { useEffect, useState } from "react";
import { api } from "./api";
import type { UtilityRoom } from "./ClassroomUtilities";

type Student = { id: string; name: string; number: number | null; absent: boolean };
type Choice = { id: string; title: string };
type Card = { id: string; attendanceDate: string; title: string; instructions: string; revision: number; withdrawnAt: string | null; studentIds: string[]; assignmentIds: string[]; lessonIds: string[] };
type Data = { students: Student[]; assignments: Choice[]; lessons: Choice[]; cards: Card[] };
const bangkokToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());

export function CatchUpCards({ room }: { room: UtilityRoom }) {
  const [day, setDay] = useState(bangkokToday());
  const [data, setData] = useState<Data>();
  const [title, setTitle] = useState("งานติดตาม");
  const [instructions, setInstructions] = useState("");
  const [studentIds, setStudentIds] = useState<string[]>([]);
  const [assignmentIds, setAssignmentIds] = useState<string[]>([]);
  const [lessonIds, setLessonIds] = useState<string[]>([]);
  const [editing, setEditing] = useState<Card>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    try { setData(await api<Data>(`/classrooms/${room.id}/tools/catch-up?day=${day}`)); setError(""); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "โหลดบัตรติดตามงานไม่สำเร็จ"); }
  }
  useEffect(() => { void load(); }, [room.id, day]);
  function toggle(values: string[], id: string, set: (next: string[]) => void) { set(values.includes(id) ? values.filter((value) => value !== id) : [...values, id]); }
  function edit(card: Card) {
    setEditing(card); setTitle(card.title); setInstructions(card.instructions); setDay(card.attendanceDate);
    setStudentIds(card.studentIds); setAssignmentIds(card.assignmentIds); setLessonIds(card.lessonIds);
  }
  function reset() { setEditing(undefined); setTitle("งานติดตาม"); setInstructions(""); setStudentIds([]); setAssignmentIds([]); setLessonIds([]); }
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    const body = { attendanceDate: day, title, instructions, studentIds, assignmentIds, lessonIds };
    try {
      await api(`/classrooms/${room.id}/tools/catch-up${editing ? "/" + editing.id : ""}`, {
        method: editing ? "PUT" : "POST", body: JSON.stringify(editing ? { ...body, revision: editing.revision } : body),
      });
      reset(); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "บันทึกบัตรไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  async function withdraw(card: Card) {
    if (!window.confirm(`ถอนบัตร “${card.title}” จากนักเรียนหรือไม่?`)) return;
    setBusy(true); setError("");
    try { await api(`/classrooms/${room.id}/tools/catch-up/${card.id}`, { method: "DELETE" }); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "ถอนบัตรไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  return <section className="panel"><header className="panel-heading compact"><div><p className="eyebrow">ส่งงานที่ต้องตามให้ตรงคน</p><h2>บัตรติดตามงาน</h2></div><button className="text-button" onClick={() => void load()}>โหลดใหม่</button></header>
    {error && <p className="form-error" role="alert">{error}</p>}
    <form className="tool-stack" onSubmit={(event) => void save(event)}>
      <label>วันที่ดูรายชื่อขาด<input type="date" value={day} onChange={(event) => setDay(event.target.value)} required/></label>
      <label>ชื่อบัตร<input maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} required/></label>
      <label>คำแนะนำ<textarea maxLength={2000} rows={3} value={instructions} onChange={(event) => setInstructions(event.target.value)}/></label>
      <fieldset><legend>ผู้รับ {studentIds.length} คน</legend><div className="catchup-choices">{data?.students.map((student) => <label key={student.id}><input type="checkbox" checked={studentIds.includes(student.id)} disabled={busy} onChange={() => toggle(studentIds, student.id, setStudentIds)}/>{student.number ?? "—"} · {student.name}{student.absent && studentIds.includes(student.id) ? " · ขาดเรียน" : student.absent ? " · แนะนำ: ขาดเรียน" : ""}</label>)}</div><button type="button" className="text-button" onClick={() => setStudentIds((data?.students.filter((s) => s.absent).map((s) => s.id) ?? []))}>เลือกผู้ขาดเรียน {day}</button></fieldset>
      <fieldset><legend>งานที่ต้องทำ</legend><div className="catchup-choices">{data?.assignments.map((item) => <label key={item.id}><input type="checkbox" checked={assignmentIds.includes(item.id)} disabled={busy} onChange={() => toggle(assignmentIds, item.id, setAssignmentIds)}/>{item.title}</label>)}</div></fieldset>
      <fieldset><legend>บทเรียนให้อ่าน</legend><div className="catchup-choices">{data?.lessons.map((item) => <label key={item.id}><input type="checkbox" checked={lessonIds.includes(item.id)} disabled={busy} onChange={() => toggle(lessonIds, item.id, setLessonIds)}/>{item.title}</label>)}</div></fieldset>
      <div className="tool-inline"><button className="button button-primary" disabled={busy || !title.trim() || !studentIds.length}>{busy ? "กำลังบันทึก…" : editing ? "บันทึกการแก้ไข" : "ส่งบัตรให้นักเรียน"}</button>{editing && <button type="button" className="button button-quiet" disabled={busy} onClick={reset}>ยกเลิก</button>}</div>
    </form>
    <h3>บัตรเดิม</h3>{data?.cards.map((card) => <article className="tool-equipment" key={card.id}><strong>{card.title}</strong><small>{card.attendanceDate} · {card.studentIds.length} คน{card.withdrawnAt ? " · ถอนแล้ว" : " · ส่งแล้ว"}</small>{!card.withdrawnAt && <div className="tool-inline"><button className="button button-quiet" disabled={busy} onClick={() => edit(card)}>แก้ไข</button><button className="button button-quiet" disabled={busy} onClick={() => void withdraw(card)}>ถอนบัตร</button></div>}</article>)}
  </section>;
}

export function StudentCatchUpCards({ onOpenAssignment }: { onOpenAssignment: (classroomId: string, assignmentId: string) => void }) {
  const [cards, setCards] = useState<{ id: string; classroomId: string; classroomName: string; attendanceDate: string; title: string; instructions: string; items: { kind: "assignment" | "lesson"; id: string; title: string }[] }[]>([]);
  useEffect(() => { void api<typeof cards>("/student/catch-up-cards").then(setCards).catch(() => setCards([])); }, []);
  if (!cards.length) return null;
  return <section className="panel"><header className="panel-heading compact"><div><p className="eyebrow">สำหรับคุณ</p><h2>งานติดตามจากครู</h2></div></header>{cards.map((card) => <article className="tool-equipment" key={card.id}><strong>{card.title}</strong><small>{card.classroomName} · {card.attendanceDate}</small>{card.instructions && <p>{card.instructions}</p>}<ul>{card.items.map((item) => <li key={item.kind + item.id}>{item.kind === "lesson" ? <a href={`/lessons/${item.id}`}>{item.title}</a> : <button className="text-button" onClick={() => onOpenAssignment(card.classroomId, item.id)}>{item.title}</button>}</li>)}</ul></article>)}</section>;
}
