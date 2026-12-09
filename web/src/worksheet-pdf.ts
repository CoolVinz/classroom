import { AnnotationMode, GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

export async function renderWorksheetPdf(file: File, remaining: number, add: (image: File) => Promise<void>) {
  const loading = getDocument({
    data: await file.arrayBuffer(), enableXfa: false, useWasm: false, maxImageSize: 40_000_000, stopAtErrors: true,
  });
  let finish!: ReturnType<typeof setTimeout>;
  try {
    const pdf = await Promise.race([loading.promise, new Promise<never>((_, reject) => {
      finish = setTimeout(() => reject(new Error("เปิด PDF นานเกินไป กรุณาลองใช้ภาพแทน")), 20000);
    })]);
    if (pdf.numPages > remaining) throw new Error(`PDF มี ${pdf.numPages} หน้า · เพิ่มได้อีก ${remaining} หน้า`);
    clearTimeout(finish);
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 2200 / Math.max(original.width, original.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const task = page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE });
      finish = setTimeout(() => task.cancel(), 20000);
      try {
        await task.promise;
        const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
        if (!blob) throw new Error("แปลงหน้า PDF ไม่สำเร็จ");
        await add(new File([blob], `${file.name.replace(/\.pdf$/i, "").slice(0, 160)} · หน้า ${n}.png`, { type: "image/png" }));
      } finally {
        clearTimeout(finish);
        canvas.width = 0; canvas.height = 0; page.cleanup();
      }
    }
  } finally {
    clearTimeout(finish);
    await loading.destroy();
  }
}
