import { BlobReader, BlobWriter, ZipReader, ZipWriter, type FileEntry } from "@zip.js/zip.js";
import { classroomImageModelPackage, imageTraining, teachableArchiveLimit, teachableExpandedLimit, teachableModelLimit, teachableMetadataLimit } from "./teachable-image";

type WeightName = "weights.bin" | "model.weights.bin";
type ArchiveName = "model.json" | "metadata.json" | WeightName;
type JsonObject = Record<string, unknown>;
type WeightSpec = { name: string; shape: number[]; dtype: "float32" | "int32"; quantization?: { dtype: "uint8" | "uint16"; min: number; scale: number } };
const archiveLimits: Record<ArchiveName, number> = {
  "model.json": teachableModelLimit, "metadata.json": teachableMetadataLimit,
  "weights.bin": teachableExpandedLimit, "model.weights.bin": teachableExpandedLimit,
};
const modelClasses = new Set(["Model", "Functional", "Sequential"]);
const imageLayers = new Set([
  "InputLayer", "Conv2D", "DepthwiseConv2D", "SeparableConv2D", "BatchNormalization", "Activation",
  "ReLU", "ReLU6", "ZeroPadding2D", "Add", "AveragePooling2D", "MaxPooling2D", "GlobalAveragePooling2D",
  "Flatten", "Dropout", "Reshape", "Dense", "Softmax",
]);
const invalidModel = "โมเดลไม่ถูกต้อง ใช้ ZIP จาก Classroom หรือ Image Project แบบ TensorFlow.js จาก Teachable Machine";

function record(value: unknown): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(invalidModel);
  return value as JsonObject;
}

function json(content: Uint8Array) {
  try { return record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content))); }
  catch { throw new Error(invalidModel); }
}

export function readTeachableMetadata(content: Uint8Array) {
  if (!content.byteLength || content.byteLength > teachableMetadataLimit) throw new Error(invalidModel);
  const { packageName, labels, imageSize = 224, grayscale = false } = json(content);
  if ((packageName !== "@teachablemachine/image" && packageName !== classroomImageModelPackage) ||
      !Array.isArray(labels) || labels.length < 2 || labels.length > 100 ||
      labels.some((label) => typeof label !== "string" || !label.trim() || label.length > 120) ||
      typeof imageSize !== "number" || !Number.isInteger(imageSize) || imageSize < 16 || imageSize > 256 ||
      typeof grayscale !== "boolean") throw new Error(invalidModel);
  if (packageName === classroomImageModelPackage &&
      (labels.length > imageTraining.maxClasses || new Set(labels.map((label) => label.trim())).size !== labels.length ||
        imageSize !== imageTraining.size || grayscale)) throw new Error(invalidModel);
  return { labels: labels as string[], imageSize, grayscale };
}

export function readTeachableTopology(content: Uint8Array) {
  if (!content.byteLength || content.byteLength > teachableModelLimit) throw new Error(invalidModel);
  const { format, modelTopology, weightsManifest } = json(content);
  if ((format !== undefined && format !== "layers-model") || !Array.isArray(weightsManifest) || weightsManifest.length !== 1) throw new Error(invalidModel);
  const { paths, weights } = record(weightsManifest[0]);
  const name = Array.isArray(paths) && paths.length === 1 && typeof paths[0] === "string" ? paths[0].replace(/^\.\//, "") : "";
  if (name !== "weights.bin" && name !== "model.weights.bin") throw new Error("ไฟล์น้ำหนักโมเดลต้องอยู่ในชุดส่งออกเดียวกัน");
  if (!Array.isArray(weights) || !weights.length || weights.length > 2048) throw new Error(invalidModel);

  let weightBytes = 0, decodedBytes = 0;
  const names = new Set<string>();
  for (const entry of weights) {
    const { name, shape, dtype, quantization } = record(entry);
    if (typeof name !== "string" || !name || name.length > 240 || names.has(name) || name.split("/").some((part) => ["__proto__", "constructor", "prototype"].includes(part)) ||
        !Array.isArray(shape) || shape.length > 4 || shape.some((dim) => !Number.isInteger(dim) || dim < 1 || dim > 4096) ||
        (dtype !== "float32" && dtype !== "int32")) throw new Error(invalidModel);
    names.add(name);
    let bytes = 4;
    if (quantization !== undefined) {
      const quant = record(quantization);
      if ((quant.dtype !== "uint8" && quant.dtype !== "uint16") || typeof quant.min !== "number" || !Number.isFinite(quant.min) ||
          typeof quant.scale !== "number" || !Number.isFinite(quant.scale) || quant.scale <= 0) throw new Error(invalidModel);
      bytes = quant.dtype === "uint8" ? 1 : 2;
    }
    const elements = shape.reduce((total, dim) => total * dim, 1);
    weightBytes += elements * bytes;
    decodedBytes += elements * 4;
    if (decodedBytes > teachableExpandedLimit) throw new Error("โมเดลมีขนาดเกินขีดจำกัด");
  }

  const topology = record(modelTopology);
  const architecture = record(topology.model_config ?? topology);
  let layers = 0;
  function checkLayer(value: unknown, depth = 0) {
    const { class_name: type, config } = record(value);
    if (typeof type !== "string" || depth > 3 || ++layers > 240) throw new Error(invalidModel);
    if (modelClasses.has(type)) {
      const children = Array.isArray(config) ? config : record(config).layers;
      if (!Array.isArray(children) || !children.length) throw new Error(invalidModel);
      for (const layer of children) checkLayer(layer, depth + 1);
    } else {
      if (!depth || !imageLayers.has(type)) throw new Error("โมเดลใช้ชั้นประมวลผลที่แล็บนี้ไม่รองรับ");
      const values = record(config);
      for (const key of ["units", "filters", "depth_multiplier"]) {
        const amount = values[key];
        if (amount !== undefined && (typeof amount !== "number" || !Number.isInteger(amount) || amount < 1 || amount > (key === "depth_multiplier" ? 4 : 2048))) throw new Error(invalidModel);
      }
      for (const key of ["kernel_size", "pool_size", "strides", "dilation_rate"]) {
        const setting = values[key];
        if (setting !== undefined && (!Array.isArray(setting) || setting.length !== 2 || setting.some((dim) => !Number.isInteger(dim) || dim < 1 || dim > 9))) throw new Error(invalidModel);
      }
    }
  }
  // Guard the third-party deserializer against hostile keys and deeply nested options.
  function checkOptions(value: unknown, depth = 0) {
    if (!value || typeof value !== "object") return;
    if (depth > 40) throw new Error(invalidModel);
    for (const [key, child] of Object.entries(value)) {
      if (["__proto__", "constructor", "prototype"].includes(key)) throw new Error(invalidModel);
      if (["batch_input_shape", "batch_shape", "input_shape", "target_shape"].includes(key) &&
          (!Array.isArray(child) || child.length > 4 || child.some((dim) => dim !== null && (!Number.isInteger(dim) || dim < -1 || dim > 2560)) ||
            child.reduce((total, dim) => total * Math.max(1, dim ?? 1), 1) > 2_000_000)) throw new Error(invalidModel);
      if (key === "padding" && Array.isArray(child) && child.flat().some((dim) => !Number.isInteger(dim) || dim < 0 || dim > 8)) throw new Error(invalidModel);
      checkOptions(child, depth + 1);
    }
  }
  checkOptions(topology);
  checkLayer(architecture);
  return { modelTopology: topology, weightSpecs: weights as WeightSpec[], weightName: name as WeightName, weightBytes };
}

export function validateTeachableParts(model: Uint8Array, metadata: Uint8Array, weights: Uint8Array, weightName: WeightName) {
  if (model.byteLength + metadata.byteLength + weights.byteLength > teachableExpandedLimit) throw new Error("ข้อมูลโมเดลที่แตกแล้วต้องไม่เกิน 32 MB");
  const topology = readTeachableTopology(model);
  if (topology.weightName !== weightName || topology.weightBytes !== weights.byteLength) throw new Error("ขนาดหรือชื่อไฟล์น้ำหนักโมเดลไม่ตรงกับ model.json");
  return { ...topology, ...readTeachableMetadata(metadata), weights };
}

export async function readTeachableArchive(archive: Blob, signal = AbortSignal.timeout(12_000)) {
  if (!archive.size || archive.size > teachableArchiveLimit) throw new Error("ZIP โมเดลต้องมีขนาดไม่เกิน 25 MB");
  const header = new Uint8Array(await archive.slice(0, 4).arrayBuffer());
  if (header[0] !== 80 || header[1] !== 75 || header[2] !== 3 || header[3] !== 4) throw new Error("ไฟล์โมเดลต้องเป็น ZIP จาก Classroom หรือ Teachable Machine");

  const reader = new ZipReader(new BlobReader(archive), { useWebWorkers: false, checkSignature: true, checkOverlappingEntry: true });
  const entries = new Map<string, FileEntry>();
  let expandedBytes = 0;
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      signal.throwIfAborted();
      const allowedSize = Object.hasOwn(archiveLimits, entry.filename) ? archiveLimits[entry.filename as ArchiveName] : 0;
      if (!allowedSize || entry.directory || entry.encrypted || ![0, 8].includes(entry.compressionMethod) ||
          entries.has(entry.filename) || (entry.unixMode && (entry.unixMode & 0o170000) === 0o120000)) {
        throw new Error("ZIP ต้องมีเฉพาะ model.json, metadata.json และไฟล์น้ำหนักโมเดล");
      }
      if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize < 1 || entry.uncompressedSize > allowedSize ||
          (expandedBytes += entry.uncompressedSize) > teachableExpandedLimit) throw new Error("ข้อมูลโมเดลที่แตกแล้วต้องไม่เกิน 32 MB");
      entries.set(entry.filename, entry);
    }
    const model = entries.get("model.json"), metadata = entries.get("metadata.json");
    if (entries.size !== 3 || !model || !metadata) throw new Error("ZIP ขาดไฟล์โมเดล น้ำหนัก หรือชื่อคลาส");

    async function extract(entry: FileEntry) {
      const bytes = new Uint8Array(entry.uncompressedSize);
      let offset = 0;
      try {
        await entry.getData(new WritableStream<Uint8Array>({
          write(chunk) {
            if (offset + chunk.byteLength > bytes.byteLength) throw new Error("ZIP มีขนาดข้อมูลไม่ถูกต้อง");
            bytes.set(chunk, offset); offset += chunk.byteLength;
          },
        }), { signal });
      } catch { throw new Error("อ่าน ZIP โมเดลไม่สำเร็จ กรุณาดาวน์โหลดใหม่"); }
      if (offset !== bytes.byteLength) throw new Error("ZIP มีขนาดข้อมูลไม่ถูกต้อง");
      return bytes;
    }

    const modelData = await extract(model);
    const topology = readTeachableTopology(modelData);
    const weights = entries.get(topology.weightName);
    if (!weights || topology.weightBytes !== weights.uncompressedSize) throw new Error("ไฟล์น้ำหนักโมเดลไม่ตรงกับ model.json");
    const details = readTeachableMetadata(await extract(metadata));
    return { ...topology, ...details, weights: await extract(weights) };
  } finally { await reader.close(); }
}

export async function zipTeachableParts(model: Uint8Array<ArrayBuffer>, metadata: Uint8Array<ArrayBuffer>, weights: Uint8Array<ArrayBuffer>, weightName: WeightName) {
  const writer = new ZipWriter(new BlobWriter("application/zip"), { useWebWorkers: false });
  try {
    await writer.add("model.json", new BlobReader(new Blob([model])));
    await writer.add("metadata.json", new BlobReader(new Blob([metadata])));
    await writer.add(weightName, new BlobReader(new Blob([weights])));
    return await writer.close();
  } catch (reason) {
    await writer.close().catch(() => {});
    throw reason;
  }
}
