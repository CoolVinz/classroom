import type * as THREE from "three";

// Populate the loader's resource tables with typed data before Three serializes the scene tree.
export function packModelScene(scene: THREE.Object3D, geometries: Set<THREE.BufferGeometry>, textures: Set<THREE.Texture>) {
  const meta = {
    geometries: {}, materials: {}, textures: {}, images: {}, shapes: {}, skeletons: {}, animations: {}, nodes: {},
  } satisfies THREE.JSONMeta;
  const buffers = new Set<ArrayBuffer>();
  const keep = <T extends ArrayBufferView>(array: T): T => {
    if (array.buffer instanceof ArrayBuffer) buffers.add(array.buffer);
    return array;
  };
  const packedGeometries: Record<string, unknown> = meta.geometries;
  for (const geometry of geometries) {
    const interleavedBuffers: Record<string, unknown> = {};
    const arrayBuffers: Record<string, Uint32Array> = {};
    function attributeData(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) {
      if ("isInterleavedBufferAttribute" in attribute) {
        const { data, itemSize, offset, normalized } = attribute;
        if (data.array.byteLength % 4) {
          const array = data.array.slice(0, data.count * itemSize);
          for (let row = 0; row < data.count; row++) {
            const start = row * data.stride + offset;
            array.set(data.array.subarray(start, start + itemSize), row * itemSize);
          }
          return { itemSize, type: array.constructor.name, array: keep(array), normalized, name: attribute.name };
        }
        if (!arrayBuffers[data.uuid]) {
          const { array } = data;
          let bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
          if (bytes.byteOffset !== 0 || bytes.byteLength !== bytes.buffer.byteLength) bytes = bytes.slice();
          arrayBuffers[data.uuid] = keep(new Uint32Array(bytes.buffer));
          interleavedBuffers[data.uuid] = { uuid: data.uuid, buffer: data.uuid, type: array.constructor.name, stride: data.stride, usage: data.usage };
        }
        return { isInterleavedBufferAttribute: true, data: data.uuid, itemSize, offset, normalized, name: attribute.name };
      }
      return {
        itemSize: attribute.itemSize, type: attribute.array.constructor.name, array: keep(attribute.array),
        normalized: attribute.normalized, name: attribute.name, usage: attribute.usage, gpuType: attribute.gpuType,
      };
    }
    const index = geometry.getIndex();
    packedGeometries[geometry.uuid] = {
      uuid: geometry.uuid, type: "BufferGeometry", name: geometry.name, userData: geometry.userData,
      data: {
        attributes: Object.fromEntries(Object.entries(geometry.attributes).map(([name, attribute]) => [name, attributeData(attribute)])),
        index: index ? attributeData(index) : undefined,
        interleavedBuffers, arrayBuffers, groups: geometry.groups,
        boundingSphere: geometry.boundingSphere?.toJSON(),
        morphAttributes: Object.fromEntries(Object.entries(geometry.morphAttributes).map(([name, attributes]) => [name, attributes?.map(attributeData)])),
        morphTargetsRelative: geometry.morphTargetsRelative,
      },
    };
  }
  const images: Record<string, unknown> = meta.images;
  for (const texture of textures) {
    const image = texture.image as { data: Uint8Array; width: number; height: number };
    images[texture.source.uuid] = {
      uuid: texture.source.uuid, url: { data: keep(image.data), type: image.data.constructor.name, width: image.width, height: image.height },
    };
  }
  const serialized = scene.toJSON(meta);
  return {
    scene: { ...serialized, ...Object.fromEntries(Object.entries(meta).map(([key, table]) => [key, Object.values(table)])) },
    transfer: [...buffers],
  };
}
