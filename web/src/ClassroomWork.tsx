import { AssignmentMaterialLinks, editableMaterialLinks, MaterialLinkFields, type MaterialLink } from "./AssignmentMaterialLinks";
import { teachableImageMediaType } from "../../src/teachable-image";
import { wioLabIds, wioLabs, type WioLabId } from "../../src/wio-labs";
import { lazy, Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "./api";
import { FileThumbnail } from "./FileThumbnail";
import { generateThumbnail } from "./thumbnail-jobs";
import { AssignmentTeams } from "./AssignmentTeams";
import { AssignmentAssessment } from "./AssignmentAssessment";
import { ChecklistField, checklistFromText } from "./SupportTools";
import { WioDemo } from "./WioDemo";

const ModelPreview = lazy(() => import("./ModelPreview"));
const TeachableImageLab = lazy(() => import("./TeachableImageLab"));
const teachableLab = "teachable-image";
type Classroom = { id: string };
type Student = { id: string; displayName: string; studentCode: string | null; studentNumber: number | null; archived: boolean };
type Criterion = { name: string; maxPoints: number };
type Assignment = { id: string; title: string; instructions: string; submissionChecklist: string[]; maxScore: number | string; dueOn: string | null; rubric: Criterion[] | null; rubricLockedAt: string | null; wioLab: WioLabId | null; teachableImageLab: boolean; groupSetId: string | null; teamSubmission: boolean; teamsConfirmed: boolean; graded: boolean; materialLinks: MaterialLink[]; archived: boolean; fileCount: number };
type GroupSet = { id: string; title: string; status: "draft" | "open" | "locked" | "archived" };
type ClassFile = { id: string; studentId: string | null; studentName: string | null; kind: "worksheet" | "model" | "submission"; originalName: string; mediaType: string; sizeBytes: number | string; createdAt: string; studentSubmission: boolean; thumbnailAvailable: boolean; materialAvailable: boolean };

export function ClassroomWork({ teacherId, room, onError }: { teacherId: string; room: Classroom; onError: (message: string) => void }) {
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [files, setFiles] = useState<ClassFile[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(false);
  const [copying, setCopying] = useState(false);
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [checklist, setChecklist] = useState("");
  const [lab, setLab] = useState<WioLabId | typeof teachableLab | "">("");
  const [groupSets, setGroupSets] = useState<GroupSet[]>([]);
  const [groupSetId, setGroupSetId] = useState("");
  const [teamSubmission, setTeamSubmission] = useState(false);
  const [graded, setGraded] = useState(true);
  const [materialLinks, setMaterialLinks] = useState<ReturnType<typeof editableMaterialLinks>>([]);
  const [maxScore, setMaxScore] = useState("100");
  const [rubricText, setRubricText] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [copyTitle, setCopyTitle] = useState("");
  const [copyDueOn, setCopyDueOn] = useState("");
  const [assessmentRefresh, setAssessmentRefresh] = useState(0);
  const [kind, setKind] = useState<"worksheet" | "model">("worksheet");
  const [studentId, setStudentId] = useState("");
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<ClassFile | null>(null);
  const selected = assignments.find((assignment) => assignment.id === selectedId) ?? null;
  const uploadKind = selected?.teamSubmission ? "worksheet" : kind;

  const loadAssignments = useCallback(async () => {
    try {
      const next = await api<Assignment[]>("/classrooms/" + room.id + "/assignments");
      setAssignments(next);
      if (!selectedId || !next.some((assignment) => assignment.id === selectedId)) {
        setSelectedId(next.find((assignment) => !assignment.archived)?.id ?? next[0]?.id ?? "");
      }
    } catch (reason) { onError(reason instanceof Error ? reason.message : "โหลดงานไม่สำเร็จ"); }
  }, [room.id, selectedId, onError]);

  useEffect(() => { void loadAssignments(); }, [loadAssignments]);
  useEffect(() => {
    const controller = new AbortController();
    void api<{ sets: GroupSet[] }>("/classrooms/" + room.id + "/group-sets", { signal: controller.signal })
      .then(({ sets }) => setGroupSets(sets))
      .catch((reason) => { if (!controller.signal.aborted) onError(reason instanceof Error ? reason.message : "โหลดชุดกลุ่มไม่สำเร็จ"); });
    return () => controller.abort();
  }, [room.id, onError]);
  useEffect(() => {
    api<Student[]>("/classrooms/" + room.id + "/students").then(setStudents)
      .catch((reason) => onError(reason instanceof Error ? reason.message : "โหลดรายชื่อไม่สำเร็จ"));
  }, [room.id, onError]);
  const loadFiles = useCallback(async () => {
    if (!selectedId) { setFiles([]); return; }
    try { setFiles(await api<ClassFile[]>("/classrooms/" + room.id + "/assignments/" + selectedId + "/files?kind=worksheet")); }
    catch (reason) { onError(reason instanceof Error ? reason.message : "โหลดไฟล์ไม่สำเร็จ"); }
  }, [room.id, selectedId, onError]);
  useEffect(() => { void loadFiles(); }, [loadFiles]);

  async function saveAssignment(event: FormEvent) {
    event.preventDefault();
    try {
      const rubric = graded && rubricText.trim() ? rubricText.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
        const split = line.lastIndexOf("|");
        if (split < 1 || !line.slice(split + 1).trim()) throw new Error("เขียนเกณฑ์หนึ่งบรรทัดต่อข้อในรูปแบบ ชื่อเกณฑ์ | คะแนนเต็ม");
        const maxPoints = Number(line.slice(split + 1).trim());
        if (!Number.isFinite(maxPoints)) throw new Error("คะแนนเต็มของเกณฑ์ไม่ถูกต้อง");
        return { name: line.slice(0, split).trim(), maxPoints };
      }) : null;
      const body = JSON.stringify({
        title, instructions, submissionChecklist: checklistFromText(checklist), maxScore: graded ? Number(maxScore) : undefined, dueOn: dueOn || null,
        rubric: !graded || (!creating && selected?.rubricLockedAt) ? undefined : rubric,
        graded, materialLinks: materialLinks.map(({ title, url }) => ({ title, url })),
        wioLab: lab && lab !== teachableLab ? lab : null, teachableImageLab: lab === teachableLab, groupSetId: groupSetId || null, teamSubmission,
      });
      if (creating) {
        const next = await api<Assignment>("/classrooms/" + room.id + "/assignments", { method: "POST", body });
        await loadAssignments(); setSelectedId(next.id); setCreating(false);
      } else if (selected) {
        await api("/classrooms/" + room.id + "/assignments/" + selected.id, { method: "PATCH", body });
        await loadAssignments(); setEditing(false);
      }
    } catch (reason) { onError(reason instanceof Error ? reason.message : "บันทึกงานไม่สำเร็จ"); }
  }

  async function duplicateAssignment(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    try {
      const next = await api<Assignment>(`/classrooms/${room.id}/assignments/${selected.id}/duplicate`, {
        method: "POST", body: JSON.stringify({ title: copyTitle, dueOn: copyDueOn || null }),
      });
      setCopying(false); setCopyTitle(""); setCopyDueOn("");
      await loadAssignments(); setSelectedId(next.id);
    } catch (reason) { onError(reason instanceof Error ? reason.message : "ทำสำเนางานไม่สำเร็จ"); }
  }

  async function archiveAssignment(archived: boolean) {
    if (!selected) return;
    if (archived && !window.confirm("เก็บงานนี้เข้าคลังหรือไม่? ไฟล์และประวัติจะยังอยู่")) return;
    try {
      await api("/classrooms/" + room.id + "/assignments/" + selected.id, { method: "PATCH", body: JSON.stringify({ archived }) });
      await loadAssignments(); setEditing(false);
    } catch (reason) { onError(reason instanceof Error ? reason.message : "เปลี่ยนสถานะงานไม่สำเร็จ"); }
  }

  async function uploadFiles(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || (uploadKind === "model" && !studentId)) return;
    const form = event.currentTarget;
    const input = form.elements.namedItem("uploadFiles") as HTMLInputElement;
    const materialInput = form.elements.namedItem("materialFile") as HTMLInputElement | null;
    const selectedFiles = Array.from(input.files ?? []);
    const objFiles = selectedFiles.filter((file) => file.name.toLowerCase().endsWith(".obj"));
    const materialFile = materialInput?.files?.[0];
    if (!selectedFiles.length) return;
    if (materialFile && objFiles.length !== 1) { onError("เลือกไฟล์ MTL ได้เมื่ออัปโหลด OBJ เพียงไฟล์เดียว"); return; }
    setUploading(true);
    let uploaded = 0;
    try {
      for (const file of selectedFiles) {
        const body = new FormData(); body.set("file", file); body.set("assignmentId", selected.id); body.set("kind", uploadKind);
        if (materialFile && file === objFiles[0]) body.set("materialFile", materialFile);
        if (uploadKind === "model") body.set("studentId", studentId);
        const uploadedFile = await api<{ id: string; mediaType: string; materialAvailable: boolean }>("/classrooms/" + room.id + "/files", { method: "POST", body });
        void generateThumbnail({ id: uploadedFile.id, originalName: file.name, mediaType: uploadedFile.mediaType },
          "/api/files/" + uploadedFile.id + "/content", "/files/" + uploadedFile.id + "/thumbnail", new AbortController().signal, file,
          uploadedFile.materialAvailable ? "/api/files/" + uploadedFile.id + "/material" : undefined, materialFile).catch(() => {});
        uploaded++;
      }
      input.value = "";
      if (materialInput) materialInput.value = "";
    } catch (reason) {
      onError((reason instanceof Error ? reason.message : "อัปโหลดไม่สำเร็จ") + (uploaded ? ` (อัปโหลดแล้ว ${uploaded} จาก ${selectedFiles.length} ไฟล์)` : ""));
    } finally { setUploading(false); await loadFiles(); await loadAssignments(); setAssessmentRefresh((value) => value + 1); }
  }

  async function removeFile(file: ClassFile) {
    if (!window.confirm("ลบไฟล์ “" + file.originalName + "” หรือไม่?")) return;
    try { await api("/files/" + file.id, { method: "DELETE" }); await loadFiles(); await loadAssignments(); }
    catch (reason) { onError(reason instanceof Error ? reason.message : "ลบไฟล์ไม่สำเร็จ"); }
  }

  const labSelector = <label>รูปแบบงาน<select value={lab} disabled={!creating && !!selected?.teamsConfirmed} onChange={(event) => {
    const next = event.target.value as typeof lab;
    setLab(next);
    if (next) setTeamSubmission(false);
    if (creating && next && next !== teachableLab) {
      if (!title.trim() || (lab && lab !== teachableLab && title === wioLabs[lab].title)) setTitle(wioLabs[next].title);
      if (!instructions.trim() || (lab && lab !== teachableLab && instructions === wioLabs[lab].instructions)) setInstructions(wioLabs[next].instructions);
    }
  }}><option value="">งานทั่วไป</option><option value={teachableLab}>Teachable Machine · จำแนกรูปภาพ</option>{wioLabIds.map((id) => <option key={id} value={id}>Wio Terminal · {wioLabs[id].title}</option>)}</select></label>;
  const linkedGroup = groupSets.find((set) => set.id === selected?.groupSetId);
  const availableGroups = groupSets.filter((set) => set.status === "open" || set.status === "locked");
  const groupSelector = <label>ชุดกลุ่ม<select value={groupSetId} required={teamSubmission} disabled={!creating && !!selected?.teamsConfirmed} onChange={(event) => setGroupSetId(event.target.value)}>
    <option value="">ไม่เลือกชุดกลุ่ม</option>
    {availableGroups.map((set) => <option key={set.id} value={set.id}>{set.title}</option>)}
    {groupSetId && !availableGroups.some((set) => set.id === groupSetId) && <option value={groupSetId}>{linkedGroup?.title ?? "ชุดกลุ่มเดิม"} · ไม่ได้เปิดใช้งาน</option>}
  </select></label>;
  const teamField = !lab && <label className="archive-filter"><input type="checkbox" checked={teamSubmission}
    disabled={!creating && !!selected?.teamsConfirmed} onChange={(event) => setTeamSubmission(event.target.checked)}/> ส่งงานแบบกลุ่ม · ตัวแทนส่งไฟล์ให้สมาชิก</label>;
  const checklistField = <ChecklistField value={checklist} onChange={setChecklist} />;
  const rubricField = <label>เกณฑ์ให้คะแนน <small>(หนึ่งบรรทัดต่อเกณฑ์: ชื่อ | คะแนนเต็ม · ผลรวมต้องเท่ากับคะแนนงาน)</small><textarea rows={4} maxLength={2500} value={rubricText} disabled={!creating && !!selected?.rubricLockedAt} onChange={(event) => setRubricText(event.target.value)} placeholder={"ความเข้าใจ | 40\nการออกแบบ | 30\nการอธิบาย | 30"}/>{selected?.rubricLockedAt && <small>ล็อกแล้วหลังบันทึกคะแนนแรก</small>}</label>;
  const gradingFields = <>
    <label className="archive-filter"><input type="checkbox" checked={!graded} disabled={!creating && !!selected?.rubricLockedAt}
      onChange={(event) => setGraded(!event.target.checked)}/> ไม่คิดคะแนน</label>
    {graded && <><label>คะแนนเต็ม<input type="number" min="0.01" step="0.01" max="9999999999.99" value={maxScore}
      onChange={(event) => setMaxScore(event.target.value)} required/></label>{rubricField}</>}
  </>;
  const visibleAssignments = assignments.filter((assignment) => showArchived || !assignment.archived);
  const accept = uploadKind === "model" ? ".stl,.obj,.glb,.gltf" : ".pdf,.png,.jpg,.jpeg,.doc,.docx";

  return <>
    <section className="panel"><header className="panel-heading"><div><p className="eyebrow">งานประจำห้องเรียน</p><h2>งานและไฟล์</h2><p className="muted">เพิ่มใบงาน แล้วแนบโมเดลของนักเรียนแต่ละคน</p></div><Button onClick={() => { setCreating(true); setEditing(false); setCopying(false); setTitle(""); setInstructions(""); setChecklist(""); setMaxScore("100"); setDueOn(""); setRubricText(""); setLab(""); setGroupSetId(""); setTeamSubmission(false); setGraded(true); setMaterialLinks([]); }}>＋ สร้างงาน</Button></header>
      <div className="assignment-list">{visibleAssignments.map((assignment) => <div className="assignment-row" key={assignment.id}><button className={"assignment-select " + (assignment.id === selectedId ? "selected" : "")} onClick={() => { setSelectedId(assignment.id); setCreating(false); setEditing(false); setCopying(false); }}><strong>{assignment.title}</strong><small>{assignment.fileCount} ไฟล์{assignment.dueOn ? ` · ส่งภายใน ${assignment.dueOn}` : " · ไม่กำหนดวันส่ง"}{assignment.archived ? " · เก็บแล้ว" : ""}</small></button>{assignment.id === selectedId && <span className="assignment-marker">●</span>}</div>)}{!visibleAssignments.length && <p className="muted assignment-empty">ยังไม่มีงานในห้องเรียนนี้</p>}</div>
      <label className="archive-filter"><input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)}/> แสดงงานที่เก็บแล้ว</label>
    </section>

    {creating && <section className="panel"><header className="panel-heading compact"><div><h2>สร้างงาน</h2></div><button className="text-button" onClick={() => setCreating(false)}>ยกเลิก</button></header><form className="assignment-form" onSubmit={(event) => void saveAssignment(event)}>{labSelector}{teamField}{groupSelector}<label>ชื่องาน<input maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} required/></label>{gradingFields}<MaterialLinkFields links={materialLinks} onChange={setMaterialLinks}/><label>กำหนดส่ง (วันสุดท้าย · เวลาไทย)<input type="date" value={dueOn} onChange={(event) => setDueOn(event.target.value)}/></label><label>คำชี้แจง <small>(ไม่บังคับ)</small><textarea maxLength={5000} rows={3} value={instructions} onChange={(event) => setInstructions(event.target.value)}/></label>{checklistField}<Button disabled={!title.trim() || (graded && !maxScore)}>บันทึกงาน</Button></form></section>}

    {selected && <section className="panel"><header className="panel-heading"><div><p className="eyebrow">{room.id && "งานในห้องเรียน"}{selected.archived ? " · เก็บแล้ว" : ""}</p>{editing ? <form className="assignment-form" onSubmit={(event) => void saveAssignment(event)}>{labSelector}{teamField}{groupSelector}<label>ชื่องาน<input maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} required/></label>{gradingFields}<MaterialLinkFields links={materialLinks} onChange={setMaterialLinks}/><label>กำหนดส่ง (วันสุดท้าย · เวลาไทย)<input type="date" value={dueOn} onChange={(event) => setDueOn(event.target.value)}/></label><label>คำชี้แจง<textarea maxLength={5000} rows={3} value={instructions} onChange={(event) => setInstructions(event.target.value)}/></label>{checklistField}<div className="assignment-actions"><Button disabled={!title.trim() || (graded && !maxScore)}>บันทึก</Button><Button type="button" tone="quiet" onClick={() => setEditing(false)}>ยกเลิก</Button></div></form> : <><h2>{selected.title}</h2>{linkedGroup && <p className="muted">ชุดกลุ่ม · {linkedGroup.title}{selected.teamSubmission ? " · ส่งโดยตัวแทน" : " · ส่งรายบุคคล"}</p>}{selected.teachableImageLab && <p>Teachable Machine · จำแนกรูปภาพ</p>}{selected.wioLab && <p>Wio Terminal · {wioLabs[selected.wioLab].title}</p>}<p className="muted">{selected.graded ? `คะแนนเต็ม ${Number(selected.maxScore)} คะแนน` : "ไม่คิดคะแนน"}{selected.dueOn ? ` · กำหนดส่ง ${selected.dueOn} (สิ้นวันตามเวลาไทย)` : " · ไม่กำหนดวันส่ง"}</p>{selected.graded && !!selected.rubric?.length && <p className="muted">มีเกณฑ์ให้คะแนน {selected.rubric.length} ข้อ{selected.rubricLockedAt ? " · ล็อกแล้ว" : ""}</p>}{selected.instructions && <p className="muted assignment-instructions">{selected.instructions}</p>}</>}</div><div className="assignment-actions">{!editing && !selected.archived && <><button className="text-button" onClick={() => { setTitle(selected.title); setInstructions(selected.instructions); setChecklist((selected.submissionChecklist ?? []).join("\n")); setMaxScore(String(selected.maxScore)); setDueOn(selected.dueOn ?? ""); setRubricText((selected.rubric ?? []).map((criterion) => `${criterion.name} | ${criterion.maxPoints}`).join("\n")); setLab(selected.teachableImageLab ? teachableLab : selected.wioLab ?? ""); setGroupSetId(selected.groupSetId ?? ""); setTeamSubmission(selected.teamSubmission); setGraded(selected.graded); setMaterialLinks(editableMaterialLinks(selected.materialLinks)); setEditing(true); }}>แก้ไข</button><button className="text-button" onClick={() => { setCopyTitle(`${selected.title} (สำเนา)`); setCopyDueOn(""); setCopying(true); }}>ทำสำเนา</button></>}{!editing && <Button tone="quiet" onClick={() => void archiveAssignment(!selected.archived)}>{selected.archived ? "นำกลับมา" : "เก็บงาน"}</Button>}</div></header>
      {copying && <form className="assignment-form" onSubmit={(event) => void duplicateAssignment(event)}><h3>ทำสำเนา “{selected.title}”</h3><label>ชื่อสำเนา<input maxLength={120} value={copyTitle} onChange={(event) => setCopyTitle(event.target.value)} required/></label><label>กำหนดส่ง (ไม่บังคับ)<input type="date" value={copyDueOn} onChange={(event) => setCopyDueOn(event.target.value)}/></label><small>คัดลอกคำชี้แจง การตั้งค่าแล็บ รายการตรวจ และใบงานจากครู · ไม่คัดลอกกลุ่ม คะแนน หรือไฟล์ส่งงาน</small><div className="assignment-actions"><Button disabled={!copyTitle.trim()}>สร้างสำเนา</Button><Button type="button" tone="quiet" onClick={() => setCopying(false)}>ยกเลิก</Button></div></form>}
      {!editing && !creating && selected.wioLab && <WioDemo key={selected.id} preset={selected.wioLab} draftScope={`${teacherId}:assignment:${selected.id}`} />}
      {!selected.archived && !editing && <form className="work-upload" onSubmit={(event) => void uploadFiles(event)}><label>ประเภทไฟล์<select value={uploadKind} onChange={(event) => setKind(event.target.value as "worksheet" | "model")}><option value="worksheet">ใบงาน / เอกสาร</option>{!selected.teamSubmission && <option value="model">โมเดลของนักเรียน</option>}</select></label>{uploadKind === "model" && <label>นักเรียน<select value={studentId} onChange={(event) => setStudentId(event.target.value)} required><option value="">เลือกนักเรียน</option>{students.filter((student) => !student.archived).map((student) => <option value={student.id} key={student.id}>{student.studentNumber ?? "—"} · {student.displayName}{student.studentCode ? " · " + student.studentCode : ""}</option>)}</select></label>}<label className="work-file-input">เลือกไฟล์<input name="uploadFiles" type="file" accept={accept} multiple required/></label>{uploadKind === "model" && <label className="work-file-input">ไฟล์สี MTL (ไม่บังคับ)<input name="materialFile" type="file" accept=".mtl"/><small>เลือกคู่กับ OBJ ไฟล์เดียว · สีพื้นผิวเท่านั้น ไม่รองรับรูป texture</small></label>}<Button disabled={uploading || (uploadKind === "model" && !studentId)}>{uploading ? "กำลังอัปโหลด…" : "อัปโหลดไฟล์"}</Button><small>ไม่เกิน 50 MB รวม OBJ และ MTL · GLB/glTF รองรับรูปพื้นผิวฝังในไฟล์แบบ PNG, JPEG และ WebP ภาพนิ่ง · แนะนำ Blender → glTF Binary (.glb)</small></form>}
      {selected.teamSubmission ? <AssignmentTeams key={selected.id} classroomId={room.id} assignmentId={selected.id}
        maxScore={Number(selected.maxScore)} rubric={selected.rubric} graded={selected.graded} archived={selected.archived} onChanged={() => { void loadAssignments(); }}
        onPreview={(file) => setPreview({ ...file, studentName: null, studentId: null, studentSubmission: true })}/>
        : <AssignmentAssessment key={selected.id} classroomId={room.id} assignmentId={selected.id} lab={selected.wioLab} maxScore={selected.maxScore} rubric={selected.rubric} graded={selected.graded} archived={selected.archived} onPreview={setPreview} onFilesChanged={() => { void loadAssignments(); }} refresh={assessmentRefresh}/>}
      <AssignmentMaterialLinks links={selected.materialLinks}/>
      <h3 className="worksheet-heading">ใบงานที่แนบ</h3>
      {files.length ? <div className="work-file-list">{files.map((file) => <article className="work-file" key={file.id}><FileThumbnail file={file} onPreview={() => setPreview(file)}/><div className="work-file-copy"><strong>{file.originalName}</strong><small>ใบงาน · {formatDate(file.createdAt)} · {formatBytes(Number(file.sizeBytes))}</small></div><div className="work-file-actions"><a className="text-button" href={"/api/files/" + file.id + "/content"} target={file.mediaType === "application/pdf" || file.mediaType.startsWith("image/") ? "_blank" : undefined} rel="noreferrer" download={!file.mediaType.startsWith("image/") && file.mediaType !== "application/pdf" ? true : undefined}>เปิดไฟล์</a><button className="text-button subdued" onClick={() => void removeFile(file)}>ลบ</button></div></article>)}</div> : <p className="muted assignment-empty">ยังไม่มีใบงานแนบ</p>}
    </section>}
    {preview && <Suspense fallback={<div className="loading"><span className="spinner"/>กำลังเปิดตัวแสดงโมเดล…</div>}>{preview.mediaType === teachableImageMediaType
      ? <TeachableImageLab key={preview.id} saved={{ path: "/api/files/" + preview.id + "/content", name: preview.originalName }} close={() => setPreview(null)}/>
      : <ModelPreview file={preview} materialPath={preview.materialAvailable ? "/api/files/" + preview.id + "/material" : undefined} close={() => setPreview(null)}/>}</Suspense>}
  </>;
}

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(new Date(value));
}

function Button(props: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "primary" | "quiet" }) {
  const { tone = "primary", className = "", ...rest } = props;
  return <button className={"button button-" + tone + " " + className} {...rest} />;
}
