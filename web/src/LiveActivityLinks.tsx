import { useEffect, useState, type FormEvent } from "react";
import { avatarRaceSeconds, type ActivityKind, type PollMode } from "../../src/live-activity-content";
import { api } from "./api";
import "./live-activity.css";

export const liveActivityPath = (id: string) => "/activities/live/" + id;
const labels: Record<string, string> = {
  lobby: "รอเริ่ม", answering: "กำลังตอบ", revealed: "เฉลยแล้ว", discussion: "กำลังระดมความคิด", finished: "เสร็จแล้ว", cancelled: "ยกเลิก",
};
export const livePhaseLabel = (phase: string, kind?: ActivityKind) => kind === "mystery-box" && phase === "discussion" ? "กำลังเปิดกล่อง"
  : kind === "reaction-sprint" && phase === "answering" ? "กำลังแข่ง" : labels[phase] ?? phase;
export type LiveActivityLink = { id: string; title: string; kind: ActivityKind; phase: string; createdAt: string; classroomId?: string; classroomName?: string; lessonTitle?: string | null; includeInGradebook?: boolean };
const kindLabels: Record<ActivityKind, string> = {
  quiz: "เดินตอบแบบทดสอบ", discussion: "ระดมความคิดและสรุปบทเรียน", poll: "โหวตสด", "word-cloud": "กลุ่มคำสด",
  "mystery-box": "เดินเปิดกล่องสุ่ม", "reaction-sprint": "แข่งวิ่งถึงเส้นชัย",
};
export const liveActivityKindLabel = (kind: ActivityKind) => kindLabels[kind];
const historyActions: Record<ActivityKind, string> = {
  quiz: "ดูคะแนน", discussion: "อ่านสรุป", poll: "ดูผลโหวต", "word-cloud": "ดูกลุ่มคำ",
  "mystery-box": "ดูผลกล่องสุ่ม", "reaction-sprint": "ดูผลการแข่งขัน",
};
type Named = { id: string; title: string };
type ActivityList = { activities: LiveActivityLink[]; quizzes: Named[]; lessons: Named[] };
const message = (reason: unknown) => reason instanceof Error ? reason.message : "โหลดกิจกรรมสดไม่สำเร็จ";

export function useStudentLiveActivities(classroomId?: string, lessonId?: string, refreshVersion?: number) {
  const [items, setItems] = useState<LiveActivityLink[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams();
    if (classroomId) query.set("classroomId", classroomId);
    if (lessonId) query.set("lessonId", lessonId);
    setItems([]); setError("");
    let loading = false;
    const load = async () => {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const result = await api<LiveActivityLink[]>(`/student/live-activities?${query}`, { signal: controller.signal });
        if (!controller.signal.aborted) { setItems(result); setError(""); }
      } catch (reason) {
        if (!controller.signal.aborted) setError(message(reason));
      } finally { loading = false; }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 6000);
    window.addEventListener("focus", load);
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener("focus", load); };
  }, [classroomId, lessonId, refreshVersion]);
  return { items, error };
}

export function LiveActivityLinks({ classroomId, lessonId }: { classroomId?: string; lessonId?: string }) {
  const { items, error } = useStudentLiveActivities(classroomId, lessonId);
  if (!items.length && !error) return null;
  return <section className="panel live-links"><h2>กิจกรรมสด</h2>
    {error && <p className="notice" role="alert">{error}</p>}
    <div>{items.map((activity) => <a key={activity.id} className="live-link" href={liveActivityPath(activity.id)}>
      <strong>{activity.title}</strong><small>{activity.classroomName} · {livePhaseLabel(activity.phase, activity.kind)}</small>
      <span>{activity.phase === "finished" ? historyActions[activity.kind] : "เข้าร่วม"} ↗</span>
    </a>)}</div>
  </section>;
}

export function TeacherLiveActivities({ classroomId }: { classroomId: string }) {
  const path = "/classrooms/" + classroomId + "/live-activities";
  const [data, setData] = useState<ActivityList | null>(null);
  const [kind, setKind] = useState<ActivityKind>("quiz");
  const [quizId, setQuizId] = useState("");
  const [lessonId, setLessonId] = useState("");
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [seconds, setSeconds] = useState("30");
  const [pollMode, setPollMode] = useState<PollMode>("private");
  const [pollChoices, setPollChoices] = useState(["", ""]);
  const [surpriseMessages, setSurpriseMessages] = useState("บอกคำชมเพื่อนหนึ่งคน\nทำท่าเต้น 5 วินาที\nเล่าเรื่องที่วันนี้ภูมิใจ\nเลือกเพลงที่ชอบมา 1 เพลง\nทุกคนปรบมือให้คุณ\nยืดเส้นยืดสายก่อนเรียนต่อ");
  const [selection, setSelection] = useState<"first" | "last">("last");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError(""); setData(null);
    void api<ActivityList>(path, { signal: controller.signal }).then((value) => {
      if (!controller.signal.aborted) setData(value);
    }).catch((reason) => { if (!controller.signal.aborted) setError(message(reason)); });
    return () => controller.abort();
  }, [path, retry]);

  async function create(event: FormEvent) {
    event.preventDefault();
    setError(""); setBusy(true);
    try {
      const { id } = await api<{ id: string }>(path, { method: "POST", body: JSON.stringify({
        kind, title, quizId: kind === "quiz" ? quizId : undefined, prompt: kind === "quiz" ? undefined : prompt,
        lessonId: lessonId || undefined, questionSeconds: kind === "quiz" || kind === "poll" ? Number(seconds) : undefined,
        ...(kind === "poll" && { pollMode, pollChoices }),
        ...(kind === "mystery-box" && { surpriseMessages: surpriseMessages.split("\n").map((item) => item.trim()).filter(Boolean) }),
        ...(kind === "reaction-sprint" && { selection }),
      }) });
      window.location.assign(liveActivityPath(id));
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  const active = data?.activities.find((activity) => activity.phase !== "finished" && activity.phase !== "cancelled");
  return <section className="panel live-links">
    <header className="panel-heading"><div><h2>กิจกรรมสด</h2></div></header>
    {error && <p className="notice" role="alert">{error} <button className="text-button" onClick={() => setRetry((value) => value + 1)}>โหลดรายการอีกครั้ง</button></p>}
    {!data ? !error && <p>กำลังโหลดกิจกรรม…</p> : active
      ? <a className="button button-primary" href={liveActivityPath(active.id)}>กลับเข้ากิจกรรม {active.title} ↗</a>
      : <form className="form-stack live-create" onSubmit={create}>
        <label>ประเภทกิจกรรม<select value={kind} onChange={(event) => setKind(event.target.value as ActivityKind)}>
          {Object.entries(kindLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        {kind === "quiz" && <label>แบบทดสอบที่เผยแพร่แล้ว<select required value={quizId} onChange={(event) => setQuizId(event.target.value)}>
          <option value="">{data.quizzes.length ? "เลือกแบบทดสอบ" : "ยังไม่มีแบบทดสอบที่เผยแพร่แล้ว"}</option>
          {data.quizzes.map((quiz) => <option key={quiz.id} value={quiz.id}>{quiz.title}</option>)}
        </select></label>}
        <label>{kind === "quiz" ? "ชื่อกิจกรรม (ไม่บังคับ)" : "ชื่อกิจกรรม"}
          <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} required={kind !== "quiz"}/></label>
        {["discussion", "poll", "word-cloud"].includes(kind) && <label>{kind === "poll" ? "คำถามโหวต" : "คำถามชวนคิด"}<textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} maxLength={1000} required/></label>}
        {(kind === "quiz" || kind === "poll") && <label>{kind === "poll" ? "เวลาโหวต (วินาที)" : "เวลาต่อข้อ (วินาที)"}
          <input value={seconds} type="number" min={10} max={120} required onChange={(event) => setSeconds(event.target.value)}/></label>}
        {kind === "poll" && <>
          <label>วิธีโหวต<select value={pollMode} onChange={(event) => setPollMode(event.target.value as PollMode)}>
            <option value="private">กดปุ่มส่วนตัว</option><option value="walk">เดินเข้าพื้นที่โหวต</option>
          </select></label>
          <p className="muted">{pollMode === "private" ? "ทุกคนเห็นผลรวมเมื่อปิดโหวต" : "ทุกคนเห็นตัวละครที่เดินเข้าพื้นที่แต่ละตัวเลือก"}</p>
          <fieldset className="live-poll-setup"><legend>ตัวเลือกโหวต</legend>
            {pollChoices.map((choice, index) => <div className="live-poll-input" key={index}>
              <label>ตัวเลือก {index + 1}<input value={choice} maxLength={120} required
                onChange={(event) => setPollChoices((choices) => choices.map((value, position) => position === index ? event.target.value : value))}/></label>
              {pollChoices.length > 2 && <button type="button" className="text-button" aria-label={`ลบตัวเลือก ${index + 1}`}
                onClick={() => setPollChoices((choices) => choices.filter((_, position) => position !== index))}>ลบ</button>}
            </div>)}
            {pollChoices.length < 8 && <button type="button" className="text-button" onClick={() => setPollChoices((choices) => [...choices, ""])}>＋ เพิ่มตัวเลือก</button>}
          </fieldset>
        </>}
        {kind === "mystery-box" && <label>ข้อความเซอร์ไพรส์ (หนึ่งข้อความต่อบรรทัด)
          <textarea rows={7} value={surpriseMessages} onChange={(event) => setSurpriseMessages(event.target.value)} maxLength={7300} required/>
          <small>นักเรียนแต่ละคนเปิดได้หนึ่งกล่อง ข้อความสุ่มซ้ำได้</small></label>}
        {kind === "reaction-sprint" && <label>เลือกผู้ชนะ<select value={selection} onChange={(event) => setSelection(event.target.value as "first" | "last")}>
          <option value="last">คนสุดท้ายที่เข้าเส้นชัย</option><option value="first">คนแรกที่เข้าเส้นชัย</option>
        </select><small>นักเรียนบังคับตัวละครจากเส้นเริ่มไปยังเส้นชัย · ขยับก่อนสัญญาณจะถูกตัดสิทธิ์ · มีเวลา {avatarRaceSeconds} วินาทีหลังสัญญาณ</small></label>}
        <label>เชื่อมกับบทเรียน<select value={lessonId} onChange={(event) => setLessonId(event.target.value)}>
          <option value="">ไม่เชื่อมบทเรียน</option>{data.lessons.map((lesson) => <option key={lesson.id} value={lesson.id}>{lesson.title}</option>)}
        </select></label>
        <button className="button button-primary" disabled={busy || (kind === "quiz" && !quizId)}>{busy ? "กำลังสร้างห้อง…" : "เปิดห้องรอ"}</button>
      </form>}
    {!!data?.activities.length && <div className="live-history"><h3>ประวัติกิจกรรม</h3>
      {data.activities.map((activity) => <a className="live-link" key={activity.id} href={liveActivityPath(activity.id)}>
        <strong>{activity.title}</strong><small>{livePhaseLabel(activity.phase, activity.kind)}{activity.includeInGradebook ? " · อยู่ในสมุดคะแนน" : ""}</small><span>เปิด ↗</span></a>)}
    </div>}
  </section>;
}
