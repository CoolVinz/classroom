import { useEffect, type ReactNode } from "react";

type LearningRow = { id: string; title: string; detail: string } & ({ href: string } | { open: () => void });

export const quizRoundStatus = { awaiting_open: "รอเปิด", open: "เปิดทำแบบทดสอบ", closed: "ปิดแล้ว" };
const roundDate = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" });
export function learningDate(createdAt?: string) { return createdAt ? roundDate.format(new Date(createdAt)) : ""; }

export function useLearningTarget(id: string | undefined, ready: boolean) {
  useEffect(() => {
    if (!id || !ready) return;
    const target = document.getElementById("learning-target-" + id);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }, [id, ready]);
}

export function LearningList({ title, rows }: { title: string; rows: LearningRow[] }) {
  if (!rows.length) return null;
  return <section className="class-learning-list">
    <h3>{title} <small>{rows.length}</small></h3>
    <ul>{rows.map((row) => {
      const label: ReactNode = <><strong>{row.title}</strong><small>{row.detail}</small></>;
      return <li key={row.id}>{"href" in row
        ? <a className="class-learning-row" href={row.href}>{label}<span aria-hidden="true">↗</span></a>
        : <button className="class-learning-row" type="button" onClick={row.open}>{label}<span aria-hidden="true">›</span></button>}</li>;
    })}</ul>
  </section>;
}
