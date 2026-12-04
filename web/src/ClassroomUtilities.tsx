import { useId, useRef, useState, type FormEvent } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { validateQrLink } from "./qr-link";
import "./classroom-utilities.css";

export default function ClassroomUtilities() {
  const [input, setInput] = useState("");
  const [destination, setDestination] = useState("");
  const [validation, setValidation] = useState("");
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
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

  const qr = {
    value: destination, size: 640, level: "M" as const, marginSize: 4, bgColor: "#fff", fgColor: "#000",
    style: { width: "100%", height: "auto" },
  };

  return <div className="classroom-tools">
    <header className="page-heading"><h1>เครื่องมือครู</h1></header>
    <section className="panel qr-generator">
      <header className="panel-heading"><h2>สร้าง QR จากลิงก์</h2></header>
      <form className="qr-generator-form" onSubmit={generate} noValidate>
        <label>ลิงก์เว็บ
          <input type="url" dir="ltr" placeholder="https://example.com" value={input} required
            spellCheck={false} autoComplete="off" autoCapitalize="off"
            aria-invalid={Boolean(validation)} aria-describedby={validation ? validationId : undefined}
            onChange={(event) => {
              setInput(event.target.value);
              setDestination("");
              setValidation("");
              setNotice(undefined);
            }} />
        </label>
        <button className="button button-primary" type="submit">สร้าง QR</button>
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
          {notice && <p className={notice.error ? "form-error" : "muted"} role={notice.error ? "alert" : "status"}>{notice.message}</p>}
        </div>
        <dialog className="classroom-qr-dialog qr-projector" ref={projector} aria-labelledby={projectorTitleId}>
          <header><h2 id={projectorTitleId}>สแกน QR เพื่อเปิดลิงก์</h2>
            <form method="dialog"><button className="button button-quiet" autoFocus>ปิด</button></form>
          </header>
          <QRCodeCanvas {...qr} role="img" aria-label="QR สำหรับฉาย" />
          <p dir="ltr">{destination}</p>
        </dialog>
      </div>}
    </section>
  </div>;
}
