export const MAX_MODEL_BYTES = 60 * 1024 * 1024;
export const MAX_MODEL_TRIANGLES = 1_500_000;

export interface ModelObject { name: string; modelPos: Float32Array }
export interface ModelBounds {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
}

export function validateModelFile(file: { name: string; size: number }): void {
  if (!/\.(stl|3mf)$/i.test(file.name)) throw new Error("Only STL and 3MF files are supported.");
  if (!Number.isFinite(file.size) || file.size <= 0 || file.size > MAX_MODEL_BYTES) {
    throw new Error("Model must be non-empty and at most 60 MiB.");
  }
}

export function modelBounds(objects: readonly ModelObject[]): ModelBounds {
  const min: ModelBounds["min"] = [Infinity, Infinity, Infinity];
  const max: ModelBounds["max"] = [-Infinity, -Infinity, -Infinity];
  let triangles = 0;
  for (const { modelPos } of objects) {
    if (!modelPos.length || modelPos.length % 9) throw new Error("Invalid triangle positions.");
    triangles += modelPos.length / 9;
    if (triangles > MAX_MODEL_TRIANGLES) throw new Error("Model exceeds the 1,500,000 triangle limit.");
    for (let i = 0; i < modelPos.length; i++) {
      const value = modelPos[i];
      if (!Number.isFinite(value)) throw new Error("Model contains non-finite coordinates.");
      const axis = i % 3;
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
    }
  }
  if (!triangles) throw new Error("Model contains no triangles.");
  const size = max.map((value, axis) => value - min[axis]) as ModelBounds["size"];
  if (size.some(value => value <= 0)) throw new Error("Model must have non-zero width, depth and height.");
  return { min, max, size };
}

/** All objects move together; relative transforms and millimetre dimensions are preserved. */
export function modelsToBinaryStl(objects: readonly ModelObject[], bed: { width: number; depth: number; height: number }, scale = 1): ArrayBuffer {
  if (!Number.isFinite(scale) || scale < 0.1 || scale > 5) throw new Error("Model scale must be between 0.1× and 5×.");
  const bounds = modelBounds(objects);
  const limits = [bed.width, bed.depth, bed.height];
  if (limits.some(value => !Number.isFinite(value) || value <= 0)) throw new Error("Printer has invalid bed dimensions.");
  if (bounds.size.some((value, axis) => value * scale > limits[axis] + 1e-5)) throw new Error("Model exceeds the printer build volume at the selected scale.");
  const offset = [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2, bounds.min[2]];
  const count = objects.reduce((sum, object) => sum + object.modelPos.length / 9, 0);
  const buffer = new ArrayBuffer(84 + count * 50);
  const view = new DataView(buffer);
  view.setUint32(80, count, true);
  let cursor = 84;
  for (const { modelPos } of objects) {
    for (let i = 0; i < modelPos.length; i += 9) {
      const ux = modelPos[i + 3] - modelPos[i], uy = modelPos[i + 4] - modelPos[i + 1], uz = modelPos[i + 5] - modelPos[i + 2];
      const vx = modelPos[i + 6] - modelPos[i], vy = modelPos[i + 7] - modelPos[i + 1], vz = modelPos[i + 8] - modelPos[i + 2];
      const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      const length = Math.hypot(...normal);
      for (let axis = 0; axis < 3; axis++) view.setFloat32(cursor + axis * 4, length ? normal[axis] / length : 0, true);
      for (let j = 0; j < 9; j++) view.setFloat32(cursor + 12 + j * 4, (modelPos[i + j] - offset[j % 3]) * scale, true);
      cursor += 50;
    }
  }
  return buffer;
}

/** Positive means slower than baseline; null means no meaningful comparison. */
export function compareEstimate(estimatedSeconds: number, baselineSeconds: number): number | null {
  if (!Number.isFinite(estimatedSeconds) || estimatedSeconds < 0 || !Number.isFinite(baselineSeconds) || baselineSeconds <= 0) return null;
  return (estimatedSeconds - baselineSeconds) / baselineSeconds * 100;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600), minutes = Math.floor(total % 3600 / 60), remainder = total % 60;
  return hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m ${remainder}s` : `${remainder}s`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${Math.round(bytes)} B`;
}
