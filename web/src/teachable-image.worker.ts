/// <reference types="vite/client" />
import * as tf from "@tensorflow/tfjs";
import { setThreadsCount, setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import wasm from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm?url";
import simd from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-simd.wasm?url";
import threaded from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-threaded-simd.wasm?url";
import { readTeachableArchive, readTeachableTopology, validateTeachableParts, zipTeachableParts } from "../../src/teachable-archive";
import { classroomImageModelPackage, imageTraining, teachableArchiveLimit, teachableExpandedLimit, teachableMetadataLimit, teachableModelLimit, teachableModelId, validTrainingClasses } from "../../src/teachable-image";

export type ImageLabLoadRequest = { type: "file"; file: Blob }
  | { type: "saved"; path: string }
  | { type: "hosted"; link: string };
export type ImageLabTrainRequest = { type: "train"; classes: { label: string; photos: Blob[] }[] };
export type ImageLabRequest = ImageLabLoadRequest | ImageLabTrainRequest
  | { type: "predict"; pixels: Uint8ClampedArray };

export type ImageLabModel = { labels: string[]; imageSize: number; archive?: File };
export type ImageLabResult = ImageLabModel | number[];
export type ImageLabProgress = { stage: "photos" | "fit" | "package"; done: number; total: number };
export type ImageLabMessage = { result: ImageLabResult } | { error: string } | { progress: ImageLabProgress };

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

async function loadModel(request: ImageLabLoadRequest): Promise<ImageLabModel> {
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

function imageInput(pixels: Uint8ClampedArray, size: number, grayscale = false) {
  const rgb = tf.browser.fromPixels({ data: new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength), width: size, height: size }, 3);
  const image = grayscale ? rgb.mul(tf.tensor1d([0.2989, 0.587, 0.114])).sum(-1).expandDims(-1) : rgb;
  return image.toFloat().div(127).sub(1).expandDims(0);
}

async function predict(pixels: Uint8ClampedArray) {
  if (!classifier) throw new Error("กรุณาโหลดโมเดลก่อนทดสอบ");
  const { imageSize, grayscale } = modelInfo;
  if (pixels.length !== imageSize * imageSize * 4) throw new Error("ขนาดภาพทดสอบไม่ถูกต้อง");
  const result = tf.tidy(() => classifier!.predict(imageInput(pixels, imageSize, grayscale)) as tf.Tensor);
  try {
    const predictions = Array.from(await result.data());
    if (predictions.some((value) => !Number.isFinite(value) || value < -0.0001 || value > 1.0001)) {
      throw new Error("โมเดลไม่สามารถให้ค่าความมั่นใจได้");
    }
    return predictions;
  } finally { result.dispose(); }
}

async function trainModel({ classes }: ImageLabTrainRequest): Promise<ImageLabModel> {
  const labels = classes.map(({ label }) => label.trim());
  if (!validTrainingClasses(labels, classes.map(({ photos }) => photos.length))) throw new Error("ตรวจสอบชื่อคลาสและจำนวนรูปฝึก");
  const imageSize = imageTraining.size;
  const canvas = new OffscreenCanvas(imageSize, imageSize);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("เบราว์เซอร์นี้เปิดรูปสำหรับฝึกโมเดลไม่ได้");

  await initialize();
  let base: tf.LayersModel;
  try { base = await tf.loadLayersModel("/assets/mobilenet-v2-035-v1/model.json"); }
  catch { throw new Error("โหลดส่วนฝึกโมเดลไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง"); }
  base.trainable = false;
  const width = base.outputs[0]!.shape[3]!;
  const total = classes.reduce((count, { photos }) => count + photos.length, 0);
  const features = new Float32Array(total * width);
  const answers = new Int32Array(total);
  const progress = (stage: ImageLabProgress["stage"], done: number, total: number) => self.postMessage({ progress: { stage, done, total } });
  let index = 0;
  progress("photos", 0, total);
  for (const [classIndex, { photos }] of classes.entries()) {
    for (const photo of photos) {
      const bitmap = await createImageBitmap(photo);
      try { context.drawImage(bitmap, 0, 0, imageSize, imageSize); }
      finally { bitmap.close(); }
      const pixels = context.getImageData(0, 0, imageSize, imageSize).data;
      const vector = tf.tidy(() => (base.predict(imageInput(pixels, imageSize)) as tf.Tensor).mean([1, 2]));
      try { features.set(await vector.data(), index * width); }
      finally { vector.dispose(); }
      answers[index++] = classIndex;
      progress("photos", index, total);
    }
  }

  // Fit only the small classification layer. CPU supports the gradient kernels needed here.
  await tf.setBackend("cpu");
  const layer = tf.layers.dense({ inputShape: [width], units: labels.length, activation: "softmax", name: "classroom_classifier" });
  const head = tf.sequential({ layers: [layer] });
  const optimizer = tf.train.adam(0.001);
  head.compile({ optimizer, loss: "categoricalCrossentropy" });
  const inputs = tf.tensor2d(features, [total, width]);
  const targets = tf.tidy(() => tf.oneHot(answers, labels.length).toFloat());
  const epochs = 20;
  try {
    progress("fit", 0, epochs);
    await head.fit(inputs, targets, { epochs, batchSize: 8, shuffle: true, callbacks: { onEpochEnd: (epoch) => progress("fit", epoch + 1, epochs) } });
  } finally { inputs.dispose(); targets.dispose(); optimizer.dispose(); }

  progress("package", 0, 1);
  const pooled = tf.layers.globalAveragePooling2d({ name: "classroom_average_pool" }).apply(base.outputs[0]!) as tf.SymbolicTensor;
  const result = tf.model({ inputs: base.inputs, outputs: layer.apply(pooled) as tf.SymbolicTensor });
  const encoder = new TextEncoder();
  let archive: File | undefined;
  await result.save(tf.io.withSaveHandler(async (artifacts) => {
    const weightData = artifacts.weightData!;
    const weights = new Uint8Array(Array.isArray(weightData) ? tf.io.concatenateArrayBuffers(weightData) : weightData);
    const model = encoder.encode(JSON.stringify({
      format: "layers-model", modelTopology: artifacts.modelTopology,
      weightsManifest: [{ paths: ["weights.bin"], weights: artifacts.weightSpecs }],
    }));
    const metadata = encoder.encode(JSON.stringify({ packageName: classroomImageModelPackage, labels, imageSize }));
    validateTeachableParts(model, metadata, weights, "weights.bin");
    const zip = await zipTeachableParts(model, metadata, weights, "weights.bin");
    if (zip.size > teachableArchiveLimit) throw new Error("ZIP โมเดลต้องมีขนาดไม่เกิน 25 MB");
    archive = new File([zip], "classroom-image-model.zip", { type: "application/zip" });
    return { modelArtifactsInfo: tf.io.getModelArtifactsInfoForJSON(artifacts) };
  }));
  return { labels, imageSize, archive };
}

self.onmessage = async ({ data }: MessageEvent<ImageLabRequest>) => {
  try {
    const result = data.type === "predict" ? await predict(data.pixels)
      : data.type === "train" ? await trainModel(data) : await loadModel(data);
    self.postMessage({ result });
  }
  catch (reason) { self.postMessage({ error: reason instanceof Error ? reason.message : "ทดสอบโมเดลไม่สำเร็จ" }); }
};
