"use client";

import type { SliceResult } from "three-slicer";
import {
  deriveKernelParams, ignoredKernelSettings, normalizeProjectSettings, settingScalar,
} from "three-slicer-viewer/settings";
import flattenedProfile from "../assets/print-estimate-profile.json";
import { adoptParseWorker, loadModel } from "three-slicer-viewer/loaders";
import { MAX_MODEL_TRIANGLES, modelsToBinaryStl, validateModelFile } from "./print-estimate";

export type EstimateStage = "profile" | "loading" | "slicing" | "done";
export type EstimateSupport = "off" | "normal" | "tree";
export interface EstimateOptions {
  support?: EstimateSupport;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  onStage?: (stage: EstimateStage) => void;
}
export interface PrintEstimate {
  support: EstimateSupport;
  estimatedSeconds: number;
  grams: number;
  layers: number;
  elapsedMs: number;
  profile: { printer: string; process: string; filament: string };
  warnings: string[];
  ignoredSettings: string[];
  skippedSettings: string[];
}

/** Only the pinned, flattened CC2 preset is used; there is no vendor-catalog fallback. */
export async function resolveEstimateProfile(support: EstimateSupport = "off") {
  if (!["off", "normal", "tree"].includes(support)) throw new Error("Invalid support mode; choose off, normal or tree.");
  const { source, revision, profile, machine, process, filament } = flattenedProfile;
  if (!source || !revision || !machine || !process || !filament ||
      !profile?.printer || !profile.process || !profile.filament ||
      machine.name !== profile.printer || process.name !== profile.process || filament.name !== profile.filament) {
    throw new Error("Pinned CC2 profile is missing or inconsistent; no substitute preset will be used.");
  }
  const { settings, skipped } = normalizeProjectSettings({ ...machine, ...process, ...filament });
  // The installed adapter maps tree(auto) + default style to kernel tree; normal(auto) to grid.
  Object.assign(settings, { enable_support: support !== "off", support_type: support === "tree" ? "tree(auto)" : "normal(auto)", support_style: "default" });
  const diameter = Number(settingScalar(settings, "filament_diameter"));
  const density = Number(settingScalar(settings, "filament_density"));
  if (!settings.filament_diameter || !settings.filament_density || !(diameter > 0) || !Number.isFinite(diameter) || !(density > 0) || !Number.isFinite(density)) throw new Error("PETG preset has invalid filament diameter or density.");
  const area = settings.printable_area;
  if (!area || !settings.printable_height) throw new Error("Printer preset does not declare its build volume.");
  if (area.length !== 4 || new Set(area.map(point => point[0])).size !== 2 || new Set(area.map(point => point[1])).size !== 2) throw new Error("Non-rectangular build volumes are unsupported.");
  const ignoredSettings = ignoredKernelSettings(settings);
  const warnings: string[] = [];
  if (skipped.length) warnings.push(`Profile keys skipped by the installed schema: ${skipped.join(", ")}.`);
  if (ignoredSettings.length) warnings.push(`Profile settings not consumed by this engine: ${ignoredSettings.join(", ")}.`);
  warnings.push("Estimate only: firmware macros, heating, probing and calibration time may not be fully modeled.");
  return { profile, source, revision, settings, params: deriveKernelParams(settings), diameter, density, ignoredSettings, skippedSettings: skipped, warnings };
}

/** Normalize before the public loader: it otherwise interprets project settings and modifier masks. */
export async function normalize3mf(buffer: ArrayBuffer): Promise<{ buffer: ArrayBuffer; warnings: string[] }> {
  const { unzipSync, zipSync, strToU8 } = await import("fflate");
  let expanded = 0, entries = 0, modelDocuments = 0;
  const names = new Set<string>();
  let hasProject = false;
  const files: Record<string, Uint8Array> = unzipSync(new Uint8Array(buffer), {
    filter: (entry: { name: string; originalSize: number }) => {
      expanded += entry.originalSize;
      if (!Number.isSafeInteger(entry.originalSize) || entry.originalSize < 0 || expanded > 256 * 1024 * 1024) throw new Error("3MF expanded data exceeds 256 MiB.");
      if (++entries > 2048 || names.has(entry.name)) throw new Error("Too many or duplicate 3MF archive entries.");
      names.add(entry.name);
      if (/\.model$/i.test(entry.name) && ++modelDocuments > 64) throw new Error("Too many 3MF model documents (maximum 64).");
      if (/^Metadata\/.*\.config$/i.test(entry.name)) hasProject = true;
      if (entry.name.includes("\\") || entry.name.startsWith("/") || entry.name.split("/").some(p => p === ".." || p === ".")) throw new Error("Unsafe 3MF archive path.");
      // Load Model Only: do not decompress slicer state, cut history, cached
      // G-code or arbitrary sidecars. model_settings is retained only to identify
      // printable parts and plate membership, never to apply print settings.
      return /\.model$/i.test(entry.name) || entry.name === "_rels/.rels" || entry.name === "Metadata/model_settings.config";
    },
  });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const parse = (bytes: Uint8Array) => {
    const xml = decoder.decode(bytes);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("3MF XML entities are unsupported.");
    // DOM reads both quote styles; canonical output uses double quotes for the loader's fast reader.
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    if (doc.querySelector("parsererror")) throw new Error("Invalid 3MF XML.");
    return doc;
  };
  const core = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02";
  const production = "http://schemas.microsoft.com/3dmanufacturing/production/2015/06";
  const all = (node: Document | Element, tag: string): Element[] => Array.from(node.getElementsByTagName(tag));
  const children = (node: Element): Element[] => Array.from(node.children);
  const failProject = () => new Error("Ambiguous 3MF modifiers or plate membership; export only the printable model from one plate as a geometry-only 3MF or STL.");
  const path = (value: string, from = "") => {
    let decoded: string;
    try { decoded = decodeURIComponent(value); } catch { throw new Error("Invalid 3MF reference path."); }
    if (!decoded || /[%\\?#:]|\s/.test(decoded)) throw new Error("Unsafe 3MF reference path.");
    const parts = decoded.startsWith("/") ? [] : from.split("/").slice(0, -1);
    for (const part of decoded.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") { if (!parts.length) throw new Error("3MF reference escapes archive."); parts.pop(); }
      else parts.push(part);
    }
    return parts.join("/");
  };
  let rootPath = "3D/3dmodel.model";
  if (files["_rels/.rels"]) {
    const rels = all(parse(files["_rels/.rels"]), "Relationship").filter(e => e.getAttribute("Type")?.endsWith("/3dmodel"));
    if (rels.length !== 1 || rels[0].getAttribute("TargetMode") === "External") throw new Error("Unsupported 3MF root relationship.");
    rootPath = path(rels[0].getAttribute("Target") || "");
  }
  const excluded = new Map<string, Set<string>>();
  const declaredParts = new Map<string, Set<string>>();
  let plateIds: string[] | undefined;
  let plateInstances: string[] | undefined;
  if (files["Metadata/model_settings.config"]) {
    const meta = parse(files["Metadata/model_settings.config"]);
    if (meta.documentElement.localName !== "config" || all(meta, "volume").length) throw failProject();
    const plates = all(meta, "plate");
    if (plates.length > 1) throw new Error("Multi-plate 3MF is unsupported. Export the selected plate only as 3MF or STL.");
    const metadata = (node: Element, key: string) => all(node, "metadata").filter(e => e.getAttribute("key") === key).map(e => e.getAttribute("value") || "");
    if (plates.length) {
      plateInstances = [];
      plateIds = all(plates[0], "model_instance").map(instance => {
        const ids = metadata(instance, "object_id");
        const indices = metadata(instance, "instance_id");
        if (ids.length !== 1 || indices.length !== 1 || !/^\d+$/.test(indices[0])) throw failProject();
        plateInstances!.push(`${ids[0]}:${Number(indices[0])}`);
        return ids[0];
      });
      if (!plateIds.length) throw failProject();
    }
    for (const object of all(meta, "object")) {
      const id = object.getAttribute("id");
      if (!id || excluded.has(id) || all(object, "volume").length) throw failProject();
      const skip = new Set<string>();
      const seen = new Set<string>();
      for (const part of all(object, "part")) {
        const partId = part.getAttribute("id");
        const subtype = part.getAttribute("subtype");
        if (!partId || seen.has(partId) || !["normal_part", "negative_part", "modifier_part", "support_enforcer", "support_blocker"].includes(subtype || "")) throw failProject();
        seen.add(partId);
        if (subtype !== "normal_part") skip.add(partId);
      }
      // Legacy volume flags cannot safely be mapped to separate meshes.
      if (["volume_type", "modifier", "is_modifier"].some(key => metadata(object, key).length)) throw failProject();
      excluded.set(id, skip);
      if (seen.size) declaredParts.set(id, seen);
    }
  }
  const documents = new Map<string, { objects: Map<string, Element>; items: Element[] }>();
  let totalTriangles = 0, totalVertices = 0, totalObjects = 0;
  const read = (name: string) => {
    const cached = documents.get(name);
    if (cached) return cached;
    if (documents.size >= 64 || !/\.model$/i.test(name) || !files[name]) throw new Error("Missing or excessive 3MF model documents.");
    const doc = parse(files[name]);
    const allowed = new Set(["model", "metadata", "resources", "object", "mesh", "vertices", "vertex", "triangles", "triangle", "components", "component", "build", "item"]);
    const attributes = new Set(["unit", "id", "name", "type", "objectid", "transform", "x", "y", "z", "v1", "v2", "v3", "partnumber", "printable", "requiredextensions"]);
    const hierarchy: Record<string, string[]> = { model: ["resources", "build", "metadata"], resources: ["object"], object: ["mesh", "components", "metadata"], mesh: ["vertices", "triangles"], vertices: ["vertex"], triangles: ["triangle"], components: ["component"], build: ["item"] };
    for (const element of Array.from(doc.getElementsByTagName("*"))) {
      if (children(element).some(child => !(hierarchy[element.localName] || []).includes(child.localName))) throw new Error("Invalid 3MF geometry structure.");
      if (element.namespaceURI !== core || !allowed.has(element.localName)) throw new Error("Unsupported 3MF geometry extension; export geometry-only 3MF or STL.");
      for (const attr of Array.from(element.attributes)) {
        if (attr.name === "xmlns" || attr.prefix === "xmlns" || attr.name === "xml:lang") continue;
        if (attr.namespaceURI === production && ["path", "UUID"].includes(attr.localName)) continue;
        if (element.localName === "triangle" && /^(paint_|pid$|p[123]$)/.test(attr.name)) continue;
        if (element.localName === "metadata" || attr.name === "requiredextensions") continue;
        if (!attributes.has(attr.name)) throw new Error(`Unsupported 3MF attribute: ${attr.name}.`);
      }
      if (element.hasAttribute("transform")) {
        const raw = element.getAttribute("transform")!;
        if (raw.length > 1024) throw new Error("Excessive 3MF transform length.");
        const values = raw.trim().split(/\s+/).map(Number);
        if (values.length !== 12 || !values.every(Number.isFinite)) throw new Error("Invalid 3MF transform.");
        const [a,b,c,d,e,f,g,h,i] = values;
        const determinant = a * (e*i-f*h) - d * (b*i-c*h) + g * (b*f-c*e);
              if (!Number.isFinite(determinant) || determinant <= 0) throw new Error("Mirrored or singular 3MF transforms are unsupported.");
      }
      if (element.localName === "object" && element.hasAttribute("type") && element.getAttribute("type") !== "model") throw new Error("3MF non-model objects are unsupported.");
    }
    const root = doc.documentElement;
    if (root.localName !== "model" || (root.hasAttribute("unit") && root.getAttribute("unit") !== "millimeter")) throw new Error("3MF must use millimetres; automatic scaling is not applied.");
    if (children(root).some(e => !["resources", "build", "metadata"].includes(e.localName)) || children(root).filter(e => e.localName === "resources").length !== 1 || children(root).filter(e => e.localName === "build").length > 1) throw new Error("Invalid 3MF structure.");
    const items = Array.from(doc.getElementsByTagNameNS(core, "item"));
    if (name === rootPath && !items.length) throw new Error("3MF contains no build instances.");
    const objects = new Map<string, Element>();
    for (const object of Array.from(doc.getElementsByTagNameNS(core, "object"))) {
      const id = object.getAttribute("id");
      if (!id || !/^\d+$/.test(id) || Number(id) <= 0 || !Number.isSafeInteger(Number(id)) || objects.has(id)) throw new Error("Invalid or duplicate 3MF object id.");
      if (++totalObjects > 10000) throw new Error("Too many 3MF objects.");
      // Some older slicers encode volume roles inline instead of in model_settings.config.
      // Without a known part-to-component mapping these must not become printed solids.
      if (children(object).some(e => e.localName === "metadata")) throw failProject();
      const kinds = children(object).filter(e => e.localName !== "metadata");
      if (kinds.length !== 1 || !["mesh", "components"].includes(kinds[0].localName)) throw new Error("Invalid 3MF object structure.");
      totalVertices += object.getElementsByTagNameNS(core, "vertex").length;
      if (totalVertices > MAX_MODEL_TRIANGLES * 3) throw new Error("3MF vertex count exceeds memory limit.");
      totalTriangles += object.getElementsByTagNameNS(core, "triangle").length;
      if (totalTriangles > MAX_MODEL_TRIANGLES) throw new Error("Model exceeds the 1,500,000 triangle limit.");
      objects.set(id, object);
    }
    const result = { objects, items };
    documents.set(name, result);
    return result;
  };
  const root = read(rootPath);
  if (hasProject && !plateIds && root.items.length > 1) throw failProject();
  if (root.items.length > 10000) throw new Error("Too many 3MF build instances.");
  if (plateIds) {
    const ids = root.items.map(e => e.getAttribute("objectid") || "").sort();
    if (JSON.stringify(ids) !== JSON.stringify([...plateIds].sort())) throw failProject();
    const counts = new Map<string, number>();
    const expected = root.items.map(item => {
      const id = item.getAttribute("objectid") || "";
      const index = counts.get(id) || 0;
      counts.set(id, index + 1);
      return `${id}:${index}`;
    }).sort();
    if (JSON.stringify(expected) !== JSON.stringify(plateInstances!.sort())) throw failProject();
  }
  for (const id of excluded.keys()) if (!root.objects.has(id)) throw failProject();
  for (const [id, parts] of declaredParts) {
    const componentIds = all(root.objects.get(id)!, "component").map(e => e.getAttribute("objectid") || "");
    // A flat mesh may have normal-part metadata, but a non-model part needs an explicit component mapping.
    if (componentIds.length && (new Set(componentIds).size !== componentIds.length || componentIds.length !== parts.size || componentIds.some(p => !parts.has(p)))) throw failProject();
  }
  const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const attrs = (e: Element, keys: string[]) => keys.filter(k => e.hasAttribute(k)).map(k => ` ${k}="${escape(e.getAttribute(k)!)}"`).join("");
  const output: string[] = [];
  const ids = new Map<string, string>();
  const memo = new Map<string, { id: string; triangles: number; instances: number; depth: number }>();
  const visit = (name: string, id: string, stack: string[], skip = new Set<string>()): { id: string; triangles: number; instances: number; depth: number } => {
    const key = `${name}#${id}`;
    if (stack.includes(key) || stack.length > 16) throw new Error("Cyclic or excessively nested 3MF component.");
    // Exclusions are scoped to a root assembly; don't reuse a differently filtered object.
    const cacheKey = `${key}:${[...skip].sort().join(",")}`;
    const cached = memo.get(cacheKey);
    if (cached) {
      if (stack.length + cached.depth > 16) throw new Error("Excessively nested 3MF component.");
      return cached;
    }
    const object = read(name).objects.get(id);
    if (!object) throw new Error("Missing 3MF component object.");
    const newId = String(ids.size + 1);
    ids.set(cacheKey, newId);
    let triangles = 0, instances = 1, depth = 0, body = "";
    const components = all(object, "component");
    if (all(object, "mesh").length) {
      const mesh = all(object, "mesh")[0];
      if (children(mesh).length !== 2 || all(mesh, "vertices").length !== 1 || all(mesh, "triangles").length !== 1) throw new Error("Invalid 3MF mesh structure.");
    }
    if (all(object, "components").length) {
      const matched = new Set<string>();
      const refs: string[] = [];
      for (const component of components) {
        const childId = component.getAttribute("objectid") || "";
        if (skip.has(childId)) { matched.add(childId); continue; }
        const reference = component.getAttributeNS(production, "path");
        const child = visit(reference ? path(reference, name) : name, childId, [...stack, key]);
        triangles += child.triangles; instances += child.instances; depth = Math.max(depth, child.depth + 1);
        if (triangles > MAX_MODEL_TRIANGLES || instances > 10000) throw new Error("3MF expanded geometry exceeds triangle or instance limit.");
        refs.push(`<component objectid="${child.id}"${attrs(component, ["transform"])}/>`);
      }
      if (matched.size !== skip.size || !refs.length) throw failProject();
      body = `<components>${refs.join("")}</components>`;
    } else {
      if (skip.size) throw failProject();
      const vertices = all(object, "vertex"), faces = all(object, "triangle");
      if (vertices.length < 3 || !faces.length || vertices.length > MAX_MODEL_TRIANGLES * 3) throw new Error("Empty or excessive 3MF mesh.");
      const vertexXml = vertices.map(v => {
        for (const k of ["x", "y", "z"]) if (!v.hasAttribute(k) || !v.getAttribute(k)!.trim() || !Number.isFinite(Number(v.getAttribute(k)))) throw new Error("Invalid 3MF vertex.");
        return `<vertex${attrs(v, ["x", "y", "z"])}/>`;
      }).join("");
      const faceXml = faces.map(f => {
        for (const k of ["v1", "v2", "v3"]) { const raw = f.getAttribute(k); const n = Number(raw); if (raw === null || !/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n >= vertices.length) throw new Error("Invalid 3MF triangle index."); }
        return `<triangle${attrs(f, ["v1", "v2", "v3"])}/>`;
      }).join("");
      triangles = faces.length;
      body = `<mesh><vertices>${vertexXml}</vertices><triangles>${faceXml}</triangles></mesh>`;
    }
    output.push(`<object id="${newId}" type="model">${body}</object>`);
    const result = { id: newId, triangles, instances, depth };
    memo.set(cacheKey, result);
    return result;
  };
  let expandedTriangles = 0, expandedInstances = 0;
  const build = root.items.map(item => {
    if (item.hasAttribute("printable") && item.getAttribute("printable") !== "1") throw failProject();
    const id = item.getAttribute("objectid") || "";
    const reference = item.getAttributeNS(production, "path");
    if (reference && excluded.get(id)?.size) throw failProject();
    const result = visit(reference ? path(reference, rootPath) : rootPath, id, [], excluded.get(id));
    expandedTriangles += result.triangles; expandedInstances += result.instances;
    if (expandedTriangles > MAX_MODEL_TRIANGLES || expandedInstances > 10000) throw new Error("3MF expanded geometry exceeds triangle or instance limit.");
    return `<item objectid="${result.id}"${attrs(item, ["transform"])}/>`;
  }).join("");
  const xml = `<model xmlns="${core}" unit="millimeter"><resources>${output.join("")}</resources><build>${build}</build></model>`;
  const bytes = strToU8(xml);
  if (bytes.length > 256 * 1024 * 1024) throw new Error("Normalized 3MF exceeds 256 MiB.");
  const archive = zipSync({ "3D/3dmodel.model": bytes });
  return { buffer: archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength) as ArrayBuffer,
    warnings: ["3MF geometry-only import: source print settings, material assignments, painting and modifier meshes are ignored; only printable geometry and transforms are used with the pinned CC2 profile and selected support mode. Export a single plate if plate membership is not explicit."] };
}

export async function estimatePrint(file: File, options: EstimateOptions = {}): Promise<PrintEstimate> {
  validateModelFile(file);
  const started = performance.now();
  let worker: Worker | undefined;
  const { signal, onProgress, onStage } = options;
  const check = () => { if (signal?.aborted) throw new DOMException("Print estimate aborted.", "AbortError"); };
  check();
  let abort: () => void = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopped = new Promise<never>((_, reject) => {
    abort = () => reject(new DOMException("Print estimate aborted.", "AbortError"));
    signal?.addEventListener("abort", abort, { once: true });
    timer = setTimeout(() => reject(new Error("Print estimate timed out after 300 seconds.")), 300_000);
  });
  // Guard every asynchronous boundary: a cancelled loader must never start a new worker later.
  let finished = false;
  const active = () => { check(); if (finished) throw new Error("Print estimate stopped."); };
  const run = async (): Promise<PrintEstimate> => {
    onStage?.("profile");
    const support = options.support ?? "off";
    const config = await resolveEstimateProfile(support);
    active();
    onStage?.("loading");
    let buffer = await file.arrayBuffer();
    const geometryWarnings: string[] = [];
    active();
    if (/\.3mf$/i.test(file.name)) {
      const normalized = await normalize3mf(buffer); active();
      buffer = normalized.buffer;
      geometryWarnings.push(...normalized.warnings);
      adoptParseWorker(new Worker('/print-estimate/viewer/dist/parse_3mf.worker.js', { type: 'module' }));
    }
    const objects = await loadModel(file.name, buffer);
    active();
    const stl = modelsToBinaryStl(objects, { width: Number(config.params.bed_width), depth: Number(config.params.bed_depth), height: Number(config.params.bed_height) });

    onStage?.("slicing");
    active();
    worker = new Worker('/print-estimate/engine/src/slicer.worker.js', { type: 'module' });
    const slicerWorker = worker;
    const result = await new Promise<SliceResult>((resolve, reject) => {
      slicerWorker.onmessage = ({ data }) => {
        if (finished || signal?.aborted) return;
        try {
          switch (data?.type) {
            case "supsab":
            case "layer": return; // Discard streamed preview/G-code instead of retaining the full print.
            case "progress": onProgress?.(data.done, data.total); return;
            case "done": resolve(data.result); return;
            case "error": reject(new Error(`Slicing failed: ${data.error || "unknown worker error"}`)); return;
            default: reject(new Error(`Unexpected slicer worker message: ${data?.type}`));
          }
        } catch (error) { reject(error); }
      };
      slicerWorker.onerror = event => { event.preventDefault(); reject(new Error(event.message || "Slicer worker failed to load or execute.")); };
      slicerWorker.onmessageerror = () => reject(new Error("Unable to decode slicer worker message."));
      // No cmd: the worker selects FFF slicing by default. Params must be JSON, STL is transferred.
      slicerWorker.postMessage({ stl, params: JSON.stringify({ ...config.params, economy: false }) }, [stl]);
    });
    active();
    if (!result) throw new Error("Slicer returned no result.");
    if (result.error) throw new Error(`Slicing failed: ${result.error}`);
    const stats = result.stats;
    if (!stats || typeof stats.time_estimate !== "number" || !Number.isFinite(stats.time_estimate) || stats.time_estimate <= 0 ||
        typeof stats.filament_mm !== "number" || !Number.isFinite(stats.filament_mm) || stats.filament_mm <= 0 ||
        !Number.isInteger(stats.layers) || stats.layers <= 0 || stats.economy) throw new Error("Slicer returned invalid time, filament or layer statistics.");
    if (stats.over_bed || stats.over_bed_model || stats.over_bed_z > 0) throw new Error("Sliced model or generated toolpaths exceed the build volume.");
    const warnings = [...config.warnings, ...geometryWarnings, ...(result.warnings ?? [])];
    if (stats.time_engine !== "full") warnings.push(`Time estimator: ${stats.time_engine || "unknown"}.`);

    onStage?.("done");
    return { support, estimatedSeconds: stats.time_estimate, grams: stats.filament_mm * Math.PI * (config.diameter / 2) ** 2 * config.density / 1000,
      layers: stats.layers, elapsedMs: performance.now() - started, profile: config.profile, warnings, ignoredSettings: config.ignoredSettings, skippedSettings: config.skippedSettings };
  };
  try { return await Promise.race([run(), stopped]); }
  finally {
    finished = true;
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    if (worker) {
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
    }
  }
}
