import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(root, "public/print-estimate");
const revision = "e19a295decc0c9686f98d4234dec565603f94f7a";
const upstream = `https://github.com/kimgh06/Three_Slicer/tree/${revision}`;
const packages = {};
for (const name of ["three-slicer", "three-slicer-viewer"]) {
  const filename = require.resolve(`${name}/package.json`);
  const metadata = JSON.parse(await readFile(filename, "utf8"));
  if (metadata.version !== "0.4.1") throw new Error(`Expected ${name}@0.4.1, got ${metadata.version}`);
  packages[name] = path.dirname(filename);
}
// Only this generated subtree is replaced; no environment files or arbitrary project files are published.
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
async function copy(from, relative) {
  const destination = path.join(output, relative);
  await mkdir(path.dirname(destination), { recursive: true });
  await cp(from, destination, { recursive: true });
}
const engine = packages["three-slicer"];
await copy(path.join(engine, "engine/src"), "engine/src");
for (const name of ["slicer_core.mt.js", "slicer_core.mt.wasm"]) await rm(path.join(output, "engine/src", name));
const workerPath = path.join(output, "engine/src/slicer.worker.js");
let worker = await readFile(workerPath, "utf8");
const isolation = "const isolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated";
if (!worker.includes(isolation)) throw new Error("Upstream isolation declaration changed");
worker = worker.replace(isolation, "const isolated = false");
const mtBranch = /  if \(isolated\) \{[\s\S]*?(?=  const M = await \(await import\('\.\/slicer_core\.js'\)\))/;
if (!mtBranch.test(worker)) throw new Error("Upstream multi-thread branch changed");
worker = worker.replace(mtBranch, "  // Single-thread deployment: multi-thread assets deliberately omitted.\n");
if (!worker.includes("from 'three-slicer-viewer/paint'")) throw new Error("Upstream paint import changed");
worker = worker.replace("from 'three-slicer-viewer/paint'", "from '/print-estimate/viewer/src/core/paint_tools.js'");
await writeFile(workerPath, worker);
const viewer = packages["three-slicer-viewer"];
const viewerMetadata = JSON.parse(await readFile(path.join(viewer, "package.json"), "utf8"));
const paint = viewerMetadata.exports["./paint"].default;
if (paint !== "./src/core/paint_tools.js") throw new Error("Review changed upstream paint export");
const paintSource = await readFile(path.join(viewer, paint), "utf8");
if (/\b(?:import|export)\s[^\n]*\bfrom\s|\bimport\s*\(/.test(paintSource)) throw new Error("Review new paint dependencies before publishing");
await copy(path.join(viewer, paint), "viewer/src/core/paint_tools.js");
// Serve the 3MF parser as native modules; Turbopack's module-worker wrapper uses
// importScripts, which browsers reject inside module workers.
for (const name of await readdir(path.join(viewer, "dist"))) {
  if (/^(parse_3mf|viewer_defaults).*\.js$/.test(name)) {
    const code = (await readFile(path.join(viewer, "dist", name), "utf8"))
      .replaceAll('"three/examples/jsm/libs/fflate.module.js"', '"/print-estimate/viewer/fflate.module.js"');
    await mkdir(path.join(output, "viewer/dist"), { recursive: true });
    await writeFile(path.join(output, "viewer/dist", name), code);
  }
}
await copy(require.resolve("three/examples/jsm/libs/fflate.module.js"), "viewer/fflate.module.js");
// Preserve source-relative data imports, including lazy profile modules.
await copy(path.join(engine, "data"), "data");
const dataPath = path.join(output, "engine/src/data.js");
await writeFile(dataPath, (await readFile(dataPath, "utf8")).replaceAll("three-slicer/data/", "../../data/"));
for (const name of ["LICENSE.txt", "THIRD-PARTY-NOTICES.md", "package.json"]) await copy(path.join(engine, name), `licenses/three-slicer/${name}`);
for (const name of ["LICENSE", "package.json"]) await copy(path.join(viewer, name), `licenses/three-slicer-viewer/${name}`);
await copy(path.join(root, "src/assets/print-estimate-profile.json"), "profile.json");
const sources = [
  "scripts/prepare-print-estimate.mjs", "scripts/fetch-print-estimate-profile.mjs",
  "src/assets/print-estimate-profile.json",
  ...(await readdir(path.join(root, "src/lib"))).filter(name => /^print-estimate.*\.ts$/.test(name)).map(name => `src/lib/${name}`),
  "src/components/print-estimate-test.tsx", "src/components/print-estimate-test.css", "src/app/test-print-estimate/page.tsx",
];
const missing = [];
for (const relative of sources) {
  try { await copy(path.join(root, relative), `source/${relative}.txt`); }
  catch (error) { if (error.code !== "ENOENT") throw error; missing.push(relative); }
}
const notice = `Print estimate — source and license notice\n\nthree-slicer 0.4.1: AGPL-3.0-or-later\nthree-slicer-viewer 0.4.1: MIT\nExact upstream source revision (npm gitHead for both 0.4.1 packages): ${revision}\n${upstream}\nComplete upstream source archive: https://github.com/kimgh06/Three_Slicer/archive/${revision}.tar.gz\n\nLocal changes: worker forced to single-thread; unused multi-thread branch/assets removed; paint import made same-origin; data package imports made relative.\nServed engine source: /print-estimate/engine/src/\nServed paint source: /print-estimate/viewer/src/core/paint_tools.js\nApplication integration and preparation sources: /print-estimate/source/ (see manifest.json for downloads).\nLicense and third-party notices: /print-estimate/licenses/three-slicer/\nViewer license: /print-estimate/licenses/three-slicer-viewer/LICENSE\nPinned OrcaSlicer profile provenance: /print-estimate/profile.json (OrcaSlicer is AGPL-3.0).\nPublish the corresponding application source and build instructions with any deployment; this allowlisted snapshot is not a claim of complete application-source compliance.\n`;
await writeFile(path.join(output, "NOTICE.txt"), notice);
const files = [];
async function inventory(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) await inventory(filename);
    else { const bytes = await readFile(filename); files.push({ url: "/print-estimate/" + path.relative(output, filename).split(path.sep).join("/"), bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }); }
  }
}
await inventory(output);
await writeFile(path.join(output, "manifest.json"), JSON.stringify({ version: "0.4.1", revision, upstream, worker: "/print-estimate/engine/src/slicer.worker.js", missingSources: missing, files }, null, 2) + "\n");
console.log(`Prepared ${files.length} offline assets. Worker: /print-estimate/engine/src/slicer.worker.js`);
if (missing.length) console.warn(`Not present yet; rerun after integration: ${missing.join(", ")}`);
