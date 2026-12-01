import { useEffect, useState } from "react";
import { api } from "./api";
import { LearningList, learningDate, quizRoundStatus } from "./LearningList";
import { liveActivityKindLabel, livePhaseLabel, type LiveActivityLink } from "./LiveActivityLinks";
import { worksheetStatus } from "./WorksheetActivity";

export type LearningTarget = { kind: "lessons" | "quizzes" | "worksheets"; id: string; roundId?: string };
type ClassLesson = { id: string; title: string; publishedAt: string | null; quizLinks: { quizId: string }[] | null };
type ClassQuiz = { id: string; title: string; quizId: string; status: keyof typeof quizRoundStatus; createdAt: string };
type ClassWorksheet = { id: string; title: string; worksheetId: string; status: keyof typeof worksheetStatus; createdAt: string; lessonTitle: string | null };
type Lists = [ClassLesson[], ClassQuiz[], ClassWorksheet[], { activities: LiveActivityLink[] }];

export function ClassroomLearning({ classroomId, openItem, openLive }: {
  classroomId: string; openItem: (target: LearningTarget) => void; openLive: (id: string) => void;
}) {
  const [lists, setLists] = useState<Lists | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const base = "/classrooms/" + classroomId;
    const options = { signal: controller.signal };
    setLists(null); setError(false);
    void Promise.all([
      api<ClassLesson[]>(base + "/lesson-pages?includeUnpublished=true", options),
      api<ClassQuiz[]>(base + "/quizzes", options),
      api<ClassWorksheet[]>(base + "/worksheets", options),
      api<{ activities: LiveActivityLink[] }>(base + "/live-activities", options),
    ]).then((values) => { if (!controller.signal.aborted) setLists(values); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [classroomId, retry]);

  const [lessons, quizzes, worksheets, live] = lists ?? [[], [], [], { activities: [] }];
  return <section className="panel class-learning">
    <header className="panel-heading compact"><h2>บทเรียนและกิจกรรม</h2>
      <button className="text-button" type="button" disabled={!error && !lists} onClick={() => setRetry((value) => value + 1)}>{error ? "ลองอีกครั้ง" : "โหลดใหม่"}</button>
    </header>
    {error ? <p className="assignment-empty form-error" role="alert">โหลดบทเรียนและกิจกรรมไม่สำเร็จ</p>
      : !lists ? <p className="inline-loading" role="status">กำลังโหลดบทเรียนและกิจกรรม…</p>
      : !lessons.length && !quizzes.length && !worksheets.length && !live.activities.length
        ? <p className="assignment-empty muted">ยังไม่มีบทเรียนหรือกิจกรรมในห้องเรียนนี้</p>
        : <div className="class-learning-grid">
          <LearningList title="บทเรียน" rows={lessons.map((lesson) => ({
            ...lesson, detail: lesson.publishedAt ? "นักเรียนเปิดได้" : "ยกเลิกเผยแพร่ · นักเรียนยังเปิดไม่ได้",
            open: () => openItem({ kind: "lessons", id: lesson.id }),
          }))}/>
          <LearningList title="แบบทดสอบ" rows={quizzes.map((round) => {
            const titles = lessons.filter((lesson) => lesson.quizLinks?.some(({ quizId }) => quizId === round.quizId)).map(({ title }) => title);
            return { ...round, detail: [quizRoundStatus[round.status], learningDate(round.createdAt), ...titles.map((title) => "บทเรียน " + title)].join(" · "),
              open: () => openItem({ kind: "quizzes", id: round.quizId, roundId: round.id }) };
          })}/>
          <LearningList title="ใบงานกิจกรรม" rows={worksheets.map((round) => ({
            ...round, detail: [worksheetStatus[round.status], learningDate(round.createdAt), round.lessonTitle && "บทเรียน " + round.lessonTitle].filter(Boolean).join(" · "),
            open: () => openItem({ kind: "worksheets", id: round.worksheetId, roundId: round.id }),
          }))}/>
          <LearningList title="กิจกรรมสด" rows={live.activities.map((activity) => ({
            ...activity, detail: [liveActivityKindLabel(activity.kind), livePhaseLabel(activity.phase, activity.kind), learningDate(activity.createdAt),
              activity.lessonTitle && "บทเรียน " + activity.lessonTitle].filter(Boolean).join(" · "),
            open: () => openLive(activity.id),
          }))}/>
        </div>}
  </section>;
}
