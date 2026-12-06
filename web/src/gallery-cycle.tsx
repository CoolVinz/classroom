import { useEffect, useState, type FormEvent } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { vehicleRespawn } from "../../gallery-server/src/vehicles.mjs";

export type CycleSettings = { daySeconds: number; nightSeconds: number; cleanupPoints: number; zombiePoints: number; cleanupCap: number; zombieCap: number };
export type CycleAction = "day" | "night" | "pause" | "resume" | "stop";
export type CycleView = { phase: "day" | "night"; status: "off" | "running" | "paused"; roundId: string; revision: number; endsAt: number; remainingMs: number; points: number; cap: number };
type Point = { x: number; z: number };
type Target = Point & { kind: "cleanup" | "zombie"; rotation: number; carrier: string };

export function CycleHud({ cycle, student, spells, earned, holding, targetCount, waitingForStudent, drop }: {
  cycle: CycleView; student: boolean; spells: number; earned: number; holding: boolean;
  targetCount: number; waitingForStudent: boolean; drop: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (cycle.status !== "running") return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [cycle.status]);
  const seconds = Math.max(0, Math.ceil((cycle.status === "paused" ? cycle.remainingMs : cycle.endsAt - now) / 1000));
  const countdown = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return <aside className="gallery-cycle-hud" aria-label="กิจกรรมกลางวันและกลางคืน">
    <strong>{cycle.phase === "night" ? "กลางคืน · เอาตัวรอดจากซอมบี้" : "กลางวัน · เก็บขยะ"}</strong>
    <span>{cycle.status === "paused" ? "พักเวลา · " : ""}{countdown} · {cycle.phase === "night" ? `ซอมบี้ ${targetCount} ตัว` : `ขยะ ${targetCount} ชิ้น`}{student && ` · ${earned}/${cycle.cap} แต้ม · ${spells} คาถา`}</span>
    {cycle.status === "running" && (waitingForStudent
      ? <small>รอนักเรียนลงมาเดินในโลก</small>
      : targetCount === 0 && <small>กำลังหาจุดเกิดใกล้ผู้เล่น</small>)}
    {student && <small>{holding ? "นำขยะไปใส่ถังสีเขียว" : !spells ? "ซื้อคาถาที่ร้านค้าแต้ม" : cycle.phase === "night" ? "เล็งไปที่ซอมบี้ · วงสีฟ้าเป็นเขตปลอดภัยจากซอมบี้" : "เล็งไม้กายสิทธิ์ไปที่ขยะ"}</small>}
    {holding && <button type="button" className="button button-quiet" onClick={drop}>วางขยะ</button>}
  </aside>;
}

export function CycleSettingsPanel({ settings, cycle, message, command, save }: {
  settings: CycleSettings; cycle: CycleView; message: string;
  command: (action: CycleAction) => void; save: (settings: CycleSettings) => Promise<void>;
}) {
  const [draft, setDraft] = useState(settings);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault(); setSaving(true); setNotice("");
    try { await save(draft); setNotice("บันทึกแล้ว · ใช้ตั้งแต่รอบถัดไป"); }
    catch (reason) { setNotice(reason instanceof Error ? reason.message : "บันทึกไม่ได้"); }
    finally { setSaving(false); }
  }
  return <section className="gallery-management">
    <strong>กลางวันและกลางคืน</strong>
    <div className="gallery-management-actions">
      <button type="button" className="button button-quiet" disabled={saving} onClick={() => command("day")}>เริ่มรอบกลางวัน</button>
      <button type="button" className="button button-quiet" disabled={saving} onClick={() => command("night")}>เริ่มรอบกลางคืน</button>
      {cycle.status !== "off" && <>
        <button type="button" className="button button-quiet" onClick={() => command(cycle.status === "paused" ? "resume" : "pause")}>{cycle.status === "paused" ? "ทำต่อ" : "พักเวลา"}</button>
        <button type="button" className="button button-quiet" onClick={() => command("stop")}>หยุดกิจกรรม</button>
      </>}
    </div>
    {message && <p role="status">{message}</p>}
    <form onSubmit={(event) => void submit(event)} className="tool-stack">
      {([
        ["daySeconds", "กลางวัน (วินาที)", 60, 900],
        ["nightSeconds", "กลางคืน (วินาที)", 60, 900],
        ["cleanupPoints", "แต้มต่อขยะหนึ่งชิ้น", 1, 5],
        ["cleanupCap", "แต้มสูงสุดต่อคนในรอบกลางวัน", 1, 50],
        ["zombiePoints", "แต้มต่อซอมบี้หนึ่งตัว", 1, 5],
        ["zombieCap", "แต้มสูงสุดต่อคนในรอบกลางคืน", 1, 50],
      ] as const).map(([key, title, min, max]) => <label key={key}>{title}
        <input type="number" required min={min} max={max} step={1} disabled={saving} value={Number.isNaN(draft[key]) ? "" : draft[key]}
          onChange={(event) => setDraft({ ...draft, [key]: event.target.valueAsNumber })}/>
      </label>)}
      <button className="button button-primary" disabled={saving}>บันทึกเวลาและแต้ม</button>
      {notice && <p role="status">{notice}</p>}
    </form>
  </section>;
}

type Box = [width: number, height: number, depth: number, x: number, y: number, z: number, color: number];
function coloredBoxes(boxes: Box[]) {
  const parts = boxes.map(([width, height, depth, x, y, z, color]) => {
    const part = new THREE.BoxGeometry(width, height, depth).translate(x, y, z);
    const rgb = new THREE.Color(color);
    const colors = new Float32Array(part.attributes.position.count * 3);
    for (let index = 0; index < colors.length; index += 3) rgb.toArray(colors, index);
    part.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    return part;
  });
  const geometry = mergeGeometries(parts);
  parts.forEach((part) => part.dispose());
  return geometry;
}

export function createCycleVisuals(scene: THREE.Scene) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.83 });
  const litter = coloredBoxes([[0.32,0.54,0.29,0,0.5,0,0xd67b35], [0.21,0.12,0.22,0,0.8,0,0xfce6ab]]);
  const zombie = coloredBoxes([
    [0.65,0.59,0.44,0,1.79,0,0x82a968], [0.67,0.63,0.4,0,1.14,0,0x6c4a84],
    [0.26,0.68,0.26,-0.19,0.44,0,0x293d56], [0.26,0.68,0.26,0.19,0.44,0,0x293d56],
    [0.22,0.23,0.66,-0.45,1.31,0.24,0x82a968], [0.22,0.23,0.66,0.45,1.31,0.24,0x82a968],
    [0.11,0.09,0.035,-0.15,1.85,0.23,0xffedaa], [0.11,0.09,0.035,0.15,1.85,0.23,0xffedaa],
  ]);
  const binGeometry = coloredBoxes([
    [0.93,1.13,0.78,0,0.57,0,0x19746f], [1.07,0.18,0.9,0,1.19,0,0x9dedbe],
    [0.55,0.12,0.38,0,1.28,0,0x173f44], [0.38,0.32,0.03,0,0.75,0.4,0xf1f7df],
  ]);
  const visuals = new Map<string, { mesh: THREE.Mesh; target: Target }>();
  const targetMarker = new THREE.Mesh(new THREE.OctahedronGeometry(0.24), new THREE.MeshBasicMaterial({ color: 0xffdd72 }));
  targetMarker.visible = false;
  scene.add(targetMarker);
  const safeGeometry = new THREE.RingGeometry(5.83, 6, 36).rotateX(-Math.PI / 2);
  const safeMaterial = new THREE.MeshBasicMaterial({ color: 0x91d9fc, transparent: true, opacity: 0.8 });
  const safeRings = [vehicleRespawn, { x: 0, z: 0 }].map(({ x, z }) => {
    const ring = new THREE.Mesh(safeGeometry, safeMaterial);
    ring.position.set(x, 0.02, z); ring.visible = false; scene.add(ring);
    return ring;
  });
  let bins: THREE.InstancedMesh | undefined;
  let binKey = "";
  const marker = new THREE.Matrix4();
  function sync(cycle: CycleView, targets: ReadonlyMap<string, Target>, positions: ReadonlyMap<string, Point>, sessionId: string) {
    for (const ring of safeRings) ring.visible = cycle.phase === "night";
    const nextKey = cycle.status === "off" || cycle.phase === "night" ? "" : Array.from(positions, ([id, { x, z }]) => `${id}:${x}:${z}`).join("|");
    if (binKey !== nextKey) {
      binKey = nextKey;
      if (bins) { bins.removeFromParent(); bins.dispose(); bins = undefined; }
      if (nextKey) {
        bins = new THREE.InstancedMesh(binGeometry, material, positions.size);
        let index = 0;
        positions.forEach(({ x, z }) => { bins?.setMatrixAt(index++, marker.makeTranslation(x, 0, z)); });
        scene.add(bins);
      }
    }
    let holding = false;
    for (const [id, target] of targets) {
      if (!visuals.has(id)) {
        const mesh = new THREE.Mesh(target.kind === "zombie" ? zombie : litter, material);
        mesh.position.set(target.x, 0, target.z);
        visuals.set(id, { mesh, target: { ...target } });
        scene.add(mesh);
      }
      const visual = visuals.get(id)!;
      Object.assign(visual.target, { x: target.x, z: target.z, rotation: target.rotation, carrier: target.carrier, kind: target.kind });
      if (target.carrier === sessionId) holding = true;
    }
    for (const [id, visual] of visuals) if (!targets.has(id)) { visual.mesh.removeFromParent(); visuals.delete(id); }
    return holding;
  }
  function render(time: number, dt: number, avatars: Map<string, THREE.Group>, viewer: Point) {
    let closest: THREE.Mesh | undefined;
    let closestDistance = Infinity;
    for (const { mesh, target } of visuals.values()) {
      const rider = avatars.get(target.carrier);
      const x = rider?.position.x ?? target.x, z = rider?.position.z ?? target.z;
      const blend = 1 - Math.exp(-20 * dt);
      mesh.position.x += (x - mesh.position.x) * blend;
      mesh.position.z += (z - mesh.position.z) * blend;
      mesh.position.y = rider ? rider.position.y + 0.95 + 0.08 * Math.sin(time * 0.006) : 0;
      mesh.rotation.y = target.rotation;
      if (target.carrier) continue;
      const distance = (mesh.position.x - viewer.x) ** 2 + (mesh.position.z - viewer.z) ** 2;
      if (distance >= closestDistance) continue;
      closest = mesh;
      closestDistance = distance;
    }
    targetMarker.visible = Boolean(closest);
    if (!closest) return;
    targetMarker.position.copy(closest.position);
    targetMarker.position.y += (closest.geometry === zombie ? 2.65 : 1.25) + 0.07 * Math.sin(time * 0.005);
    targetMarker.rotation.y = time * 0.002;
  }
  return {
    sync, render,
    addAimTargets(bodies: THREE.Object3D[]) { for (const { mesh, target } of visuals.values()) if (!target.carrier) bodies.push(mesh); },
    dispose() {
      for (const { mesh } of visuals.values()) mesh.removeFromParent();
      bins?.removeFromParent(); bins?.dispose();
      safeRings.forEach((ring) => ring.removeFromParent()); safeGeometry.dispose(); safeMaterial.dispose();
      targetMarker.removeFromParent(); targetMarker.geometry.dispose(); targetMarker.material.dispose();
      litter.dispose(); zombie.dispose(); binGeometry.dispose(); material.dispose();
    },
  };
}
