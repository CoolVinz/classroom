import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "./api";

type Arrival = {
  firstArrivalAt: string | null;
  lastSeenAt: string | null;
  visibleSeconds: number | null;
  arrivalSource: "browser" | "check-in" | "submission" | null;
  attendanceStatus: "present" | "late" | "absent" | "excused" | null;
};
type Lesson = Arrival & {
  classroomId: string;
  classroomName: string;
  date: string;
  startsAt: string;
  endsAt: string;
  serverNow: number;
};
type PresenceResult = ({ accepted: true } & Arrival) | { accepted: false; reason: string };

const timeFormat = new Intl.DateTimeFormat("th-TH", { timeStyle: "short", timeZone: "Asia/Bangkok" });
const lessonFormat = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" });

export function StudentAttendance({ refreshVersion = 1 }: { refreshVersion?: number }) {
  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [now, setNow] = useState(0);
  const [selection, setSelection] = useState("");
  const [tracking, setTracking] = useState(false);
  const [pending, setPending] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [checkInError, setCheckInError] = useState("");
  const clockOffset = useRef(0);
  const loadRequest = useRef(0);
  const checkIn = useRef<() => void>(() => {});
  const load = useCallback(async () => {
    const request = ++loadRequest.current;
    const start = performance.now();
    try {
      const result = await api<Lesson[]>("/student/lessons", { signal: AbortSignal.timeout(8000) });
      if (request !== loadRequest.current) return;
      if (result[0]) {
        clockOffset.current = result[0].serverNow - (start + performance.now()) / 2;
        setNow(performance.now() + clockOffset.current);
      }
      setLessons(result);
      setLoadError("");
    } catch {
      if (request === loadRequest.current) setLoadError("โหลดเวลาเรียนไม่สำเร็จ กรุณาลองใหม่");
    }
  }, []);
  useEffect(() => {
    if (!refreshVersion) return;
    const refresh = () => { if (!document.hidden) void load(); };
    refresh();
    const timer = setInterval(refresh, 60000);
    const tick = setInterval(() => setNow(performance.now() + clockOffset.current), 1000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      loadRequest.current++;
      clearInterval(tick);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [load, refreshVersion]);

  const active = lessons.filter((lesson) => now >= Date.parse(lesson.startsAt) && now < Date.parse(lesson.endsAt));
  const selectedLesson = active.length === 1 ? active[0] : active.find((lesson) => lesson.classroomId === selection);
  const classroomId = selectedLesson?.classroomId;
  const lessonDate = selectedLesson?.date;
  const startsAt = selectedLesson?.startsAt;
  const endsAt = selectedLesson?.endsAt;

  useEffect(() => {
    setTracking(false);
    setPending(false);
    setCheckInError("");
    if (!classroomId || !lessonDate || !startsAt || !endsAt) return;

    const path = `/student/classrooms/${classroomId}/attendance/presence`;
    let viewId = crypto.randomUUID();
    let sequence = 0;
    let hasLease = false;
    let sending = false;
    let interrupted = false;
    let disposed = false;
    let nextPulse = 0;

    const shouldTrack = () => !document.hidden && document.hasFocus()
      && performance.now() + clockOffset.current >= Date.parse(startsAt)
      && performance.now() + clockOffset.current < Date.parse(endsAt);
    const payload = (active: boolean, explicit = false) =>
      JSON.stringify({ lessonDate, viewId, sequence: ++sequence, active, ...(explicit && { checkIn: true }) });

    function release() {
      const body = payload(false);
      if (!navigator.sendBeacon?.("/api" + path, new Blob([body], { type: "application/json" }))) {
        void api(path, { method: "POST", body, keepalive: true }).catch(() => {});
      }
      hasLease = false;
      viewId = crypto.randomUUID();
    }

    async function send(explicit: boolean) {
      if (sending || disposed) return;
      sending = true;
      setPending(true);
      try {
        const result = await api<PresenceResult>(path, {
          method: "POST", body: payload(!explicit, explicit), signal: AbortSignal.timeout(8000),
        });
        if (!explicit) hasLease = result.accepted;
        if (disposed) return;
        if (result.accepted) {
          loadRequest.current++;
          setLessons((rows) => rows.map((row) => row.classroomId === classroomId && row.date === lessonDate
            ? { ...row, firstArrivalAt: result.firstArrivalAt, lastSeenAt: result.lastSeenAt,
                arrivalSource: result.arrivalSource, attendanceStatus: result.attendanceStatus, visibleSeconds: result.visibleSeconds }
            : row));
          setLoadError("");
          setCheckInError("");
          nextPulse = performance.now() + (explicit ? 0 : 30000);
        } else {
          setCheckInError(result.reason === "another-classroom" || result.reason === "another-window"
            ? "กำลังเช็กชื่อจากอีกหน้าต่างหรืออีกห้องเรียน" : "ยังไม่ได้รับการยืนยันการเช็กชื่อ กรุณาลองใหม่");
          nextPulse = performance.now() + 5000;
        }
        setTracking(hasLease && shouldTrack());
      } catch (reason) {
        if (disposed) return;
        setTracking(false);
        setCheckInError(reason instanceof ApiError
          ? reason.message : "เชื่อมต่อเพื่อเช็กชื่อไม่สำเร็จ กรุณาลองใหม่");
        nextPulse = performance.now() + 5000;
      } finally {
        sending = false;
        if (disposed) {
          if (hasLease) release();
        } else {
          setPending(false);
          if ((interrupted || !shouldTrack()) && hasLease) {
            release();
            nextPulse = 0;
            setTracking(false);
          }
          interrupted = false;
        }
      }
    }

    function update() {
      const focused = shouldTrack();
      if (sending) {
        if (!focused) interrupted = true;
        return;
      }
      if (focused) {
        if (performance.now() >= nextPulse) void send(false);
      } else if (hasLease) {
        release();
        nextPulse = 0;
        setTracking(false);
      }
    }
    const resume = () => { nextPulse = 0; update(); };
    checkIn.current = () => { if (!document.hidden) void send(true); };
    const timer = setInterval(update, 1000);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", resume);
    window.addEventListener("blur", update);
    window.addEventListener("online", resume);
    update();
    return () => {
      disposed = true;
      checkIn.current = () => {};
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", resume);
      window.removeEventListener("blur", update);
      window.removeEventListener("online", resume);
      if (hasLease && !sending) release();
    };
  }, [classroomId, lessonDate, startsAt, endsAt]);

  if (!lessons.length && !loadError) return null;
  return <section className="panel student-attendance">
    <header className="panel-heading compact"><div><p className="eyebrow">เช็กชื่อเข้าเรียน</p><h2>เวลาเรียนวันนี้</h2>
      <p className="muted">เปิดหน้านี้ในช่วงเวลาเรียน ระบบจะบันทึกเวลาเข้าและเวลาที่เปิดหน้า</p></div></header>
    {loadError && <p className="form-error attendance-error" role="alert">{loadError} <button className="text-button" onClick={() => void load()}>โหลดเวลาเรียนอีกครั้ง</button></p>}
    {checkInError && <p className="form-error attendance-error" role="alert">{checkInError}</p>}
    {active.length > 1 && <label className="overlap-select">มีคาบเรียนพร้อมกัน กรุณาเลือกห้อง
      <select value={selectedLesson?.classroomId ?? ""} onChange={(event) => setSelection(event.target.value)}>
        <option value="">เลือกห้องเรียน</option>
        {active.map((lesson) => <option key={lesson.classroomId} value={lesson.classroomId}>{lesson.classroomName}</option>)}
      </select></label>}
    <div className="student-lessons">{lessons.map((lesson) => {
      const isActive = now >= Date.parse(lesson.startsAt) && now < Date.parse(lesson.endsAt);
      const isSelected = classroomId === lesson.classroomId;
      return <article className="student-lesson" key={lesson.classroomId}>
        <div><strong>{lesson.classroomName}</strong><small>{lessonFormat.format(new Date(lesson.startsAt))}–{timeFormat.format(new Date(lesson.endsAt))}</small></div>
        <div className="student-lesson-result">{lesson.firstArrivalAt ? <>
          <b>{lesson.attendanceStatus === "late" ? "มาสาย" : lesson.attendanceStatus === "absent" ? "ครูบันทึกว่าขาด" : lesson.attendanceStatus === "excused" ? "ครูบันทึกว่าลา" : "บันทึกเวลาเข้าแล้ว"}</b>
          <small>{timeFormat.format(new Date(lesson.firstArrivalAt))}
            {lesson.arrivalSource === "submission" && " · เช็กชื่อจากการส่งงาน"}
            {lesson.lastSeenAt && ` · เปิดหน้าเรียน ${Math.floor(Number(lesson.visibleSeconds ?? 0) / 60)} นาที`}
            {isSelected && tracking && " · กำลังนับเวลา"}</small>
        </> : isActive ? isSelected
          ? <button className="button button-primary" type="button" disabled={pending} onClick={() => checkIn.current()}>
            {pending ? "กำลังเช็กชื่อ…" : "เช็กชื่อเข้าเรียน"}
          </button> : <small>เลือกห้องเพื่อเริ่มเช็กชื่อ</small>
          : <small>{now < Date.parse(lesson.startsAt) ? "ยังไม่ถึงเวลาเรียน" : "ยังไม่มีการบันทึก"}</small>}</div>
      </article>;
    })}</div>
  </section>;
}
