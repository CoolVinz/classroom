import { useEffect, useState } from "react";
import { studentQuizLink } from "../../src/quiz-links";
import { api } from "./api";
import { LearningList, learningDate, quizRoundStatus } from "./LearningList";
import { liveActivityKindLabel, liveActivityPath, livePhaseLabel, useStudentLiveActivities } from "./LiveActivityLinks";
import type { LessonLink } from "./PublicLessonPage";
import { worksheetStatus, type WorksheetRound } from "./WorksheetActivity";

type Membership = { classroomId: string; classroomName: string };
type ActivityLink = WorksheetRound & { classroomId: string; score: number | null; createdAt: string };
type QuizLink = { roundId: string; quizId: string; classroomId: string; title: string; status: keyof typeof quizRoundStatus; finishedAt: string | null; score: string | null; createdAt: string };

export function StudentLearning({ classrooms, classroomId, refreshVersion }: {
  classrooms: Membership[]; classroomId: string; refreshVersion: number;
}) {
  const [lists, setLists] = useState<[LessonLink[], ActivityLink[], QuizLink[]] | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const live = useStudentLiveActivities(classroomId || undefined, undefined, refreshVersion + retry);
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setLists(null); setError(false);
    void Promise.all([
      api<LessonLink[]>("/student/lesson-pages", options),
      api<ActivityLink[]>("/student/worksheets", options),
      api<QuizLink[]>("/student/quizzes", options),
    ]).then((values) => { if (!controller.signal.aborted) setLists(values); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [retry, refreshVersion]);

  const rooms = classroomId ? classrooms.filter((room) => room.classroomId === classroomId) : classrooms;
  const [lessons, activities, quizzes] = lists ?? [[], [], []];
  return <section className="panel class-learning">
    <header className="panel-heading compact"><h2>บทเรียนและกิจกรรม</h2>
      <button className="text-button" type="button" disabled={!lists && !error} onClick={() => setRetry((value) => value + 1)}>{error || live.error ? "ลองอีกครั้ง" : "โหลดใหม่"}</button>
    </header>
    {error ? <p className="assignment-empty form-error" role="alert">โหลดบทเรียน แบบทดสอบ และใบงานไม่สำเร็จ</p>
      : !lists && <p className="inline-loading" role="status">กำลังโหลดบทเรียนและกิจกรรม…</p>}
    {live.error && <p className="assignment-empty form-error" role="alert">{live.error}</p>}
    <div className="student-learning-rooms">{rooms.map((room) => {
      const inRoom = <T extends { classroomId?: string }>(items: T[]) => items.filter((item) => item.classroomId === room.classroomId);
      const roomLessons = inRoom(lessons), roomQuizzes = inRoom(quizzes), roomWorksheets = inRoom(activities), roomLive = inRoom(live.items);
      const empty = !roomLessons.length && !roomQuizzes.length && !roomWorksheets.length && !roomLive.length;
      return <section className="student-learning-room" key={room.classroomId} aria-label={room.classroomName}>
        <h3>{room.classroomName}</h3>
        {empty ? lists && !live.error && <p className="muted">ยังไม่มีบทเรียนหรือกิจกรรมในห้องเรียนนี้</p> : <div className="class-learning-grid">
          <LearningList title="บทเรียน" rows={roomLessons.map((lesson) => ({
            ...lesson, detail: "เปิดบทเรียน", href: `/lessons/${lesson.id}/classrooms/${room.classroomId}`,
          }))}/>
          <LearningList title="แบบทดสอบ" rows={roomQuizzes.map((round) => ({
            id: round.roundId, title: round.title,
            detail: [round.finishedAt && round.score !== null ? `คะแนน ${round.score}` : quizRoundStatus[round.status], learningDate(round.createdAt)].filter(Boolean).join(" · "),
            href: studentQuizLink(round.quizId, room.classroomId, round.roundId),
          }))}/>
          <LearningList title="ใบงานกิจกรรม" rows={roomWorksheets.map((round) => ({
            ...round, detail: [round.score === null ? worksheetStatus[round.status] : `คะแนน ${round.score} / ${round.maxScore}`, learningDate(round.createdAt)].filter(Boolean).join(" · "),
            href: `/worksheets/${round.id}`,
          }))}/>
          <LearningList title="กิจกรรมสด" rows={roomLive.map((activity) => ({
            ...activity, detail: [liveActivityKindLabel(activity.kind), livePhaseLabel(activity.phase, activity.kind), learningDate(activity.createdAt)].filter(Boolean).join(" · "),
            href: liveActivityPath(activity.id),
          }))}/>
        </div>}
      </section>;
    })}</div>
  </section>;
}
