import { useState } from "react";
import { QrTool } from "./QrTool";
import { CountdownTool, ProjectorBoard } from "./ProjectionTools";
import { ChecklistTool, FeedbackBank, HelpQueue } from "./SupportTools";
import { SeatingPlan, LabRotation, ParticipationTally } from "./RosterTools";
import { EquipmentTool } from "./EquipmentTool";
import { CatchUpCards } from "./CatchUpCards";
import "./classroom-utilities.css";

const tools = [
  { id: "qr", label: "รหัส QR", classroom: false },
  { id: "timer", label: "จับเวลาถอยหลัง", classroom: false },
  { id: "board", label: "กระดานฉาย", classroom: true },
  { id: "help", label: "คิวขอความช่วยเหลือ", classroom: true },
  { id: "feedback", label: "คลังข้อความให้คะแนน", classroom: false },
  { id: "checklist", label: "รายการตรวจก่อนส่ง", classroom: true },
  { id: "seating", label: "ผังที่นั่ง", classroom: true },
  { id: "equipment", label: "ยืมคืนอุปกรณ์", classroom: true },
  { id: "rotation", label: "หมุนฐานปฏิบัติการ", classroom: true },
  { id: "participation", label: "นับการมีส่วนร่วม", classroom: true },
  { id: "catchup", label: "บัตรติดตามงาน", classroom: true },
] as const;
export type UtilityRoom = { id: string; name: string };

export default function ClassroomUtilities({ rooms, teacherId }: { rooms: UtilityRoom[]; teacherId: string }) {
  const [tool, setTool] = useState<(typeof tools)[number]["id"]>("qr");
  const [selectedClassroom, setSelectedClassroom] = useState("");
  const room = rooms.find(({ id }) => id === selectedClassroom) ?? rooms[0];
  const needsClassroom = tools.some(({ id, classroom }) => id === tool && classroom);
  return <div className="classroom-tools">
    <header className="page-heading"><h1>เครื่องมือครู</h1></header>
    <nav className="panel tool-tabs" aria-label="เลือกเครื่องมือครู">
      {tools.map(({ id, label }) => <button key={id} className={tool === id ? "button button-primary" : "button button-quiet"}
        type="button" aria-pressed={tool === id} onClick={() => setTool(id)}>{label}</button>)}
    </nav>
    {needsClassroom && <div className="panel tool-tabs">
      <label>ห้องเรียน<select aria-label="ห้องเรียนสำหรับเครื่องมือ" value={room?.id ?? ""} onChange={(event) => setSelectedClassroom(event.target.value)}>
        {rooms.length === 0 && <option value="">ยังไม่มีห้องเรียน</option>}
        {rooms.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>
    </div>}
    {tool === "qr" && <QrTool />}
    {tool === "timer" && <CountdownTool teacherId={teacherId} />}
    {tool === "board" && room && <ProjectorBoard key={room.id} room={room} />}
    {tool === "help" && room && <HelpQueue key={room.id} room={room} />}
    {tool === "feedback" && <FeedbackBank />}
    {tool === "checklist" && room && <ChecklistTool key={room.id} room={room} />}
    {tool === "seating" && room && <SeatingPlan key={room.id} room={room} />}
    {tool === "equipment" && <EquipmentTool key={room?.id ?? "no-classroom"} room={room} />}
    {tool === "rotation" && room && <LabRotation key={room.id} room={room} />}
    {tool === "participation" && room && <ParticipationTally key={room.id} room={room} />}
    {tool === "catchup" && room && <CatchUpCards key={room.id} room={room} />}
  </div>;
}
