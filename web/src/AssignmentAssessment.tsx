import { SubmissionDuplicates } from "./SubmissionDuplicates";
import { FeedbackInsert } from "./SupportTools";
import { teachableImageMediaType } from "../../src/teachable-image";
import { hasTwoDecimalPlaces, stepAssignmentScore, totalAssignmentScore } from "../../src/assignment-score";
import { lazy, Suspense, useEffect, useId, useState, type FormEvent } from "react";
import { wioSketchMediaType, type WioLabId } from "../../src/wio-labs";
import { api } from "./api";
import { FileThumbnail } from "./FileThumbnail";
import { SketchEditor } from "./SketchEditor";
import { TeacherAssignmentJournal } from "./AssignmentJournal";

const WioLab = lazy(() => import("./WioLab"));
const submissionDate = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Bangkok" });

type WorkFile = {
  id: string; studentId: string; studentName: string; kind: "model" | "submission" | "working";
  originalName: string; mediaType: string; sizeBytes: number | string; createdAt: string;
  studentSubmission: boolean; thumbnailAvailable: boolean; materialAvailable: boolean;
};
type AssessedWorkFile = Omit<WorkFile, "kind"> & { kind: "model" | "submission" };
type AssessmentStudent = {
  studentId: string; studentName: string; studentCode: string | null; studentNumber: number | null; archived: boolean;
  submissionCount: number; latestFile: AssessedWorkFile | null; firstSubmissionLate: boolean;
  draftScore: number | string | null; draftFeedback: string; draftCriterionScores: number[]; draftRevision: number; draftUpdatedAt: string | null;
  draftHasNewWork: boolean; publishedScore: number | string | null; publishedMaxScore: number | string | null;
  publishedFeedback: string | null; publishedCriterionScores: number[] | null; publishedRevision: number | null; publishedAt: string | null; publishedHasNewWork: boolean;
};
type Criterion = { name: string; maxPoints: number };
type Props = {
  classroomId: string; assignmentId: string; lab: WioLabId | null; maxScore: number | string; rubric: Criterion[] | null; graded: boolean; archived: boolean;
  onPreview: (file: AssessedWorkFile) => void; onFilesChanged: () => void; refresh: number;
};
type PublishPreview = {
  title: string; token: string;
  counts: { ready: number; alreadyPublished: number; noScore: number; newWork: number };
};
type AssessmentEdits = { key: string; scores?: string[]; feedback?: string };

export function validScoreInput(value: string, maximum: number) {
  const score = Number(value);
  return value !== "" && score >= 0 && score <= maximum && hasTwoDecimalPlaces(score);
}

export function AssignmentAssessment({ classroomId, assignmentId, lab, maxScore, rubric, graded, archived, onPreview, onFilesChanged, refresh }: Props) {
  const bulkPanelId = useId();
  const assessmentsPath = `/classrooms/${classroomId}/assignments/${assignmentId}/assessments`;
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<AssessmentStudent[]>([]);
  const [total, setTotal] = useState(0);
  const [reload, setReload] = useState(0);
  const [expanded, setExpanded] = useState("");
  const [sketchPreview, setSketchPreview] = useState<{ fileId: string; mode: "code" | "simulator" } | null>(null);
  const [files, setFiles] = useState<WorkFile[]>([]);
  const [filesRefresh, setFilesRefresh] = useState(0);
  const [filesLoading, setFilesLoading] = useState(false);
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [deletionNotice, setDeletionNotice] = useState<{ text: string; warning: boolean } | null>(null);
  const [edits, setEdits] = useState<AssessmentEdits | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [bulkPreview, setBulkPreview] = useState<PublishPreview | null>(null);
  const [bulkBusy, setBulkBusy] = useState<"preview" | "publish" | null>(null);
  const [bulkNotice, setBulkNotice] = useState<{ text: string; error: boolean } | null>(null);
  const selected = items.find((item) => item.studentId === expanded);
  const max = Number(maxScore);
  const criteria = rubric?.length ? rubric : null;
  const fields = criteria ?? [{ name: "คะแนน", maxPoints: max }];
  const savedCriteria = selected?.draftUpdatedAt ? selected.draftCriterionScores : selected?.publishedCriterionScores;
  const initialScores = criteria
    ? criteria.map((criterion, index) => String(savedCriteria?.[index] ?? criterion.maxPoints))
    : [String(selected?.draftScore ?? selected?.publishedScore ?? max)];
  const initialFeedback = selected?.draftUpdatedAt ? selected.draftFeedback : selected?.publishedFeedback ?? "";
  const editKey = selected ? JSON.stringify([selected.studentId, selected.draftRevision, selected.publishedAt, max, criteria]) : "";
  const currentEdits = edits?.key === editKey ? edits : null;
  const scoreInputs = currentEdits?.scores ?? initialScores;
  const feedback = currentEdits?.feedback ?? initialFeedback;
  const dirty = !!currentEdits && (feedback !== initialFeedback || scoreInputs.some((value, index) =>
    value === "" || Number(value) !== Number(initialScores[index])));
  const numericScores = scoreInputs.map(Number);
  const score = fields.every((field, index) => validScoreInput(scoreInputs[index] ?? "", field.maxPoints))
    ? totalAssignmentScore(numericScores) : null;
  const assessmentBusy = busy || deleting || bulkBusy !== null;
  const pageCount = Math.ceil(total / 20);
  const workingFile = files.find((file) => file.kind === "working");
  const assessedFiles = files.filter((file): file is AssessedWorkFile => file.kind === "model" || file.kind === "submission");
  const chosenFiles = assessedFiles.filter((file) => selectedFileIds.includes(file.id));

  useEffect(() => {
    const controller = new AbortController();
    void api<{ students: AssessmentStudent[]; total: number }>(`${assessmentsPath}?page=${page}`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) { setItems(result.students); setTotal(result.total); } })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "โหลดรายการตรวจงานไม่สำเร็จ"); });
    return () => controller.abort();
  }, [assessmentsPath, page, reload, refresh]);

  useEffect(() => {
    if (!expanded) { setFiles([]); return; }
    const controller = new AbortController();
    setFilesLoading(true);
    void api<WorkFile[]>(`/classrooms/${classroomId}/assignments/${assignmentId}/files?studentId=${expanded}`, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setFiles(result);
        setSelectedFileIds((ids) => ids.filter((id) => result.some((file) => file.id === id)));
      })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "โหลดไฟล์นักเรียนไม่สำเร็จ"); })
      .finally(() => { if (!controller.signal.aborted) setFilesLoading(false); });
    return () => controller.abort();
  }, [classroomId, assignmentId, expanded, filesRefresh]);

  function changeScore(index: number, value: string) {
    const scores = fields.map((_, fieldIndex) => fieldIndex === index ? value : scoreInputs[fieldIndex] ?? "");
    setEdits({ ...currentEdits, key: editKey, scores });
  }

  function changeFeedback(value: string) {
    setEdits({ ...currentEdits, key: editKey, feedback: value });
  }

  function expand(studentId: string) {
    setExpanded(studentId);
    setEdits(null);
    setSketchPreview(null);
    setFiles([]);
    setFilesLoading(Boolean(studentId));
    setSelectedFileIds([]);
    setDeletionNotice(null);
    setError("");
  }

  function goToPage(nextPage: number) {
    expand("");
    setItems([]);
    setPage(nextPage);
  }

  async function publishAll(preview?: PublishPreview) {
    if (archived || assessmentBusy) return;
    if (dirty) {
      setBulkNotice({ text: "กรุณาบันทึกฉบับร่างที่กำลังแก้ไขก่อนเผยแพร่คะแนนทั้งหมด", error: true });
      return;
    }
    setBulkNotice(null);
    setBulkBusy(preview ? "publish" : "preview");
    try {
      if (preview) {
        const result = await api<{ published: number }>(assessmentsPath + "/publish", {
          method: "POST", body: JSON.stringify({ token: preview.token }),
        });
        setBulkPreview(null);
        setBulkNotice({ text: `เผยแพร่คะแนนแล้ว ${result.published} คน นักเรียนแต่ละคนเห็นเฉพาะผลของตนเอง`, error: false });
        setReload((value) => value + 1);
      } else {
        setBulkPreview(await api<PublishPreview>(assessmentsPath + "/publish-preview"));
      }
    } catch (reason) {
      setBulkPreview(null);
      setBulkNotice({ text: reason instanceof Error ? reason.message : "เผยแพร่คะแนนไม่สำเร็จ", error: true });
    } finally {
      setBulkBusy(null);
    }
  }

  async function saveDraft(event: FormEvent) {
    event.preventDefault();
    if (!selected || assessmentBusy || filesLoading || score === null) return;
    setBusy(true); setError("");
    try {
      await api(`/classrooms/${classroomId}/assignments/${assignmentId}/students/${selected.studentId}/assessment`, {
        method: "PUT", body: JSON.stringify({ score, criterionScores: criteria ? numericScores : undefined, feedback, revision: selected.draftRevision, reviewedFileIds: assessedFiles.map((file) => file.id) }),
      });
      setReload((value) => value + 1); onFilesChanged();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "บันทึกคะแนนไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  async function publish(student: AssessmentStudent) {
    if (assessmentBusy) return;
    setBusy(true); setError("");
    try {
      await api(`/classrooms/${classroomId}/assignments/${assignmentId}/students/${student.studentId}/assessment/publish`, {
        method: "POST", body: JSON.stringify({ revision: student.draftRevision }),
      });
      setReload((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "เผยแพร่คะแนนไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  async function unpublish(student: AssessmentStudent) {
    if (assessmentBusy || student.publishedRevision === null || !window.confirm("ซ่อนคะแนนและความคิดเห็นนี้จากนักเรียนหรือไม่?")) return;
    setBusy(true); setError("");
    try {
      await api(`/classrooms/${classroomId}/assignments/${assignmentId}/students/${student.studentId}/assessment/unpublish`, {
        method: "POST", body: JSON.stringify({ revision: student.publishedRevision }),
      });
      setReload((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "ซ่อนคะแนนไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  async function remove(targets: WorkFile[], confirmation: string) {
    if (!targets.length || assessmentBusy || !window.confirm(confirmation)) return;
    setDeleting(true);
    setDeletionNotice(null);
    setError("");
    const removed = new Set<string>();
    let firstFailure = "";
    let cleanupPending = false;
    for (const file of targets) {
      try {
        const result = await api<{ ok: boolean; cleanupPending: boolean }>("/files/" + file.id, { method: "DELETE" });
        removed.add(file.id);
        cleanupPending ||= result.cleanupPending;
      } catch (reason) {
        firstFailure ||= reason instanceof Error ? reason.message : "ลบไฟล์ไม่สำเร็จ";
      }
    }
    const failed = targets.length - removed.size;
    setFiles((current) => current.filter((file) => !removed.has(file.id)));
    setSelectedFileIds((ids) => ids.filter((id) => !removed.has(id)));
    setSketchPreview((current) => current && removed.has(current.fileId) ? null : current);
    setDeletionNotice({
      text: [`ลบแล้ว ${removed.size} จาก ${targets.length} ไฟล์`, failed ? `ลบไม่สำเร็จ ${failed} ไฟล์ (${firstFailure})` : "",
        cleanupPending ? "ลบรายการแล้ว แต่ยังมีไฟล์ค้างลบในพื้นที่จัดเก็บ" : ""].filter(Boolean).join(" · "),
      warning: failed > 0 || cleanupPending,
    });
    setFilesLoading(true);
    setFilesRefresh((value) => value + 1);
    setReload((value) => value + 1);
    setDeleting(false);
    if (removed.size) onFilesChanged();
  }

  function removeOne(file: WorkFile) {
    void remove([file], `ลบไฟล์ “${file.originalName}” ถาวรหรือไม่?`);
  }

  function toggleSketch(fileId: string, mode: "code" | "simulator") {
    setSketchPreview((current) => current?.fileId === fileId && current.mode === mode ? null : { fileId, mode });
  }

  return <section className="submission-review"><header><div><h3>{graded ? "ตรวจงานและให้คะแนน" : "ตรวจงาน"}</h3><p className="muted">{graded ? `คะแนนเต็ม ${max} · นักเรียนเห็นเฉพาะคะแนนของตนเอง` : "ไม่คิดคะแนน"}</p></div>
    {graded && !archived && <button className="button button-quiet" type="button" disabled={assessmentBusy || !!bulkPreview}
      aria-expanded={!!bulkPreview} aria-controls={bulkPanelId} onClick={() => void publishAll()}>
      {bulkBusy === "preview" ? "กำลังตรวจสอบ…" : "เผยแพร่คะแนนทั้งหมด"}
    </button>}
  </header>
    {bulkNotice && !archived && <p className={bulkNotice.error ? "form-error" : "assessment-published"} role={bulkNotice.error ? "alert" : "status"}>{bulkNotice.text}</p>}
    <div id={bulkPanelId} hidden={archived || !bulkPreview}>
      {bulkPreview && !archived && <section className="assessment-release">
        <h4>เผยแพร่คะแนน · {bulkPreview.title}</h4>
        <p role="status"><strong>พร้อมเผยแพร่ {bulkPreview.counts.ready} คน</strong> นักเรียนจะเห็นคะแนนและความคิดเห็นของตนเอง</p>
        <ul>
          <li>เผยแพร่แล้ว {bulkPreview.counts.alreadyPublished} คน</li>
          <li>ยังไม่มีคะแนน {bulkPreview.counts.noScore} คน</li>
          <li>มีงานใหม่รอตรวจ {bulkPreview.counts.newWork} คน</li>
        </ul>
        <div className="assessment-actions">
          <button className="button button-primary" type="button" disabled={assessmentBusy || bulkPreview.counts.ready === 0} onClick={() => void publishAll(bulkPreview)}>
            {bulkBusy === "publish" ? "กำลังเผยแพร่…" : `ยืนยันเผยแพร่ ${bulkPreview.counts.ready} คน`}
          </button>
          <button className="button button-quiet" type="button" disabled={assessmentBusy} onClick={() => { setBulkPreview(null); setBulkNotice(null); }}>ยกเลิก</button>
        </div>
      </section>}
    </div>
    {error && <p className="form-error" role="alert">{error} <button type="button" className="text-button" onClick={() => {
      setError(""); setReload((value) => value + 1); setFilesRefresh((value) => value + 1);
    }}>โหลดใหม่</button></p>}
    {items.length ? <div className="assessment-list">{items.map((student) => {
      const status = student.draftHasNewWork || student.publishedHasNewWork ? "มีงานใหม่รอตรวจ" :
        student.draftUpdatedAt && student.draftRevision !== student.publishedRevision ? "ฉบับร่าง" :
          student.publishedAt ? "เผยแพร่แล้ว" : student.submissionCount ? "รอตรวจ" : "ยังไม่ส่ง";
      const isExpanded = expanded === student.studentId;
      return <article className="assessment-student" key={student.studentId}>
        <div className="assessment-summary">
          <button className="assessment-toggle" type="button" aria-expanded={isExpanded} disabled={assessmentBusy} onClick={() => expand(isExpanded ? "" : student.studentId)}><span className="assessment-number">{student.studentNumber ?? "—"}</span><span className="assessment-name"><strong>{student.studentName}</strong><small>{student.studentCode ?? ""}{student.archived ? " · เก็บรายชื่อแล้ว" : ""}</small></span><span aria-hidden="true">{isExpanded ? "⌃" : "⌄"}</span></button>
          {student.latestFile && <FileThumbnail file={student.latestFile} onPreview={() => onPreview(student.latestFile!)}/>}
          <span className="assessment-work-count">{student.submissionCount} ไฟล์{student.firstSubmissionLate ? " · ส่งงานแรกช้า" : ""}</span>
          <span className="assessment-score">{!graded ? "ไม่คิดคะแนน" : student.publishedScore === null ? "—" : `${Number(student.publishedScore)} / ${Number(student.publishedMaxScore)}`}</span>
          <span className={"assessment-state " + (student.draftHasNewWork || student.publishedHasNewWork ? "needs-review" : "")}>{status}</span>
        </div>
        {isExpanded && <div className="assessment-detail">
          {deletionNotice && <p className={deletionNotice.warning ? "form-error" : "muted"} role={deletionNotice.warning ? "alert" : "status"}>{deletionNotice.text}</p>}
          {filesLoading && <p className="inline-loading"><i className="spinner"/>กำลังโหลดไฟล์…</p>}
          {workingFile && <><h4>ไฟล์ทำงาน Blender — ยังไม่ใช่การส่งงาน</h4><article className="work-file"><span className="file-kind">BLEND</span><div className="work-file-copy"><strong>{workingFile.originalName}</strong><small>ไฟล์ทำงาน · {formatBytes(Number(workingFile.sizeBytes))}</small></div><div className="work-file-actions"><a className="text-button" href={`/api/files/${workingFile.id}/content`} download>ดาวน์โหลด</a><button className="text-button subdued" disabled={busy || deleting || filesLoading} onClick={() => removeOne(workingFile)}>ลบ</button></div></article></>}
          {assessedFiles.length ? <div className="work-file-list">
            {chosenFiles.length > 0 && <div className="assessment-file-selection">
              <button className="button button-danger" type="button" disabled={busy || deleting || filesLoading} onClick={() => void remove(chosenFiles,
                `ลบไฟล์ที่เลือก ${chosenFiles.length} ไฟล์ของ ${student.studentName} ถาวรหรือไม่? คะแนนและความคิดเห็นที่บันทึกไว้จะยังอยู่`
              )}>{deleting ? "กำลังลบ…" : `ลบไฟล์ที่เลือก (${chosenFiles.length})`}</button>
              <button className="text-button" type="button" disabled={deleting} onClick={() => setSelectedFileIds([])}>ยกเลิกการเลือก</button>
            </div>}
            {assessedFiles.map((file) => {
            const contentUrl = `/api/files/${file.id}/content`;
            const sketch = file.mediaType === wioSketchMediaType && file.originalName.toLowerCase().endsWith(".ino");
            const previewMode = sketchPreview?.fileId === file.id ? sketchPreview.mode : null;
            const previewId = "sketch-preview-" + file.id;
            const uploadedAt = submissionDate.format(new Date(file.createdAt));
            return <article className="assessment-file" key={file.id}>
              <div className="work-file">
                <input type="checkbox" className="assessment-file-checkbox" aria-label={`เลือกไฟล์ ${file.originalName} · ${uploadedAt}`}
                  disabled={deleting || filesLoading} checked={selectedFileIds.includes(file.id)}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    setSelectedFileIds((ids) => checked ? [...ids, file.id] : ids.filter((id) => id !== file.id));
                  }} />
                <FileThumbnail file={file} onPreview={() => onPreview(file)}/>
                <div className="work-file-copy"><strong>{file.originalName}</strong><small>{file.studentSubmission ? "ส่งโดยนักเรียน" : "ครูอัปโหลดให้"} · {formatBytes(Number(file.sizeBytes))} · <time dateTime={file.createdAt}>{uploadedAt}</time></small></div>
                <div className="work-file-actions">
                  {file.mediaType.startsWith("model/") && <button className="text-button" type="button" onClick={() => onPreview(file)}>แสดงตัวอย่าง</button>}
                  {file.mediaType === teachableImageMediaType && <button className="text-button" type="button" onClick={() => onPreview(file)}>ทดสอบโมเดล</button>}
                  {sketch && <button className="text-button" type="button" aria-expanded={previewMode === "code"} aria-controls={previewId}
                    onClick={() => toggleSketch(file.id, "code")}>{previewMode === "code" ? "ซ่อนโค้ด" : "ดูโค้ด"}</button>}
                  {sketch && <button className="text-button" type="button" aria-expanded={previewMode === "simulator"} aria-controls={previewId}
                    onClick={() => toggleSketch(file.id, "simulator")}>{previewMode === "simulator" ? "ปิดตัวจำลอง" : "เปิดในตัวจำลอง"}</button>}
                  <a className="text-button" href={contentUrl} download>ดาวน์โหลด</a>
                  <button className="text-button subdued" type="button" disabled={busy || deleting || filesLoading} onClick={() => removeOne(file)}>ลบ</button>
                </div>
              </div>
              {sketch && <div id={previewId} className="assessment-sketch" hidden={!previewMode}>
                {previewMode && <SketchPreview url={contentUrl} name={file.originalName} lab={lab} simulate={previewMode === "simulator"} />}
              </div>}
            </article>;
          })}</div> : !filesLoading && <p className="muted">ยังไม่มีไฟล์ที่ส่งเพื่อตรวจและให้คะแนน</p>}
          {assessedFiles.length > 1 && <SubmissionDuplicates key={student.studentId} classroomId={classroomId}
            assignmentId={assignmentId} studentId={student.studentId} disabled={assessmentBusy || deleting || filesLoading}
            onRemoved={() => {
              setSelectedFileIds([]); setSketchPreview(null);
              setFilesRefresh((value) => value + 1); setReload((value) => value + 1); onFilesChanged();
            }}/>}
          {graded && <>
          <form className="assessment-form" onSubmit={(event) => void saveDraft(event)}>
            {criteria ? <fieldset className="assessment-rubric"><legend>คะแนนตามเกณฑ์</legend>
              {criteria.map((criterion, index) => <ScoreField key={criterion.name} name={criterion.name} maximum={criterion.maxPoints}
                value={scoreInputs[index] ?? ""} onChange={(value) => changeScore(index, value)} readOnly={assessmentBusy} />)}
              <p>รวม {score ?? "—"} / {max}</p>
            </fieldset> : <ScoreField name="คะแนน" maximum={max} value={scoreInputs[0] ?? ""}
              onChange={(value) => changeScore(0, value)} readOnly={assessmentBusy} />}
            <label>ความคิดเห็น<textarea maxLength={5000} rows={3} value={feedback} onChange={(event) => changeFeedback(event.target.value)} readOnly={assessmentBusy}/></label>
            <FeedbackInsert key={student.studentId} value={feedback} onChange={changeFeedback} disabled={assessmentBusy} />
            <div className="assessment-actions"><button className="button button-primary" disabled={assessmentBusy || filesLoading || score === null}>{busy ? "กำลังบันทึก…" : "บันทึกฉบับร่าง"}</button><button className="button button-quiet" type="button" disabled={assessmentBusy || filesLoading || !student.draftUpdatedAt || student.draftHasNewWork || score === null} onClick={() => void publish(student)}>เผยแพร่คะแนน</button>{student.publishedAt && <button className="text-button" type="button" disabled={assessmentBusy} onClick={() => void unpublish(student)}>ซ่อนคะแนน</button>}</div>
          </form>
          {student.publishedScore !== null && <div className="assessment-published"><p>คะแนนที่นักเรียนเห็น: {Number(student.publishedScore)} / {Number(student.publishedMaxScore)}{student.publishedFeedback ? " · " + student.publishedFeedback : ""}</p>{rubric?.map((criterion, index) => <small key={criterion.name}>{criterion.name}: {Number(student.publishedCriterionScores?.[index] ?? 0)} / {criterion.maxPoints} · </small>)}</div>}
          </>}
          <TeacherAssignmentJournal classroomId={classroomId} assignmentId={assignmentId} studentId={student.studentId}/>
        </div>}
      </article>;
    })}</div> : <p className="muted">ไม่พบนักเรียนในห้องเรียนนี้</p>}
    {pageCount > 1 && <footer className="assessment-pagination"><button className="button button-quiet" disabled={deleting || bulkBusy !== null || page <= 1} onClick={() => goToPage(page - 1)}>ก่อนหน้า</button><span>หน้า {page} / {pageCount} · นักเรียน {total} คน</span><button className="button button-quiet" disabled={deleting || bulkBusy !== null || page >= pageCount} onClick={() => goToPage(page + 1)}>ถัดไป</button></footer>}
  </section>;
}

export function ScoreField({ name, maximum, value, onChange, readOnly }: {
  name: string; maximum: number; value: string; onChange: (value: string) => void; readOnly: boolean;
}) {
  const id = useId();
  const score = Number(value);
  const canAdjust = !readOnly && validScoreInput(value, maximum);
  const canDecrease = canAdjust && score > 0;
  const canIncrease = canAdjust && score < maximum;
  const adjust = (direction: -1 | 1) => onChange(String(stepAssignmentScore(score, maximum, direction)));

  return <div className="assessment-score-field">
    <label htmlFor={id}>{name} · เต็ม {maximum}</label>
    <div className="assessment-score-stepper">
      <button type="button" className="button button-quiet" aria-label={`ลด ${name} 1 คะแนน`} disabled={!canDecrease} onClick={() => adjust(-1)}>−1</button>
      <input id={id} type="number" inputMode="decimal" min={0} max={maximum} step="0.01" value={value}
        required readOnly={readOnly} onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          if (event.key === "ArrowUp" && canIncrease) adjust(1);
          if (event.key === "ArrowDown" && canDecrease) adjust(-1);
        }} />
      <button type="button" className="button button-quiet" aria-label={`เพิ่ม ${name} 1 คะแนน`} disabled={!canIncrease} onClick={() => adjust(1)}>+1</button>
    </div>
  </div>;
}

function SketchPreview({ url, name, lab, simulate }: { url: string; name: string; lab: WioLabId | null; simulate: boolean }) {
  const [source, setSource] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const fallback = "โหลดโค้ดไม่สำเร็จ กรุณาลองอีกครั้ง";
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) {
          const detail = await response.json().catch(() => null);
          throw new Error(typeof detail?.error === "string" ? detail.error : fallback);
        }
        const text = await response.text();
        if (!controller.signal.aborted) setSource(text);
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error && !(reason instanceof TypeError) ? reason.message : fallback);
      }
    }
    void load();
    return () => controller.abort();
  }, [url]);

  if (error) return <p className="form-error" role="alert">{error}</p>;
  if (source === null) return <p className="inline-loading" role="status"><i className="spinner" aria-hidden="true" />กำลังโหลดโค้ด…</p>;
  if (simulate) return <Suspense fallback={<p role="status">กำลังเปิดตัวจำลอง…</p>}><WioLab lab={lab} reviewSource={source} /></Suspense>;
  return <SketchEditor source={source} label={"โค้ด " + name} />;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}
