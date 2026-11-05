"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PreviewGeometry } from "@/lib/print-model-geometry";
import { useLanguage } from "./language-provider";

export interface PrintModelPreviewProps {
  file: File | null;
  /** Multiplies model dimensions in millimetres; does not alter the input file. */
  scale: number;
  /** Optional build volume in millimetres (X width, Y depth, Z height). */
  printerDimensions?: { width: number; depth: number; height: number };
}

type Loaded = { file: File; geometry: PreviewGeometry };
type Failure = { file: File; message: string };

export default function PrintModelPreview({ file, scale, printerDimensions }: PrintModelPreviewProps) {
  const { t } = useLanguage();
  const host = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [renderError, setRenderError] = useState<Failure | null>(null);
  const width = printerDimensions?.width;
  const depth = printerDimensions?.depth;
  const height = printerDimensions?.height;
  const validScale = Number.isFinite(scale) && scale > 0;
  const validBed = printerDimensions === undefined || [width, depth, height].every(value => typeof value === "number" && Number.isFinite(value) && value > 0);
  const geometry = loaded?.file === file ? loaded.geometry : null;
  const bounds = geometry?.bounds;
  const size = useMemo(() => bounds?.size.map(value => value * scale), [bounds, scale]);
  const overBed = !!(size && printerDimensions && validBed && (size[0] > width! + 1e-5 || size[1] > depth! + 1e-5 || size[2] > height! + 1e-5));

  useEffect(() => {
    if (!file) return;
    const abort = new AbortController();
    void (async () => {
      try {
        const { loadPrintModelGeometry } = await import("@/lib/print-model-geometry");
        if (abort.signal.aborted) return;
        const result = await loadPrintModelGeometry(file, abort.signal);
        if (!abort.signal.aborted) { setFailure(null); setLoaded({ file, geometry: result }); }
      } catch (error) {
        if (!abort.signal.aborted) setFailure({ file, message: error instanceof Error ? error.message : "Unable to read model." });
      }
    })();
    return () => abort.abort();
  }, [file]);

  useEffect(() => {
    const element = host.current;
    if (!element || !geometry || !validScale || !validBed || !bounds || !size) return;
    let disposed = false;
    let cleanup = () => {};
    void (async () => {
      try {
        // Three is intentionally loaded only after a model has been selected in the browser.
        // @ts-expect-error three@0.160 in this project has no installed TypeScript declarations.
        const THREE = await import("three");
        if (disposed) return;
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x151c28);
        const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100000);
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "low-power" });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        element.appendChild(renderer.domElement);
        const resources: Array<{ dispose(): void }> = [];
        let frame = 0;
        const observer = new ResizeObserver(() => requestDraw());
        let onPointerDown: (event: PointerEvent) => void = () => {};
        let onPointerMove: (event: PointerEvent) => void = () => {};
        let onPointerUp: (event: PointerEvent) => void = () => {};
        let onWheel: (event: WheelEvent) => void = () => {};
        cleanup = () => {
          cancelAnimationFrame(frame);
          observer.disconnect();
          const canvas = renderer.domElement;
          canvas.removeEventListener("pointerdown", onPointerDown);
          canvas.removeEventListener("pointermove", onPointerMove);
          canvas.removeEventListener("pointerup", onPointerUp);
          canvas.removeEventListener("pointercancel", onPointerUp);
          canvas.removeEventListener("wheel", onWheel);
          for (const resource of resources) resource.dispose();
          renderer.dispose();
          renderer.forceContextLoss();
          canvas.remove();
        };
        // Move the whole assembly together, retaining component/build transforms and scale.
        // Three's Y-up ground is the source model's Z-up build plate.
        const assembly = new THREE.Group();
        assembly.rotation.x = -Math.PI / 2;
        assembly.scale.setScalar(scale);
        assembly.position.y = -bounds.min[2] * scale;
        scene.add(assembly);
        const material = new THREE.MeshStandardMaterial({ color: 0xc8b8a6, roughness: 0.9, metalness: 0, side: THREE.DoubleSide, flatShading: true });
        resources.push(material);
        for (const positions of geometry.positions) {
          const meshGeometry = new THREE.BufferGeometry();
          meshGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
          meshGeometry.computeVertexNormals();
          resources.push(meshGeometry);
          const mesh = new THREE.Mesh(meshGeometry, material);
          mesh.position.set(-(bounds.min[0] + bounds.max[0]) / 2, -(bounds.min[1] + bounds.max[1]) / 2, 0);
          assembly.add(mesh);
        }
        const bedWidth = width ?? Math.max(size[0] * 1.3, 10);
        const bedDepth = depth ?? Math.max(size[1] * 1.3, 10);
        const bedGeometry = new THREE.PlaneGeometry(bedWidth, bedDepth);
        bedGeometry.rotateX(-Math.PI / 2);
        const bedMaterial = new THREE.MeshStandardMaterial({ color: 0x344052, roughness: 1, side: THREE.DoubleSide });
        resources.push(bedGeometry, bedMaterial);
        const plate = new THREE.Mesh(bedGeometry, bedMaterial);
        plate.position.y = -Math.max(0.05, size[2] * 0.002);
        scene.add(plate);
        const grid = new THREE.GridHelper(bedWidth, 10, 0x8494aa, 0x566478);
        grid.scale.z = bedDepth / bedWidth;
        scene.add(grid);
        resources.push(grid.geometry, grid.material);
        if (height !== undefined) {
          const volume = new THREE.BoxGeometry(bedWidth, height, bedDepth);
          const box = new THREE.EdgesGeometry(volume);
          volume.dispose();
          const lineMaterial = new THREE.LineBasicMaterial({ color: 0x718199, transparent: true, opacity: 0.5 });
          resources.push(box, lineMaterial);
          const outline = new THREE.LineSegments(box, lineMaterial);
          outline.position.y = height / 2;
          scene.add(outline);
        }
        scene.add(new THREE.HemisphereLight(0xf4f5ff, 0x46536a, 2.3));
        const key = new THREE.DirectionalLight(0xffffff, 2);
        key.position.set(-1, 2, 3);
        scene.add(key);
        const targetY = size[2] / 2;
        const span = Math.max(size[0], size[1], size[2], 1);
        let azimuth = 0.65, elevation = 0.55, zoom = 1;
        const draw = () => {
          frame = 0;
          const rect = element.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          const aspect = rect.width / rect.height;
          const extent = span * 1.9 / zoom;
          camera.left = -extent * Math.max(1, aspect) / 2;
          camera.right = -camera.left;
          camera.top = extent / Math.min(1, aspect) / 2;
          camera.bottom = -camera.top;
          camera.updateProjectionMatrix();
          camera.position.set(Math.sin(azimuth) * span * 2, targetY + Math.sin(elevation) * span * 2, Math.cos(azimuth) * span * 2);
          camera.lookAt(0, targetY, 0);
          renderer.setSize(Math.max(1, Math.round(rect.width)), Math.max(1, Math.round(rect.height)), false);
          renderer.render(scene, camera);
        };
        const requestDraw = () => { if (!frame) frame = requestAnimationFrame(draw); };
        observer.observe(element);
        const canvas = renderer.domElement;
        canvas.style.cssText = "width:100%;height:100%;display:block;touch-action:none;cursor:grab";
        let drag: { id: number; x: number; y: number } | null = null;
        onPointerDown = event => { drag = { id: event.pointerId, x: event.clientX, y: event.clientY }; canvas.setPointerCapture(event.pointerId); canvas.style.cursor = "grabbing"; };
        onPointerMove = event => {
          if (!drag || drag.id !== event.pointerId) return;
          azimuth -= (event.clientX - drag.x) * 0.008;
          elevation = Math.max(-1.4, Math.min(1.4, elevation + (event.clientY - drag.y) * 0.008));
          drag.x = event.clientX; drag.y = event.clientY; requestDraw();
        };
        onPointerUp = event => { if (drag?.id === event.pointerId) { drag = null; canvas.style.cursor = "grab"; } };
        onWheel = event => { event.preventDefault(); zoom = Math.max(0.2, Math.min(8, zoom * Math.exp(-event.deltaY * 0.001))); requestDraw(); };
        canvas.addEventListener("pointerdown", onPointerDown);
        canvas.addEventListener("pointermove", onPointerMove);
        canvas.addEventListener("pointerup", onPointerUp);
        canvas.addEventListener("pointercancel", onPointerUp);
        canvas.addEventListener("wheel", onWheel, { passive: false });
        requestDraw();
        setRenderError(null);
      } catch (error) {
        cleanup();
        if (!disposed && file) setRenderError({ file, message: error instanceof Error ? error.message : "3D preview unavailable." });
      }
    })();
    return () => { disposed = true; cleanup(); };
  }, [file, geometry, bounds, size, validScale, validBed, scale, width, depth, height]);

  const message = failure?.file === file ? failure.message : renderError?.file === file ? renderError.message : (!geometry ? t("กำลังอ่านโมเดลในเครื่อง…") : t("ลากเพื่อหมุน · เลื่อนเพื่อซูม"));
  return <section aria-label={t("ตัวอย่างโมเดล 3D")} style={{ display: "grid", gap: 8 }}>
    <div ref={host} role="img" aria-label={geometry && size ? `3D model ${size.map(v => v.toFixed(1)).join(" × ")} mm` : t("ตัวอย่างโมเดล 3D")} style={{ width: "100%", height: 320, position: "relative", background: "#151c28", borderRadius: 8, overflow: "hidden" }} />
    <div role={failure?.file === file || renderError?.file === file ? "alert" : "status"}>{message}</div>
    {size && <div>{t("กว้าง")}: {size[0].toFixed(2)} mm · {t("ลึก")}: {size[1].toFixed(2)} mm · {t("สูง")}: {size[2].toFixed(2)} mm{overBed && <strong> · {t("ขนาดเกินพื้นที่พิมพ์")}</strong>}</div>}
  </section>;
}
