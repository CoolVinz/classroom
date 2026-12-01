import { expect, test } from "bun:test";
import { inspectGLTF } from "./gltf";
import { gltfBytes, syntheticGLB, syntheticGLTF, syntheticWebPModel } from "./test-fixtures/gltf";
import { validateUpload } from "./file-storage";

test("accepts self-contained glTF and GLB as one model upload", async () => {
  for (const binary of [false, true]) {
    const bytes = binary ? syntheticGLB() : gltfBytes(syntheticGLTF());
    expect(inspectGLTF(bytes, binary).json.nodes).toHaveLength(2);
    const result = await validateUpload(new File([bytes], "sample." + (binary ? "glb" : "gltf")), "model");
    expect(result.mediaType).toBe(binary ? "model/gltf-binary" : "model/gltf+json");
  }
});
test("rejects external resources, compression, malformed ranges and cyclic scenes", () => {
  for (const uri of ["https://example.com/model.bin", "texture.png", "../data.bin", "//example.com/data"]) {
    const model = syntheticGLTF(); model.buffers[0]!.uri = uri;
    expect(() => inspectGLTF(gltfBytes(model), false)).toThrow();
  }
  expect(() => inspectGLTF(gltfBytes({ ...syntheticGLTF(), extensionsRequired: ["KHR_draco_mesh_compression"] }), false)).toThrow();
  const invalid = syntheticGLTF(); invalid.bufferViews[0]!.byteLength = 1000;
  expect(() => inspectGLTF(gltfBytes(invalid), false)).toThrow();
  const cycle = { ...syntheticGLTF(), nodes: [{ children: [0] }] };
  expect(() => inspectGLTF(gltfBytes(cycle), false)).toThrow();
  expect(() => inspectGLTF(syntheticGLB().slice(0, 30), true)).toThrow();
  expect(() => inspectGLTF(gltfBytes({ asset: { version: "1.0" } }), false)).toThrow();
});

test("embedded image validation accepts PNG/JPEG and rejects oversized or corrupt images", async () => {
  const sharp = (await import("sharp")).default;
  for (const format of ["png", "jpeg"] as const) {
    const image = await sharp({ create: { width: 2, height: 2, channels: 3, background: "#44aa88" } }).toFormat(format).toBuffer();
    const model = { ...syntheticGLTF(), images: [{ uri: "data:image/" + format + ";base64," + image.toString("base64") }] };
    await expect(validateUpload(new File([gltfBytes(model)], "image.gltf"), "model")).resolves.toMatchObject({ mediaType: "model/gltf+json" });
  }
  const image = await sharp({ create: { width: 4096, height: 4096, channels: 3, background: "#44aa88" } }).png().toBuffer();
  await expect(validateUpload(new File([gltfBytes({ ...syntheticGLTF(), images: [{ uri: "data:image/png;base64," + image.toString("base64") }] })], "too-large.gltf"), "model")).rejects.toThrow();
  await expect(validateUpload(new File([gltfBytes({ ...syntheticGLTF(), images: [{ uri: "data:image/png;base64,iVBORw==" }] })], "broken.gltf"), "model")).rejects.toThrow();
});

test("accepts static WebP texture extensions with and without a fallback in both model formats", async () => {
  const sharp = (await import("sharp")).default;
  const image = sharp({ create: { width: 4, height: 4, channels: 4, background: { r: 20, g: 220, b: 60, alpha: 0.5 } } });
  const webp = await image.clone().webp({ lossless: true }).toBuffer();
  const png = await image.png().toBuffer();
  for (const binary of [false, true]) {
    for (const fallback of [undefined, png]) {
      const bytes = syntheticWebPModel(webp, binary, fallback);
      expect(inspectGLTF(bytes, binary).images[0]?.format).toBe("webp");
      expect(await validateUpload(new File([bytes], binary ? "textured.glb" : "textured.gltf"), "model")).toMatchObject({
        mediaType: binary ? "model/gltf-binary" : "model/gltf+json",
      });
    }
  }
});

test("rejects external, mistyped, misreferenced, damaged, animated and oversized WebP textures", async () => {
  const sharp = (await import("sharp")).default;
  const webp = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#24ac84" } }).webp().toBuffer();
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#a92461" } }).png().toBuffer();
  const withFallback = () => inspectGLTF(syntheticWebPModel(webp, false, png), false).json;
  const external = withFallback(); external.images[0].uri = "texture.webp";
  const wrongUri = withFallback(); wrongUri.images[0].uri = wrongUri.images[0].uri.replace("image/webp", "image/png");
  const wrongMime = withFallback(); wrongMime.images[0].mimeType = "image/jpeg";
  const wrongFormat = withFallback(); wrongFormat.textures[0].extensions.EXT_texture_webp.source = 1;
  const wrongIndex = withFallback(); wrongIndex.textures[0].extensions.EXT_texture_webp.source = 5;
  for (const json of [external, wrongUri, wrongMime, wrongFormat, wrongIndex]) expect(() => inspectGLTF(gltfBytes(json), false)).toThrow();

  const upload = (bytes: ArrayBuffer) => validateUpload(new File([bytes], "webp.gltf"), "model");
  await expect(upload(syntheticWebPModel(webp.subarray(0, 20), false))).rejects.toThrow();
  const frames = Buffer.from([255, 0, 0, 255, 0, 255, 0, 255]);
  const animated = await sharp(frames, { raw: { width: 1, height: 2, pageHeight: 1, channels: 4 } }).webp({ delay: [100, 100], loop: 0 }).toBuffer();
  expect((await sharp(animated).metadata()).pages).toBe(2);
  await expect(upload(syntheticWebPModel(animated, false))).rejects.toThrow("WebP แบบเคลื่อนไหว");
  const large = await sharp({ create: { width: 4096, height: 4096, channels: 3, background: "#24ac84" } }).webp().toBuffer();
  await expect(upload(syntheticWebPModel(large, false))).rejects.toThrow();
});
