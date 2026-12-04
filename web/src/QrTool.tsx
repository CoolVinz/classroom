import { useId, useRef, useState, type FormEvent } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { validateQrLink } from "../../src/qr-link";
import { api } from "./api";
import { useToolResource, toolError } from "./utility-ui";

type SavedQr = { id: string; title: string; destination: string; revision: number };
const historyPath = "/teacher-tools/qr-codes";

export function QrTool() {
  const [input, setInput] = useState("");
  const [destination, setDestination] = useState("");
  const [validation, setValidation] = useState("");
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
  const [title, setTitle] = useState("");
  const [editing, setEditing] = useState<SavedQr | null>(null);
  const [busy, setBusy] = useState(false);
  const history = useToolResource<SavedQr[]>(historyPath);
  const validationId = useId();
  const projectorTitleId = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  const destinationField = useRef<HTMLInputElement>(null);
  const projector = useRef<HTMLDialogElement>(null);

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(undefined);
    try {
      setDestination(validateQrLink(input));
      setValidation("");
    } catch (error) {
      setDestination("");
      setValidation(error instanceof Error ? error.message : "สร้าง QR ไม่สำเร็จ");
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(destination);
      setNotice({ message: "คัดลอกลิงก์แล้ว" });
    } catch {
      destinationField.current?.focus();
      destinationField.current?.select();
      setNotice({ message: "เลือกลิงก์ไว้แล้ว คัดลอกได้จากช่องปลายทาง" });
    }
  }

  function downloadPng() {
    setNotice(undefined);
    canvas.current?.toBlob((image) => {
      if (!image) {
        setNotice({ message: "ดาวน์โหลด PNG ไม่สำเร็จ กรุณาลองใหม่", error: true });
        return;
      }
      const url = URL.createObjectURL(image);
      const link = document.createElement("a");
      link.href = url;
      link.download = "classroom-qr.png";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, "image/png");
  }

  function load(row: SavedQr) {
    setEditing(row); setTitle(row.title); setInput(row.destination); setDestination(row.destination);
    setValidation(""); setNotice(undefined);
  }

  async function save() {
    setBusy(true);
    try {
      const saved = await api<SavedQr>(editing ? historyPath + "/" + editing.id : historyPath, {
        method: editing ? "PUT" : "POST",
        body: JSON.stringify({ title, destination: validateQrLink(input), ...(editing ? { revision: editing.revision } : {}) }),
      });
      load(saved); history.reload(); setNotice({ message: "บันทึก QR แล้ว" });
    } catch (reason) { setNotice({ message: toolError(reason), error: true }); }
    finally { setBusy(false); }
  }

  async function remove(row: SavedQr) {
    if (!window.confirm(`ลบ QR “${row.title}” จากประวัติหรือไม่?`)) return;
    setBusy(true);
    try {
      await api(historyPath + "/" + row.id, { method: "DELETE", body: JSON.stringify({ revision: row.revision }) });
      if (editing?.id === row.id) { setEditing(null); setTitle(""); }
      history.reload(); setNotice({ message: "ลบ QR แล้ว" });
    } catch (reason) { setNotice({ message: toolError(reason), error: true }); }
    finally { setBusy(false); }
  }

  const qr = {
    value: destination, size: 640, level: "M" as const, marginSize: 4, bgColor: "#fff", fgColor: "#000",
    style: { width: "100%", height: "auto" },
  };

  return <>
    <section className="panel qr-generator">
      <header className="panel-heading"><h2>สร้าง QR จากลิงก์</h2></header>
      <form className="qr-generator-form" onSubmit={generate} noValidate>
        <label>ลิงก์เว็บ
          <input type="url" dir="ltr" placeholder="https://example.com" value={input} required disabled={busy}
            spellCheck={false} autoComplete="off" autoCapitalize="off"
            aria-invalid={Boolean(validation)} aria-describedby={validation ? validationId : undefined}
            onChange={(event) => {
              setInput(event.target.value);
              setDestination("");
              setValidation("");
              setNotice(undefined);
            }} />
        </label>
        <button className="button button-primary" type="submit" disabled={busy}>สร้าง QR</button>
        {validation && <p id={validationId} className="form-error" role="alert">{validation}</p>}
      </form>
      {destination && <div className="qr-generator-result">
        <QRCodeCanvas {...qr} ref={canvas} className="qr-generator-code" role="img" aria-label="QR สำหรับลิงก์เว็บ" />
        <div className="qr-generator-details">
          <label>ลิงก์ปลายทาง
            <input ref={destinationField} readOnly dir="ltr" value={destination} onFocus={(event) => event.currentTarget.select()} />
          </label>
          <div className="qr-generator-actions">
            <button className="button button-primary" type="button" onClick={() => projector.current?.showModal()}>ขยายเพื่อฉาย</button>
            <button className="button button-quiet" type="button" onClick={downloadPng}>ดาวน์โหลด PNG</button>
            <button className="button button-quiet" type="button" onClick={() => void copyLink()}>คัดลอกลิงก์</button>
          </div>
        </div>
        <dialog className="classroom-qr-dialog qr-projector" ref={projector} aria-labelledby={projectorTitleId}>
          <header><h2 id={projectorTitleId}>สแกน QR เพื่อเปิดลิงก์</h2>
            <form method="dialog"><button className="button button-quiet" autoFocus>ปิด</button></form>
          </header>
          <QRCodeCanvas {...qr} role="img" aria-label="QR สำหรับฉาย" />
          <p dir="ltr">{destination}</p>
        </dialog>
      </div>}
      {(destination || editing) && <div className="tool-body tool-inline">
        <label>ชื่อที่ใช้บันทึก<input maxLength={120} value={title} disabled={busy} onChange={(event) => setTitle(event.target.value)} /></label>
        <button className="button button-primary" type="button" disabled={busy} onClick={() => void save()}>{editing ? "บันทึกการแก้ไข" : "บันทึก QR"}</button>
        {editing && <button className="button button-quiet" type="button" disabled={busy} onClick={() => {
          setEditing(null); setTitle(""); setInput(""); setDestination(""); setValidation(""); setNotice(undefined);
        }}>สร้างรายการใหม่</button>}
      </div>}
      {notice && <p className={notice.error ? "tool-body form-error" : "tool-body muted"} role={notice.error ? "alert" : "status"}>{notice.message}</p>}
    </section>
    <section className="panel">
      <header className="panel-heading"><h2>ประวัติ QR ที่บันทึก</h2><button className="button button-quiet" onClick={history.reload}>โหลดใหม่</button></header>
      <div className="tool-body">
        {history.error && <p className="form-error" role="alert">{history.error}</p>}
        {!history.data && !history.error && <p role="status">กำลังโหลด…</p>}
        {history.data?.length === 0 && <p className="muted">ยังไม่มี QR ที่บันทึก</p>}
        {history.data?.map((row) => <div className="tool-row" key={row.id}>
          <div><strong>{row.title}</strong><small dir="ltr">{row.destination}</small></div>
          <button className="button button-quiet" disabled={busy} onClick={() => load(row)}>เปิด / แก้ไข</button>
          <button className="button button-danger" disabled={busy} onClick={() => void remove(row)}>ลบ</button>
        </div>)}
      </div>
    </section>
  </>;
}
