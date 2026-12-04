import { useState } from "react";
import { api } from "./api";
import type { UtilityRoom } from "./ClassroomUtilities";
import { useToolAction, useToolResource } from "./utility-ui";

type Item = { id: string; tag: string; title: string; archived: boolean; revision: number };
type Loan = {
  id: string; itemId: string; classroomName: string; studentName: string | null; dueOn: string | null;
  borrowedAt: string; returnedAt: string | null; checkoutNote: string; returnNote: string;
};
type Repair = { id: string; itemId: string; itemTitle: string; issue: string; repairNote: string; openedAt: string; closedAt: string | null };
type Borrower = { id: string; displayName: string; studentNumber: number | null; archived: boolean };
const path = "/teacher-tools/equipment";
const newItem: Item = { id: "", tag: "", title: "", archived: false, revision: 0 };
const dateLabel = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeZone: "Asia/Bangkok" });
const showDate = (value: string) => dateLabel.format(new Date(value));

export function EquipmentTool({ room }: { room?: UtilityRoom }) {
  const inventory = useToolResource<{ items: Item[]; loans: Loan[]; maintenance: Repair[] }>(path);
  const roster = useToolResource<Borrower[]>(room ? "/classrooms/" + room.id + "/students" : "");
  const action = useToolAction();
  const [item, setItem] = useState(newItem);
  const [checkout, setCheckout] = useState<{ itemId: string; studentId: string; dueOn: string; note: string }>();
  const [returning, setReturning] = useState<{ id: string; note: string }>();
  const [reporting, setReporting] = useState("");
  const [issue, setIssue] = useState("");
  function saveItem(entry: Item) {
    void action.run(async () => {
      const { id, tag, title, archived, revision } = entry;
      await api(path + (id ? "/" + id : ""), {
        method: id ? "PUT" : "POST", body: JSON.stringify(id ? { tag, title, archived, revision } : { tag, title }),
      });
      if (id === item.id) setItem(newItem);
      inventory.reload();
    });
  }
  function borrow() {
    if (!checkout || !room) return;
    void action.run(async () => {
      await api(path + "/" + checkout.itemId + "/checkout", { method: "POST", body: JSON.stringify({
        classroomId: room.id, studentId: checkout.studentId, dueOn: checkout.dueOn || null, note: checkout.note,
      }) });
      setCheckout(undefined); inventory.reload();
    });
  }
  function returnItem() {
    if (!returning) return;
    void action.run(async () => {
      await api(path + "/loans/" + returning.id + "/return", { method: "POST", body: JSON.stringify({ note: returning.note }) });
      setReturning(undefined); inventory.reload();
    });
  }
  function reportIssue(itemId: string) {
    if (!issue.trim()) return;
    void action.run(async () => {
      await api(path + "/" + itemId + "/maintenance", { method: "POST", body: JSON.stringify({ issue }) });
      setReporting(""); setIssue(""); inventory.reload();
    });
  }
  function closeRepair(id: string) {
    const repairNote = window.prompt("บันทึกการซ่อมหรือวิธีแก้ไข", "");
    if (repairNote === null) return;
    void action.run(async () => {
      await api(path + "/maintenance/" + id + "/close", { method: "POST", body: JSON.stringify({ repairNote }) });
      inventory.reload();
    });
  }
  const loansByItem = new Map<string, Loan[]>();
  for (const loan of inventory.data?.loans ?? []) {
    const entries = loansByItem.get(loan.itemId) ?? [];
    entries.push(loan); loansByItem.set(loan.itemId, entries);
  }
  const repairsByItem = new Map<string, Repair[]>();
  for (const repair of inventory.data?.maintenance ?? []) {
    const entries = repairsByItem.get(repair.itemId) ?? [];
    entries.push(repair); repairsByItem.set(repair.itemId, entries);
  }
  return <section className="panel">
    <header className="panel-heading"><h2>ยืมคืนอุปกรณ์</h2><button className="button button-quiet" onClick={inventory.reload}>โหลดใหม่</button></header>
    <div className="tool-body">
      {(inventory.error || roster.error || action.error) && <p role="alert" className="form-error">{action.error || inventory.error || roster.error}</p>}
      <form className="tool-inline" onSubmit={(event) => { event.preventDefault(); saveItem(item); }}>
        <label>รหัสอุปกรณ์<input required maxLength={50} value={item.tag} disabled={action.busy} onChange={(event) => setItem({ ...item, tag: event.target.value })} /></label>
        <label>ชื่ออุปกรณ์<input required maxLength={120} value={item.title} disabled={action.busy} onChange={(event) => setItem({ ...item, title: event.target.value })} /></label>
        <button className="button button-primary" disabled={action.busy}>{item.id ? "บันทึกการแก้ไข" : "เพิ่มอุปกรณ์"}</button>
        {item.id && <button className="button button-quiet" type="button" onClick={() => setItem(newItem)}>ยกเลิก</button>}
      </form>
      {!inventory.data && !inventory.error && <p role="status">กำลังโหลด…</p>}
      {inventory.data?.items.length === 0 && <p className="muted">ยังไม่มีอุปกรณ์</p>}
      {inventory.data?.items.map((entry) => {
        const loans = loansByItem.get(entry.id) ?? [];
        const repairs = repairsByItem.get(entry.id) ?? [];
        const openRepair = repairs.find((repair) => !repair.closedAt);
        const open = loans.find((loan) => !loan.returnedAt);
        return <article className="tool-equipment" key={entry.id}>
          <div className="tool-row">
            <div><strong>{entry.tag} · {entry.title}</strong>
              <small>{open ? (open.studentName ?? "ลบนักเรียนแล้ว") + " · " + open.classroomName + (open.dueOn ? " · คืนภายใน " + showDate(open.dueOn) : "") : openRepair ? "อยู่ระหว่างซ่อม" : entry.archived ? "เก็บเข้าคลังแล้ว" : "พร้อมให้ยืม"}</small></div>
            <button className="button button-quiet" disabled={action.busy} onClick={() => setItem(entry)}>แก้ไขอุปกรณ์</button>
            {open ? <button className="button button-primary" disabled={action.busy} onClick={() => {
              setCheckout(undefined); setReturning({ id: open.id, note: "" });
            }}>รับคืน</button> : <>
              {!entry.archived && !openRepair && <button className="button button-primary" disabled={action.busy || !room || !roster.data?.some((s) => !s.archived)} onClick={() => {
                setReturning(undefined); setCheckout({ itemId: entry.id, studentId: "", dueOn: "", note: "" });
              }}>ให้ยืม</button>}
              <button className="button button-quiet" disabled={action.busy} onClick={() => saveItem({ ...entry, archived: !entry.archived })}>{entry.archived ? "นำกลับมาใช้" : "เก็บอุปกรณ์"}</button>
            </>}
          </div>
          {!entry.archived && <div className="tool-inline"><button className="text-button" disabled={action.busy || !!openRepair} onClick={() => { setReporting(reporting === entry.id ? "" : entry.id); setIssue(""); }}>แจ้งซ่อม</button>{openRepair && <button className="button button-quiet" disabled={action.busy} onClick={() => closeRepair(openRepair.id)}>ปิดงานซ่อม</button>}</div>}
          {reporting === entry.id && <form className="tool-stack" onSubmit={(event) => { event.preventDefault(); reportIssue(entry.id); }}><label>ปัญหาที่พบ<textarea required maxLength={1000} value={issue} disabled={action.busy} onChange={(event) => setIssue(event.target.value)} /></label><div className="tool-inline"><button className="button button-primary" disabled={action.busy || !issue.trim()}>บันทึกแจ้งซ่อม</button><button type="button" className="button button-quiet" disabled={action.busy} onClick={() => setReporting("")}>ยกเลิก</button></div></form>}
          {repairs.length > 0 && <details><summary>ประวัติซ่อม ({repairs.length})</summary><ul>{repairs.map((repair) => <li key={repair.id}><strong>{showDate(repair.openedAt)} · {repair.closedAt ? "ซ่อมเสร็จ " + showDate(repair.closedAt) : "กำลังซ่อม"}</strong><div>{repair.issue}</div>{repair.repairNote && <small>{repair.repairNote}</small>}</li>)}</ul></details>}
          {checkout?.itemId === entry.id && room && <form className="tool-stack" onSubmit={(event) => { event.preventDefault(); borrow(); }}>
            <strong>ให้ยืมในห้อง {room.name}</strong>
            <label>ผู้ยืม<select aria-label="เลือกผู้ยืม" required value={checkout.studentId} disabled={action.busy} onChange={(event) => setCheckout({ ...checkout, studentId: event.target.value })}>
              <option value="">เลือกนักเรียน</option>
              {roster.data?.filter((student) => !student.archived).map((student) => <option value={student.id} key={student.id}>
                {student.studentNumber ?? "—"} · {student.displayName}
              </option>)}
            </select></label>
            <label>กำหนดคืน<input type="date" value={checkout.dueOn} disabled={action.busy} onChange={(event) => setCheckout({ ...checkout, dueOn: event.target.value })} /></label>
            <label>สภาพก่อนยืม<textarea maxLength={500} value={checkout.note} disabled={action.busy} onChange={(event) => setCheckout({ ...checkout, note: event.target.value })} /></label>
            <div className="tool-inline"><button className="button button-primary" disabled={action.busy}>ยืนยันให้ยืม</button>
              <button type="button" className="button button-quiet" disabled={action.busy} onClick={() => setCheckout(undefined)}>ยกเลิก</button></div>
          </form>}
          {open && returning?.id === open.id && <form className="tool-stack" onSubmit={(event) => { event.preventDefault(); returnItem(); }}>
            <label>สภาพตอนคืน<textarea maxLength={500} value={returning.note} disabled={action.busy} onChange={(event) => setReturning({ ...returning, note: event.target.value })} /></label>
            <div className="tool-inline"><button className="button button-primary" disabled={action.busy}>บันทึกรับคืน</button>
              <button type="button" className="button button-quiet" disabled={action.busy} onClick={() => setReturning(undefined)}>ยกเลิก</button></div>
          </form>}
          {loans.length > 0 && <details><summary>ประวัติยืมคืน ({loans.length})</summary>
            <ul>{loans.map((loan) => <li key={loan.id}>
              <strong>{loan.studentName ?? "ลบนักเรียนแล้ว"} · {loan.classroomName}</strong>
              <div>ยืม {showDate(loan.borrowedAt)}{loan.dueOn ? " · กำหนดคืน " + showDate(loan.dueOn) : ""}
                {loan.returnedAt ? " · คืนแล้ว " + showDate(loan.returnedAt) : " · ยังไม่คืน"}</div>
              {loan.checkoutNote && <small className="tool-text">ก่อนยืม · {loan.checkoutNote}</small>}
              {loan.returnNote && <small className="tool-text">ตอนคืน · {loan.returnNote}</small>}
            </li>)}</ul>
          </details>}
        </article>;
      })}
    </div>
  </section>;
}
