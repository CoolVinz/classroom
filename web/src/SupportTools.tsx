import { useState } from "react";
import { api } from "./api";
import { useToolResource, useToolAction } from "./utility-ui";
import type { UtilityRoom } from "./ClassroomUtilities";
import "./classroom-utilities.css";

type Snippet = { id: string; title: string; feedback: string; revision: number };
const feedbackPath = "/teacher-tools/feedback";
const emptySnippet = { id: "", title: "", feedback: "", revision: 0 };

export function FeedbackBank() {
  const library = useToolResource<Snippet[]>(feedbackPath);
  const action = useToolAction();
  const [draft, setDraft] = useState(emptySnippet);
  function save() {
    const { id, title, feedback, revision } = draft;
    void action.run(async () => {
      await api(feedbackPath + (id ? "/" + id : ""), {
        method: id ? "PUT" : "POST", body: JSON.stringify({ title, feedback, ...(id ? { revision } : {}) }),
      });
      setDraft(emptySnippet);
      library.reload();
    });
  }
  function remove(item: Snippet) {
    if (!window.confirm("ลบ “" + item.title + "” จากคลังข้อความหรือไม่?")) return;
    void action.run(async () => {
      await api(feedbackPath + "/" + item.id, { method: "DELETE", body: JSON.stringify({ revision: item.revision }) });
      if (draft.id === item.id) setDraft(emptySnippet);
      library.reload();
    });
  }
  return <section className="panel">
    <header className="panel-heading"><h2>คลังข้อความให้คะแนน</h2><button className="button button-quiet" onClick={library.reload}>โหลดใหม่</button></header>
    <div className="tool-body">
      {(action.error || library.error) && <p role="alert" className="form-error">{action.error || library.error}</p>}
      <form className="tool-stack" onSubmit={(event) => { event.preventDefault(); save(); }}>
        <label>ชื่อข้อความ<input required maxLength={120} value={draft.title} disabled={action.busy} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
        <label>ข้อความความคิดเห็น<textarea required maxLength={5000} rows={3} value={draft.feedback} disabled={action.busy} onChange={(event) => setDraft({ ...draft, feedback: event.target.value })} /></label>
        <div className="tool-inline"><button className="button button-primary" disabled={action.busy}>{draft.id ? "บันทึกการแก้ไข" : "เพิ่มข้อความ"}</button>
          {draft.id && <button className="button button-quiet" type="button" disabled={action.busy} onClick={() => setDraft(emptySnippet)}>ยกเลิก</button>}</div>
      </form>
      {library.data?.length === 0 && <p className="muted">ยังไม่มีข้อความที่บันทึก</p>}
      {library.data?.map((item) => <div className="tool-row" key={item.id}>
        <div><strong>{item.title}</strong><small className="tool-text">{item.feedback}</small></div>
        <button className="button button-quiet" disabled={action.busy} onClick={() => setDraft(item)}>แก้ไข</button>
        <button className="button button-danger" disabled={action.busy} onClick={() => remove(item)}>ลบ</button>
      </div>)}
    </div>
  </section>;
}

export function FeedbackInsert({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled: boolean }) {
  const library = useToolResource<Snippet[]>(feedbackPath);
  const [selection, setSelection] = useState("");
  const item = library.data?.find(({ id }) => id === selection);
  const appended = item ? [value, item.feedback].filter(Boolean).join("\n") : value;
  return <div className="assessment-actions">
    {library.error ? <button className="text-button" type="button" onClick={library.reload}>ลองโหลดคลังข้อความอีกครั้ง</button>
      : library.data?.length ? <>
        <label>คลังความคิดเห็น<select value={selection} disabled={disabled} onChange={(event) => setSelection(event.target.value)}>
          <option value="">เลือกข้อความ</option>{library.data.map((entry) => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
        </select></label>
        <button className="button button-quiet" type="button" disabled={disabled || !item || appended.length > 5000} onClick={() => {
          onChange(appended); setSelection("");
        }}>ต่อท้ายความคิดเห็น</button>
        {appended.length > 5000 && <small>ความคิดเห็นยาวเกิน 5,000 ตัวอักษร</small>}
      </> : null}
  </div>;
}

type Queue = { open: boolean; requests: { id: string; status: "waiting" | "helping"; displayName: string; studentNumber: number | null }[] };

export function HelpQueue({ room }: { room: UtilityRoom }) {
  const path = "/classrooms/" + room.id + "/tools/help";
  const queue = useToolResource<Queue>(path, 4000);
  const action = useToolAction();
  function change(url: string, method: string, body: object) {
    void action.run(async () => { await api(url, { method, body: JSON.stringify(body) }); queue.reload(); });
  }
  return <section className="panel">
    <header className="panel-heading"><h2>คิวขอความช่วยเหลือ · {room.name}</h2></header>
    <div className="tool-body">
      {(queue.error || action.error) && <p role="alert" className="form-error">{action.error || queue.error}</p>}
      {queue.data ? <>
        <div className="tool-inline">
          <p role="status">{queue.data.open ? "เปิดรับคำขออยู่" : "ปิดรับคำขอใหม่"}</p>
          <button className="button button-primary" disabled={action.busy} onClick={() => change(path, "PUT", { open: !queue.data?.open })}>{queue.data.open ? "ปิดคิว" : "เปิดคิว"}</button>
        </div>
        {queue.data.requests.length === 0 && <p className="muted">ยังไม่มีคำขอ</p>}
        {queue.data.requests.map((item) => <div className="tool-row" key={item.id}>
          <div><strong>{item.studentNumber === null ? "" : item.studentNumber + " · "}{item.displayName}</strong>
            <small>{item.status === "waiting" ? "กำลังรอ" : "กำลังช่วย"}</small></div>
          {item.status === "waiting" && <button className="button button-quiet" disabled={action.busy} onClick={() => change(path + "/" + item.id, "PATCH", { status: "helping" })}>เริ่มช่วย</button>}
          <button className="button button-quiet" disabled={action.busy} onClick={() => change(path + "/" + item.id, "PATCH", { status: "resolved" })}>ช่วยเสร็จแล้ว</button>
        </div>)}
      </> : !queue.error && <p role="status">กำลังโหลด…</p>}
    </div>
  </section>;
}

export function StudentHelpQueue({ classroomId, classroomName }: { classroomId: string; classroomName: string }) {
  const path = "/student/classrooms/" + classroomId + "/help";
  const queue = useToolResource<{ open: boolean; status: "waiting" | "helping" | null; position: number | null }>(path, 5000);
  const action = useToolAction();
  const state = queue.data;
  if (!state || (!state.open && !state.status && !action.error)) return null;
  return <section className="panel">
    <header className="panel-heading"><div><h2>ขอความช่วยเหลือจากครู</h2><p className="muted">{classroomName}</p></div></header>
    <div className="tool-body">
      {(action.error || queue.error) && <p role="alert" className="form-error">{action.error || queue.error}</p>}
      {state.status && <p role="status">{state.status === "waiting" ? "คิวที่ " + state.position : "ครูกำลังเข้ามาช่วย"}</p>}
      <button className="button button-quiet" disabled={action.busy || (!state.open && !state.status)} onClick={() => {
        void action.run(async () => { await api(path, { method: state.status ? "DELETE" : "POST" }); queue.reload(); });
      }}>{state.status ? "ถอนคำขอ" : "ขอความช่วยเหลือ"}</button>
    </div>
  </section>;
}

export function SubmissionChecklist({ items }: { items: string[] }) {
  const [checked, setChecked] = useState<string[]>([]);
  return <fieldset className="submission-checklist">
    <legend>ตรวจงานก่อนส่ง</legend>
    {items.map((item) => <label key={item}><input type="checkbox" checked={checked.includes(item)} onChange={(event) => {
      setChecked(event.target.checked ? [...checked, item] : checked.filter((value) => value !== item));
    }} />{item}</label>)}
  </fieldset>;
}

export function checklistFromText(text: string) {
  const items = [...new Set(text.split(/\r?\n/).map((item) => item.trim()).filter(Boolean))];
  if (items.length > 12 || items.some((item) => item.length > 120)) {
    throw new Error("รายการตรวจก่อนส่งมีได้ไม่เกิน 12 ข้อ ข้อละไม่เกิน 120 ตัวอักษร");
  }
  return items;
}

export function ChecklistField({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  return <label>รายการตรวจก่อนส่ง<textarea value={value} rows={3} maxLength={1452} disabled={disabled}
    placeholder="หนึ่งข้อต่อบรรทัด" onChange={(event) => onChange(event.target.value)} /></label>;
}

export function ChecklistTool({ room }: { room: UtilityRoom }) {
  const path = "/classrooms/" + room.id + "/assignments";
  const assignments = useToolResource<{ id: string; title: string; archived: boolean; submissionChecklist: string[] }[]>(path);
  const action = useToolAction();
  const [id, setId] = useState("");
  const [draft, setDraft] = useState<string>();
  const [saved, setSaved] = useState(false);
  const active = assignments.data?.filter(({ archived }) => !archived) ?? [];
  const assignment = active.find((entry) => entry.id === id) ?? active[0];
  const text = draft ?? assignment?.submissionChecklist.join("\n") ?? "";
  return <section className="panel">
    <header className="panel-heading"><h2>รายการตรวจก่อนส่ง · {room.name}</h2></header>
    <div className="tool-body">
      {(assignments.error || action.error) && <p className="form-error" role="alert">{action.error || assignments.error}</p>}
      {saved && <p role="status">บันทึกรายการตรวจแล้ว</p>}
      {assignment ? <form className="tool-stack" onSubmit={(event) => {
        event.preventDefault();
        void action.run(async () => {
          await api(path + "/" + assignment.id, { method: "PATCH", body: JSON.stringify({ submissionChecklist: checklistFromText(text) }) });
          setSaved(true); assignments.reload();
        });
      }}>
        <label>งาน<select aria-label="เลือกงานสำหรับรายการตรวจ" value={assignment.id} disabled={action.busy}
          onChange={(event) => { setId(event.target.value); setDraft(undefined); setSaved(false); }}>
          {active.map((entry) => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
        </select></label>
        <ChecklistField value={text} disabled={action.busy} onChange={(value) => { setDraft(value); setSaved(false); }} />
        <div><button className="button button-primary" disabled={action.busy}>บันทึกรายการตรวจ</button></div>
      </form> : assignments.data ? <p className="muted">ไม่มีงานที่เปิดอยู่</p> : !assignments.error && <p role="status">กำลังโหลด…</p>}
    </div>
  </section>;
}
