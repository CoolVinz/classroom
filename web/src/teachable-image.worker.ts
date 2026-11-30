/// <reference types="vite/client" />
import * as tf from "@tensorflow/tfjs";
import { setThreadsCount, setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import wasm from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm?url";
import simd from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-simd.wasm?url";
import threaded from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-threaded-simd.wasm?url";
import { readTeachableArchive, readTeachableTopology, validateTeachableParts, zipTeachableParts } from "../../src/teachable-archive";
import { teachableArchiveLimit, teachableExpandedLimit, teachableMetadataLimit, teachableModelLimit, teachableModelId } from "../../src/teachable-image";

export type ImageLabRequest = { type: "file"; file: Blob }
  | { type: "saved"; path: string }
  | { type: "hosted"; link: string }
  | { type: "predict"; pixels: Uint8ClampedArray };

export type ImageLabModel = { labels: string[]; imageSize: number; archive?: File };
export type ImageLabResult = ImageLabModel | number[];

let classifier: tf.LayersModel | null = null;
let modelInfo: Omit<ImageLabModel, "archive"> & { grayscale: boolean };
let runtime: Promise<void> | undefined;

function initialize() {
  runtime ??= (async () => {
    setWasmPaths({
      "tfjs-backend-wasm.wasm": wasm,
      "tfjs-backend-wasm-simd.wasm": simd,
      "tfjs-backend-wasm-threaded-simd.wasm": threaded,
    });
    setThreadsCount(1);
    try { if (await tf.setBackend("wasm")) { await tf.ready(); return; } } catch { /* Use CPU on devices without WASM. */ }
    await tf.setBackend("cpu");
    await tf.ready();
  })();
  return runtime;
}

async function fetchBytes(url: string, limit: number, signal: AbortSignal, saved = false) {
  let response: Response;
  try {
    response = await fetch(url, { credentials: saved ? "same-origin" : "omit", redirect: "error", referrerPolicy: "no-referrer", signal });
  } catch {
    throw new Error(saved ? "ดาวน์โหลดโมเดลไม่สำเร็จ กรุณาลองอีกครั้ง" : "เปิดลิงก์โมเดลไม่ได้ ลองดาวน์โหลด ZIP จาก Teachable Machine");
  }
  if (!response.ok || !response.body) throw new Error(saved ? "ไม่สามารถเปิดไฟล์โมเดลที่ส่งไว้" : "ไม่พบไฟล์ในลิงก์โมเดล ลองดาวน์โหลด ZIP");
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body.cancel();
    throw new Error("ข้อมูลโมเดลมีขนาดเกินขีดจำกัด");
  }
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error("ข้อมูลโมเดลมีขนาดเกินขีดจำกัด");
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

async function importHosted(link: string, signal: AbortSignal) {
  const id = teachableModelId(link);
  // The Teachable Machine asset route redirects here. Request its fixed bucket directly.
  const base = "https://storage.googleapis.com/tm-model/" + id + "/";
  const [model, metadata] = await Promise.all([
    fetchBytes(base + "model.json", teachableModelLimit, signal),
    fetchBytes(base + "metadata.json", teachableMetadataLimit, signal),
  ]);
  const { weightName, weightBytes } = readTeachableTopology(model);
  if (weightBytes + model.length + metadata.length > teachableExpandedLimit) throw new Error("ข้อมูลโมเดลมีขนาดเกินขีดจำกัด");
  const weights = await fetchBytes(base + weightName, weightBytes, signal);
  const data = validateTeachableParts(model, metadata, weights, weightName);
  const exported = await zipTeachableParts(model, metadata, weights, weightName);
  if (exported.size > teachableArchiveLimit) throw new Error("ZIP โมเดลต้องมีขนาดไม่เกิน 25 MB");
  return { data, archive: new File([exported], `teachable-${id}.zip`, { type: "application/zip" }) };
}

async function loadModel(request: Exclude<ImageLabRequest, { type: "predict" }>): Promise<ImageLabModel> {
  const signal = AbortSignal.timeout(18_000);
  const { data, archive } = request.type === "hosted" ? await importHosted(request.link, signal) : {
    data: await readTeachableArchive(request.type === "file"
      ? request.file : new Blob([await fetchBytes(request.path, teachableArchiveLimit, signal, true)]), signal),
    archive: undefined,
  };
  await initialize();
  classifier?.dispose(); classifier = null;
  let candidate: tf.LayersModel | undefined;
  try {
    candidate = await tf.loadLayersModel(tf.io.fromMemory({
      modelTopology: data.modelTopology,
      weightSpecs: data.weightSpecs,
      weightData: data.weights.buffer as ArrayBuffer,
    }));
    const input = candidate.inputs[0]?.shape, output = candidate.outputs[0]?.shape;
    if (candidate.inputs.length !== 1 || candidate.outputs.length !== 1 || input?.length !== 4 ||
        (input[0] != null && input[0] !== 1) || input[1] !== data.imageSize || input[2] !== data.imageSize ||
        input[3] !== (data.grayscale ? 1 : 3) || output?.length !== 2 || output[1] !== data.labels.length) {
      throw new Error("ขนาดอินพุตหรือจำนวนคลาสไม่ตรงกับโมเดล");
    }
    for (const layer of candidate.layers) if (layer.countParams() > teachableExpandedLimit / 4) throw new Error("โมเดลมีขนาดเกินขีดจำกัด");
    classifier = candidate;
  } catch {
    candidate?.dispose();
    throw new Error("เปิดโมเดลภาพนี้ไม่ได้ ขนาดภาพ หรือน้ำหนักและจำนวนคลาสอาจไม่ตรงกัน");
  }
  modelInfo = { labels: data.labels, imageSize: data.imageSize, grayscale: data.grayscale };
  return { labels: data.labels, imageSize: data.imageSize, archive };
}

async function predict(pixels: Uint8ClampedArray) {
  if (!classifier) throw new Error("กรุณาโหลดโมเดลก่อนทดสอบ");
  const { imageSize, grayscale } = modelInfo;
  if (pixels.length !== imageSize * imageSize * 4) throw new Error("ขนาดภาพทดสอบไม่ถูกต้อง");
  const result = tf.tidy(() => {
    const rgb = tf.browser.fromPixels({ data: new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength), width: imageSize, height: imageSize }, 3);
    const image = grayscale ? rgb.mul(tf.tensor1d([0.2989, 0.587, 0.114])).sum(-1).expandDims(-1) : rgb;
    const normalized = image.toFloat().div(127).sub(1).expandDims(0);
    return classifier!.predict(normalized) as tf.Tensor;
  });
  try {
    const predictions = Array.from(await result.data());
    if (predictions.some((value) => !Number.isFinite(value) || value < -0.0001 || value > 1.0001)) {
      throw new Error("โมเดลไม่สามารถให้ค่าความมั่นใจได้");
    }
    return predictions;
  } finally { result.dispose(); }
}

self.onmessage = async ({ data }: MessageEvent<ImageLabRequest>) => {
  try { self.postMessage({ result: data.type === "predict" ? await predict(data.pixels) : await loadModel(data) }); }
  catch (reason) { self.postMessage({ error: reason instanceof Error ? reason.message : "ทดสอบโมเดลไม่สำเร็จ" }); }
};
