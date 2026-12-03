import { useMemo, useRef } from "react";
import { wioSketchMaxBytes } from "../../src/wio-labs";
import "./sketch-editor.css";

export function SketchEditor({ source, id, label, onChange }: {
  source: string; id?: string; label?: string; onChange?: (source: string) => void;
}) {
  const gutter = useRef<HTMLPreElement>(null);
  const count = source.split(/\r\n?|\n/).length;
  const numbers = useMemo(() => Array.from({ length: count }, (_, index) => index + 1).join("\n"), [count]);

  return <div className="wio-sketch" data-readonly={!onChange}>
    <div className="wio-sketch-gutter" aria-hidden="true"><pre ref={gutter}>{numbers}</pre></div>
    <textarea id={id} aria-label={label} dir="ltr" wrap="off" spellCheck={false} autoCapitalize="off" autoComplete="off"
      value={source} readOnly={!onChange} maxLength={onChange ? wioSketchMaxBytes : undefined}
      onChange={onChange ? (event) => onChange(event.target.value) : undefined}
      onScroll={(event) => {
        if (gutter.current) gutter.current.style.transform = `translateY(${-event.currentTarget.scrollTop}px)`;
      }} />
  </div>;
}
