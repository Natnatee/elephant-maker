import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = "https://github.com/SoftFever/OrcaSlicer";
const revision = "e2acd9ec06f77cf883cf3c51db9ac462a6fb0f2f";
const base = `https://raw.githubusercontent.com/SoftFever/OrcaSlicer/${revision}/resources/profiles/`;
const profile = {
  printer: "Elegoo Centauri Carbon 2 0.4 nozzle",
  process: "0.20mm Standard @Elegoo CC2 0.4 nozzle",
  filament: "Generic PETG @Elegoo",
};
async function get(relative) {
  const response = await fetch(base + relative.split("/").map(encodeURIComponent).join("/"), { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${response.status}: ${relative}`);
  return response.json();
}
const index = await get("Elegoo.json");
const entries = new Map([...(index.machine_list ?? []), ...(index.process_list ?? []), ...(index.filament_list ?? [])].map(item => [item.name, item.sub_path]));
const cache = new Map();
async function resolve(name, ancestors = []) {
  if (ancestors.includes(name)) throw new Error(`Inheritance cycle: ${[...ancestors, name].join(" -> ")}`);
  if (cache.has(name)) return cache.get(name);
  const subpath = entries.get(name);
  if (!subpath || subpath.split("/").includes("..")) throw new Error(`Missing or unsafe indexed profile: ${name}`);
  const raw = await get(`Elegoo/${subpath}`);
  const parent = raw.inherits ? await resolve(raw.inherits, [...ancestors, name]) : {};
  const flattened = { ...parent, ...raw };
  delete flattened.inherits;
  cache.set(name, flattened);
  return flattened;
}
const [machine, process, filament] = await Promise.all([resolve(profile.printer), resolve(profile.process), resolve(profile.filament)]);
const destination = path.join(root, "src/assets/print-estimate-profile.json");
await mkdir(path.dirname(destination), { recursive: true });
await writeFile(destination, JSON.stringify({ source, revision, profile, machine, process, filament }, null, 2) + "\n");
console.log(`Saved pinned CC2 profiles (${cache.size} inherited profiles): ${destination}`);
