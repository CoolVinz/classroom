import { useState, type ReactNode } from "react";
import type { WorksheetAnswers, WorksheetPrompt } from "../../src/worksheet-core";
import type { WorksheetPage, WorksheetPlacement } from "../../src/worksheet-layout";

export const widgetLabels: Record<WorksheetPlacement["widget"], string> = {
  text: "พิมพ์คำตอบ", dropdown: "รายการเลือก", checks: "ช่องทำเครื่องหมาย", match: "จับคู่", drag: "ลากคำตอบ",
};
export function placementStyle(p: WorksheetPlacement) {
  return { left: p.x / 100 + "%", top: p.y / 100 + "%", width: p.width / 100 + "%", height: p.height / 100 + "%" };
}

export function WorksheetPageView({ page, url, children }: { page: WorksheetPage; url: string; children: ReactNode }) {
  return <div className="visual-worksheet-page" style={{ aspectRatio: `${page.width} / ${page.height}` }}>
    <img draggable={false} src={url} alt={page.label} loading="lazy"/>
    {children}
  </div>;
}

type Props = {
  pages: WorksheetPage[]; questions: WorksheetPrompt[]; url: (id: string) => string; answers: WorksheetAnswers;
  onAnswer: (id: string, answer: WorksheetAnswers[string]) => void; disabled?: boolean;
};
export function VisualWorksheet({ pages, questions, url, answers, onAnswer, disabled }: Props) {
  const [active, setActive] = useState("");
  return <div className="visual-worksheet">
    {pages.map((page, pageIndex) => {
      const items = questions.filter((q) => q.placement?.pageId === page.id);
      const options = items.find((q) => q.id === active);
      return <section key={page.id}>
        <h3>หน้า {pageIndex + 1}</h3>
        <div className={items.some((q) => q.placement!.widget === "drag") ? "visual-worksheet-workspace drag-workspace" : "visual-worksheet-workspace"}>
        {options && <fieldset className="visual-worksheet-options" disabled={disabled}>
          <legend>{options.prompt}</legend>
          {options.placement!.widget === "checks"
            ? <AnswerInput question={options} value={answers[options.id]} disabled={disabled} onChange={(next) => onAnswer(options.id, next)}/>
            : options.choices.map((choice, i) => <button type="button" key={i} className="button button-quiet"
              aria-pressed={answers[options.id] === i} draggable={options.placement!.widget === "drag" && !disabled}
              onDragStart={(event) => event.dataTransfer.setData("application/x-classroom-worksheet", `${options.id}:${i}`)}
              onClick={() => onAnswer(options.id, i)}>{choice}</button>)}
        </fieldset>}
        <WorksheetPageView page={page} url={url(page.id)}>
          {items.map((q, index) => {
            const field = q.placement!;
            const value = answers[q.id];
            return <div className="visual-worksheet-field" key={q.id} style={placementStyle(field)}>
              {field.widget === "text" || field.widget === "dropdown"
                ? <AnswerInput question={q} value={value} disabled={disabled} onChange={(next) => onAnswer(q.id, next)}/>
                : <button type="button" aria-label={q.prompt} aria-expanded={active === q.id}
                  disabled={disabled} onClick={() => setActive(active === q.id ? "" : q.id)}
                  onDragOver={(event) => { if (field.widget === "drag" && !disabled) event.preventDefault(); }}
                  onDrop={(event) => {
                    if (disabled || field.widget !== "drag") return;
                    event.preventDefault();
                    const [target, raw] = event.dataTransfer.getData("application/x-classroom-worksheet").split(":");
                    const option = Number(raw);
                    if (target === q.id && Number.isInteger(option) && option >= 0 && option < q.choices.length) onAnswer(q.id, option);
                  }}>{typeof value === "number" && value >= 0 ? q.choices[value] :
                    Array.isArray(value) && value.length ? value.map((n) => q.choices[n]).join(", ") : `${index + 1}. ${widgetLabels[field.widget]}`}</button>}
            </div>;
          })}
        </WorksheetPageView>
        </div>
        <details className="visual-worksheet-answer-list">
          <summary>รายการคำตอบหน้า {pageIndex + 1}</summary>
          {items.map((q) => <fieldset key={q.id} disabled={disabled}><legend>{q.prompt} · {q.points} คะแนน</legend>
            <AnswerInput question={q} value={answers[q.id]} disabled={disabled} onChange={(next) => onAnswer(q.id, next)}/>
          </fieldset>)}
        </details>
      </section>;
    })}
  </div>;
}

function AnswerInput({ question, value, disabled, onChange }: {
  question: WorksheetPrompt; value?: WorksheetAnswers[string]; disabled?: boolean; onChange: (answer: WorksheetAnswers[string]) => void;
}) {
  if (question.type === "blank") return <input aria-label={question.prompt} title={question.prompt} disabled={disabled}
    maxLength={500} value={typeof value === "string" ? value : ""} onChange={(event) => onChange(event.target.value)}/>;
  if (question.type === "checks") {
    const selected = Array.isArray(value) ? value : [];
    return <>{question.choices.map((choice, i) => <label className="worksheet-option" key={i}>
      <input type="checkbox" checked={selected.includes(i)} disabled={disabled}
        onChange={(event) => onChange(event.target.checked ? [...selected, i] : selected.filter((option) => option !== i))}/>{choice}
    </label>)}</>;
  }
  return <select aria-label={question.prompt} title={question.prompt} disabled={disabled}
    value={typeof value === "number" && value >= 0 ? String(value) : ""} onChange={(event) => onChange(event.target.value === "" ? "" : Number(event.target.value))}>
    <option value="">เลือกคำตอบ</option>
    {question.choices.map((choice, index) => <option key={index} value={index}>{choice}</option>)}
  </select>;
}
