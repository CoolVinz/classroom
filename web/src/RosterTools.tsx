import { useState } from "react";
import { countdownLabel } from "../../src/utility-timing";
import { rotationAssignments } from "../../src/rotation-order";
import { api } from "./api";
import type { UtilityRoom } from "./ClassroomUtilities";
import { useToolClock } from "./ProjectionTools";
import { ToolProjector, useToolAction, useToolResource } from "./utility-ui";

type RosterStudent = { id: string; name: string; number: number | null };
type Layout = { rows: number; columns: number; revision: number; students: (RosterStudent & { seat: number | null })[] };
const bangkokDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" });

export function SeatingPlan({ room }: { room: UtilityRoom }) {
  const path = "/classrooms/" + room.id + "/tools/seating";
  const layout = useToolResource<Layout>(path);
  const action = useToolAction();
  const [dimensions, setDimensions] = useState<{ rows: number; columns: number; revision: number }>();
  const [seat, setSeat] = useState(1);
  const [candidate, setCandidate] = useState<string | null>(null);
  const data = layout.data;
  const size = dimensions ?? data;
  const capacity = data ? data.rows * data.columns : 0;
  const target = Math.min(capacity || 1, seat);
  const occupants = new Map(data?.students.filter((student) => student.seat !== null).map((student) => [student.seat, student]));
  const studentId = candidate ?? occupants.get(target)?.id ?? "";
  function save(url: string, body: object) {
    void action.run(async () => {
      await api(url, { method: "PUT", body: JSON.stringify(body) });
      setDimensions(undefined); setCandidate(null); layout.reload();
    });
  }
  return <section className="panel">
    <header className="panel-heading"><h2>ผังที่นั่ง · {room.name}</h2><button className="button button-quiet" onClick={layout.reload}>โหลดใหม่</button></header>
    <div className="tool-body">
      {(layout.error || action.error) && <p role="alert" className="form-error">{action.error || layout.error}</p>}
      {data && size ? <>
        <form className="tool-inline" onSubmit={(event) => { event.preventDefault(); save(path, { rows: size.rows, columns: size.columns, revision: size.revision }); }}>
          <label>แถว<input type="number" min={1} max={20} required value={size.rows || ""} disabled={action.busy} onChange={(event) => setDimensions({ rows: Number(event.target.value), columns: size.columns, revision: size.revision })} /></label>
          <label>ที่นั่งต่อแถว<input type="number" min={1} max={20} required value={size.columns || ""} disabled={action.busy} onChange={(event) => setDimensions({ rows: size.rows, columns: Number(event.target.value), revision: size.revision })} /></label>
          <button className="button button-primary" disabled={action.busy}>บันทึกผัง</button>
        </form>
        <div className="tool-seat-scroll"><div className="tool-seat-grid" style={{ gridTemplateColumns: "repeat(" + data.columns + ", minmax(6rem, 1fr))" }}>
          {Array.from({ length: capacity }, (_, index) => {
            const number = index + 1;
            return <button key={number} className="button button-quiet" type="button" disabled={action.busy}
              aria-pressed={target === number} onClick={() => { setSeat(number); setCandidate(null); }}>
              <b>ที่ {number}</b><span>{occupants.get(number)?.name ?? "ว่าง"}</span></button>;
          })}
        </div></div>
        {data.revision > 0 ? <form className="tool-inline" onSubmit={(event) => {
          event.preventDefault();
          save(path + "/seat", { seat: target, studentId: studentId || null, revision: data.revision });
        }}>
          <label>นักเรียนที่นั่ง {target}<select aria-label="เลือกนักเรียนสำหรับที่นั่ง" value={studentId} disabled={action.busy} onChange={(event) => setCandidate(event.target.value)}>
            <option value="">ว่าง</option>{data.students.map((student) => <option key={student.id} value={student.id}>
              {student.number ?? "—"} · {student.name}{student.seat ? " (ที่ " + student.seat + ")" : ""}
            </option>)}
          </select></label>
          <button className="button button-primary" disabled={action.busy}>จัดที่นั่ง</button>
        </form> : <p className="muted">บันทึกขนาดผังก่อนจัดที่นั่ง</p>}
      </> : !layout.error && <p role="status">กำลังโหลด…</p>}
    </div>
  </section>;
}

const categories = [["answered", "ตอบคำถาม"], ["presented", "นำเสนอ"], ["helped", "ช่วยเพื่อน"]] as const;
type Category = (typeof categories)[number][0];
type Participation = RosterStudent & Record<Category, number> & { archived: boolean };

export function ParticipationTally({ room }: { room: UtilityRoom }) {
  const [day, setDay] = useState(() => bangkokDay.format(new Date()));
  const path = "/classrooms/" + room.id + "/tools/participation";
  const scores = useToolResource<Participation[]>(day ? path + "?day=" + day : "");
  const action = useToolAction();
  function adjust(studentId: string, category: Category, delta: number) {
    void action.run(async () => {
      await api(path, { method: "POST", body: JSON.stringify({ day, studentId, category, delta }) });
      scores.reload();
    });
  }
  return <section className="panel">
    <header className="panel-heading"><h2>นับการมีส่วนร่วม · {room.name}</h2><button className="button button-quiet" onClick={scores.reload}>โหลดใหม่</button></header>
    <div className="tool-body">
      <div className="tool-inline"><label>วันที่เรียน<input type="date" value={day} disabled={action.busy} onChange={(event) => setDay(event.target.value)} /></label></div>
      {(scores.error || action.error) && <p role="alert" className="form-error">{action.error || scores.error}</p>}
      {day && !scores.data && !scores.error && <p role="status">กำลังโหลด…</p>}
      {scores.data?.length === 0 && <p className="muted">ยังไม่มีนักเรียนในห้องนี้</p>}
      {scores.data?.map((student) => <div className="tool-row" key={student.id}>
        <div><strong>{student.number ?? "—"} · {student.name}</strong>{student.archived && <small>เก็บนักเรียนแล้ว</small>}</div>
        {categories.map(([key, label]) => <div className="tool-counter" key={key}>
          <small>{label}</small>
          <button className="button button-quiet" type="button" aria-label={"ลด " + label + " " + student.name} disabled={action.busy || student.archived || !student[key]} onClick={() => adjust(student.id, key, -1)}>−</button>
          <output aria-label={label + " " + student.name}>{student[key]}</output>
          <button className="button button-quiet" type="button" aria-label={"เพิ่ม " + label + " " + student.name} disabled={action.busy || student.archived || student[key] >= 999} onClick={() => adjust(student.id, key, 1)}>+</button>
        </div>)}
      </div>)}
    </div>
  </section>;
}

type Rotation = { groupSetId: string; stations: string[]; teams: string[]; minutes: number; round: number; endsAt: string | null; revision: number };

export function LabRotation({ room }: { room: UtilityRoom }) {
  const base = "/classrooms/" + room.id;
  const path = base + "/tools/rotation";
  const resource = useToolResource<{ rotation: Rotation | null }>(path);
  const groups = useToolResource<{ sets: { id: string; title: string; status: string }[] }>(base + "/group-sets");
  const action = useToolAction();
  const [draft, setDraft] = useState<{ groupSetId: string; stations: string; minutes: number }>();
  const rotation = resource.data?.rotation;
  const config = draft ?? { groupSetId: rotation?.groupSetId ?? "", stations: rotation?.stations.join("\n") ?? "", minutes: rotation?.minutes ?? 5 };
  const endAt = rotation?.endsAt ? Date.parse(rotation.endsAt) : null;
  const now = useToolClock(endAt);
  const rounds = rotation ? Math.max(rotation.teams.length, rotation.stations.length) : 0;
  const active = rotation && rotation.round < rounds;
  const remaining = endAt === null ? 0 : Math.max(0, endAt - now);
  const placements = active ? rotationAssignments(rotation.teams, rotation.stations, rotation.round) : [];
  function start() {
    if (active && !window.confirm("เริ่มรอบหมุนฐานใหม่หรือไม่?")) return;
    void action.run(async () => {
      await api(path, { method: "POST", body: JSON.stringify({
        groupSetId: config.groupSetId, stations: config.stations.split(/\r?\n/).map((value) => value.trim()).filter(Boolean),
        minutes: config.minutes, revision: rotation?.revision ?? 0,
      }) });
      setDraft(undefined); resource.reload();
    });
  }
  function advance() {
    if (!rotation) return;
    void action.run(async () => {
      await api(path + "/advance", { method: "POST", body: JSON.stringify({ revision: rotation.revision }) });
      resource.reload();
    });
  }
  const display = <div className="rotation-board">
    {active ? <>
      <strong>รอบ {rotation.round + 1} / {rounds}</strong>
      <div className={remaining === 0 ? "tool-countdown finished" : "tool-countdown"}>
        <span role="timer">{countdownLabel(remaining)}</span>{remaining === 0 && <strong role="status">หมดเวลา</strong>}
      </div>
      <div className="rotation-stations">
        {rotation.stations.map((station) => <article key={station}><strong>{station}</strong>
          <span>{placements.find((entry) => entry.station === station)?.team ?? "ว่าง"}</span></article>)}
      </div>
      {placements.some(({ station }) => station === null) && <p>กลุ่มรอ · {placements.filter(({ station }) => station === null).map(({ team }) => team).join(", ")}</p>}
      <button className="button button-primary" type="button" disabled={action.busy} onClick={advance}>{rotation.round + 1 === rounds ? "จบกิจกรรม" : "รอบถัดไป"}</button>
    </> : rotation && <p role="status">หมุนฐานครบแล้ว</p>}
  </div>;
  return <section className="panel">
    <header className="panel-heading"><h2>หมุนฐานปฏิบัติการ · {room.name}</h2><button className="button button-quiet" onClick={() => { groups.reload(); resource.reload(); }}>โหลดใหม่</button></header>
    <div className="tool-body">
      {(resource.error || groups.error || action.error) && <p role="alert" className="form-error">{action.error || resource.error || groups.error}</p>}
      <form className="tool-stack" onSubmit={(event) => { event.preventDefault(); start(); }}>
        <label>ชุดกลุ่ม<select aria-label="เลือกชุดกลุ่ม" value={config.groupSetId} required disabled={action.busy} onChange={(event) => setDraft({ ...config, groupSetId: event.target.value })}>
          <option value="">เลือกชุดกลุ่มที่เปิดหรือปิดรับสมาชิก</option>{groups.data?.sets.filter(({ status }) => status === "open" || status === "locked").map((set) =>
            <option key={set.id} value={set.id}>{set.title}</option>)}
        </select></label>
        <label>ชื่อฐาน<textarea placeholder="หนึ่งฐานต่อบรรทัด" required rows={4} value={config.stations} disabled={action.busy} onChange={(event) => setDraft({ ...config, stations: event.target.value })} /></label>
        <div className="tool-inline">
          <label>นาทีต่อรอบ<input type="number" min={1} max={120} required value={config.minutes || ""} disabled={action.busy} onChange={(event) => setDraft({ ...config, minutes: Number(event.target.value) })} /></label>
          <button className="button button-primary" disabled={action.busy || !resource.data}>เริ่มหมุนฐาน</button>
          {rotation && <ToolProjector title={"หมุนฐานปฏิบัติการ · " + room.name}>{display}</ToolProjector>}
        </div>
      </form>
      {display}
    </div>
  </section>;
}
