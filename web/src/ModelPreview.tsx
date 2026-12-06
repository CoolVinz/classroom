import type * as React from "react";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { createModelView, holdBackgroundModels, loadModel, type ResidentModel } from "./model-view";

type FileItem = { id: string; originalName: string };

export default function ModelPreview({ file, contentPath, materialPath, resident, close }: {
  file: FileItem & { materialAvailable?: boolean }; contentPath?: string; materialPath?: string; resident?: ResidentModel; close: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const materialsRef = useRef<THREE.MeshStandardMaterial[]>([]);
  const [wireframe, setWireframe] = useState(false);
  const wireframeRef = useRef(wireframe);
  const invalidateRef = useRef<() => void>(() => {});
  const [loading, setLoading] = useState<"download" | "prepare" | null>("download");
  const [error, setError] = useState("");
  const [triangles, setTriangles] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const release = holdBackgroundModels();
    let renderer: THREE.WebGLRenderer | undefined;
    let view: ReturnType<typeof createModelView> | undefined;
    let controls: OrbitControls | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let frame = 0;
    const canvasElement = canvas.current;
    setLoading(resident ? "prepare" : "download"); setError(""); setTriangles(0);
    const url = contentPath ?? "/api/files/" + file.id + "/content";
    const resume = () => invalidateRef.current();

    async function load() {
      try {
        if (resident) {
          const response = await fetch(url, { method: "HEAD", credentials: "same-origin", signal: controller.signal });
          if (!response.ok) throw new Error(response.status >= 500 ? "พื้นที่จัดเก็บไฟล์ไม่พร้อมใช้งาน" : "โมเดลนี้ไม่พร้อมแสดงตัวอย่าง");
        }
        const model = resident ?? await loadModel(file, url, controller.signal,
          materialPath ?? (file.materialAvailable ? "/api/files/" + file.id + "/material" : undefined), () => setLoading("prepare"));
        if (controller.signal.aborted || !canvasElement) return;
        try { renderer = new THREE.WebGLRenderer({ canvas: canvasElement, antialias: true, alpha: true }); }
        catch { throw new Error("WebGL ไม่พร้อมใช้งานในเบราว์เซอร์นี้"); }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        view = createModelView(model);
        const { camera, scene, materials } = view;
        materials.forEach((material) => { material.wireframe = wireframeRef.current; });
        controls = new OrbitControls(camera, renderer.domElement);
        controls.target.set(0, 0, 0); controls.enableDamping = true; controls.saveState();
        controlsRef.current = controls; materialsRef.current = materials;
        const render = () => {
          if (!renderer || controller.signal.aborted || document.hidden) { frame = 0; return; }
          // OrbitControls emits change during damping. Leave the frame marked pending until update completes.
          const moving = controls?.update();
          renderer.render(scene, camera);
          frame = 0;
          if (moving) invalidate();
        };
        const invalidate = () => { if (!frame && !document.hidden) frame = requestAnimationFrame(render); };
        invalidateRef.current = invalidate;
        controls.addEventListener("change", invalidate);
        document.addEventListener("visibilitychange", resume);
        const resize = () => {
          if (!renderer || !canvasElement) return;
          const width = Math.max(canvasElement.clientWidth, 1);
          const height = Math.max(canvasElement.clientHeight, 1);
          renderer.setSize(width, height, false); camera.aspect = width / height;
          camera.updateProjectionMatrix();
          invalidate();
        };
        resizeObserver = new ResizeObserver(resize);
        resizeObserver.observe(canvasElement); resize();
        setLoading(null);
        setTriangles(model.triangles);
      } catch (reason) {
        if (!controller.signal.aborted) { setError(reason instanceof Error ? reason.message : "แสดงโมเดลไม่สำเร็จ"); setLoading(null); }
      }
    }
    void load();
    return () => {
      controller.abort(); cancelAnimationFrame(frame); resizeObserver?.disconnect(); controls?.dispose();
      document.removeEventListener("visibilitychange", resume);
      view?.dispose(); renderer?.dispose(); renderer?.forceContextLoss();
      controlsRef.current = null; materialsRef.current = []; invalidateRef.current = () => {}; release();
    };
  }, [file.id, file.originalName, contentPath, materialPath, file.materialAvailable, resident]);

  useEffect(() => {
    wireframeRef.current = wireframe;
    materialsRef.current.forEach((material) => { material.wireframe = wireframe; material.needsUpdate = true; });
    invalidateRef.current();
  }, [wireframe]);

  return <div className="modal-scrim model-scrim" onMouseDown={(event) => event.target === event.currentTarget && close()}><section className="model-dialog" role="dialog" aria-modal="true" aria-label={"ตัวอย่างโมเดล " + file.originalName}>
    <header><div><p className="eyebrow">ตัวอย่างโมเดล 3 มิติ</p><h2>{file.originalName}</h2></div><button className="icon-button" onClick={close} aria-label="ปิด">×</button></header>
    <div className="model-canvas-wrap"><canvas ref={canvas} aria-label="หมุนและซูมโมเดลด้วยเมาส์หรือสัมผัส" />{loading && <p className="inline-loading" role="status"><i className="spinner"/>{loading === "download" ? "กำลังดาวน์โหลดโมเดล…" : "กำลังเตรียมโมเดล…"}</p>}{error && <p className="model-error" role="alert">{error}</p>}</div>
    <footer><span className="muted">ลากเพื่อหมุน · เลื่อนเพื่อซูม{triangles ? " · " + triangles.toLocaleString() + " รูปสามเหลี่ยม" : ""}</span><div><Button type="button" tone="quiet" onClick={() => setWireframe((value) => !value)} aria-pressed={wireframe}>เส้นลวด</Button><Button type="button" tone="quiet" onClick={() => controlsRef.current?.reset()}>มุมมองเริ่มต้น</Button><Button type="button" onClick={close}>ปิด</Button></div></footer>
  </section></div>;
}

function Button(props: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "primary" | "quiet" }) {
  const { tone = "primary", className = "", ...rest } = props;
  return <button className={"button button-" + tone + " " + className} {...rest} />;
}
