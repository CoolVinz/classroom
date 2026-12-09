import { useRef, useState, type PointerEvent } from "react";
import type { WorksheetAnswers, WorksheetQuestion } from "../../src/worksheet-core";
import type { WorksheetPage, WorksheetPlacement } from "../../src/worksheet-layout";
import { api } from "./api";
import { placementStyle, VisualWorksheet, widgetLabels, WorksheetPageView } from "./VisualWorksheet";

type Props = {
  worksheetId: string; pages: WorksheetPage[]; questions: WorksheetQuestion[];
  onChange: (pages: WorksheetPage[], questions: WorksheetQuestion[]) => void;
  onBusy: (busy: boolean) => void;
};
type Drag = { pointer: number; rect: DOMRect; x: number; y: number; placement: WorksheetPlacement; resize: boolean };
const fields = ["x", "y", "width", "height"] as const;
const labels = { x: "ซ้าย", y: "บน", width: "กว้าง", height: "สูง" };
const clamp = (value: number, low: number, high: number) => Math.round(Math.max(low, Math.min(high, value)));

export function VisualWorksheetEditor({ worksheetId, pages, questions, onChange, onBusy }: Props) {
  const [pageId, setPageId] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [widget, setWidget] = useState<WorksheetPlacement["widget"]>("text");
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState(false);
  const [answers, setAnswers] = useState<WorksheetAnswers>({});
  const drag = useRef<Drag | null>(null);
  const page = pages.find((item) => item.id === pageId) ?? pages[0];
  const fieldsOnPage = questions.filter((q) => q.placement?.pageId === page?.id);
  const selected = fieldsOnPage.find((q) => q.id === selectedId);
  const url = (id: string) => `/api/worksheets/${worksheetId}/pages/${id}`;

  async function upload(files: File[]) {
    setError(""); setImporting(true); onBusy(true);
    const added: WorksheetPage[] = [];
    async function add(file: File) {
      if (pages.length + added.length >= 10) throw new Error("ใบงานมีได้ไม่เกิน 10 หน้า");
      const form = new FormData();
      form.set("file", file);
      const result = await api<WorksheetPage>(`/worksheets/${worksheetId}/pages`, { method: "POST", body: form });
      added.push(result);
    }
    try {
      for (const file of files) {
        if (file.size > 20 * 1024 * 1024) throw new Error("แต่ละไฟล์มีขนาดได้ไม่เกิน 20 MiB");
        if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
          const { renderWorksheetPdf } = await import("./worksheet-pdf");
          await renderWorksheetPdf(file, 10 - pages.length - added.length, add);
        } else await add(file);
      }
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "เพิ่มหน้าไม่สำเร็จ");
    } finally {
      if (added.length) { onChange([...pages, ...added], questions); setPageId(added[0]!.id); }
      setImporting(false); onBusy(false);
    }
  }
  function update(questionId: string, change: Partial<WorksheetQuestion>) {
    onChange(pages, questions.map((q) => q.id === questionId ? { ...q, ...change } : q));
  }
  function addField() {
    if (!page) return;
    const id = crypto.randomUUID();
    const q: WorksheetQuestion = {
      id, prompt: "", points: 1, type: widget === "text" ? "blank" : widget === "checks" ? "checks" : "choice",
      choices: widget === "text" ? [] : ["", ""], correctChoice: null, acceptedAnswers: [],
      ...(widget === "checks" ? { correctOptions: [] } : {}),
      placement: { pageId: page.id, widget, x: 500, y: 500, width: 3800, height: 620 },
    };
    onChange(pages, [...questions, q]);
    setSelectedId(id);
  }
  function start(event: PointerEvent<HTMLButtonElement>, question: WorksheetQuestion, resize: boolean) {
    const rect = event.currentTarget.closest(".visual-worksheet-page")?.getBoundingClientRect();
    if (!rect || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, rect, placement: question.placement!, resize };
    setSelectedId(question.id);
  }
  function move(event: PointerEvent<HTMLButtonElement>, id: string) {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    const p = active.placement;
    const dx = (event.clientX - active.x) / active.rect.width * 10000;
    const dy = (event.clientY - active.y) / active.rect.height * 10000;
    update(id, { placement: active.resize
      ? { ...p, width: clamp(p.width + dx, 400, 10000 - p.x), height: clamp(p.height + dy, 250, 10000 - p.y) }
      : { ...p, x: clamp(p.x + dx, 0, 10000 - p.width), y: clamp(p.y + dy, 0, 10000 - p.height) } });
  }
  function changeCoordinate(q: WorksheetQuestion, key: typeof fields[number], value: number) {
    const p = q.placement!;
    const max = { x: 10000 - p.width, y: 10000 - p.height, width: 10000 - p.x, height: 10000 - p.y };
    update(q.id, { placement: { ...p, [key]: clamp(value * 100, key === "width" ? 400 : key === "height" ? 250 : 0, max[key]) } });
  }
  return <section className="visual-worksheet-editor">
    <div className="lesson-actions">
      <label>เพิ่มหน้า PDF หรือภาพ PNG / JPEG<input type="file" multiple accept=".pdf,image/png,image/jpeg"
        disabled={importing || pages.length >= 10 || preview}
        onChange={(event) => { const files = [...(event.currentTarget.files ?? [])]; event.currentTarget.value = ""; if (files.length) void upload(files); }}/></label>
      <button type="button" className="button button-quiet" disabled={importing || !pages.length}
        onClick={() => { setPreview(!preview); setAnswers({}); }}>{preview ? "กลับไปแก้ไข" : "ลองทำใบงาน"}</button>
    </div>
    {importing && <p role="status">กำลังเพิ่มหน้าใบงาน…</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {preview ? <VisualWorksheet pages={pages} questions={questions} url={url} answers={answers}
      onAnswer={(id, answer) => setAnswers((current) => ({ ...current, [id]: answer }))}/> : page && <>
      <div className="lesson-actions">
        <label>หน้า<select value={page.id} onChange={(event) => { setPageId(event.target.value); setSelectedId(""); }}>
          {pages.map((item, i) => <option key={item.id} value={item.id}>หน้า {i + 1}</option>)}
        </select></label>
        {[-1, 1].map((direction) => {
          const i = pages.indexOf(page), target = i + direction;
          return <button key={direction} type="button" className="button button-quiet" disabled={target < 0 || target >= pages.length}
            onClick={() => { const ordered = [...pages]; [ordered[i], ordered[target]] = [ordered[target]!, ordered[i]!]; onChange(ordered, questions); }}>
            {direction < 0 ? "เลื่อนหน้าขึ้น" : "เลื่อนหน้าลง"}
          </button>;
        })}
        <button className="text-button danger" type="button" onClick={() => {
          if (window.confirm("เอาหน้านี้และช่องคำตอบของหน้านี้ออกจากฉบับร่างหรือไม่?")) {
            onChange(pages.filter((item) => item.id !== page.id), questions.filter((q) => q.placement?.pageId !== page.id));
          }
        }}>เอาหน้านี้ออก</button>
      </div>
      <label>คำอธิบายหน้า<input maxLength={200} value={page.label} onChange={(event) => onChange(
        pages.map((item) => item.id === page.id ? { ...item, label: event.target.value } : item), questions)}/></label>
      <div className="lesson-actions">
        <label>ชนิดช่องคำตอบ<select value={widget} onChange={(event) => setWidget(event.target.value as WorksheetPlacement["widget"])}>
          {Object.entries(widgetLabels).map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}
        </select></label>
        <button className="button button-primary" type="button" disabled={questions.length >= 100} onClick={addField}>เพิ่มช่องคำตอบ</button>
      </div>
      <WorksheetPageView key={page.id} page={page} url={url(page.id)}>
        {fieldsOnPage.map((q, index) => <div className="visual-worksheet-field visual-placement" key={q.id}
          data-selected={q.id === selectedId} style={placementStyle(q.placement!)}>
          <button className="placement-move" type="button" aria-pressed={q.id === selectedId}
            onClick={() => setSelectedId(q.id)} onPointerDown={(event) => start(event, q, false)}
            onPointerMove={(event) => move(event, q.id)} onLostPointerCapture={() => { drag.current = null; }}>
            {index + 1}. {q.prompt || widgetLabels[q.placement!.widget]}
          </button>
          <button className="placement-resize" type="button" aria-label={`ปรับขนาดช่องที่ ${index + 1}`}
            onClick={() => setSelectedId(q.id)} onPointerDown={(event) => start(event, q, true)}
            onPointerMove={(event) => move(event, q.id)} onLostPointerCapture={() => { drag.current = null; }}>↘</button>
        </div>)}
      </WorksheetPageView>
      {fieldsOnPage.length > 0 && <label>แก้ไขช่อง<select value={selected?.id ?? ""} onChange={(event) => setSelectedId(event.target.value)}>
        <option value="">เลือกช่อง</option>{fieldsOnPage.map((q, index) => <option key={q.id} value={q.id}>{index + 1}. {q.prompt || widgetLabels[q.placement!.widget]}</option>)}
      </select></label>}
      {selected && <fieldset>
        <legend>{widgetLabels[selected.placement!.widget]}</legend>
        <label>คำถามหรือป้ายกำกับ<input maxLength={4000} value={selected.prompt} onChange={(event) => update(selected.id, { prompt: event.target.value })}/></label>
        <div className="lesson-actions">
          {fields.map((key) => <label key={key}>{labels[key]} (%)<input type="number" min={0} max={100} step={0.5}
            value={selected.placement![key] / 100} onChange={(event) => changeCoordinate(selected, key, Number(event.target.value))}/></label>)}
          <label>คะแนน<input type="number" min={1} max={1000} value={selected.points || ""} onChange={(event) => update(selected.id, { points: Number(event.target.value) })}/></label>
        </div>
        {selected.type === "blank" ? <label>คำตอบที่ยอมรับได้ (หนึ่งคำตอบต่อบรรทัด)
          <textarea rows={3} value={selected.acceptedAnswers.join("\n")} onChange={(event) => update(selected.id, { acceptedAnswers: event.target.value.split("\n") })}/></label>
          : <><p>กำหนดตัวเลือกและทำเครื่องหมายคำตอบที่ถูก</p>
            {selected.choices.map((choice, i) => {
              const checked = selected.type === "checks" ? (selected.correctOptions ?? []).includes(i) : selected.correctChoice === i;
              return <div className="worksheet-option" key={i}>
                <input type={selected.type === "checks" ? "checkbox" : "radio"} aria-label={`ตัวเลือกที่ถูก ${i + 1}`}
                  name={selected.id} checked={checked} onChange={() => update(selected.id, selected.type === "checks"
                    ? { correctOptions: checked ? selected.correctOptions!.filter((n) => n !== i) : [...selected.correctOptions ?? [], i] }
                    : { correctChoice: i })}/>
                <input maxLength={500} aria-label={`ตัวเลือก ${i + 1}`} value={choice} onChange={(event) => update(selected.id,
                  { choices: selected.choices.map((label, n) => n === i ? event.target.value : label) })}/>
                {selected.choices.length > 2 && <button type="button" className="text-button danger" aria-label={`ลบตัวเลือก ${i + 1}`}
                  onClick={() => update(selected.id, {
                    choices: selected.choices.filter((_, n) => n !== i),
                    correctChoice: selected.correctChoice === null || selected.correctChoice === i ? null : selected.correctChoice - Number(selected.correctChoice > i),
                    ...(selected.type === "checks" ? { correctOptions: selected.correctOptions!.filter((n) => n !== i).map((n) => n - Number(n > i)) } : {}),
                  })}>ลบตัวเลือก</button>}
              </div>;
            })}
            <button type="button" className="text-button" disabled={selected.choices.length >= 8}
              onClick={() => update(selected.id, { choices: [...selected.choices, ""] })}>เพิ่มตัวเลือก</button>
          </>}
        <button type="button" className="text-button danger" onClick={() => onChange(pages, questions.filter((q) => q.id !== selected.id))}>ลบช่องคำตอบ</button>
      </fieldset>}
    </>}
  </section>;
}
