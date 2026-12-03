import { useEffect, useState } from "react";
import { api } from "./api";

type Report = {
  activeStudentCount: number;
  assignments: { id: string; title: string }[];
  students: {
    studentId: string; studentNumber: number | null; studentCode: string | null;
    displayName: string; missingAssignmentIds: string[];
  }[];
};
type ReportState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; report: Report };

export function MissingWorkReport({ classroomId }: { classroomId: string }) {
  const [state, setState] = useState<ReportState>({ status: "loading" });
  const [refresh, setRefresh] = useState(0);
  const [search, setSearch] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void api<Report>(`/classrooms/${classroomId}/missing-work`, { signal: controller.signal }).then((report) => {
      if (!controller.signal.aborted) setState({ status: "ready", report });
    }).catch((reason) => {
      if (!controller.signal.aborted) {
        setState({ status: "error", message: reason instanceof Error ? reason.message : "กรุณาลองใหม่" });
      }
    });
    return () => controller.abort();
  }, [classroomId, refresh]);

  function reload() {
    setState({ status: "loading" });
    setRefresh((revision) => revision + 1);
  }

  return <section className="panel">
    <header className="panel-heading">
      <div><h2>งานที่ยังไม่ส่ง</h2><p className="muted">ติดตามงานที่เปิดอยู่ของนักเรียนแต่ละคน</p></div>
      <button className="button button-quiet" type="button" onClick={reload} disabled={state.status === "loading"}>โหลดใหม่</button>
    </header>
    <div className="missing-work-body" aria-busy={state.status === "loading"}>
      {state.status === "loading" && <p className="inline-loading" role="status"><i className="spinner" aria-hidden="true" />กำลังโหลดรายงาน…</p>}
      {state.status === "error" && <p className="form-error" role="alert">โหลดรายงานไม่สำเร็จ · {state.message}</p>}
      {state.status === "ready" && <MissingWorkResults report={state.report} search={search} onSearch={setSearch} />}
    </div>
  </section>;
}

function MissingWorkResults({ report, search, onSearch }: { report: Report; search: string; onSearch: (text: string) => void }) {
  const query = search.trim().normalize("NFC").toLocaleLowerCase("th-TH");
  const students = report.students.filter((student) =>
    student.displayName.normalize("NFC").toLocaleLowerCase("th-TH").includes(query) ||
    (student.studentCode ?? "").toLocaleLowerCase("th-TH").includes(query));
  const titles = new Map(report.assignments.map(({ id, title }) => [id, title]));
  const missingCount = report.students.reduce((total, student) => total + student.missingAssignmentIds.length, 0);

  return <>
    <dl className="missing-work-totals">
      <div><dt>งานที่เปิดอยู่</dt><dd>{report.assignments.length}</dd></div>
      <div><dt>นักเรียนที่มีงานค้าง</dt><dd>{report.students.length} <small>/ {report.activeStudentCount}</small></dd></div>
      <div><dt>งานค้างรวม</dt><dd>{missingCount}</dd></div>
    </dl>
    {report.activeStudentCount === 0 ? <p className="missing-work-empty" role="status">ยังไม่มีนักเรียนในห้องนี้</p>
      : report.assignments.length === 0 ? <p className="missing-work-empty" role="status">ไม่มีงานที่เปิดอยู่</p>
      : report.students.length === 0 ? <p className="missing-work-empty" role="status">นักเรียนทุกคนส่งงานครบแล้ว</p>
      : <>
        <label className="missing-work-search">ค้นหานักเรียน
          <input type="search" placeholder="ชื่อหรือรหัสนักเรียน" value={search} onChange={(event) => onSearch(event.target.value)} />
        </label>
        {students.length === 0 ? <p className="missing-work-empty" role="status">ไม่พบนักเรียนที่ตรงกับการค้นหา</p>
          : <ul className="missing-work-students" role="list">{students.map((student) => <li className="missing-work-student" key={student.studentId}>
            <div className="missing-work-identity">
              <span className="assessment-number" aria-label={student.studentNumber === null ? "ไม่มีเลขที่" : `เลขที่ ${student.studentNumber}`}>{student.studentNumber ?? "—"}</span>
              <div><strong>{student.displayName}</strong><small className="muted">รหัส {student.studentCode ?? "—"}</small></div>
            </div>
            <div><strong className="missing-work-count">ยังไม่ส่ง {student.missingAssignmentIds.length} งาน</strong>
              <ul className="missing-work-assignments">{student.missingAssignmentIds.map((id) => <li key={id}>{titles.get(id)}</li>)}</ul>
            </div>
          </li>)}</ul>}
      </>}
  </>;
}
