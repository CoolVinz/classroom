import { useEffect, useRef, useState } from "react";
import type { ImageLabLoadRequest, ImageLabMessage, ImageLabModel, ImageLabRequest, ImageLabResult } from "./teachable-image.worker";
import { drawLabCrop, imageLabPhotoTypes, openLabPhoto } from "./image-lab-photos";

type Props = {
  saved?: { path: string; name: string };
  trained?: File;
  disabled?: boolean;
  onSubmit?: (archive: File) => Promise<void>;
  close?: () => void;
};
type Pending = { resolve: (result: ImageLabResult) => void; reject: (reason: Error) => void; timeout: number };
type Loaded = ImageLabModel & { name: string };
const cameraLabels = { user: "กล้องหน้า", environment: "กล้องหลัง" } as const;
type CameraFacing = keyof typeof cameraLabels;

const cancelled = () => new DOMException("ยกเลิกการทดสอบ", "AbortError");

export default function TeachableImageLab({ saved, trained, disabled = false, onSubmit, close }: Props) {
  const [link, setLink] = useState("");
  const [model, setModel] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [prediction, setPrediction] = useState<number[]>([]);
  const [testImage, setTestImage] = useState(false);
  const [testing, setTesting] = useState(false);
  const [camera, setCamera] = useState<"off" | "starting" | "on">("off");
  const [cameraFacing, setCameraFacing] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [downloadUrl, setDownloadUrl] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const worker = useRef<Worker | null>(null);
  const pending = useRef<Pending | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const cameraSession = useRef(0);
  const cameraTimer = useRef(0);
  const revision = useRef(0);

  function stopCamera() {
    cameraSession.current++;
    window.clearTimeout(cameraTimer.current);
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    setCameraFacing(undefined);
    setCamera("off");
  }

  function terminate(reason: Error = cancelled()) {
    if (pending.current) {
      window.clearTimeout(pending.current.timeout);
      pending.current.reject(reason);
      pending.current = null;
    }
    worker.current?.terminate();
    worker.current = null;
  }

  function run(request: ImageLabRequest, transfer?: Transferable[]) {
    if (pending.current) return Promise.reject(new Error("โมเดลกำลังประมวลผล กรุณาลองอีกครั้ง"));
    if (!worker.current) {
      if (request.type === "predict") return Promise.reject(new Error("กรุณาโหลดโมเดลใหม่"));
      const instance = new Worker(new URL("./teachable-image.worker.ts", import.meta.url), { type: "module" });
      instance.onmessage = ({ data }: MessageEvent<ImageLabMessage>) => {
        if (worker.current !== instance || !pending.current || "progress" in data) return;
        const job = pending.current;
        pending.current = null; window.clearTimeout(job.timeout);
        if ("result" in data) job.resolve(data.result);
        else job.reject(new Error(data.error));
      };
      instance.onerror = () => {
        if (worker.current !== instance) return;
        const message = "โมเดลหยุดทำงาน กรุณาโหลดใหม่";
        terminate(new Error(message));
        stopCamera(); setModel(null); setError(message);
      };
      worker.current = instance;
    }
    return new Promise<ImageLabResult>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        const message = "ประมวลผลโมเดลนานเกินไป กรุณาโหลดใหม่";
        terminate(new Error(message));
        stopCamera(); setModel(null); setError(message);
      }, request.type === "predict" ? 10_000 : 25_000);
      pending.current = { resolve, reject, timeout };
      try { worker.current!.postMessage(request, transfer ?? []); }
      catch (reason) {
        pending.current = null; window.clearTimeout(timeout); reject(reason);
      }
    });
  }

  async function load(request: ImageLabLoadRequest, name: string, archive?: File) {
    const active = ++revision.current;
    stopCamera(); terminate();
    setError(""); setModel(null); setPrediction([]); setTestImage(false); setTesting(false); setSubmitted(false); setLoading(true);
    try {
      const result = await run(request) as ImageLabModel;
      if (active === revision.current) setModel({ ...result, name: result.archive?.name ?? name, archive: result.archive ?? archive });
    } catch (reason) {
      if (active === revision.current) setError(reason instanceof Error ? reason.message : "โหลดโมเดลไม่สำเร็จ");
    } finally { if (active === revision.current) setLoading(false); }
  }

  useEffect(() => {
    if (saved) void load({ type: "saved", path: saved.path }, saved.name);
    if (trained) void load({ type: "file", file: trained }, trained.name, trained);
    const visibility = () => { if (document.hidden) stopCamera(); };
    document.addEventListener("visibilitychange", visibility);
    return () => {
      revision.current++;
      stopCamera(); terminate();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [saved?.path, saved?.name, trained]);
  useEffect(() => { if (disabled) stopCamera(); }, [disabled]);
  useEffect(() => {
    if (!trained) return;
    const url = URL.createObjectURL(trained);
    setDownloadUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [trained]);

  async function classify(input: CanvasImageSource, width: number, height: number, size: number) {
    const context = canvas.current?.getContext("2d", { willReadFrequently: true });
    if (!context || !width || !height) throw new Error("เปิดภาพทดสอบไม่สำเร็จ");
    drawLabCrop(context, input, width, height, size);
    const pixels = context.getImageData(0, 0, size, size).data;
    return await run({ type: "predict", pixels }, [pixels.buffer]) as number[];
  }

  async function testPhoto(photo: File) {
    const current = model, active = revision.current;
    if (!current || camera !== "off" || testing) return;
    setError(""); setTesting(true); setPrediction([]); setTestImage(false);
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await openLabPhoto(photo);
      if (active !== revision.current) return;
      const values = await classify(bitmap, bitmap.width, bitmap.height, current.imageSize);
      if (active === revision.current) { setPrediction(values); setTestImage(true); }
    } catch (reason) {
      if (active === revision.current) setError(reason instanceof Error ? reason.message : "ทดสอบรูปภาพไม่สำเร็จ");
    } finally { bitmap?.close(); if (active === revision.current) setTesting(false); }
  }

  async function startCamera(facing?: CameraFacing) {
    if (!model || !video.current || testing || controlsLocked || document.hidden ||
        camera !== (facing ? "on" : "off")) return;
    const previous = facing ? stream.current?.getVideoTracks()[0]?.getSettings() : undefined;
    stopCamera();
    const player = video.current, size = model.imageSize, id = cameraSession.current;
    setError(""); setTestImage(false); setPrediction([]); setCamera("starting");
    try {
      const devices = navigator.mediaDevices;
      if (!devices?.getUserMedia) throw new Error("Camera is unavailable");
      const videoSize = { width: { ideal: 640 }, height: { ideal: 480 } };
      let media: MediaStream;
      let selected = facing;
      try {
        media = await devices.getUserMedia({
          video: { ...videoSize, facingMode: facing ? { exact: facing } : { ideal: "environment" } },
          audio: false,
        });
      } catch (reason) {
        if (!facing || !(reason instanceof DOMException) ||
            (reason.name !== "NotFoundError" && reason.name !== "OverconstrainedError")) throw reason;
        if (id !== cameraSession.current || document.hidden) return;
        setError(`ไม่พบ${cameraLabels[facing]}ที่ใช้งานได้`);
        selected = undefined;
        const previousCamera = previous?.deviceId ? { deviceId: { exact: previous.deviceId } }
          : { facingMode: previous?.facingMode };
        media = await devices.getUserMedia({
          video: { ...videoSize, ...previousCamera },
          audio: false,
        });
      }
      if (id !== cameraSession.current || document.hidden) { media.getTracks().forEach((track) => track.stop()); return; }
      stream.current = media;
      const track = media.getVideoTracks()[0];
      track?.addEventListener("ended", () => { if (id === cameraSession.current) stopCamera(); }, { once: true });
      player.srcObject = media;
      await player.play();
      if (id !== cameraSession.current) return;
      setCameraFacing(track?.getSettings().facingMode ?? selected);
      setCamera("on");
      async function sample() {
        if (id !== cameraSession.current || document.hidden) return;
        try {
          if (player.readyState >= 2 && !pending.current) {
            const values = await classify(player, player.videoWidth, player.videoHeight, size);
            if (id === cameraSession.current) setPrediction(values);
          }
        } catch (reason) {
          if (id !== cameraSession.current) return;
          stopCamera(); setError(reason instanceof Error ? reason.message : "ทดสอบด้วยกล้องไม่สำเร็จ"); return;
        }
        if (id === cameraSession.current) cameraTimer.current = window.setTimeout(() => void sample(), 250);
      }
      void sample();
    } catch {
      if (id !== cameraSession.current) return;
      stopCamera(); setError("เปิดกล้องไม่ได้ ตรวจสอบสิทธิ์ของเบราว์เซอร์ หรือลองทดสอบด้วยรูปภาพ");
    }
  }

  async function submit() {
    if (!onSubmit || !model?.archive || submitting || submitted || disabled) return;
    const active = revision.current;
    setError(""); setSubmitting(true);
    try { await onSubmit(model.archive); if (active === revision.current) setSubmitted(true); }
    catch (reason) { if (active === revision.current) setError(reason instanceof Error ? reason.message : "ส่งโมเดลไม่สำเร็จ"); }
    finally { if (active === revision.current) setSubmitting(false); }
  }

  const controlsLocked = loading || submitting || disabled;
  const results = model?.labels.map((label, index) => ({ label, value: Math.min(1, Math.max(0, prediction[index] ?? 0)), index }))
    .sort((a, b) => b.value - a.value);
  const percentage = (value: number) => value.toLocaleString("th-TH", { style: "percent", maximumFractionDigits: 1 });
  const lab = <section className={saved ? "teachable-lab" : "teachable-lab teachable-lab-inner"} aria-label={trained ? "ทดสอบโมเดลที่ฝึก" : "ทดสอบโมเดลภาพ"}>
    <header><h3>{saved?.name ?? (trained ? "ทดสอบโมเดลที่ฝึก" : "นำเข้าโมเดล")}</h3>{close && <button type="button" className="icon-button" autoFocus aria-label="ปิด" onClick={close}>×</button>}</header>
    {!saved && !trained && <>
      <p className="muted">ใน Teachable Machine เลือก Image Project แล้วส่งออกแบบ TensorFlow.js</p>
      <div className="teachable-import">
        <label>ไฟล์ ZIP จาก Classroom หรือ Teachable Machine<input type="file" accept=".zip,application/zip" disabled={controlsLocked} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void load({ type: "file", file }, file.name, file);
        }}/></label>
        <form onSubmit={(event) => { event.preventDefault(); if (link.trim()) void load({ type: "hosted", link }, "โมเดลจาก Teachable Machine"); }}>
          <label>ลิงก์โมเดล Teachable Machine<input type="url" value={link} maxLength={150}
            placeholder="https://teachablemachine.withgoogle.com/models/…" disabled={controlsLocked} onChange={(event) => setLink(event.target.value)} required/></label>
          <button className="button button-quiet" disabled={controlsLocked || !link.trim()}>โหลดจากลิงก์</button>
        </form>
      </div>
    </>}
    {saved && !loading && !model && <button className="button button-quiet" type="button" onClick={() => void load({ type: "saved", path: saved.path }, saved.name)}>โหลดโมเดลอีกครั้ง</button>}
    {trained && !loading && !model && <button className="button button-quiet" type="button" onClick={() => void load({ type: "file", file: trained }, trained.name, trained)}>โหลดโมเดลอีกครั้ง</button>}
    {loading && <p role="status">กำลังโหลดโมเดล…</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {model && <>
      {!saved && <p role="status">{model.name} · {model.labels.length} คลาส</p>}
      <div className="teachable-tests">
        <label>เลือกรูปทดสอบ<input type="file" accept={imageLabPhotoTypes} disabled={controlsLocked || testing || camera !== "off"} onChange={(event) => {
          const photo = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (photo) void testPhoto(photo);
        }}/></label>
        {camera === "off"
          ? <button type="button" className="button button-quiet" disabled={controlsLocked || testing} onClick={() => void startCamera()}>เปิดกล้อง</button>
          : <button type="button" className="button button-quiet" onClick={stopCamera}>ปิดกล้อง</button>}
        {camera !== "off" && navigator.mediaDevices?.getSupportedConstraints().facingMode &&
          (["user", "environment"] as const).map((facing) =>
            <button key={facing} type="button" className={cameraFacing === facing ? "button button-primary" : "button button-quiet"}
              disabled={controlsLocked || camera === "starting"} aria-pressed={cameraFacing === facing}
              onClick={() => { if (cameraFacing !== facing) void startCamera(facing); }}>{cameraLabels[facing]}</button>)}
      </div>
      <small className="muted">ภาพทดสอบและภาพจากกล้องประมวลผลในเบราว์เซอร์ของคุณ</small>
      {testing && <p role="status">กำลังทดสอบรูปภาพ…</p>}
      <div className="teachable-results">
        <div className="teachable-media" hidden={!testImage && camera !== "on"}>
          <video ref={video} hidden={camera !== "on"} muted playsInline aria-label="ภาพจากกล้อง"/>
          <canvas ref={canvas} hidden={!testImage || camera === "on"} width={model.imageSize} height={model.imageSize} aria-label="ภาพทดสอบที่โมเดลใช้"/>
        </div>
        <div>
          {prediction.length > 0 && results?.[0] && <p className="teachable-top" aria-live={camera === "on" ? "off" : "polite"}>
            <strong>โมเดลทำนายว่า {results[0].label}</strong> · {percentage(results[0].value)}
          </p>}
          <ul className="teachable-labels" aria-label="คลาสและค่าความมั่นใจ">{results?.map(({ label, value, index }) =>
            <li key={index}>{label}{prediction.length > 0 && <><span>{percentage(value)}</span><progress max={1} value={value} aria-label={label}/></>}</li>)}</ul>
        </div>
      </div>
      {onSubmit && <div className="teachable-submit">
        {trained && downloadUrl && <a className="button button-quiet" href={downloadUrl} download={trained.name}>ดาวน์โหลด ZIP</a>}
        <button className="button button-primary" type="button" disabled={controlsLocked || !model.archive || submitted} onClick={() => void submit()}>
          {submitting ? "กำลังส่งโมเดล…" : "ส่งโมเดล"}
        </button>
        {submitted && <span role="status">ส่งโมเดลแล้ว</span>}
      </div>}
    </>}
  </section>;

  return close ? <div className="modal-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className="teachable-dialog" role="dialog" aria-modal="true" aria-label={"ทดสอบโมเดล " + saved?.name} onKeyDown={(event) => { if (event.key === "Escape") close(); }}>
      {lab}
    </div>
  </div> : lab;
}
