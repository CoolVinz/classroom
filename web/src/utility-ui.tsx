import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { api } from "./api";

export function useToolResource<T>(path: string, pollMs = 0) {
  const [result, setResult] = useState<{ path: string; data?: T; error?: string }>();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    async function load() {
      try {
        const data = await api<T>(path, { signal: controller.signal });
        if (!controller.signal.aborted) setResult({ path, data });
      } catch (reason) {
        if (!controller.signal.aborted) setResult({ path, error: toolError(reason) });
      } finally {
        if (!controller.signal.aborted && pollMs) timer = window.setTimeout(load, pollMs);
      }
    }
    if (path) void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [path, pollMs, version]);
  return {
    data: result?.path === path ? result.data : undefined,
    error: result?.path === path ? result.error : undefined,
    reload: () => setVersion((current) => current + 1),
  };
}

export function toolError(reason: unknown) {
  return reason instanceof Error ? reason.message : "ทำรายการไม่สำเร็จ กรุณาลองอีกครั้ง";
}

export function useToolAction() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true; setBusy(true); setError("");
    try { await action(); }
    catch (reason) { setError(toolError(reason)); }
    finally { running.current = false; setBusy(false); }
  }
  return { busy, error, run };
}

export function ToolProjector({ title, children }: { title: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return <>
    <button className="button button-quiet" type="button" onClick={() => dialog.current?.showModal()}>ขยายเพื่อฉาย</button>
    <dialog ref={dialog} className="tool-projector" aria-labelledby={titleId}>
      <header><h2 id={titleId}>{title}</h2><button className="button button-quiet" type="button" onClick={() => dialog.current?.close()}>ปิด</button></header>
      {children}
    </dialog>
  </>;
}
