import { SubmissionDuplicates } from "./SubmissionDuplicates";
import { AssignmentMaterialLinks, type MaterialLink } from "./AssignmentMaterialLinks";
import { StudentHelpQueue, SubmissionChecklist } from "./SupportTools";
import { StudioIcon } from "./StudioIcon";
import { teachableImageMediaType } from "../../src/teachable-image";
import type { WioLabId } from "../../src/wio-labs";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "./api";
import { StudentAttendance } from "./StudentAttendance";
import { FileThumbnail } from "./FileThumbnail";
import { generateThumbnail } from "./thumbnail-jobs";
import { StudentGroups } from "./StudentGroups";
import { StudentLearning } from "./StudentLearning";
import { StudentCatchUpCards } from "./CatchUpCards";
import { StudentAssignmentJournal } from "./AssignmentJournal";

import { StudentWioLab } from "./StudentWioLab";
const ModelPreview = lazy(() => import("./ModelPreview"));
const TeachableImageLab = lazy(() => import("./TeachableImageLab"));
const TeachableAssignmentLab = lazy(() => import("./TeachableAssignmentLab"));
export type StudentUser = { id: string; username: string; displayName: string; role: "student"; isTester?: boolean };
type ClassroomMembership = { classroomId: string; classroomName: string };
export type SubmissionReceipt = { id: string; originalName: string; createdAt: string; alreadySubmitted: boolean; mediaType: string; materialAvailable: boolean };
type Assignment = { graded: boolean; materialLinks: MaterialLink[]; assignmentId: string; classroomId: string; classroomName: string; title: string; instructions: string; submissionChecklist: string[]; dueOn: string | null; firstSubmissionAt: string | null; firstSubmissionLate: boolean; publishedRubric: { name: string; maxPoints: number }[] | null; publishedCriterionScores: number[] | null; wioLab: WioLabId | null; teachableImageLab: boolean; groupSetId: string | null; groupName: string | null; teamSubmission: boolean; representativeName: string | null; canSubmitForTeam: boolean; submissionCount: number; publishedScore: number | string | null; publishedMaxScore: number | string | null; publishedFeedback: string | null; publishedAt: string | null; newWork: boolean };
type StudentFile = { id: string; teamFile?: boolean; kind: "worksheet" | "model" | "submission" | "working"; originalName: string; mediaType: string; sizeBytes: number | string; createdAt: string; late?: boolean; studentSubmission: boolean; thumbnailAvailable: boolean; materialAvailable: boolean };
type GalleryClass = { classroomId: string; classroomName: string; entryMode: "submission" | "approval"; requiredAssignmentId: string | null; requiredAssignmentTitle: string | null; hasSubmission: boolean; approved: boolean; entryAllowed: boolean };
const uploadTypes = ".pdf,.png,.jpg,.jpeg,.doc,.docx,.stl,.obj,.glb,.gltf";

export function ClassroomEntryNotice({ loading = false, error = "", retry }: { loading?: boolean; error?: string; retry?: () => void }) {
  return <main className="public-lesson-page"><section className="panel learning-panel">
    <h1>เข้าห้องเรียน</h1>
    {loading ? <p role="status">กำลังตรวจสอบรายชื่อในห้องเรียน…</p> : <>
      <p role="alert">{error || "เปิดห้องเรียนจากลิงก์นี้ไม่ได้ กรุณาตรวจสอบกับคุณครู"}</p>
      <div className="lesson-actions">
        <a className="button button-quiet" href="/">ดูทุกห้องเรียน</a>
        {retry && <button className="button button-quiet" type="button" onClick={retry}>ลองอีกครั้ง</button>}
      </div>
    </>}
  </section></main>;
}

export function StudentPortal({ user, logout, openWorld, initialClassroomId, enrollment }: {
  user: StudentUser; logout: () => void; openWorld: (classroomId: string) => void; initialClassroomId?: string; enrollment?: (retry: () => void) => React.ReactNode;
}) {
  const [classrooms, setClassrooms] = useState<ClassroomMembership[]>([]);
  const [classroomFilter, setClassroomFilter] = useState(initialClassroomId ?? "");
  const [refreshingClassrooms, setRefreshingClassrooms] = useState(true);
  const [classroomError, setClassroomError] = useState("");
  const [activityRevision, setActivityRevision] = useState(0);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [worlds, setWorlds] = useState<GalleryClass[]>([]);
  const [worldsError, setWorldsError] = useState(false);
  const worldsRequest = useRef(0);
  const assignmentsRequest = useRef(0);
  const [selectedId, setSelectedId] = useState("");
  const [fileList, setFileList] = useState<{ assignmentId: string; files: StudentFile[] } | null>(null);
  const [fileRevision, setFileRevision] = useState(0);
  const [receipts, setReceipts] = useState<{ assignmentId: string; files: SubmissionReceipt[] }>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<StudentFile | null>(null);
  const classroomAccessible = !initialClassroomId || classrooms.some((room) => room.classroomId === initialClassroomId);
  const activityReady = activityRevision > 0 && classroomAccessible;
  const visibleAssignments = classroomFilter ? assignments.filter((item) => item.classroomId === classroomFilter) : assignments;
  const selected = visibleAssignments.find((item) => item.assignmentId === selectedId) ?? visibleAssignments[0];
  const assignmentId = selected?.assignmentId;
  const classroomId = selected?.classroomId;
  const helpRoom = classrooms.find((room) => room.classroomId === (classroomFilter || classroomId)) ?? classrooms[0];
  const filesAreCurrent = !!fileList && fileList.assignmentId === assignmentId;
  const files = filesAreCurrent ? fileList.files : [];
  const workingFile = files.find((file) => file.kind === "working");
  const worksheets = files.filter((file): file is StudentFile & { kind: "worksheet" } => file.kind === "worksheet");
  const submissions = files.filter((file): file is StudentFile & { kind: "model" | "submission" } => file.kind === "model" || file.kind === "submission");

  useEffect(() => { if (assignmentId) setSelectedId(assignmentId); }, [assignmentId]);

  const refreshClassrooms = useCallback(async (signal?: AbortSignal) => {
    setRefreshingClassrooms(true);
    setClassroomError("");
    try {
      const next = await api<ClassroomMembership[]>("/student/classrooms/refresh", { method: "POST", signal });
      if (signal?.aborted) return;
      setClassrooms(next);
      setClassroomFilter((current) => current === initialClassroomId || next.some((room) => room.classroomId === current) ? current : "");
      setActivityRevision((current) => current + 1);
    } catch {
      if (signal?.aborted) return;
      setClassroomError("รีเฟรชห้องเรียนไม่สำเร็จ กรุณาลองใหม่");
      setActivityRevision((current) => current || 1);
    } finally {
      if (!signal?.aborted) setRefreshingClassrooms(false);
    }
  }, [initialClassroomId]);
  useEffect(() => {
    const controller = new AbortController();
    void refreshClassrooms(controller.signal);
    return () => controller.abort();
  }, [refreshClassrooms]);

  const loadAssignments = useCallback(async () => {
    const request = ++assignmentsRequest.current;
    try {
      const next = await api<Assignment[]>("/student/assignments");
      if (request === assignmentsRequest.current) setAssignments(next);
    } catch (reason) {
      if (request === assignmentsRequest.current) setError(reason instanceof Error ? reason.message : "โหลดงานไม่สำเร็จ");
    } finally {
      if (request === assignmentsRequest.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (activityReady) void loadAssignments();
    return () => { assignmentsRequest.current++; };
  }, [activityReady, activityRevision, loadAssignments]);
  const loadWorlds = useCallback(async () => {
    const request = ++worldsRequest.current;
    try {
      const next = await api<GalleryClass[]>("/student/worlds");
      if (request !== worldsRequest.current) return;
      setWorlds(next);
      setWorldsError(false);
    } catch {
      if (request === worldsRequest.current) setWorldsError(true);
    }
  }, []);
  useEffect(() => { if (activityReady) void loadWorlds(); }, [activityReady, activityRevision, loadWorlds]);
  useEffect(() => {
    if (!activityReady) return;
    const refresh = () => { if (document.visibilityState === "visible") void loadWorlds(); };
    window.addEventListener("focus", refresh); document.addEventListener("visibilitychange", refresh);
    return () => { worldsRequest.current++; window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [activityReady, loadWorlds]);

  useEffect(() => {
    if (!classroomAccessible || !classroomId || !assignmentId) return;
    const controller = new AbortController();
    void api<StudentFile[]>(`/student/classrooms/${classroomId}/assignments/${assignmentId}/files`, { signal: controller.signal }).then((next) => {
      if (!controller.signal.aborted) setFileList({ assignmentId, files: next });
    }).catch((reason) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "โหลดไฟล์ไม่สำเร็จ");
    });
    return () => controller.abort();
  }, [classroomAccessible, classroomId, assignmentId, fileRevision, activityRevision]);

  async function uploadAssignmentFile(target: Assignment, file: File, materialFile?: File) {
    const body = new FormData();
    body.set("file", file);
    if (materialFile) body.set("materialFile", materialFile);
    return api<SubmissionReceipt>(
      `/student/classrooms/${target.classroomId}/assignments/${target.assignmentId}/files`, { method: "POST", body });
  }

  function showReceipt(assignmentId: string, file: SubmissionReceipt) {
    setReceipts((current) => ({ assignmentId, files: [...(current?.assignmentId === assignmentId ? current.files : []), file] }));
  }

  async function submitImageModel(target: Assignment, file: File) {
    setBusy(true); setError(""); setReceipts(undefined);
    try {
      showReceipt(target.assignmentId, await uploadAssignmentFile(target, file));
      setFileRevision((current) => current + 1);
      await Promise.all([loadAssignments(), loadWorlds()]);
    } finally { setBusy(false); }
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || (selected.teamSubmission && !selected.canSubmitForTeam)) return;
    const form = event.currentTarget;
    const input = form.elements.namedItem("studentFiles") as HTMLInputElement;
    const materialInput = form.elements.namedItem("materialFile") as HTMLInputElement;
    const picked = Array.from(input.files ?? []);
    const objFiles = picked.filter((file) => file.name.toLowerCase().endsWith(".obj"));
    const materialFile = materialInput.files?.[0];
    if (!picked.length) return;
    if (materialFile && objFiles.length !== 1) { setError("เลือกไฟล์ MTL ได้เมื่อส่ง OBJ เพียงไฟล์เดียว"); return; }
    setBusy(true); setError(""); setReceipts(undefined);
    let uploaded = 0;
    try {
      for (const file of picked) {
        const uploadedFile = await uploadAssignmentFile(selected, file, file === objFiles[0] ? materialFile : undefined);
        showReceipt(selected.assignmentId, uploadedFile);
        if (!uploadedFile.alreadySubmitted) void generateThumbnail({ id: uploadedFile.id, originalName: file.name, mediaType: uploadedFile.mediaType },
          "/api/student/files/" + uploadedFile.id + "/content", "/student/files/" + uploadedFile.id + "/thumbnail", new AbortController().signal, file,
          uploadedFile.materialAvailable ? "/api/student/files/" + uploadedFile.id + "/material" : undefined, materialFile).catch(() => {});
        uploaded++;
      }
      input.value = "";
      materialInput.value = "";
    } catch (reason) {
      input.value = "";
      materialInput.value = "";
      setError((reason instanceof Error ? reason.message : "ส่งงานไม่สำเร็จ") + (uploaded ? ` (ส่งแล้ว ${uploaded} จาก ${picked.length} ไฟล์)` : ""));
    } finally { setFileRevision((current) => current + 1); setBusy(false); await loadAssignments(); await loadWorlds(); }
  }

  async function saveWorkingFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !filesAreCurrent) return;
    const form = event.currentTarget;
    const input = form.elements.namedItem("workingFile") as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (workingFile && !window.confirm(`แทนที่ไฟล์ทำงาน “${workingFile.originalName}” หรือไม่? ไฟล์เดิมจะถูกลบถาวร`)) return;
    setBusy(true); setError("");
    try {
      const body = new FormData(); body.set("file", file);
      if (workingFile) body.set("replaceFileId", workingFile.id);
      const result = await api<{ cleanupPending: boolean }>(`/student/classrooms/${selected.classroomId}/assignments/${selected.assignmentId}/working-file`, { method: "PUT", body });
      input.value = "";
      if (result.cleanupPending) setError("บันทึกไฟล์ใหม่แล้ว แต่ยังลบไฟล์เดิมจากพื้นที่จัดเก็บไม่สำเร็จ");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "บันทึกไฟล์ทำงานไม่สำเร็จ"); }
    finally { setFileRevision((current) => current + 1); setBusy(false); }
  }

  async function removeWorkingFile() {
    if (!workingFile || !window.confirm(`ลบไฟล์ทำงาน “${workingFile.originalName}” ถาวรหรือไม่? ไฟล์นี้จะไม่สามารถกู้คืนได้`)) return;
    setBusy(true); setError("");
    try {
      const result = await api<{ cleanupPending: boolean }>(`/student/files/${workingFile.id}`, { method: "DELETE" });
      if (result.cleanupPending) setError("ลบข้อมูลไฟล์แล้ว แต่ยังลบไฟล์ออกจากพื้นที่จัดเก็บไม่สำเร็จ");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "ลบไฟล์ทำงานไม่สำเร็จ"); }
    finally { setFileRevision((current) => current + 1); setBusy(false); }
  }

  if (!classroomAccessible) {
    const retry = () => { void refreshClassrooms(); };
    if (activityRevision && !classroomError && enrollment) return enrollment(retry);
    return <ClassroomEntryNotice loading={refreshingClassrooms} error={classroomError} retry={retry}/>;
  }

  return <div className="app-shell"><aside className="sidebar"><div className="brand"><div className="brand-mark"><StudioIcon name="mark"/></div><div><strong>ห้องเรียน</strong><span>พื้นที่นักเรียน</span></div></div><div className="sidebar-bottom"><div className="profile"><div className="avatar">{user.displayName.slice(0, 1)}</div><div className="profile-copy"><strong>{user.displayName}</strong><span>{user.isTester ? "นักเรียนทดสอบ" : "นักเรียน"}</span></div><button className="icon-button" onClick={logout} aria-label="ออกจากระบบ" title="ออกจากระบบ">↗</button></div></div></aside>
    <main className="main-area"><header className="topbar">
      <div className="breadcrumb">ห้องเรียน <span>/</span> {user.isTester ? "นักเรียนทดสอบ" : "งานของฉัน"}</div>
      {user.isTester && <button type="button" className="text-button" onClick={logout}>ออกจากบัญชีทดสอบ</button>}
    </header><div className="page-content">
      {error && <div className="notice" role="alert">{error}<button onClick={() => setError("")} aria-label="ปิด">×</button></div>}
      <div className="page-heading"><div><p className="eyebrow">พื้นที่นักเรียน</p><h1>งานของฉัน</h1><p className="muted page-description">ดูคำชี้แจงและไฟล์ใบงาน แล้วส่งงานของคุณ</p></div></div>
      <section className="panel">
        <header className="panel-heading compact">
          <div><h2>ห้องเรียนของฉัน</h2><p className="muted">เลือกห้องเรียนเพื่อดูบทเรียน กิจกรรม และงานที่ได้รับ</p></div>
          <button className="text-button" disabled={refreshingClassrooms || busy} onClick={() => void refreshClassrooms()}>
            {refreshingClassrooms ? "กำลังรีเฟรช…" : "รีเฟรชห้องเรียน"}
          </button>
        </header>
        {classroomError && <p className="assignment-empty form-error" role="alert">{classroomError}</p>}
        {classrooms.length > 0 && <div className="student-classroom-filters" role="group" aria-label="กรองงานตามห้องเรียน">
          {[{ classroomId: "", classroomName: "ทุกห้องเรียน" }, ...classrooms].map((room) => {
            const active = room.classroomId === classroomFilter;
            return <button key={room.classroomId} className={`button ${active ? "button-primary" : "button-quiet"}`} aria-pressed={active} disabled={busy}
              onClick={() => { setPreview(null); setClassroomFilter(room.classroomId); }}>{room.classroomName}</button>;
          })}
        </div>}
        {!refreshingClassrooms && !classroomError && classrooms.length === 0 && <p className="assignment-empty muted">ยังไม่มีห้องเรียนที่เชื่อมกับบัญชีของคุณ</p>}
      </section>
      {activityReady && helpRoom && <StudentHelpQueue key={helpRoom.classroomId} classroomId={helpRoom.classroomId} classroomName={helpRoom.classroomName} />}
      <StudentAttendance refreshVersion={activityRevision ? activityRevision + fileRevision : 0}/>
      {activityReady && classrooms.length > 0 && <StudentLearning classrooms={classrooms} classroomId={classroomFilter} refreshVersion={activityRevision} />}
      {activityReady && <StudentCatchUpCards onOpenAssignment={(targetClassroom, targetAssignment) => {
        setClassroomFilter(targetClassroom); setSelectedId(targetAssignment);
        document.getElementById("student-assignments")?.scrollIntoView({ behavior: "smooth" });
      }} />}
      <StudentGroups refreshVersion={activityRevision} onError={setError}/>
      {(worlds.length > 0 || worldsError) && <section className="panel">
        <header className="panel-heading compact">
          <h2>โลกเสมือน</h2>
          <button className="text-button" onClick={() => void loadWorlds()}>{worldsError ? "ลองใหม่" : "ตรวจสอบสิทธิ์"}</button>
        </header>
        {worldsError ? <p className="assignment-empty muted" role="alert">ตรวจสอบสิทธิ์เข้าโลกเสมือนไม่สำเร็จ</p> : <div className="gallery-world-links">{worlds.map((world) => <article className="gallery-entry-card" key={world.classroomId}><div><strong>{world.classroomName}</strong>{world.entryAllowed ? <p className="muted">คุณมีสิทธิ์เข้าโลกเสมือน</p> : <p className="muted">{!world.requiredAssignmentTitle ? "ยังไม่มีงานที่เปิดอยู่ จึงยังเข้าโลกไม่ได้" : !world.hasSubmission ? `ส่งงานล่าสุดก่อนเข้าโลก: ${world.requiredAssignmentTitle}` : world.entryMode === "approval" && !world.approved ? `ส่งแล้ว · รอครูอนุมัติสำหรับงาน ${world.requiredAssignmentTitle}` : "สถานะสิทธิ์เข้าโลกกำลังปรับปรุง"}</p>}</div><div className="gallery-world-links">{world.entryAllowed ? <button className="button button-primary" onClick={() => openWorld(world.classroomId)}>เข้าโลก ↗</button> : world.requiredAssignmentId && <button className="button button-quiet" disabled={busy} onClick={() => { setPreview(null); setClassroomFilter((current) => current ? world.classroomId : ""); setSelectedId(world.requiredAssignmentId!); document.getElementById("student-assignments")?.scrollIntoView({ behavior: "smooth" }); }}>ไปยังงานล่าสุด</button>}</div></article>)}</div>}
      </section>}
      <section id="student-assignments" className="panel"><header className="panel-heading compact"><div><h2>งานที่ได้รับ <small>{visibleAssignments.length} งาน</small></h2>{classroomFilter && <p className="muted">{classrooms.find((room) => room.classroomId === classroomFilter)?.classroomName}</p>}</div><button className="text-button" disabled={loading || refreshingClassrooms} onClick={() => void loadAssignments()}>โหลดใหม่</button></header>
        {loading ? <p className="inline-loading"><i className="spinner"/>กำลังโหลดงาน…</p> : visibleAssignments.length ? <div className="assignment-list">{visibleAssignments.map((assignment) => {
          const active = assignment.assignmentId === assignmentId;
          return <div className="assignment-row" key={assignment.assignmentId}><button className={"assignment-select " + (active ? "selected" : "")} aria-pressed={active} disabled={busy} onClick={() => { setPreview(null); setSelectedId(assignment.assignmentId); }}><strong>{assignment.title}</strong><small>{assignment.classroomName} · {assignment.dueOn ? `กำหนดส่ง ${assignment.dueOn}` : "ไม่กำหนดวันส่ง"} · {assignment.teamSubmission ? "กลุ่มส่งแล้ว" : "ส่งแล้ว"} {assignment.submissionCount} ไฟล์{assignment.firstSubmissionLate ? " · ส่งงานแรกช้า" : ""}</small></button>{active && <span className="assignment-marker">●</span>}</div>;
        })}</div> : <p className="assignment-empty muted">{classroomFilter ? "ยังไม่มีงานในห้องเรียนนี้" : "ยังไม่มีงานที่เปิดอยู่"}</p>}
      </section>
      {selected && <section className="panel" key={assignmentId}><header className="panel-heading"><div><p className="eyebrow">{selected.classroomName}</p><h2>{selected.title}</h2><p className="muted">{selected.dueOn ? `กำหนดส่ง ${selected.dueOn} · สิ้นวันตามเวลาไทย · รับงานช้าได้` : "ไม่มีกำหนดส่ง"}{selected.firstSubmissionLate ? " · งานแรกส่งช้ากว่ากำหนด" : selected.firstSubmissionAt ? " · งานแรกส่งทันกำหนด" : ""}</p>{selected.teamSubmission ? <p className="muted">{selected.groupName
          ? `กลุ่มของคุณ · ${selected.groupName} · ${selected.canSubmitForTeam ? "คุณเป็นตัวแทนส่งงาน" : selected.representativeName ? "ผู้ส่งงาน: " + selected.representativeName : "รอครูเลือกตัวแทน"}`
          : "ยังไม่มีกลุ่มที่ยืนยันสำหรับงานนี้ กรุณาติดต่อครู"}</p>
          : selected.groupSetId && <p className="muted">{selected.groupName ? `กลุ่มของคุณ · ${selected.groupName}` : "คุณยังไม่มีกลุ่ม · ส่งงานรายบุคคลได้ตามปกติ"}</p>}{selected.instructions && <p className="muted assignment-instructions">{selected.instructions}</p>}</div></header>
        {selected.graded === false && <p className="muted">ไม่คิดคะแนน</p>}
        {!!selected.submissionChecklist?.length && <SubmissionChecklist key={JSON.stringify(selected.submissionChecklist)} items={selected.submissionChecklist} />}
        {selected.graded && selected.publishedScore !== null && selected.publishedScore !== undefined && <div className="student-assessment"><strong>คะแนน: {Number(selected.publishedScore)} / {Number(selected.publishedMaxScore)}</strong>{selected.publishedFeedback && <p>{selected.publishedFeedback}</p>}{selected.publishedRubric?.map((criterion, index) => <p key={criterion.name}><small>{criterion.name}: {Number(selected.publishedCriterionScores?.[index] ?? 0)} / {criterion.maxPoints}</small></p>)}{selected.newWork && <small>มีไฟล์งานใหม่รอครูตรวจ</small>}</div>}
        {selected.wioLab && <StudentWioLab studentId={user.id} classroomId={selected.classroomId} assignmentId={selected.assignmentId}
          lab={selected.wioLab} disabled={busy} onSubmitting={setBusy} onSubmitted={async (receipt) => {
            setReceipts({ assignmentId: selected.assignmentId, files: [receipt] });
            setFileRevision((current) => current + 1);
            await Promise.all([loadAssignments(), loadWorlds()]);
          }} />}
        {selected.teachableImageLab && <Suspense fallback={<p className="inline-loading">กำลังเปิดแล็บ…</p>}>
          <TeachableAssignmentLab key={user.id + ":" + selected.assignmentId} draftKey={user.id + ":" + selected.assignmentId}
            disabled={busy || !!preview} onSubmit={(file) => submitImageModel(selected, file)} />
        </Suspense>}
        {(!selected.teamSubmission || selected.canSubmitForTeam) && <form className="work-upload" onSubmit={(event) => void upload(event)}><label className="work-file-input">เลือกไฟล์งาน<input name="studentFiles" type="file" accept={uploadTypes + (selected.wioLab ? ",.ino" : "")} multiple required/></label><label className="work-file-input">ไฟล์สี MTL (ไม่บังคับ)<input name="materialFile" type="file" accept=".mtl"/><small>เลือกคู่กับ OBJ ไฟล์เดียว · สีพื้นผิวเท่านั้น ไม่รองรับรูป texture</small></label><button className="button button-primary" disabled={busy}>{busy ? "กำลังส่งงาน…" : "ส่งไฟล์"}</button><small>PDF, รูปภาพ, Word, STL, OBJ, GLB หรือ glTF · ไม่เกิน 50 MB รวม OBJ และ MTL · GLB/glTF รองรับรูปพื้นผิวฝังในไฟล์แบบ PNG, JPEG และ WebP ภาพนิ่ง · แนะนำ Blender → glTF Binary (.glb)</small></form>}
        {receipts?.assignmentId === selected.assignmentId && <ul className="assessment-published" role="status">
          {receipts.files.map((file, index) => <li key={index}>
            <strong>{file.alreadySubmitted ? "ส่งไฟล์นี้แล้ว" : "ส่งงานสำเร็จ"}</strong> · {file.originalName} · {formatDate(file.createdAt)}
          </li>)}
        </ul>}
        <section className="student-submission-groups"><h3>ไฟล์ทำงาน Blender — ยังไม่ใช่การส่งงาน</h3><p className="muted">ดาวน์โหลดมาแก้ไขใน Blender แล้วอัปโหลดไฟล์ใหม่เพื่อแทนที่ไฟล์เดิม · ก่อนย้ายไปใช้คอมพิวเตอร์เครื่องอื่น ให้เลือก File → External Data → Pack Resources เพื่อรวม texture ไว้ในไฟล์</p>{workingFile ? <article className="work-file"><span className="file-kind">BLEND</span><div className="work-file-copy"><strong>{workingFile.originalName}</strong><small>บันทึก {formatDate(workingFile.createdAt)} · {formatBytes(Number(workingFile.sizeBytes))}</small></div><div className="work-file-actions"><a className="text-button" href={`/api/student/files/${workingFile.id}/content`} download>ดาวน์โหลด</a><button className="text-button subdued" type="button" disabled={busy} onClick={() => void removeWorkingFile()}>ลบ</button></div></article> : <p className="muted">ยังไม่มีไฟล์ทำงานที่บันทึกไว้</p>}<form className="work-upload" onSubmit={(event) => void saveWorkingFile(event)}><label className="work-file-input">{workingFile ? "เลือกไฟล์ Blender ใหม่เพื่อแทนที่" : "เลือกไฟล์ Blender"}<input name="workingFile" type="file" accept=".blend" required/></label><button className="button button-quiet" disabled={busy || !filesAreCurrent}>{workingFile ? "แทนที่ไฟล์ทำงาน" : "บันทึกไฟล์ทำงาน"}</button><small>ไฟล์ .blend · ไม่เกิน 50 MB · ไม่รวมในจำนวนงานที่ส่ง</small></form></section>
        <AssignmentMaterialLinks links={selected.materialLinks}/>
        <div className="student-submission-groups"><h3>ใบงานและคำชี้แจง</h3>{worksheets.length ? worksheets.map((file) => <FileRow key={file.id} file={file} onPreview={setPreview}/>) : <p className="muted">ครูยังไม่ได้แนบใบงาน</p>}<h3>{selected.teamSubmission ? "งานที่กลุ่มส่งแล้ว" : "งานที่ส่งแล้ว"}</h3>{submissions.length ? submissions.map((file) => <FileRow key={file.id} file={file} onPreview={setPreview}/>) : <p className="muted">ยังไม่ได้ส่งงานนี้</p>}
          {submissions.length > 1 && (!selected.teamSubmission || selected.canSubmitForTeam) &&
            <SubmissionDuplicates key={selected.assignmentId} classroomId={selected.classroomId} assignmentId={selected.assignmentId}
              student disabled={busy} onRemoved={async () => {
                setPreview(null); setFileRevision((value) => value + 1);
                await Promise.all([loadAssignments(), loadWorlds()]);
              }}/>}
        </div>
        <StudentAssignmentJournal classroomId={selected.classroomId} assignmentId={selected.assignmentId} disabled={busy}/>
      </section>}
    </div></main>
    {preview && files.some((file) => file.id === preview.id) && <Suspense fallback={<div className="loading"><span className="spinner"/>กำลังเปิดตัวแสดงโมเดล…</div>}>{preview.mediaType === teachableImageMediaType
      ? <TeachableImageLab key={preview.id} saved={{ path: "/api/student/files/" + preview.id + "/content", name: preview.originalName }} close={() => setPreview(null)}/>
      : <ModelPreview file={preview} contentPath={"/api/student/files/" + preview.id + "/content"} materialPath={preview.materialAvailable ? "/api/student/files/" + preview.id + "/material" : undefined} close={() => setPreview(null)}/>}</Suspense>}
  </div>;
}

function FileRow({ file, onPreview }: { file: StudentFile & { kind: "worksheet" | "model" | "submission" }; onPreview: (file: StudentFile) => void }) {
  const model = file.mediaType.startsWith("model/");
  const teachable = file.mediaType === teachableImageMediaType;
  const content = "/api/student/files/" + file.id + "/content";
  return <article className="work-file"><FileThumbnail file={file} student onPreview={() => onPreview(file)}/><div className="work-file-copy"><strong>{file.originalName}</strong><small>{file.studentSubmission ? "ส่งโดยคุณ · " : file.teamFile ? "ไฟล์งานกลุ่ม · " : file.kind === "worksheet" ? "ไฟล์จากครู · " : "ครูอัปโหลดให้คุณ · "}{formatDate(file.createdAt)} · {formatBytes(Number(file.sizeBytes))}{file.late ? " · ส่งช้า" : ""}</small></div><div className="work-file-actions">{(model || teachable) && <button className="text-button" onClick={() => onPreview(file)}>{teachable ? "ทดสอบโมเดล" : "แสดงตัวอย่าง"}</button>}<a className="text-button" href={content} target={file.mediaType.startsWith("image/") || file.mediaType === "application/pdf" ? "_blank" : undefined} rel="noreferrer" download={file.mediaType.startsWith("image/") || file.mediaType === "application/pdf" ? undefined : true}>{model || teachable ? "ดาวน์โหลด" : "เปิดไฟล์"}</a></div></article>;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(new Date(value));
}

function formatBytes(bytes: number) {
  return bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + " KB" : (bytes / (1024 * 1024)).toFixed(1) + " MB";
}
