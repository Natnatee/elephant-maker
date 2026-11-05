import { modelBounds, validateModelFile, type ModelBounds } from "./print-estimate";

export interface PreviewGeometry {
  /** World-space, millimetre, Z-up triangles; 3MF build/component transforms are already baked in. */
  positions: Float32Array[];
  bounds: ModelBounds;
}

/** Reads only the selected local file. The loader never receives a URL or uploads data. */
export async function loadPrintModelGeometry(file: File, signal?: AbortSignal): Promise<PreviewGeometry> {
  const check = () => {
    if (signal?.aborted) throw new DOMException("Model preview cancelled.", "AbortError");
  };
  check();
  validateModelFile(file);
  let buffer = await file.arrayBuffer();
  check();
  if (/\.3mf$/i.test(file.name)) {
    // Use the exact same geometry-only/plate/modifier rules as the estimator.
    const { normalize3mf } = await import("./print-estimate-engine");
    check();
    buffer = (await normalize3mf(buffer)).buffer;
    check();
    const { adoptParseWorker } = await import("three-slicer-viewer/loaders");
    check();
    // The loader owns this shared worker; it may already have one from the estimator.
    adoptParseWorker(new Worker("/print-estimate/viewer/dist/parse_3mf.worker.js", { type: "module" }));
  }
  const { loadModel } = await import("three-slicer-viewer/loaders");
  check();
  const objects = await loadModel(file.name, buffer);
  check();
  // modelPos is already transformed to world space for 3MF. Do not apply `baked`
  // (its localPos is recentered for editing and would lose assembly placement).
  const bounds = modelBounds(objects);
  check();
  return { positions: objects.map(object => object.modelPos), bounds };
}
