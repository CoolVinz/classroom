import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { shuffleIds } from "../../src/group-allocation";
import { drawBatch, drawLimit, readDrawHistory, remainingDrawIds, type DrawBatch, type DrawHistory, type DrawMode } from "../../src/random-picker";
import { api } from "./api";
import { AvatarSprite } from "./AvatarSprite";
import type { AvatarAppearance } from "./avatar-appearance";
import "./random-picker.css";

type Student = { id: string; name: string; number: number | null; appearance: AvatarAppearance | null };
type GroupSet = { id: string; title: string; groups: { id: string; name: string; members: string[] }[] };
type PickerData = { students: Student[]; sets: GroupSet[] };
type Entry = { id: string; name: string; members: Student[] };
type Pool = "students" | "groups" | "temporary";
const styles = {
  wheel: "วงล้อชื่อ (Name Wheel)", shuffle: "สลับตัวละคร (Avatar Shuffle)",
  race: "แข่งวิ่ง (Avatar Race)", boxes: "กล่องสุ่ม (Mystery Boxes)",
};
type Style = keyof typeof styles;
const colors = ["#2c7567", "#8b4c73", "#445d91", "#8a621e", "#285c71", "#974f43"];

function EntrySprites({ entry }: { entry: Entry }) {
  return <div className="picker-sprites">{entry.members.slice(0, 3).map((member) =>
    <AvatarSprite key={member.id} className="picker-sprite" appearance={member.appearance}/>)}</div>;
}

function Reveal({ style, sample, winnerId }: { style: Style; sample: Entry[]; winnerId: string }) {
  const winnerIndex = sample.findIndex(({ id }) => id === winnerId);
  const wheelColors = colors.slice(0, sample.length).map((color, index) => `${color} ${index / sample.length * 100}% ${(index + 1) / sample.length * 100}%`).join(", ");
  return <div className={`picker-animation picker-animation-${style}`} aria-hidden="true">
    {style === "wheel" ? <div className="picker-wheel">
      <div className="picker-wheel-marker"/>
      <div className="picker-wheel-disc" style={{
        background: sample.length === 1 ? colors[0] : `conic-gradient(from ${-180 / sample.length}deg, ${wheelColors})`,
        "--spin": `${1080 - 360 * winnerIndex / sample.length}deg`,
      } as CSSProperties}>
        {sample.map((entry, index) => {
          const angle = index / sample.length * Math.PI * 2;
          return <span key={entry.id} style={{ left: `${50 + Math.sin(angle) * 32}%`, top: `${50 - Math.cos(angle) * 35}%` }}>{entry.name}</span>;
        })}
      </div>
    </div> : style === "race" ? <div className="picker-race">
      {sample.map((entry, index) => <div className="picker-lane" key={entry.id}>
        <div className={`picker-runner${index === winnerIndex ? " first" : ""}`} style={{ "--distance": `${index === winnerIndex ? 80 : 72 - index * 7}%` } as CSSProperties}>
          <EntrySprites entry={entry}/><span>{entry.name}</span>
        </div>
      </div>)}
    </div> : style === "shuffle" ? <div className="picker-shuffle">
      {[...sample.filter(({ id }) => id !== winnerId), sample[winnerIndex]!].map((entry, index) => <div className="picker-shuffle-card" key={entry.id}
        style={{ "--step": index, "--hold": index === sample.length - 1 ? 1 : 0 } as CSSProperties}>
        <EntrySprites entry={entry}/><strong>{entry.name}</strong>
      </div>)}
    </div> : <div className="picker-boxes">{sample.map((entry, index) =>
      <div className="picker-box" key={entry.id} style={{ "--box-color": colors[index], "--delay": `${index * 110}ms` } as CSSProperties}><i/></div>)}</div>}
  </div>;
}

export default function RandomPicker({ classroomId, classroomName, teacherId }: { classroomId: string; classroomName: string; teacherId: string }) {
  const storageKey = `classroom:random-picker:v1:${teacherId}:${classroomId}`;
  const [data, setData] = useState<PickerData | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [pool, setPool] = useState<Pool>("students");
  const [setId, setSetId] = useState("");
  const [style, setStyle] = useState<Style>("wheel");
  const [teamMode, setTeamMode] = useState<"sized" | "balanced">("sized");
  const [size, setSize] = useState("3");
  const [count, setCount] = useState("1");
  const [history, setHistory] = useState<DrawHistory>(() => {
    try { return readDrawHistory(localStorage.getItem(storageKey)); } catch { return {}; }
  });
  const [storageError, setStorageError] = useState(false);
  const [animation, setAnimation] = useState<{ sample: Entry[]; winnerId: string } | null>(null);
  const [fullscreen, setFullscreen] = useState<"native" | "window" | null>(null);
  const panel = useRef<HTMLElement>(null);
  const revealButton = useRef<HTMLButtonElement>(null);
  const loading = !data && !error;

  useEffect(() => {
    const controller = new AbortController();
    setData(null); setError("");
    void api<PickerData>(`/classrooms/${classroomId}/random-picker`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setData(result); })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "โหลดรายชื่อสำหรับการสุ่มไม่สำเร็จ"); });
    return () => controller.abort();
  }, [classroomId, retry]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey) setHistory(readDrawHistory(event.newValue));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storageKey]);
  useEffect(() => {
    if (!animation) return;
    const timer = window.setTimeout(() => setAnimation(null), 2300);
    return () => window.clearTimeout(timer);
  }, [animation]);
  useEffect(() => {
    const change = () => setFullscreen((current) => document.fullscreenElement === panel.current ? "native" : current === "native" ? null : current);
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setFullscreen((current) => current === "window" ? null : current); };
    document.addEventListener("fullscreenchange", change);
    window.addEventListener("keydown", escape);
    return () => { document.removeEventListener("fullscreenchange", change); window.removeEventListener("keydown", escape); };
  }, []);

  const students = new Map(data?.students.map((student) => [student.id, student]));
  const membersFor = (ids: string[]) => ids.flatMap((id) => students.get(id) ?? []);
  const groupSet = data?.sets.find((item) => item.id === setId) ?? data?.sets[0];
  const key = pool === "groups" ? `group:${groupSet?.id ?? ""}` : pool;
  const batches = history[key] ?? [];
  const entries: Entry[] = pool === "groups"
    ? (groupSet?.groups ?? []).map((group) => ({ ...group, members: membersFor(group.members) })).filter((group) => group.members.length)
    : [...students.values()].map((student) => ({ id: student.id, name: student.name, members: [student] }));
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
  const remaining = remainingDrawIds(entries.map(({ id }) => id), batches);
  const mode: DrawMode = pool === "temporary" ? teamMode : "entries";
  const quantity = Number(count), teamSize = Number(size);
  const max = drawLimit(remaining.length, mode, teamSize);
  const validCount = Number.isSafeInteger(quantity) && quantity > 0 && quantity <= max;
  const shortTeam = validCount && mode === "sized" && quantity * teamSize > remaining.length
    ? remaining.length - (quantity - 1) * teamSize : 0;

  function saveBatches(next: DrawBatch[]) {
    const updated = { ...history, [key]: next };
    setHistory(updated);
    try { localStorage.setItem(storageKey, JSON.stringify(updated)); setStorageError(false); }
    catch { setStorageError(true); }
  }
  function draw(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || animation || !validCount) return;
    const result = drawBatch(remaining, mode, quantity, teamSize);
    if (!result.length) return;
    saveBatches([...batches, result]);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const winnerId = result[0]![0]!;
    const finalists = shuffleIds(remaining.filter((id) => id !== winnerId)).slice(0, 5);
    const sample = shuffleIds([winnerId, ...finalists]).map((id) => entriesById.get(id)!);
    setAnimation({ sample, winnerId });
  }

  async function toggleFullscreen() {
    if (fullscreen === "native") { await document.exitFullscreen().catch(() => {}); return; }
    if (fullscreen === "window") { setFullscreen(null); return; }
    try {
      if (!panel.current?.requestFullscreen) { setFullscreen("window"); return; }
      await panel.current.requestFullscreen();
    } catch { setFullscreen("window"); }
  }
  function showBatch(batch: DrawBatch, index: number) {
    const previousTeams = pool === "temporary" ? batches.slice(0, index).reduce((total, prior) => total + prior.length, 0) : 0;
    return batch.flatMap((ids, slot): Entry[] => {
      if (pool === "temporary") {
        const members = membersFor(ids);
        return members.length ? [{ id: ids[0]!, name: `ทีม ${previousTeams + slot + 1}`, members }] : [];
      }
      const entry = entriesById.get(ids[0]!);
      return entry ? [entry] : [];
    });
  }
  const result = data && batches.length ? showBatch(batches.at(-1)!, batches.length - 1) : [];
  const unit = pool === "groups" ? "กลุ่ม" : "คน";
  const pickUnit = pool === "temporary" ? "ทีม" : unit;
  return <section className={`panel picker-panel${fullscreen ? " picker-full" : ""}${fullscreen === "window" ? " picker-window" : ""}`} ref={panel} aria-label="สุ่มนักเรียนและกลุ่ม">
    <header className="panel-heading compact picker-heading">
      <div><h2>สุ่มนักเรียนและกลุ่ม</h2><p className="muted">{classroomName}</p></div>
      <div className="picker-actions">
        <button className="button button-quiet" type="button" onClick={() => void toggleFullscreen()}>{fullscreen ? "ออกจากเต็มจอ" : "เต็มจอ"}</button>
        <button className="text-button" type="button" disabled={loading || !!animation} onClick={() => setRetry((value) => value + 1)}>โหลดรายชื่อใหม่</button>
      </div>
    </header>
    {loading && <p className="inline-loading" role="status">กำลังโหลดรายชื่อ…</p>}
    {error && <p className="assignment-empty form-error" role="alert">{error}</p>}
    {data && <div className="picker-layout">
      <form className="picker-controls" onSubmit={draw}>
        <fieldset disabled={!!animation}>
          <label>สุ่มจาก<select value={pool} onChange={(event) => { setPool(event.target.value as Pool); setCount("1"); }}>
            <option value="students">นักเรียนรายคน</option><option value="groups">กลุ่มที่บันทึกไว้</option><option value="temporary">จัดทีมชั่วคราว</option>
          </select></label>
          {pool === "groups" && <label>ชุดกลุ่ม<select value={groupSet?.id ?? ""} onChange={(event) => { setSetId(event.target.value); setCount("1"); }}>
            {!groupSet && <option value="">ยังไม่มีชุดกลุ่มที่มีสมาชิก</option>}
            {data.sets.map((set) => <option key={set.id} value={set.id}>{set.title}</option>)}
          </select></label>}
          {pool === "temporary" && <label>วิธีจัดทีม<select value={teamMode} onChange={(event) => { setTeamMode(event.target.value as "sized" | "balanced"); setCount("1"); }}>
            <option value="sized">กำหนดคนต่อทีม</option><option value="balanced">แบ่งนักเรียนที่เหลือทั้งหมด</option>
          </select></label>}
          {mode === "sized" && <label>นักเรียนต่อทีม<input type="number" min="1" step="1" required value={size} onChange={(event) => setSize(event.target.value)}/></label>}
          <label>{`จำนวนที่สุ่ม (${pickUnit})`}<input type="number" min="1" max={Math.max(1, max)} step="1" required value={count}
            onChange={(event) => setCount(event.target.value)} disabled={!max}/></label>
          {shortTeam > 0 && <small>ทีมสุดท้ายจะมี {shortTeam} คน</small>}
          <label>รูปแบบการสุ่ม<select value={style} onChange={(event) => setStyle(event.target.value as Style)}>
            {Object.entries(styles).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>
        </fieldset>
        <p className="picker-remaining" role="status">เหลือ <strong>{remaining.length}</strong> / {entries.length} {unit}</p>
        {remaining.length > 0 && <details className="picker-eligible">
          <summary>รายชื่อที่ยังสุ่มได้</summary>
          <ul>{remaining.map((id) => {
            const entry = entriesById.get(id)!;
            const number = pool !== "groups" ? entry.members[0]?.number : null;
            return <li key={id}>{number != null ? `เลขที่ ${number} · ` : ""}{entry.name}</li>;
          })}</ul>
        </details>}
        <button className="button button-primary picker-draw" type="submit" ref={revealButton} disabled={!!animation || !validCount}>เริ่มสุ่ม</button>
        <div className="picker-actions">
          <button className="button button-quiet" type="button" disabled={!!animation || !batches.length} onClick={() => { saveBatches(batches.slice(0, -1)); setCount("1"); }}>ย้อนการสุ่มล่าสุด</button>
          <button className="text-button" type="button" disabled={!!animation || !batches.length} onClick={() => {
            if (window.confirm("ล้างผลการสุ่มและคืนรายชื่อทั้งหมดในรายการนี้หรือไม่?")) { saveBatches([]); setCount("1"); }
          }}>เริ่มรายการใหม่</button>
        </div>
        {storageError && <p className="form-error" role="alert">บันทึกประวัติในเบราว์เซอร์ไม่ได้ ประวัติจะอยู่จนกว่าจะออกจากหน้านี้</p>}
      </form>
      <div className="picker-stage">
        {animation ? <>
          <p className="picker-stage-label" role="status">กำลังสุ่ม…</p>
          <Reveal style={style} {...animation}/>
          <button className="button button-quiet" type="button" onClick={() => { setAnimation(null); requestAnimationFrame(() => revealButton.current?.focus()); }}>ข้ามเอฟเฟกต์</button>
        </> : <div className="picker-result" aria-live="polite">
          {result.length ? <><h3>ผลการสุ่มล่าสุด</h3><ul className="picker-winners">{result.map((entry) => <li key={entry.id}>
            <EntrySprites entry={entry}/>
            <strong>{pool === "students" && entry.members[0]?.number != null ? `เลขที่ ${entry.members[0].number} · ` : ""}{entry.name}</strong>
            {pool !== "students" && <ul>{entry.members.map((student) => <li key={student.id}>{student.number != null ? `เลขที่ ${student.number} · ` : ""}{student.name}</li>)}</ul>}
          </li>)}</ul></> : <h3>{entries.length ? "พร้อมสุ่ม" : pool === "groups" ? "ยังไม่มีกลุ่มที่สุ่มได้" : "ยังไม่มีนักเรียนที่สุ่มได้"}</h3>}
          {entries.length > 0 && !remaining.length && <p>สุ่มครบแล้ว ย้อนการสุ่มล่าสุดหรือเริ่มรายการใหม่</p>}
        </div>}
        {!animation && !!batches.length && <details className="picker-history"><summary>ประวัติการสุ่ม ({batches.length})</summary>
          <ol reversed>{[...batches].reverse().map((batch, reverseIndex) => {
            const index = batches.length - 1 - reverseIndex;
            const names = showBatch(batch, index).map((entry) => pool === "students"
              ? entry.name : `${entry.name} (${entry.members.map(({ name }) => name).join(", ")})`);
            return <li key={index}>{names.join(" · ") || "รายชื่อจากรอบนี้ไม่อยู่ในรายการปัจจุบัน"}</li>;
          })}</ol>
        </details>}
      </div>
    </div>}
  </section>;
}
