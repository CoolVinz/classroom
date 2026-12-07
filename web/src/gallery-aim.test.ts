import { expect, test } from "bun:test";
import * as THREE from "three";
import { playerHitFraction, segmentHitFraction } from "../../gallery-server/src/combat.mjs";
import { canvasAimPoint, frameWandCamera, wandAim, type WandTarget } from "./gallery-aim";

const center = new THREE.Vector2();
const muzzle = new THREE.Vector3(0, 1.45, 0.45);
function cameraRay(camera: THREE.PerspectiveCamera) {
  camera.updateMatrixWorld();
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(center, camera);
  return raycaster.ray;
}

function boltEnd(aim: NonNullable<ReturnType<typeof wandAim>>) {
  const { dx, dy, dz } = aim.direction;
  return muzzle.clone().addScaledVector(new THREE.Vector3(dx, dy, dz), 30);
}

test("exhibit picking uses the canvas bounds at different sizes", () => {
  expect(canvasAimPoint(210, 120, { left: 10, top: 20, width: 800, height: 400 })).toEqual({ x: -0.5, y: 0.5 });
  expect(canvasAimPoint(600, 350, { left: 200, top: 150, width: 1600, height: 800 })).toEqual({ x: -0.5, y: 0.5 });
  expect(canvasAimPoint(-10, 1000, { left: 0, top: 0, width: 800, height: 400 })).toEqual({ x: -1, y: -1 });
});

test("both shoulders share a center sightline and holstering restores the exploration camera", () => {
  const camera = new THREE.PerspectiveCamera(58, 1);
  const anchor = { x: 4, y: 0, z: -15 };
  frameWandCamera(camera, anchor, 0, 0.34, 1, 1);
  expect(camera.fov).toBe(46);
  expect(camera.position.x).toBeCloseTo(4.94);
  const sightPoint = cameraRay(camera).at(Math.hypot(24.2, 0.94, Math.tan(0.10) * 24.2), new THREE.Vector3());
  frameWandCamera(camera, anchor, 0, 0.34, 1, -1);
  expect(camera.position.x).toBeCloseTo(3.06);
  expect(cameraRay(camera).distanceToPoint(sightPoint)).toBeLessThan(1e-7);
  frameWandCamera(camera, anchor, 0, 0.34, 0, -1);
  expect(camera.fov).toBe(58);
  expect(camera.position.x).toBe(4);
  expect(camera.position.y).toBeCloseTo(5.4);
  expect(camera.position.z).toBeCloseTo(-3.6);
});

test("the centered reticle reaches nearby and distant gameplay volumes from either shoulder", () => {
  for (const aspect of [0.6, 2]) for (const yaw of [0, 0.8, -1.2]) for (const shoulder of [-1, 1]) {
    const camera = new THREE.PerspectiveCamera(58, aspect, 0.1, 800);
    frameWandCamera(camera, { x: 0, y: 0, z: 0 }, yaw, 0.25, 1, shoulder);
    const ray = cameraRay(camera);
    for (const distance of [7, 20, 34]) {
      const point = ray.at(distance, new THREE.Vector3());
      const body: WandTarget = { kind: "avatar", x: point.x, y: point.y - 1.05, z: point.z };
      const aim = wandAim(ray, muzzle, [body])!;
      expect(aim.target).toBe(true);
      expect(playerHitFraction(muzzle, boltEnd(aim), body, body.y)).not.toBeNull();
    }
  }
});

test("wand convergence picks the nearest eligible volume and never pulls toward an off-axis target", () => {
  const ray = new THREE.Ray(new THREE.Vector3(0.85, 0.52, 5), new THREE.Vector3(0, 0, -1));
  const litter: WandTarget = { kind: "cleanup", x: 0.85, y: 0, z: -3 };
  const zombie: WandTarget = { kind: "zombie", x: 0.85, y: 0, z: -10 };
  const picked = wandAim(ray, muzzle, [zombie, litter])!;
  expect(picked).toEqual(wandAim(ray, muzzle, [litter])!);
  expect(segmentHitFraction(muzzle, boltEnd(picked), { ...litter, y: 0.52 }, 0.62)).not.toBeNull();
  expect(wandAim(ray, muzzle, [zombie])?.target).toBe(true);
  expect(wandAim(ray, muzzle, [{ ...litter, x: 1.7 }, { ...zombie, z: -33 }, { ...litter, z: 3 }])).toEqual(wandAim(ray, muzzle, []));
  expect(wandAim(ray, muzzle, [])?.target).toBe(false);
});

test("steep rays are blocked and ordinary misses keep normalized direction", () => {
  const steep = new THREE.Ray(new THREE.Vector3(0.6, 4, 5), new THREE.Vector3(0, -1, -0.2).normalize());
  expect(wandAim(steep, muzzle, [])).toBeNull();
  const miss = wandAim(new THREE.Ray(new THREE.Vector3(0.6, 1.5, 5), new THREE.Vector3(0, 0, -1)), muzzle, [])!;
  expect(Math.hypot(miss.direction.dx, miss.direction.dy, miss.direction.dz)).toBeCloseTo(1);
});
