import * as THREE from "three";
import { directionFromCamera } from "./gallery-motion";
import { playerHitFraction, segmentHitFraction } from "../../gallery-server/src/combat.mjs";

export type WandTarget = { kind: "avatar" | "zombie" | "cleanup"; x: number; y: number; z: number };
const range = 30;

export function canvasAimPoint(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }) {
  return {
    x: THREE.MathUtils.clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1) * 2 - 1,
    y: 1 - THREE.MathUtils.clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1) * 2,
  };
}

export function frameWandCamera(
  camera: THREE.PerspectiveCamera, anchor: { x: number; y: number; z: number },
  yaw: number, pitch: number, blend: number, shoulder: number,
) {
  const backX = Math.sin(yaw), backZ = Math.cos(yaw);
  const orbitDistance = 8 + pitch * 10;
  const distance = THREE.MathUtils.lerp(orbitDistance, 5.2, blend);
  const side = 0.94 * shoulder * blend;
  camera.position.set(anchor.x + backX * distance + backZ * side,
    anchor.y + THREE.MathUtils.lerp(2 + pitch * 10, 2.2, blend),
    anchor.z + backZ * distance - backX * side);
  const ahead = 19 * blend;
  const aimSlope = Math.tan((pitch - 0.34) * 1.55 + 0.10);
  camera.lookAt(anchor.x - backX * ahead,
    anchor.y + THREE.MathUtils.lerp(1.2, 2.2 - aimSlope * 24.2, blend), anchor.z - backZ * ahead);
  const fov = THREE.MathUtils.lerp(58, 46, blend);
  if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
}

export function wandAim(ray: THREE.Ray, origin: THREE.Vector3, targets: readonly WandTarget[]) {
  const toMuzzle = origin.clone().sub(ray.origin);
  const projection = ray.direction.dot(toMuzzle);
  const remaining = range * range - (toMuzzle.lengthSq() - projection * projection);
  if (remaining <= 0) return null;
  const far = projection + Math.sqrt(remaining);
  if (far <= Math.max(0, projection)) return null;
  const end = ray.at(far, new THREE.Vector3());
  let hitDistance = far;
  let target = false;
  for (const body of targets) {
    const fraction = body.kind === "cleanup"
      ? segmentHitFraction(ray.origin, end, { x: body.x, y: body.y + 0.52, z: body.z }, 0.62)
      : playerHitFraction(ray.origin, end, body, body.y);
    if (fraction === null) continue;
    const distance = far * fraction;
    if (distance <= projection + 0.05 || distance > hitDistance) continue;
    const candidate = directionFromCamera(ray.direction, origin, ray.origin, distance);
    if (Math.abs(candidate.dy) > 0.75) continue;
    hitDistance = distance;
    target = true;
  }
  const direction = directionFromCamera(ray.direction, origin, ray.origin, hitDistance);
  return Math.hypot(direction.dx, direction.dy, direction.dz) >= 0.99 && Math.abs(direction.dy) <= 0.75
    ? { direction, target } : null;
}
