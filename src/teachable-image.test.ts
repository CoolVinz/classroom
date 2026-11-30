import { expect, test } from "bun:test";
import { BlobReader, BlobWriter, ZipWriter } from "@zip.js/zip.js";
import { readTeachableArchive, readTeachableMetadata, readTeachableTopology, validateTeachableParts } from "./teachable-archive";
import { teachableArchiveLimit, teachableModelId } from "./teachable-image";
import { syntheticTeachableArchive, syntheticTeachableParts } from "./test-fixtures/teachable-image";

const encode = (data: unknown) => new TextEncoder().encode(JSON.stringify(data));

test("accepts a real-format archive with Thai labels and local weight references", async () => {
  const result = await readTeachableArchive(await syntheticTeachableArchive());
  expect(result.labels).toEqual(["สีแดง", "สีน้ำเงิน"]);
  expect(result.imageSize).toBe(16);
  expect(result.weightName).toBe("model.weights.bin");
  expect(result.weights).toEqual(syntheticTeachableParts().weights);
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
