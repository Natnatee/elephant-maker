import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as realSettings from "three-slicer-viewer/settings";
import { loadModel } from "three-slicer-viewer/loaders";
import { zipSync, strToU8 } from "fflate";
import * as fflate from "fflate";

function compile(name, dependencies = {}, globals = {}) {
  const source = readFileSync(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const testModule = { exports: {} };
  new Function("require", "module", "exports", ...Object.keys(globals), outputText)(id => {
    if (!(id in dependencies)) throw new Error(`Unexpected import: ${id}`);
    return dependencies[id];
  }, testModule, testModule.exports, ...Object.values(globals));
  return testModule.exports;
}
const pinnedProfile = JSON.parse(readFileSync(new URL("../src/assets/print-estimate-profile.json", import.meta.url), "utf8"));
const helpers = compile("print-estimate");
const { compareEstimate, formatDuration, formatFileSize, modelBounds, modelsToBinaryStl, validateModelFile, MAX_MODEL_TRIANGLES } = helpers;
const bed = { width: 256, depth: 256, height: 256 };
const object = (x = 10) => ({ name: "model", modelPos: new Float32Array([x, 20, 30, x + 10, 20, 30, x, 30, 40]) });

function cube() {
  const v = [[0,0,0],[10,0,0],[10,10,0],[0,10,0],[0,0,10],[10,0,10],[10,10,10],[0,10,10]];
  const faces = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]];
  return { name: "cube", modelPos: new Float32Array(faces.flatMap(face => face.flatMap(i => v[i]))) };
}

test("file format and 60 MiB limits", () => {
  validateModelFile({ name: "MODEL.STL", size: 60 * 1024 * 1024 });
  validateModelFile({ name: "model.3mf", size: 1 });
  for (const file of [{ name: "a.obj", size: 1 }, { name: "a.stl", size: 0 }, { name: "a.stl", size: NaN }, { name: "a.stl", size: 60 * 1024 * 1024 + 1 }]) assert.throws(() => validateModelFile(file));
});
test("combined bounds and binary STL center/ground together without scaling or mutation", async () => {
  const objects = [object(), object(40)];
  assert.deepEqual(modelBounds(objects), { min: [10,20,30], max: [50,30,40], size: [40,10,10] });
  const original = objects.map(item => item.modelPos.slice());
  const stl = modelsToBinaryStl(objects, bed);
  assert.equal(stl.byteLength, 184);
  assert.equal(new DataView(stl).getUint32(80, true), 2);
  const loaded = await loadModel("combined.stl", stl);
  assert.deepEqual(modelBounds(loaded), { min: [-20,-5,0], max: [20,5,10], size: [40,10,10] });
  assert.deepEqual(objects.map(item => item.modelPos), original);
  assert.equal(loaded[0].modelPos[9] - loaded[0].modelPos[0], 30);
});
test("uniform scale changes the STL sent to slicing without changing source geometry", async () => {
  const original = cube();
  const before = original.modelPos.slice();
  for (const scale of [0.5, 1, 2]) {
    const scaled = await loadModel("scaled.stl", modelsToBinaryStl([original], bed, scale));
    assert.deepEqual(modelBounds(scaled).size, [10 * scale, 10 * scale, 10 * scale]);
  }
  assert.deepEqual(original.modelPos, before);
  assert.throws(() => modelsToBinaryStl([original], { width: 19, depth: 20, height: 20 }, 2), /build volume/);
  for (const invalid of [0, -1, NaN, Infinity, 0.01, 6]) assert.throws(() => modelsToBinaryStl([original], bed, invalid), /scale/);
});
test("public 3MF loader bakes component and build transforms before combined recentering", async () => {
  const xml = `<?xml version="1.0"?><model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" unit="millimeter"><resources>
    <object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="10"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>
    <object id="2" type="model"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 5 0 0"/></components></object>
    </resources><build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 10 20 30"/><item objectid="2" transform="1 0 0 0 1 0 0 0 1 40 20 30"/></build></model>`;
  const archive = zipSync({ "3D/3dmodel.model": strToU8(xml) });
  const loaded = await loadModel("instances.3mf", archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength));
  assert.equal(loaded.length, 2);
  assert.deepEqual(modelBounds(loaded), { min: [15,20,30], max: [55,30,40], size: [40,10,10] });
  const centered = await loadModel("instances.stl", modelsToBinaryStl(loaded, bed));
  assert.deepEqual(modelBounds(centered), { min: [-20,-5,0], max: [20,5,10], size: [40,10,10] });
  const scaled = await loadModel("instances.stl", modelsToBinaryStl(loaded, bed, 2));
  assert.deepEqual(modelBounds(scaled).size, [80,20,20]);
});

test("reject malformed, nonfinite, empty, flat and excessive meshes", () => {
  for (const objects of [[], [{ name: "empty", modelPos: new Float32Array() }], [{ name: "bad", modelPos: new Float32Array(8) }], [{ name: "flat", modelPos: new Float32Array(9) }]]) assert.throws(() => modelBounds(objects));
  const bad = object(); bad.modelPos[0] = Infinity;
  assert.throws(() => modelBounds([bad]), /non-finite/);
  assert.throws(() => modelBounds([{ name: "huge", modelPos: new Float32Array((MAX_MODEL_TRIANGLES + 1) * 9) }]), /triangle limit/);
});
test("validate all build extents and never scale to fit", () => {
  modelsToBinaryStl([cube()], { width: 10, depth: 10, height: 10 });
  for (const axis of ["width", "depth", "height"]) {
    assert.throws(() => modelsToBinaryStl([cube()], { ...bed, [axis]: 9 }), /build volume/);
    assert.throws(() => modelsToBinaryStl([cube()], { ...bed, [axis]: NaN }), /invalid bed/);
  }
});
test("signed baseline percentage guards invalid and zero baseline", () => {
  assert.equal(compareEstimate(120, 100), 20);
  assert.equal(compareEstimate(80, 100), -20);
  assert.equal(compareEstimate(0, 100), -100);
  assert.equal(compareEstimate(100, 100), 0);
  for (const args of [[1,0],[1,-1],[NaN,1],[1,Infinity],[-1,1]]) assert.equal(compareEstimate(...args), null);
});
test("duration formatting handles rounding and invalid values", () => {
  assert.equal(formatDuration(0), "0s");
  assert.equal(formatDuration(59.6), "1m 0s");
  assert.equal(formatDuration(3661), "1h 1m");
  assert.equal(formatDuration(90000), "25h 0m");
  for (const n of [-1, NaN, Infinity]) assert.equal(formatDuration(n), "—");
});
test("file size formatting handles B, KiB, MiB and invalid values", () => {
  assert.equal(formatFileSize(512), "512 B");
  assert.equal(formatFileSize(1536), "1.5 KiB");
  assert.equal(formatFileSize(25 * 1024 * 1024), "25.00 MiB");
  for (const n of [-1, NaN, Infinity]) assert.equal(formatFileSize(n), "—");
});

function engineHarness({ profile = pinnedProfile, stats = {}, pending = false, failure, DOMParser, modelLoader = async () => [cube()] } = {}) {
  const calls = [];
  const api = compile("print-estimate-engine", {
    "./print-estimate": helpers,
    "../assets/print-estimate-profile.json": { default: profile },
    "fflate": fflate,
    "three-slicer-viewer/settings": realSettings,
    "three-slicer-viewer/loaders": { loadModel: modelLoader, adoptParseWorker: () => {} },
  }, { DOMParser, Worker: class {
    constructor(url, options) { calls.push({ url, options }); }
    postMessage(message, transfer) {
      calls.push({ ...message, transfer });
      queueMicrotask(() => {
        const send = data => this.onmessage?.({ data });
        send({ type: "supsab" });
        send({ type: "progress", done: 1, total: 2 });
        send({ type: "layer", gcode: "discard", paths: new Float32Array(4) });
        if (pending) return;
        if (failure === "event") { this.onerror?.({ message: "Worker load failed", preventDefault() {} }); return; }
        if (failure === "messageerror") { this.onmessageerror?.({}); return; }
        if (failure) { send({ type: "error", error: failure }); return; }
        send({ type: "done", result: { stats: { time_estimate: 123.5, filament_mm: 1000, layers: 50, time_engine: "full", ...stats }, warnings: [] } });
      });
    }
    terminate() { calls.push("worker stopped"); }
  } });
  return { api, calls };
}
const file = { name: "cube.stl", size: 684, arrayBuffer: async () => modelsToBinaryStl([cube()], bed) };

test("actual pinned CC2 preset normalizes upstream strings and reports skipped/ignored keys", async () => {
  const { api } = engineHarness();
  const config = await api.resolveEstimateProfile();
  assert.deepEqual(config.profile, pinnedProfile.profile);
  assert.equal(config.source, pinnedProfile.source);
  assert.equal(config.revision, pinnedProfile.revision);
  assert.equal(config.params.bed_width, 256);
  assert.equal(config.params.bed_depth, 256);
  assert.equal(config.params.bed_height, 256);
  assert.equal(config.params.layer_height, 0.2);
  assert.equal(config.params.enable_support, false);
  assert.equal(config.diameter, 1.75);
  assert.equal(config.profile.filament, "Generic PETG @Elegoo");
    assert.equal(config.density, 1.27);
  assert.ok(config.skippedSettings.includes("tree_support_branch_diameter_double_wall"));
  assert.ok(config.ignoredSettings.includes("bed_exclude_area"));
  assert.ok(config.warnings.some(w => w.includes("skipped")));
  assert.ok(config.warnings.some(w => w.includes("not consumed")));
});
test("missing or inconsistent pinned profile fails without catalog fallback or worker", async () => {
  for (const profile of [{ ...pinnedProfile, machine: null }, { ...pinnedProfile, revision: "" }, { ...pinnedProfile, profile: { ...pinnedProfile.profile, printer: "wrong" } }]) {
    const { api, calls } = engineHarness({ profile });
    await assert.rejects(api.estimatePrint(file), /Pinned CC2 profile/);
    assert.deepEqual(calls, []);
  }
});
test("adapter returns seconds and density-derived grams, streams layers and terminates worker", async () => {
  const { api, calls } = engineHarness();
  const stages = [], progress = [];
  const result = await api.estimatePrint(file, { onStage: value => stages.push(value), onProgress: (...values) => progress.push(values) });
  assert.equal(result.estimatedSeconds, 123.5);
  assert.ok(Math.abs(result.grams - Math.PI * 0.875 ** 2 * 1.27) < 1e-10);
  assert.equal(result.layers, 50);
  assert.ok(result.elapsedMs >= 0);
  assert.ok(result.ignoredSettings.includes("bed_exclude_area"));
  assert.ok(result.skippedSettings.includes("type"));
  assert.ok(result.warnings.length);
  assert.deepEqual(stages, ["profile", "loading", "slicing", "done"]);
  assert.deepEqual(progress, [[1,2]]);
  assert.deepEqual(calls[0], { url: "/print-estimate/engine/src/slicer.worker.js", options: { type: "module" } });
  assert.equal(JSON.parse(calls[1].params).economy, false);
  assert.equal(calls[1].cmd, undefined);
  assert.deepEqual(calls[1].transfer, [calls[1].stl]);
  assert.equal(calls.at(-1), "worker stopped");
});
const core = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02";
const production = "http://schemas.microsoft.com/3dmanufacturing/production/2015/06";
const fixtureDocuments = new Map();
// Fixture-only DOM, not an XML parser. ZIP normalization and geometry loading use real libraries.
function element(name, attrs = {}, children = []) {
  const descendants = () => children.flatMap(child => [child, ...child.getElementsByTagName("*")]);
  const node = {
    localName: name, namespaceURI: core, prefix: null, children,
    attributes: Object.entries(attrs).map(([name, value]) => ({ name, value, prefix: name.includes(":") ? name.split(":")[0] : null, localName: name.split(":").at(-1), namespaceURI: name.startsWith("p:") ? production : null })),
    hasAttribute: key => key in attrs,
    getAttribute: key => attrs[key] ?? null,
    getAttributeNS: (ns, key) => ns === production ? attrs[`p:${key}`] ?? null : null,
    getElementsByTagName: tag => descendants().filter(child => tag === "*" || child.localName === tag),
    getElementsByTagNameNS: (ns, tag) => descendants().filter(child => child.namespaceURI === ns && child.localName === tag),
    xml: `<${name}${Object.entries(attrs).map(([key, value]) => ` ${key}="${value}"`).join("")}>${children.map(child => child.xml).join("")}</${name}>`,
  };
  fixtureDocuments.set(node.xml, node);
  return node;
}
class FixtureDOMParser {
  parseFromString(xml, mime) {
    assert.equal(mime, "application/xml");
    const root = fixtureDocuments.get(xml);
    if (!root) return { querySelector: () => ({}) };
    return { documentElement: root, querySelector: () => null,
      getElementsByTagName: tag => [root, ...root.getElementsByTagName("*")].filter(node => tag === "*" || node.localName === tag),
      getElementsByTagNameNS: (ns, tag) => root.getElementsByTagNameNS(ns, tag) };
  }
}

test("valid 3MF preflight filters ZIP sidecars and reaches the real public loader", async () => {
  const positions = cube().modelPos;
  const vertices = Array.from({ length: positions.length / 3 }, (_, i) => element("vertex", {
    x: String(positions[i * 3]), y: String(positions[i * 3 + 1]), z: String(positions[i * 3 + 2]),
  }));
  const triangles = Array.from({ length: positions.length / 9 }, (_, i) => element("triangle", {
    v1: String(i * 3), v2: String(i * 3 + 1), v3: String(i * 3 + 2),
  }));
  const root = element("model", { xmlns: core, unit: "millimeter" }, [
    element("resources", {}, [element("object", { id: "1", type: "model" }, [element("mesh", {}, [element("vertices", {}, vertices), element("triangles", {}, triangles)])])]),
    element("build", {}, [element("item", { objectid: "1" })]),
  ]);
  let parsed = false, loaded = false;
  const { api, calls } = engineHarness({
    DOMParser: class extends FixtureDOMParser {
      parseFromString(xml, mime) { parsed = true; return super.parseFromString(xml, mime); }
    },
    modelLoader: async (name, buffer) => {
      assert.ok(parsed);
      const objects = await loadModel(name, buffer);
      assert.deepEqual(modelBounds(objects).size, [10, 10, 10]);
      loaded = true;
      return objects;
    },
  });
  const archive = zipSync({
    "[Content_Types].xml": strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    "_rels/.rels": strToU8(element("Relationships", {}, [element("Relationship", { Id: "rel0", Type: "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel", Target: "/3D/3dmodel.model" })]).xml),
    "Metadata/thumbnail.png": new Uint8Array([137, 80, 78, 71]),
    "3D/3dmodel.model": strToU8(root.xml),
  });
  const result = await api.estimatePrint({ name: "valid.3mf", size: archive.byteLength, arrayBuffer: async () => archive.buffer });
  assert.ok(parsed && loaded);
  assert.equal(result.estimatedSeconds, 123.5);
  assert.equal(new DataView(calls.find(call => call.stl)?.stl).getUint32(80, true), 12);
  assert.equal(calls.at(-1), "worker stopped");
});

function meshObject(id = "1", offset = 0, triangleAttrs = {}) {
  const positions = cube().modelPos;
  return element("object", { id, type: "model" }, [element("mesh", {}, [
    element("vertices", {}, Array.from({ length: positions.length / 3 }, (_, i) => element("vertex", { x: String(positions[i * 3] + offset), y: String(positions[i * 3 + 1]), z: String(positions[i * 3 + 2]) }))),
    element("triangles", {}, Array.from({ length: positions.length / 9 }, (_, i) => element("triangle", { v1: String(i * 3), v2: String(i * 3 + 1), v3: String(i * 3 + 2), ...triangleAttrs }))),
  ])]);
}
const modelDocument = (objects, items = [], attrs = {}) => element("model", { xmlns: core, "xmlns:p": production, unit: "millimeter", ...attrs }, [element("resources", {}, objects), element("build", {}, items)]);
const metadata = (key, value) => element("metadata", { key, value });
const plate = (ids = ["10"]) => element("plate", {}, [metadata("plater_id", "1"), ...ids.map(id => element("model_instance", {}, [metadata("object_id", id), metadata("instance_id", "0")]))]);
const projectConfig = (parts = [], plates = [plate()]) => element("config", {}, [element("object", { id: "10" }, parts), ...plates]);
const part = (id, subtype) => element("part", { id, subtype });
const archiveFile = members => {
  const archive = zipSync(Object.fromEntries(Object.entries(members).map(([name, value]) => [name, typeof value === "string" ? strToU8(value) : value])));
  return { name: "project.3mf", size: archive.byteLength, arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength) };
};
function orcaProject({ subtype = "support_blocker", plates = [plate()], reference = "/3D/Objects/object_1.model" } = {}) {
  const root = modelDocument([element("object", { id: "10", type: "model", "p:UUID": "assembly" }, [element("components", {}, [
    element("component", { objectid: "1", "p:path": reference, transform: "1 0 0 0 1 0 0 0 1 5 0 0" }),
    element("component", { objectid: "2", "p:path": reference }),
  ])])], [element("item", { objectid: "10", transform: "1 0 0 0 1 0 0 0 1 10 20 30", printable: "1" })]);
  return {
    "3D/3dmodel.model": root.xml,
    "3D/Objects/object_1.model": modelDocument([meshObject("1", 0, { paint_color: "8", paint_supports: "4" }), meshObject("2", 100)]).xml,
    "Metadata/project_settings.config": JSON.stringify({ enable_support: "1", support_type: "tree(auto)", layer_height: "9" }),
    "Metadata/": "",
    "Metadata/cut_information.xml": "<cut_information>unused cut history</cut_information>",
    "Metadata/three_slicer_settings.json": '{"untrustedUiState":true}',
    "Metadata/slice_info.config": "<config/>",
    "Metadata/filament_sequence.json": "{}",
    "Metadata/plate_1.gcode": "DO NOT EXECUTE THIS CACHED TOOLPATH",
    "Metadata/plate_1.gcode.md5": "unused-checksum",
    "Metadata/custom_gcode_per_layer.xml": "<custom_gcodes/>",
    "Metadata/model_settings.config": projectConfig([part("1", "normal_part"), part("2", subtype)], plates).xml,
  };
}

test("support options use the actual installed settings mapping, override pinned styles and reach worker", async () => {
  const profile = structuredClone(pinnedProfile);
  profile.process.support_style = "tree_strong";
  profile.process.enable_support = "1";
  for (const support of ["off", "normal", "tree"]) {
    const { api, calls } = engineHarness({ profile });
    const config = await api.resolveEstimateProfile(support);
    assert.equal(config.settings.support_type, support === "tree" ? "tree(auto)" : "normal(auto)");
    assert.equal(config.settings.support_style, "default");
    assert.equal(config.params.support_style, support === "tree" ? "tree" : "grid");
    const result = await api.estimatePrint(file, { support });
    const params = JSON.parse(calls.find(c => c.params).params);
    assert.equal(result.support, support);
    assert.equal(params.enable_support, support !== "off");
    assert.equal(params.support_style, config.params.support_style);
  }
  const { api, calls } = engineHarness();
  assert.equal((await api.estimatePrint(file)).support, "off");
  calls.length = 0;
  await assert.rejects(api.estimatePrint(file, { support: "invalid" }), /Invalid support mode/);
  assert.deepEqual(calls, []);
});

test("Orca project normalizes external production geometry, preserves transforms, strips paint/settings and excludes modifiers", async () => {
  for (const subtype of ["support_blocker", "support_enforcer", "negative_part", "modifier_part"]) {
    const { api, calls } = engineHarness({ DOMParser: FixtureDOMParser, modelLoader: async (name, buffer) => {
      const files = fflate.unzipSync(new Uint8Array(buffer));
      assert.deepEqual(Object.keys(files), ["3D/3dmodel.model"]);
      const xml = new TextDecoder().decode(files["3D/3dmodel.model"]);
      assert.doesNotMatch(xml, /paint_|Metadata|p:path|support_blocker/);
      const objects = await loadModel(name, buffer);
      assert.deepEqual(modelBounds(objects), { min: [15,20,30], max: [25,30,40], size: [10,10,10] });
      return objects;
    } });
    const result = await api.estimatePrint(archiveFile(orcaProject({ subtype })), { support: "normal" });
    assert.equal(result.support, "normal");
    assert.ok(result.warnings.some(w => /geometry-only.*source print settings.*painting.*modifier/.test(w)));
    assert.equal(JSON.parse(calls.find(c => c.params).params).layer_height, 0.2);
    assert.equal(new DataView(calls.find(c => c.stl).stl).getUint32(80, true), 12);
  }
});

test("simple project settings and normal parts retain all printable geometry without loading source settings", async () => {
  const members = orcaProject({ subtype: "normal_part" });
  const { api } = engineHarness({ DOMParser: FixtureDOMParser });
  const normalized = await api.normalize3mf(await archiveFile(members).arrayBuffer());
  const objects = await loadModel("simple.3mf", normalized.buffer);
  assert.deepEqual(modelBounds(objects), { min: [15,20,30], max: [120,30,40], size: [105,10,10] });
  const basic = modelDocument([meshObject()], [element("item", { objectid: "1" })]);
  const result = await api.normalize3mf(await archiveFile({ "3D/3dmodel.model": basic.xml, "Metadata/project_settings.config": "{}" }).arrayBuffer());
  assert.equal((await loadModel("basic.3mf", result.buffer)).length, 1);
});

test("normalization honors root relationships and relative external paths; core build instances stay distinct", async () => {
  const { api } = engineHarness({ DOMParser: FixtureDOMParser });
  const members = orcaProject({ reference: "Objects/object_1.model" });
  const normalized = await api.normalize3mf(await archiveFile(members).arrayBuffer());
  assert.deepEqual(modelBounds(await loadModel("relative.3mf", normalized.buffer)).min, [15,20,30]);
  members["3D/custom.model"] = members["3D/3dmodel.model"];
  delete members["3D/3dmodel.model"];
  members["_rels/.rels"] = element("Relationships", {}, [element("Relationship", { Type: "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel", Target: "/3D/custom.model" })]).xml;
  assert.deepEqual(modelBounds(await loadModel("root.3mf", (await api.normalize3mf(await archiveFile(members).arrayBuffer())).buffer)).min, [15,20,30]);
  const root = modelDocument([meshObject()], [element("item", { objectid: "1" }), element("item", { objectid: "1", transform: "1 0 0 0 1 0 0 0 1 20 0 0" })]);
  const result = await api.normalize3mf(await archiveFile({ "3D/3dmodel.model": root.xml }).arrayBuffer());
  const objects = await loadModel("instances.3mf", result.buffer);
  assert.equal(objects.length, 2);
  assert.deepEqual(modelBounds(objects), { min: [0,0,0], max: [30,10,10], size: [30,10,10] });
});

test("3MF rejects multiple plates, ambiguous membership/modifiers and unsafe or missing external references before workers", async () => {
  const unknownPart = orcaProject({ subtype: "unknown" });
  const unmatchedPart = orcaProject();
  unmatchedPart["Metadata/model_settings.config"] = projectConfig([part("3", "support_blocker")]).xml;
  const volume = orcaProject();
  volume["Metadata/model_settings.config"] = projectConfig([element("volume", { firstid: "0", lastid: "2" }, [metadata("volume_type", "SupportBlocker")])]).xml;
  const absentPlate = orcaProject({ plates: [plate(["other"])] });
  const badInstance = orcaProject();
  badInstance["Metadata/model_settings.config"] = projectConfig([part("1", "normal_part"), part("2", "support_blocker")], [element("plate", {}, [element("model_instance", {}, [metadata("object_id", "10"), metadata("instance_id", "7")])])]).xml;
  const noPlate = orcaProject({ plates: [] });
  const twoItems = modelDocument([meshObject()], [element("item", { objectid: "1" }), element("item", { objectid: "1" })]);
  noPlate["3D/3dmodel.model"] = twoItems.xml;
  const missing = orcaProject(); delete missing["3D/Objects/object_1.model"];

  const invalidVertex = { "3D/3dmodel.model": modelDocument([element("object", { id: "1" }, [element("mesh", {}, [element("vertices", {}, [element("vertex", { x: "NaN", y: "0", z: "0" }), element("vertex", { x: "1", y: "0", z: "0" }), element("vertex", { x: "0", y: "1", z: "1" })]), element("triangles", {}, [element("triangle", { v1: "0", v2: "1", v3: "2" })])])])], [element("item", { objectid: "1" })]).xml };
  const embedded = meshObject();
  const inlineModifier = { "3D/3dmodel.model": modelDocument([element("object", { id: "1" }, [...embedded.children, element("metadata", { name: "slic3rpe:modifier" })])], [element("item", { objectid: "1" })]).xml };
  const invalidIndex = { "3D/3dmodel.model": modelDocument([meshObject("1", 0, { v3: "900" })], [element("item", { objectid: "1" })]).xml };
  const cycle = { "3D/3dmodel.model": modelDocument([element("object", { id: "1" }, [element("components", {}, [element("component", { objectid: "1" })])])], [element("item", { objectid: "1" })]).xml };
  const mirrored = { "3D/3dmodel.model": modelDocument([meshObject()], [element("item", { objectid: "1", transform: "-1 0 0 0 1 0 0 0 1 0 0 0" })]).xml };
  for (const members of [orcaProject({ plates: [plate(), plate([])] }), unknownPart, unmatchedPart, volume, absentPlate, badInstance, noPlate, missing, invalidVertex, inlineModifier, invalidIndex, cycle, mirrored,
    orcaProject({ reference: "../../outside.model" }), orcaProject({ reference: "https://invalid.test/a.model" }), orcaProject({ reference: "/3D/%252e%252e/a.model" })]) {
    const { api, calls } = engineHarness({ DOMParser: FixtureDOMParser });
    await assert.rejects(api.estimatePrint(archiveFile(members)), /3MF|3mf/);
    assert.deepEqual(calls, []);
  }
});

test("3MF bounds expanded geometry, graph depth, document count and ZIP expansion", async () => {
  const { api } = engineHarness({ DOMParser: FixtureDOMParser });
  for (const depth of [15, 18]) {
    const objects = [meshObject()];
    for (let i = 2; i <= depth; i++) objects.push(element("object", { id: String(i) }, [element("components", {}, [element("component", { objectid: String(i - 1) }), element("component", { objectid: String(i - 1) })])]));
    const members = { "3D/3dmodel.model": modelDocument(objects, [element("item", { objectid: String(depth) })]).xml };
    await assert.rejects(api.normalize3mf(await archiveFile(members).arrayBuffer()), /limit|nested/);
  }
  const documents = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`3D/doc${i}.model`, "<model/>"]));
  await assert.rejects(api.normalize3mf(await archiveFile(documents).arrayBuffer()), /maximum 64/);
  const bytes = new Uint8Array(await archiveFile({ "3D/3dmodel.model": "<model/>" }).arrayBuffer());
  // Change the declared central-directory expanded size without allocating a ZIP bomb.
  for (let i = 0; i < bytes.length - 46; i++) if (new DataView(bytes.buffer).getUint32(i, true) === 0x02014b50) new DataView(bytes.buffer).setUint32(i + 24, 257 * 1024 * 1024, true);
  await assert.rejects(api.normalize3mf(bytes.buffer), /256 MiB/);
  const many = Object.fromEntries(Array.from({ length: 2049 }, (_, i) => [`sidecar${i}`, ""]));
  await assert.rejects(api.normalize3mf(await archiveFile(many).arrayBuffer()), /archive entries/);
});

test("3MF preflight refuses malformed XML and entities before slicing", async () => {
  for (const members of [
    { "3D/3dmodel.model": strToU8("<model/>"), "Metadata/model_settings.config": strToU8("paint_color") },
    { "3D/3dmodel.model": strToU8("<model/>"), "3D/part.model": strToU8("<model/>") },
    { "3D/3dmodel.model": strToU8("<!DOCTYPE model><model/>") },
  ]) {
    const { api, calls } = engineHarness({ DOMParser: FixtureDOMParser });
    const archive = zipSync(members);
    await assert.rejects(api.estimatePrint({ name: "project.3mf", size: archive.byteLength, arrayBuffer: async () => archive.buffer }), /unsupported|Invalid 3MF XML/);
    assert.deepEqual(calls, []);
  }
});

test("invalid statistics and over-bed toolpaths fail and release worker", async () => {
  for (const stats of [{ time_estimate: "123" }, { time_estimate: 0 }, { filament_mm: NaN }, { layers: 0.5 }, { economy: true }, { over_bed: true }, { over_bed_z: 1 }]) {
    const { api, calls } = engineHarness({ stats });
    await assert.rejects(api.estimatePrint(file), /invalid|build volume/);
    assert.equal(calls.at(-1), "worker stopped");
  }
});
test("raw worker error, load error and message decoding error release the worker", async () => {
  for (const failure of ["kernel failure", "event", "messageerror"]) {
    const { api, calls } = engineHarness({ failure });
    await assert.rejects(api.estimatePrint(file), /kernel failure|Worker load failed|decode/);
    assert.equal(calls.at(-1), "worker stopped");
  }
});

test("abort before start or during single-thread slicing rejects promptly", async () => {
  const { api, calls } = engineHarness({ pending: true });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(api.estimatePrint(file, { signal: controller.signal }), { name: "AbortError" });
  assert.deepEqual(calls, []);
  const active = new AbortController();
  const estimate = api.estimatePrint(file, { signal: active.signal, onProgress: () => active.abort() });
  await assert.rejects(estimate, { name: "AbortError" });
  assert.equal(calls.at(-1), "worker stopped");
});

test("optional actual WASM CC2 PETG Standard cube smoke", { skip: !process.env.PRINT_ESTIMATE_ENGINE_SMOKE, timeout: 120_000 }, async () => {
  const { createSlicer } = await import("three-slicer");
  const { api } = engineHarness();
  const config = await api.resolveEstimateProfile();
  const slicer = await createSlicer();
  const result = slicer.slice(modelsToBinaryStl([cube()], bed), { ...config.params, economy: false }, { onLayer() {} });
  assert.equal(result.error, undefined);
  assert.equal(typeof result.stats.time_estimate, "number");
  assert.ok(result.stats.time_estimate > 0);
  assert.ok(result.stats.filament_mm > 0);
  assert.ok(result.stats.layers > 0);
  assert.equal(result.stats.over_bed_model, false);
  const adapter = engineHarness({ stats: result.stats });
  const estimate = await adapter.api.estimatePrint(file);
  assert.equal(estimate.estimatedSeconds, result.stats.time_estimate);
  console.log({ profile: config.profile, seconds: result.stats.time_estimate, layers: result.stats.layers, grams: result.stats.filament_mm * Math.PI * (config.diameter / 2) ** 2 * config.density / 1000 });
});
