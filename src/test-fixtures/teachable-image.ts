import { zipTeachableParts } from "../teachable-archive";

export function syntheticTeachableParts() {
  const topology = {
    format: "layers-model",
    modelTopology: { class_name: "Sequential", config: { name: "test_model", layers: [
      { class_name: "InputLayer", config: { batch_input_shape: [null, 16, 16, 3], dtype: "float32", name: "image" } },
      { class_name: "GlobalAveragePooling2D", config: { data_format: "channels_last", name: "pool" } },
      { class_name: "Dense", config: { units: 2, activation: "softmax", name: "labels" } },
    ] } },
    weightsManifest: [{ paths: ["./model.weights.bin"], weights: [
      { name: "labels/kernel", shape: [3, 2], dtype: "float32" },
      { name: "labels/bias", shape: [2], dtype: "float32" },
    ] }],
  };
  const metadata = { packageName: "@teachablemachine/image", labels: ["สีแดง", "สีน้ำเงิน"], imageSize: 16 };
  const weights = new Uint8Array(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0]).buffer);
  return { topology, metadata, weights };
}

export async function syntheticTeachableArchive() {
  const { topology, metadata, weights } = syntheticTeachableParts();
  const encode = (data: unknown) => new TextEncoder().encode(JSON.stringify(data));
  return zipTeachableParts(encode(topology), encode(metadata), weights, "model.weights.bin");
}
