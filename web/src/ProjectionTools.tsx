import { useEffect, useState, type FormEvent } from "react";
import { countdownLabel, countdownRemaining, type Countdown } from "../../src/utility-timing";
import { api } from "./api";
import type { UtilityRoom } from "./ClassroomUtilities";
import { toolError, ToolProjector, useToolResource } from "./utility-ui";

const presetTimer = (minutes: number): Countdown => ({ durationMs: minutes * 60_000, remainingMs: minutes * 60_000, endsAt: null });

export function useToolClock(endAt: number | null) {
  const [, tick] = useState(Date.now);
  useEffect(() => {
    if (endAt === null || endAt <= Date.now()) return;
    const interval = window.setInterval(() => {
      const now = Date.now();
      tick(now);
      if (now >= endAt) window.clearInterval(interval);
    }, 200);
    const catchUp = () => tick(Date.now());
    document.addEventListener("visibilitychange", catchUp);
    return () => { window.clearInterval(interval); document.removeEventListener("visibilitychange", catchUp); };
  }, [endAt]);
  return Date.now();
}

export function CountdownTool({ teacherId }: { teacherId: string }) {
  const key = "classroom:countdown:" + teacherId;
  const [timer, setTimer] = useState<Countdown>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? "null") as Countdown | null;
      if (saved && Number.isInteger(saved.durationMs) && saved.durationMs >= 60_000 && saved.durationMs <= 7_200_000 &&
        Number.isFinite(saved.remainingMs) && saved.remainingMs >= 0 && saved.remainingMs <= saved.durationMs &&
        (saved.endsAt === null || Number.isFinite(saved.endsAt))) return saved;
    } catch { /* The timer also works without browser storage. */ }
    return presetTimer(5);
  });
  const [custom, setCustom] = useState(String(timer.durationMs / 60_000));
  const remaining = countdownRemaining(timer, useToolClock(timer.endsAt));
  const running = timer.endsAt !== null && remaining > 0;
  function update(next: Countdown) {
    setTimer(next);
    try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep the current countdown in memory. */ }
  }
  function choose(minutes: number) { update(presetTimer(minutes)); setCustom(String(minutes)); }
  function toggle() {
    const now = Date.now();
    const current = countdownRemaining(timer, now);
    if (running && current) update({ ...timer, remainingMs: current, endsAt: null });
    else update({ ...timer, endsAt: now + (current || timer.durationMs) });
  }
  const display = <div className={remaining === 0 ? "tool-countdown finished" : "tool-countdown"}>
    <span role="timer">{countdownLabel(remaining)}</span>{remaining === 0 && <strong role="status">หมดเวลา</strong>}
  </div>;
  return <section className="panel">
    <header className="panel-heading"><h2>จับเวลาถอยหลัง</h2></header>
    <div className="tool-body">
      {display}
      <div className="tool-inline">
        {[1, 3, 5, 10].map((minutes) => <button key={minutes} className="button button-quiet" onClick={() => choose(minutes)}>{minutes} นาที</button>)}
      </div>
      <form className="tool-inline" onSubmit={(event) => { event.preventDefault(); choose(Number(custom)); }}>
        <label>กำหนดนาที<input type="number" min={1} max={120} step={1} value={custom} required onChange={(event) => setCustom(event.target.value)} /></label>
        <button className="button button-quiet">ตั้งเวลา</button>
      </form>
      <div className="tool-inline">
        <button className="button button-primary" onClick={toggle}>{running ? "พัก" : remaining && remaining !== timer.durationMs ? "เล่นต่อ" : "เริ่ม"}</button>
        <button className="button button-quiet" onClick={() => choose(timer.durationMs / 60_000)}>เริ่มใหม่</button>
        <ToolProjector title="จับเวลาถอยหลัง">{display}</ToolProjector>
      </div>
    </div>
  </section>;
}

type Board = { title: string; agenda: string; instructions: string; prompt: string; revision: number };
const boardFields = [
  ["title", "หัวข้อ", 120], ["agenda", "แผนวันนี้", 4000], ["instructions", "คำแนะนำ", 4000], ["prompt", "คำถามเปิดบทเรียน", 1000],
] as const;

export function ProjectorBoard({ room }: { room: UtilityRoom }) {
  const path = "/classrooms/" + room.id + "/tools/board";
  const resource = useToolResource<Board>(path);
  const [draft, setDraft] = useState<Board>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const board = draft ?? resource.data;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!board) return;
    setBusy(true); setError(""); setNotice("");
    try {
      setDraft(await api<Board>(path, { method: "PUT", body: JSON.stringify(board) }));
      setNotice("บันทึกกระดานแล้ว");
      resource.reload();
    } catch (reason) { setError(toolError(reason)); }
    finally { setBusy(false); }
  }
  return <section className="panel">
    <header className="panel-heading"><h2>กระดานฉาย · {room.name}</h2>
      <button className="button button-quiet" disabled={busy} onClick={() => {
        if (draft && !window.confirm("โหลดกระดานที่บันทึกไว้หรือไม่?")) return;
        setDraft(undefined); setError(""); setNotice(""); resource.reload();
      }}>โหลดใหม่</button></header>
    <div className="tool-body">
      {(error || resource.error) && <p className="form-error" role="alert">{error || resource.error}</p>}
      {notice && <p role="status">{notice}</p>}
      {board ? <form className="tool-stack" onSubmit={(event) => void save(event)}>
        {boardFields.map(([field, label, maxLength]) => <label key={field}>{label}
          {field === "title" ? <input value={board[field]} maxLength={maxLength} disabled={busy} onChange={(event) => setDraft({ ...board, [field]: event.target.value })} />
            : <textarea rows={field === "prompt" ? 2 : 4} value={board[field]} maxLength={maxLength} disabled={busy} onChange={(event) => setDraft({ ...board, [field]: event.target.value })} />}
        </label>)}
        <div className="tool-inline">
          <button className="button button-primary" disabled={busy}>บันทึกกระดาน</button>
          <ToolProjector title={board.title || room.name}>
            <div className="tool-board">{boardFields.slice(1).map(([field, label]) => board[field] &&
              <section key={field}><h3>{label}</h3><p>{board[field]}</p></section>)}</div>
          </ToolProjector>
        </div>
      </form> : !resource.error && <p role="status">กำลังโหลด…</p>}
    </div>
  </section>;
}
