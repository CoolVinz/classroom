import { expect, test } from "bun:test";
import { BlobReader, BlobWriter, ZipWriter } from "@zip.js/zip.js";
import { readTeachableArchive, readTeachableMetadata, readTeachableTopology, validateTeachableParts, zipTeachableParts } from "./teachable-archive";
import { classroomImageModelPackage, teachableArchiveLimit, teachableModelId, validTrainingClasses } from "./teachable-image";
import { syntheticTeachableArchive, syntheticTeachableParts } from "./test-fixtures/teachable-image";

const encode = (data: unknown) => new TextEncoder().encode(JSON.stringify(data));

test("accepts a real-format archive with Thai labels and local weight references", async () => {
  const result = await readTeachableArchive(await syntheticTeachableArchive());
  expect(result.labels).toEqual(["สีแดง", "สีน้ำเงิน"]);
  expect(result.imageSize).toBe(16);
  expect(result.weightName).toBe("model.weights.bin");
  expect(result.weights).toEqual(syntheticTeachableParts().weights);
});

test("accepts a Classroom-trained archive with bounded color image metadata", async () => {
  const { topology, metadata, weights } = syntheticTeachableParts();
  topology.modelTopology.config.layers[0]!.config.batch_input_shape = [null, 224, 224, 3];
  const classroom = { ...metadata, packageName: classroomImageModelPackage, imageSize: 224 };
  const archive = await zipTeachableParts(encode(topology), encode(classroom), weights, "model.weights.bin");
  expect(await readTeachableArchive(archive)).toMatchObject({ labels: classroom.labels, imageSize: 224, grayscale: false });
  expect(() => readTeachableMetadata(encode({ ...classroom, imageSize: 16 }))).toThrow();
  expect(() => readTeachableMetadata(encode({ ...classroom, grayscale: true }))).toThrow();
  expect(() => readTeachableMetadata(encode({ ...classroom, labels: ["กล่อง", " กล่อง "] }))).toThrow();
  expect(() => readTeachableMetadata(encode({ ...classroom, labels: ["1", "2", "3", "4", "5", "6", "7"] }))).toThrow();
});

test("limits training to distinct labels and 5–50 photos per class", () => {
  expect(validTrainingClasses(["กล่อง", "ขวด"], [5, 50])).toBe(true);
  expect(validTrainingClasses(["ก", "ข", "ค", "ง", "จ", "ฉ"], [50, 50, 50, 50, 50, 50])).toBe(true);
  expect(validTrainingClasses(["กล่อง", "ขวด"], [4, 50])).toBe(false);
  expect(validTrainingClasses(["กล่อง", "ขวด"], [5, 51])).toBe(false);
  expect(validTrainingClasses(["กล่อง", "กล่อง"], [5, 5])).toBe(false);
  expect(validTrainingClasses(["กล่อง", " "], [5, 5])).toBe(false);
  expect(validTrainingClasses(["กล่อง"], [5])).toBe(false);
});

test("restricts imports to the official hosted model URL shape", () => {
  expect(teachableModelId(" https://teachablemachine.withgoogle.com/models/Ab-_09 ")).toBe("Ab-_09");
  for (const candidate of [
    "http://teachablemachine.withgoogle.com/models/x", "https://teachablemachine.withgoogle.com.evil.test/models/x",
    "https://teachablemachine.withgoogle.com/models/x/model.json", "https://teachablemachine.withgoogle.com/models/%2e%2e/",
    "https://teachablemachine.withgoogle.com/models/x?token=example", "https://teachablemachine.withgoogle.com@evil.test/models/x/",
  ]) expect(() => teachableModelId(candidate)).toThrow();
});

test("rejects invalid weights, unsupported layers, and non-image metadata", () => {
  const { topology, metadata, weights } = syntheticTeachableParts();
  expect(() => validateTeachableParts(encode(topology), encode(metadata), weights.slice(1), "model.weights.bin")).toThrow();
  expect(() => readTeachableMetadata(encode({ ...metadata, packageName: "@teachablemachine/pose" }))).toThrow();
  expect(() => readTeachableMetadata(encode({ ...metadata, labels: [""] }))).toThrow();
  const path = topology.weightsManifest[0]!.paths;
  for (const invalid of ["../weights.bin", "https://other.test/weights.bin", "//other.test/weights.bin"]) {
    path[0] = invalid;
    expect(() => readTeachableTopology(encode(topology))).toThrow();
  }
  path[0] = "./weights.bin";
  topology.modelTopology.config.layers[1]!.class_name = "Lambda";
  expect(() => readTeachableTopology(encode(topology))).toThrow("ไม่รองรับ");
  topology.modelTopology.config.layers[1]!.class_name = "GlobalAveragePooling2D";
  topology.weightsManifest[0]!.weights[0]!.shape = [4096, 4096, 4096];
  expect(() => readTeachableTopology(encode(topology))).toThrow();
});

test("rejects invalid ZIP signatures, missing parts, unexpected entries, and oversized archives", async () => {
  await expect(readTeachableArchive(new Blob(["not a zip"]))).rejects.toThrow();
  const large = new Blob([new Uint8Array(teachableArchiveLimit + 1)]);
  await expect(readTeachableArchive(large)).rejects.toThrow("25 MB");
  for (const name of ["model.json", "../payload.html"]) {
    const writer = new ZipWriter(new BlobWriter("application/zip"), { useWebWorkers: false });
    await writer.add(name, new BlobReader(new Blob(["{}"])));
    await expect(readTeachableArchive(await writer.close())).rejects.toThrow();
  }
});
