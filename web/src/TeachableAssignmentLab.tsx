import { useEffect, useRef, useState } from "react";
import { imageTraining, validTrainingClasses } from "../../src/teachable-image";
import { drawLabCrop, imageLabPhotoTypes, openLabPhoto } from "./image-lab-photos";
import TeachableImageLab from "./TeachableImageLab";
import type { ImageLabMessage, ImageLabProgress, ImageLabTrainRequest } from "./teachable-image.worker";

type Photo = { id: string; image: Blob };
type PhotoClass = { id: string; name: string; photos: Photo[] };
type Draft = { revision: string; classes: PhotoClass[]; model?: { revision: string; archive: File } };
type TrainingJob = { draft: Draft; cancel: AbortController };
const storeName = "drafts";

const newClass = (name = ""): PhotoClass => ({ id: crypto.randomUUID(), name, photos: [] });
const emptyDraft = (): Draft => ({ revision: crypto.randomUUID(), classes: [newClass("คลาส 1"), newClass("คลาส 2")] });

function openDrafts() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("classroom-image-training", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function readDraft(db: IDBDatabase, key: string) {
  return new Promise<Draft | undefined>((resolve, reject) => {
    const request = db.transaction(storeName).objectStore(storeName).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function writeDraft(db: IDBDatabase, key: string, draft: Draft | null) {
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(storeName, "readwrite");
    const store = transaction.objectStore(storeName);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    if (draft) store.put(draft, key);
    else store.delete(key);
  });
}

function TrainingPhoto({ photo }: { photo: Photo }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const next = URL.createObjectURL(photo.image);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [photo.image]);
  return url ? <img src={url} alt="" width={64} height={64} loading="lazy"/> : null;
}

const progressLabel = (value: ImageLabProgress | null) => {
  if (!value) return "กำลังเตรียมตัวฝึกโมเดล…";
  if (value.stage === "photos") return `กำลังประมวลผลรูป ${value.done} / ${value.total}`;
  if (value.stage === "fit") return `กำลังฝึกโมเดล รอบที่ ${value.done} / ${value.total}`;
  return "กำลังบันทึกโมเดล…";
};

export default function TeachableAssignmentLab({ draftKey, disabled, onSubmit }: {
  draftKey: string;
  disabled: boolean;
  onSubmit: (archive: File) => Promise<void>;
}) {
  const [mode, setMode] = useState<"train" | "import">("train");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [adding, setAdding] = useState(false);
  const [job, setJob] = useState<TrainingJob | null>(null);
  const [progress, setProgress] = useState<ImageLabProgress | null>(null);
  const [storageError, setStorageError] = useState("");
  const [error, setError] = useState("");
  const database = useRef<IDBDatabase | null>(null);
  const mounted = useRef(false);
  const lastWrite = useRef(0);
  const currentArchive = draft?.model?.revision === draft?.revision ? draft?.model?.archive : undefined;
  const locked = disabled || adding || !!job;

  useEffect(() => {
    let active = true;
    mounted.current = true;
    async function restoreDraft() {
      let db: IDBDatabase | undefined;
      try {
        db = await openDrafts();
        if (!active) { db.close(); return; }
        const stored = await readDraft(db, draftKey);
        if (!active) { db.close(); return; }
        database.current = db;
        setDraft(stored ?? emptyDraft());
      } catch {
        db?.close();
        if (active) {
          setDraft(emptyDraft());
          setStorageError("เปิดที่เก็บฉบับร่างไม่ได้ รูปและโมเดลจะอยู่เฉพาะระหว่างที่เปิดแล็บนี้");
        }
      }
    }
    void restoreDraft();
    return () => {
      active = false;
      mounted.current = false;
      database.current?.close();
      database.current = null;
    };
  }, [draftKey]);

  function saveDraft(next: Draft | null) {
    setDraft(next ?? emptyDraft());
    const db = database.current;
    if (!db) return;
    const request = ++lastWrite.current;
    void writeDraft(db, draftKey, next).then(() => {
      if (mounted.current && request === lastWrite.current) setStorageError("");
    }).catch(() => {
      if (mounted.current && request === lastWrite.current) setStorageError(next
        ? "บันทึกฉบับร่างบนเครื่องไม่ได้ การแก้ไขล่าสุดจะอยู่เฉพาะระหว่างที่เปิดแล็บนี้"
        : "ล้างข้อมูลที่บันทึกบนเครื่องไม่ได้");
    });
  }

  useEffect(() => {
    if (!job) return;
    let active = true;
    let worker: Worker | undefined;
    const finish = (message = "") => {
      if (!active) return;
      active = false;
      worker?.terminate();
      setError(message);
      setJob(null);
    };
    const cancel = () => finish("ยกเลิกการฝึกแล้ว · รูปของคุณยังอยู่");
    const pause = () => { if (document.hidden) cancel(); };
    const timer = window.setTimeout(() => finish("ฝึกโมเดลนานเกิน 90 วินาที ลองใช้รูปน้อยลง"), 90_000);
    job.cancel.signal.addEventListener("abort", cancel);
    document.addEventListener("visibilitychange", pause);
    try {
      if (document.hidden || job.cancel.signal.aborted) cancel();
      else {
        worker = new Worker(new URL("./teachable-image.worker.ts", import.meta.url), { type: "module" });
        worker.onerror = () => finish("ฝึกโมเดลไม่สำเร็จ ลองใช้รูปน้อยลงหรือเปิดแล็บอีกครั้ง");
        worker.onmessage = ({ data }: MessageEvent<ImageLabMessage>) => {
          if (!active) return;
          if ("progress" in data) { setProgress(data.progress); return; }
          if ("error" in data) { finish(data.error); return; }
          const archive = !Array.isArray(data.result) && data.result.archive;
          if (!archive) { finish("สร้างไฟล์โมเดลไม่สำเร็จ"); return; }
          saveDraft({ ...job.draft, model: { revision: job.draft.revision, archive } });
          finish();
        };
        const request: ImageLabTrainRequest = {
          type: "train", classes: job.draft.classes.map(({ name, photos }) => ({ label: name.trim(), photos: photos.map(({ image }) => image) })),
        };
        worker.postMessage(request);
      }
    } catch {
      finish("เบราว์เซอร์นี้เริ่มฝึกโมเดลไม่ได้ ลองอัปเดตเบราว์เซอร์หรือนำเข้าโมเดล ZIP");
    }
    return () => {
      active = false;
      worker?.terminate();
      window.clearTimeout(timer);
      job.cancel.signal.removeEventListener("abort", cancel);
      document.removeEventListener("visibilitychange", pause);
    };
  }, [job]);

  function updateClasses(classes: PhotoClass[]) {
    if (draft) saveDraft({ ...draft, revision: crypto.randomUUID(), classes });
  }

  function updateClass(id: string, change: Partial<Pick<PhotoClass, "name" | "photos">>) {
    if (draft) updateClasses(draft.classes.map((group) => group.id === id ? { ...group, ...change } : group));
  }

  async function addPhotos(group: PhotoClass, files: File[]) {
    if (locked || !files.length) return;
    const remaining = imageTraining.maxPhotos - group.photos.length;
    const candidates = files.slice(0, remaining);
    const next: Photo[] = [];
    let failure = "";
    setAdding(true);
    setError("");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = imageTraining.size;
    const context = canvas.getContext("2d");
    try {
      if (!context) throw new Error("เบราว์เซอร์นี้เปิดรูปสำหรับฝึกโมเดลไม่ได้");
      for (const file of candidates) {
        try {
          const bitmap = await openLabPhoto(file);
          try { drawLabCrop(context, bitmap, bitmap.width, bitmap.height, canvas.width); }
          finally { bitmap.close(); }
          const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
          if (!mounted.current) return;
          if (!image) throw new Error("บันทึกรูปฝึกไม่ได้");
          next.push({ id: crypto.randomUUID(), image });
        } catch (reason) {
          failure = reason instanceof Error ? reason.message : "เปิดรูปฝึกไม่ได้";
        }
      }
      if (!mounted.current) return;
      if (next.length) updateClass(group.id, { photos: [...group.photos, ...next] });
      if (failure) setError(failure);
      else if (candidates.length < files.length) setError(`เพิ่มได้สูงสุด ${imageTraining.maxPhotos} รูปต่อคลาส`);
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : "เพิ่มรูปฝึกไม่ได้");
    } finally {
      if (mounted.current) setAdding(false);
    }
  }

  function movePhoto(source: PhotoClass, photo: Photo, destination: PhotoClass) {
    if (!draft || destination.photos.length >= imageTraining.maxPhotos) return;
    updateClasses(draft.classes.map((group) => {
      if (group.id === source.id) return { ...group, photos: group.photos.filter((entry) => entry.id !== photo.id) };
      if (group.id === destination.id) return { ...group, photos: [...group.photos, photo] };
      return group;
    }));
  }

  const ready = draft && validTrainingClasses(draft.classes.map(({ name }) => name.trim()), draft.classes.map(({ photos }) => photos.length));
  return <section className="teachable-lab" aria-label="แล็บ Teachable Machine">
    <header><h3>แล็บ Teachable Machine</h3></header>
    <div className="teachable-tests">
      <button type="button" className={`button ${mode === "train" ? "button-primary" : "button-quiet"}`} aria-pressed={mode === "train"} disabled={locked} onClick={() => setMode("train")}>ฝึกโมเดล</button>
      <button type="button" className={`button ${mode === "import" ? "button-primary" : "button-quiet"}`} aria-pressed={mode === "import"} disabled={locked} onClick={() => setMode("import")}>นำเข้าโมเดล</button>
    </div>
    {mode === "import" ? <TeachableImageLab disabled={disabled} onSubmit={onSubmit}/> : <>
      <p className="muted">ตั้งชื่อคลาสให้ต่างกัน แล้วกด <strong>ถ่ายรูป</strong> หรือ <strong>เลือกรูปฝึก</strong> ในคลาสนั้น เพิ่ม {imageTraining.minPhotos}–{imageTraining.maxPhotos} รูปต่อคลาส ตรวจดูรูปที่เพิ่ม แล้วกดเริ่มฝึกโมเดล รูปฝึกจะเก็บในเบราว์เซอร์เครื่องนี้</p>
      {!draft && <p role="status">กำลังเปิดฉบับร่าง…</p>}
      {draft && <>
        <div className="teachable-training-grid">
          {draft.classes.map((group, index) => <fieldset className="teachable-training-class" key={group.id} disabled={locked}>
            <legend>คลาส {index + 1} · {group.photos.length}/{imageTraining.maxPhotos} รูป</legend>
            <label>ชื่อคลาส<input maxLength={imageTraining.labelLength} placeholder={`คลาส ${index + 1}`} value={group.name} onChange={(event) => updateClass(group.id, { name: event.target.value })}/></label>
            <div className="teachable-training-inputs">
              <label>ถ่ายรูป<input type="file" accept="image/*" capture="environment" disabled={group.photos.length >= imageTraining.maxPhotos} onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                void addPhotos(group, files);
              }}/></label>
              <label>เลือกรูปฝึก<input type="file" accept={imageLabPhotoTypes} multiple disabled={group.photos.length >= imageTraining.maxPhotos} onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                void addPhotos(group, files);
              }}/></label>
            </div>
            {group.photos.length > 0 && <ul className="teachable-training-photos">
              {group.photos.map((photo, photoIndex) => <li key={photo.id}>
                <TrainingPhoto photo={photo}/>
                <span>รูป {photoIndex + 1}</span>
                <select aria-label={`ย้ายรูป ${photoIndex + 1} ไปคลาสอื่น`} value="" onChange={(event) => {
                  const destination = draft.classes.find(({ id }) => id === event.target.value);
                  if (destination) movePhoto(group, photo, destination);
                }}>
                  <option value="">ย้ายรูป</option>
                  {draft.classes.filter(({ id }) => id !== group.id).map((target) => <option key={target.id} value={target.id} disabled={target.photos.length >= imageTraining.maxPhotos}>{target.name.trim() || "คลาส " + (draft.classes.indexOf(target) + 1)}</option>)}
                </select>
                <button type="button" className="text-button subdued" aria-label={`ลบรูป ${photoIndex + 1}`} onClick={() => updateClass(group.id, { photos: group.photos.filter(({ id }) => id !== photo.id) })}>ลบ</button>
              </li>)}
            </ul>}
            {draft.classes.length > imageTraining.minClasses && <button type="button" className="text-button subdued" onClick={() => {
              if (!group.photos.length || window.confirm("ลบคลาสนี้และรูปฝึกทั้งหมดในคลาสหรือไม่?")) updateClasses(draft.classes.filter(({ id }) => id !== group.id));
            }}>ลบคลาส {index + 1}</button>}
          </fieldset>)}
        </div>
        <div className="teachable-tests">
          <button type="button" className="button button-primary" disabled={!ready || locked} onClick={() => {
            setError("");
            setProgress(null);
            setJob({ draft, cancel: new AbortController() });
          }}>{currentArchive ? "ฝึกโมเดลอีกครั้ง" : "เริ่มฝึกโมเดล"}</button>
          {job
            ? <button type="button" className="button button-quiet" onClick={() => job.cancel.abort()}>ยกเลิกการฝึก</button>
            : <><button type="button" className="button button-quiet" disabled={locked || draft.classes.length >= imageTraining.maxClasses} onClick={() => updateClasses([...draft.classes, newClass()])}>เพิ่มคลาส</button>
              <button type="button" className="text-button subdued" disabled={locked} onClick={() => {
                if (!window.confirm("ล้างรูป ตัวอย่าง และโมเดลฉบับร่างจากเบราว์เซอร์นี้หรือไม่?")) return;
                setError("");
                saveDraft(null);
              }}>ล้างฉบับร่าง</button></>}
        </div>
      </>}
      {adding && <p role="status">กำลังเพิ่มรูป…</p>}
      {job && <div className="teachable-train-progress"><p role="status">{progressLabel(progress)}</p><progress aria-label="ความคืบหน้าการฝึกโมเดล" value={progress?.stage === "package" ? undefined : progress?.done} max={progress?.total}/></div>}
      {draft?.model && !currentArchive && <p className="muted">รูปฝึกหรือชื่อคลาสเปลี่ยนแล้ว ฝึกใหม่ก่อนส่งโมเดล</p>}
      {storageError && <p className="form-error" role="alert">{storageError}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {currentArchive && !job && <TeachableImageLab trained={currentArchive} disabled={disabled || adding} onSubmit={onSubmit}/>}
    </>}
  </section>;
}
