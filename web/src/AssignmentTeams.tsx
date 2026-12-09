import { SubmissionDuplicates } from "./SubmissionDuplicates";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { totalAssignmentScore } from "../../src/assignment-score";
import { api } from "./api";
import { FileThumbnail } from "./FileThumbnail";
import { ScoreField, validScoreInput } from "./AssignmentAssessment";

type File = {
  id: string; kind: "model" | "submission"; originalName: string; mediaType: string; materialAvailable: boolean;
  thumbnailAvailable: boolean; sizeBytes: number; createdAt: string; late: boolean | null;
};
type Person = { id: string; name: string; number: number | null; archived: boolean };
type Criterion = { name: string; maxPoints: number };
type Mark = { score: number; criterionScores?: number[] };
type Draft = Mark & { feedback: string; reviewedFileIds: string[]; overrides: (Mark & { studentId: string })[] };
type Team = { id: string; name: string; representativeId: string | null; members: Person[];
  revision: number; draft: Draft | null; published: Draft | null; files: File[] };
type TeamList = { teams: Team[]; source?: { revision: number; status: string } };
const personName = (person: Person) => (person.number === null ? "" : person.number + " · ") + person.name + (person.archived ? " (เก็บแล้ว)" : "");

export function AssignmentTeams({ classroomId, assignmentId, archived, graded, maxScore, rubric, onPreview, onChanged }: {
  classroomId: string; assignmentId: string; archived: boolean; graded: boolean; maxScore: number;
  rubric: Criterion[] | null; onPreview: (file: File) => void; onChanged: () => void;
}) {
  const path = `/classrooms/${classroomId}/assignments/${assignmentId}/teams`;
  const [list, setList] = useState<TeamList>();
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    try { setList(await api<TeamList>(path, { signal })); }
    catch (reason) {
      if (!signal?.aborted) setError(reason instanceof Error ? reason.message : "โหลดกลุ่มไม่สำเร็จ");
    }
  }, [path]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function change(action: () => Promise<unknown>, refreshAssignment = false) {
    setBusy(true);
    setError("");
    try {
      await action();
      await load();
      if (refreshAssignment) onChanged();
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "บันทึกกลุ่มไม่สำเร็จ");
      return false;
    } finally { setBusy(false); }
  }

  async function confirmTeams() {
    if (!list?.source || !window.confirm("ยืนยันรายชื่อกลุ่มปัจจุบันสำหรับงานนี้หรือไม่? การย้ายกลุ่มในภายหลังจะไม่เปลี่ยนรายชื่อในงานนี้")) return;
    await change(() => api(path + "/confirm", { method: "POST", body: JSON.stringify({ revision: list.source!.revision }) }), true);
  }

  return <section className="submission-review team-review">
    <header><h3>ตรวจงานกลุ่ม</h3><button type="button" className="text-button" disabled={busy}
      onClick={() => { setError(""); setSelected(""); void load(); }}>โหลดกลุ่มใหม่</button></header>
    {error && <p role="alert" className="form-error">{error}</p>}
    {!list && !error && <p role="status">กำลังโหลดกลุ่ม…</p>}
    {list && !list.teams.length && <>
      <p className="muted">ยืนยันรายชื่อจากชุดกลุ่ม แล้วเลือกตัวแทนของแต่ละกลุ่มก่อนส่งงาน</p>
      {!archived && <button type="button" className="button button-primary" disabled={busy || !list.source || !["open", "locked"].includes(list.source.status)}
        onClick={() => void confirmTeams()}>ยืนยันรายชื่อกลุ่ม</button>}
    </>}
    {!!list?.teams.length && <div className="assessment-list">{list.teams.map((team) => {
      const representative = team.members.find((person) => person.id === team.representativeId && !person.archived);
      return <article key={team.id} className="assessment-student">
        <button type="button" className="assessment-toggle team-assessment-row" disabled={busy} aria-expanded={selected === team.id}
          onClick={() => setSelected((current) => current === team.id ? "" : team.id)}>
          <strong>{team.name}</strong><span>{representative ? "ตัวแทน · " + representative.name : "ยังไม่ได้เลือกตัวแทน"}</span>
          <span>{team.files.length ? `ส่งแล้ว ${team.files.length} ไฟล์` : "ยังไม่ส่ง"}</span>
          <span>{!graded ? "ไม่คิดคะแนน" : team.published ? `คะแนนกลุ่ม ${team.published.score}` : "ยังไม่เผยแพร่คะแนน"}</span>
        </button>
        {selected === team.id && <TeamEditor key={team.id} team={team} path={path + "/" + team.id} disabled={busy || archived}
          classroomId={classroomId} assignmentId={assignmentId} graded={graded} maxScore={maxScore} rubric={rubric} onPreview={onPreview} change={change}/>}
      </article>;
    })}</div>}
  </section>;
}

function TeamEditor({ team, path, disabled, classroomId, assignmentId, graded, maxScore, rubric, onPreview, change }: {
  team: Team; path: string; disabled: boolean; classroomId: string; assignmentId: string; graded: boolean; maxScore: number; rubric: Criterion[] | null; onPreview: (file: File) => void;
  change: (action: () => Promise<unknown>, refreshAssignment?: boolean) => Promise<boolean>;
}) {
  const criteria = rubric ?? [{ name: "คะแนน", maxPoints: maxScore }];
  const inputsFor = (mark?: Mark | null) => rubric
    ? criteria.map((criterion, index) => String(mark?.criterionScores?.[index] ?? criterion.maxPoints))
    : [String(mark?.score ?? maxScore)];
  const [representativeId, setRepresentativeId] = useState(team.representativeId ?? "");
  const [scores, setScores] = useState(() => inputsFor(team.draft));
  const [feedback, setFeedback] = useState(team.draft?.feedback ?? "");
  const [overrides, setOverrides] = useState(() => Object.fromEntries((team.draft?.overrides ?? [])
    .filter(({ studentId }) => team.members.some(({ id }) => id === studentId))
    .map((mark) => [mark.studentId, inputsFor(mark)])));
  const [dirty, setDirty] = useState(false);
  const stale = team.draft && (team.draft.reviewedFileIds.length !== team.files.length ||
    team.files.some(({ id }) => !team.draft!.reviewedFileIds.includes(id)));
  const newWork = team.published && team.files.some(({ id }) => !team.published!.reviewedFileIds.includes(id));
  const valid = (values: string[]) => criteria.every((criterion, index) => validScoreInput(values[index] ?? "", criterion.maxPoints));
  const toMark = (values: string[]) => ({
    score: totalAssignmentScore(values.map(Number)), criterionScores: rubric ? values.map(Number) : undefined,
  });

  async function save(event: FormEvent) {
    event.preventDefault();
    if (disabled || !valid(scores) || Object.values(overrides).some((values) => !valid(values))) return;
    if (await change(() => api(path + "/assessment", { method: "PUT", body: JSON.stringify({
      revision: team.revision, ...toMark(scores), feedback, reviewedFileIds: team.files.map(({ id }) => id),
      overrides: Object.entries(overrides).map(([studentId, values]) => ({ studentId, ...toMark(values) })),
    }) }), true)) setDirty(false);
  }

  function fields(values: string[], onChange: (next: string[]) => void) {
    return criteria.map((criterion, index) => <ScoreField key={criterion.name} name={criterion.name}
      maximum={criterion.maxPoints} value={values[index] ?? ""} readOnly={disabled}
      onChange={(value) => { setDirty(true); onChange(values.map((previous, key) => key === index ? value : previous)); }}/>);
  }

  return <div className="assessment-detail">
    <div className="assignment-actions">
      <label>ตัวแทนกลุ่ม <select value={representativeId} disabled={disabled} onChange={(event) => setRepresentativeId(event.target.value)}>
        <option value="">เลือกนักเรียน</option>
        {team.members.map((person) => <option key={person.id} disabled={person.archived} value={person.id}>{personName(person)}</option>)}
      </select></label>
      <button type="button" className="button button-quiet" disabled={disabled || !representativeId || representativeId === team.representativeId}
        onClick={() => void change(() => api(path + "/representative", { method: "PUT",
          body: JSON.stringify({ revision: team.revision, studentId: representativeId }) }))}>บันทึกตัวแทน</button>
    </div>
    <p className="muted">สมาชิก · {team.members.length ? team.members.map(personName).join(", ") : "ไม่มีสมาชิก"}</p>
    {newWork && <p role="status">มีไฟล์งานใหม่รอตรวจ</p>}
    <div className="work-file-list">{team.files.map((file) => <article className="work-file" key={file.id}>
      <FileThumbnail file={file} onPreview={() => onPreview(file)}/>
      <div className="work-file-copy"><strong>{file.originalName}</strong><small>{new Date(file.createdAt).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}{file.late ? " · ส่งช้า" : ""}</small></div>
      <div className="work-file-actions">
        {file.mediaType.startsWith("model/") && <button type="button" className="text-button" onClick={() => onPreview(file)}>แสดงตัวอย่าง</button>}
        <a className="text-button" href={`/api/files/${file.id}/content`} download>ดาวน์โหลด</a>
        {!disabled && <button type="button" className="text-button subdued" onClick={() => {
          if (window.confirm(`ลบไฟล์ “${file.originalName}” ของทั้งกลุ่มหรือไม่?`)) void change(() => api(`/files/${file.id}`, { method: "DELETE" }), true);
        }}>ลบ</button>}
      </div>
    </article>)}</div>
    {team.files.length > 1 && <SubmissionDuplicates key={team.id} classroomId={classroomId} assignmentId={assignmentId} teamId={team.id}
      disabled={disabled} onRemoved={() => change(async () => {}, true)}/>}
    {graded && <form className="assessment-form" onSubmit={(event) => void save(event)}>
      <fieldset className="assessment-rubric"><legend>คะแนนกลุ่ม</legend>{fields(scores, setScores)}</fieldset>
      <label>ความคิดเห็นสำหรับทั้งกลุ่ม<textarea maxLength={5000} rows={3} readOnly={disabled} value={feedback}
        onChange={(event) => { setDirty(true); setFeedback(event.target.value); }}/></label>
      <details>
        <summary>ปรับคะแนนรายคน</summary>
        {team.members.map((person) => <fieldset className="assessment-rubric" key={person.id}>
          <legend>{personName(person)}{team.published && ` · เผยแพร่แล้ว ${team.published.overrides.find(({ studentId }) => studentId === person.id)?.score ?? team.published.score}`}</legend>
          {overrides[person.id] ? <>
            {fields(overrides[person.id]!, (values) => setOverrides((old) => ({ ...old, [person.id]: values })))}
            <button type="button" className="text-button" disabled={disabled} onClick={() => {
              setDirty(true);
              setOverrides((old) => Object.fromEntries(Object.entries(old).filter(([id]) => id !== person.id)));
            }}>ใช้คะแนนกลุ่ม</button>
          </> : <button type="button" className="text-button" disabled={disabled} onClick={() => {
            setDirty(true);
            setOverrides((old) => ({ ...old, [person.id]: [...scores] }));
          }}>ปรับคะแนน</button>}
        </fieldset>)}
      </details>
      {stale && <p className="muted">ไฟล์เปลี่ยนแล้ว ตรวจไฟล์และบันทึกฉบับร่างอีกครั้งก่อนเผยแพร่</p>}
      <div className="assessment-actions">
        <button type="submit" className="button button-primary" disabled={disabled || !team.members.length || !valid(scores) || Object.values(overrides).some((values) => !valid(values))}>บันทึกฉบับร่าง</button>
        <button type="button" className="button button-quiet" disabled={disabled || !team.members.length || !team.draft || dirty || !!stale}
          onClick={() => void change(() => api(path + "/assessment/publish", { method: "POST", body: JSON.stringify({ revision: team.revision }) }))}>เผยแพร่คะแนนกลุ่ม</button>
      </div>
    </form>}
  </div>;
}
