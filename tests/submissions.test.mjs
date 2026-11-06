import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

// Compile isolated modules in memory, with every runtime dependency explicit.
function loadModule(path, imports = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const testModule = { exports: {} };
  new Function("require", "module", "exports", outputText)((name) => {
    if (!(name in imports)) throw new Error(`Unexpected import: ${name}`);
    return imports[name];
  }, testModule, testModule.exports);
  return testModule.exports;
}
const types = loadModule("../src/lib/submission-types.ts");
const validation = loadModule("../src/lib/submission-validation.ts", { "./submission-types": types, "./video": loadModule("../src/lib/video.ts") });
const { validateSubmissionDocument: validate, uploadSpec, validExternalUrl } = validation;
const content = loadModule("../src/lib/project-content.ts");
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const projectId = uuid(1);
const ownerId = uuid(2);
globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} });
globalThis.document ??= { createElement: () => ({ getContext: () => ({ drawImage() {} }), toBlob(callback) { callback(new Blob(["synthetic-webp"], { type: "image/webp" })); } }) };
function asset(n, name = "cover.png", kind = "image") {
  const spec = uploadSpec(name, kind, 16);
  return { id: uuid(n), name, kind, size: spec.size, mimeType: spec.mimeType,
    path: `${ownerId}/${projectId}/${uuid(n)}.${spec.extension}`, sha256: kind === "firmware" ? "a".repeat(64) : null };
}
function publishable() {
  const cover = asset(3);
  return { ...types.emptySubmission(projectId), title: "ตัวอย่าง", category: types.PROJECT_CATEGORIES[0], tags: [types.PROJECT_CATEGORIES[0]], summary: "รายละเอียด", highlight: "จุดเด่น", coverId: cover.id, assets: [cover] };
}
const rejects = (document, deploy = false) => assert.throws(() => validate(document, deploy));

test("restricted download flags default to false and accept only booleans", () => {
  const empty = types.emptySubmission(projectId);
  assert.equal(empty.flashCodeRequired, false);
  assert.equal(empty.modelCodeRequired, false);
  const legacy = publishable();
  delete legacy.flashCodeRequired;
  delete legacy.modelCodeRequired;
  assert.equal(validate(legacy).flashCodeRequired, false);
  assert.equal(validate(legacy).modelCodeRequired, false);
  assert.equal(validate({ ...legacy, flashCodeRequired: true, modelCodeRequired: true }).flashCodeRequired, true);
  for (const value of [null, 0, "true", {}]) assert.throws(() => validate({ ...legacy, flashCodeRequired: value }));
});

test("sale price is optional THB, preserves free and validates cents for Save and Deploy", () => {
  assert.equal(types.emptySubmission(projectId).salePrice, null);
  const legacy = publishable();
  delete legacy.salePrice;
  for (const deploy of [false, true]) {
    assert.equal(validate(legacy, deploy).salePrice, null);
    for (const salePrice of [null, 0, 0.01, 0.29, 1.1, 19.99, 999999999.99, 1000000000]) {
      const saved = validate({ ...publishable(), salePrice }, deploy);
      assert.equal(saved.salePrice, salePrice);
      assert.equal(validate(JSON.parse(JSON.stringify(saved)), deploy).salePrice, salePrice);
    }
    for (const salePrice of ["", "100", " ", false, [], {}, -0.01, NaN, Infinity, -Infinity, 1000000000.01, 1.001, 0.001, 1.00000000000001]) rejects({ ...publishable(), salePrice }, deploy);
  }
});

test("public project loaders preserve sale price in content for lists, detail and preview", async () => {
  let current = publishable();
  const row = { id: projectId, owner_id: ownerId, status: "published", category: current.category, budget: 123, content_data: current };
  const client = { auth: { getUser: async () => ({ data: { user: { id: ownerId } }, error: null }) }, from(table) {
    const query = {
      select() { return query; }, eq() { return query; },
      order: async () => ({ data: [{ ...row, content_data: current }], error: null }),
      maybeSingle: async () => ({ data: table === "project_drafts" ? { document: current } : { ...row, content_data: current }, error: null }),
    };
    return query;
  } };
  const data = loadModule("../src/lib/data.ts", {
    "server-only": {}, "@/lib/supabase/server": { createClient: async () => client },
    "@/lib/supabase/public": { createPublicClient: () => client },
    "@/lib/submission-validation": validation, "@/lib/submission-types": types,
    "next/cache": { cacheLife: () => {}, cacheTag: () => {} },
  });
  for (const salePrice of [undefined, null, 0, 199.99]) {
    current = { ...publishable(), salePrice };
    if (salePrice === undefined) delete current.salePrice;
    const projects = [
      ...(await data.getProjects()),
      await data.getProjectBySlug(projectId),
      await data.getProjectBySlug(projectId, true),
    ];
    for (const project of projects) {
      assert.equal(project.content.salePrice, salePrice ?? null);
      assert.equal(project.budget, 123, "sale price is not the materials budget");
    }
  }
});

test("highlight is deployment-only, bounded and never falls back to legacy summary", () => {
  const legacy = publishable();
  delete legacy.highlight;
  assert.equal(validate(legacy).highlight, "");
  rejects(legacy, true);
  assert.equal(validate({ ...legacy, highlight: "" }).highlight, "");
  assert.equal(validate({ ...publishable(), highlight: "a".repeat(120) }).highlight.length, 120);
  for (const highlight of ["a".repeat(121), null, 123, "line\nline", "line\u2028line"]) rejects({ ...legacy, highlight });
  rejects({ ...legacy, highlight: "  " }, true);
});

test("combined share title budget includes separator, UTF-16 units, and preserves legacy drafts", () => {
  for (const title of ["a".repeat(47), "😀".repeat(23) + "ก"]) {
    const exact = { ...publishable(), title, highlight: "ข".repeat(50), tags: ["smart-gauge", "บ้านและสวน"] };
    assert.equal(validate(exact, true).highlight, exact.highlight);
    const over = { ...exact, highlight: exact.highlight + "😀" };
    assert.deepEqual(validate(over).tags, exact.tags);
    assert.equal(validate(over).title, title);
    assert.equal(validate(over).highlight, over.highlight);
    assert.throws(() => validate(over, true), /100/);
  }
  const legacy = { ...publishable(), title: "ก".repeat(200), highlight: "ข".repeat(120) };
  assert.equal(validate(legacy).title.length, 200);
  assert.equal(validate(legacy).highlight.length, 120);
  assert.throws(() => validate(legacy, true), /100/);
});

test("video parser constructs allowlisted embed and source URLs, rejecting hostile URLs", () => {
  const { parseVideoUrl } = loadModule("../src/lib/video.ts");
  for (const url of ["https://youtu.be/dQw4w9WgXcQ?t=12", "https://www.youtube.com/watch?feature=share&v=dQw4w9WgXcQ", "https://m.youtube.com/shorts/dQw4w9WgXcQ", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"]) {
    assert.deepEqual(parseVideoUrl(url), { provider: "youtube", embedUrl: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", sourceUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });
  }
  for (const url of ["https://drive.google.com/file/d/abcdefghij_123/view?usp=sharing", "https://drive.google.com/open?id=abcdefghij_123"]) assert.equal(parseVideoUrl(url).embedUrl, "https://drive.google.com/file/d/abcdefghij_123/preview");
  for (const url of ["javascript:alert(1)", "http://youtu.be/dQw4w9WgXcQ", "https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ", "https://youtube.com@evil.test/watch?v=dQw4w9WgXcQ", "https://user@youtube.com/watch?v=dQw4w9WgXcQ", "https://youtube.com:444/watch?v=dQw4w9WgXcQ", "https://youtube.com/watch?v=dQw4w9WgXcQ&v=dQw4w9WgXcQ", "https://youtu.be/short", "https://drive.google.com/drive/folders/abcdefghij", "<iframe src='https://youtu.be/dQw4w9WgXcQ'>", "https://youtu.be/dQw4w9WgXcQ\n"]) assert.equal(parseVideoUrl(url), null, url);
});

test("video blocks preserve order, canonicalize source and distinguish empty Save from Deploy", () => {
  const video = { id: uuid(40), type: "video", url: "https://youtu.be/dQw4w9WgXcQ?t=12" };
  const blocks = [{ id: uuid(41), type: "text", text: "Before" }, video];
  const result = validate({ ...publishable(), blocks }, true);
  assert.deepEqual(result.blocks, [blocks[0], { ...video, url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }]);
  assert.equal(validate({ ...publishable(), blocks: [{ ...video, url: "" }] }).blocks[0].url, "");
  rejects({ ...publishable(), blocks: [{ ...video, url: "" }] }, true);
  for (const change of [{ url: "https://evil.test/video" }, { url: null }, { embedUrl: "https://evil.test/" }, { assetId: uuid(3) }]) rejects({ ...publishable(), blocks: [{ ...video, ...change }] });
});

test("Save accepts an empty document; Deploy independently requires title, tags, summary and cover", () => {
  assert.deepEqual(validate(types.emptySubmission(projectId)), types.emptySubmission(projectId));
  assert.deepEqual(validate(publishable(), true), publishable());
  for (const [field, value] of [["title", "  "], ["tags", []], ["summary", "\n "], ["coverId", null]]) {
    const document = { ...publishable(), [field]: value };
    assert.doesNotThrow(() => validate(document));
    rejects(document, true);
  }
  assert.equal(validate({ ...publishable(), title: "  ชื่อ  " }).title, "ชื่อ");
});

test("gallery tags use OR, combine with search, reset to all and preserve sort without mutating input", () => {
  const { filterProjects } = loadModule("../src/lib/project-filter.ts");
  const projects = [
    { title: "B", summary: "เครื่องมือ", ownerName: "Maker", tags: ["ยานยนต์"], publishedAt: "2026-01-01" },
    { title: "A", summary: "เครื่องมือ", ownerName: "Maker", tags: ["smart-gauge", "อิเล็กทรอนิกส์"], publishedAt: "2026-02-01" },
    { title: "C", summary: "สวน", ownerName: "Maker", tags: ["บ้านและสวน"] },
  ];
  assert.deepEqual(filterProjects(projects, ["ยานยนต์", "smart-gauge"], "", "newest").map(p => p.title), ["A", "B"]);
  assert.deepEqual(filterProjects(projects, ["smart-gauge"], " maker ", "title").map(p => p.title), ["A"]);
  assert.equal(filterProjects(projects, ["smart-gauge"], "สวน", "title").length, 0);
  assert.equal(filterProjects(projects, [], "", "newest").length, 3);
  assert.equal(filterProjects(projects, ["งานพิมพ์ 3D"], "", "title").length, 0);
  assert.deepEqual(projects.map(p => p.title), ["B", "A", "C"]);
});

test("tags support multi-selection, legacy category fallback and explicit empty drafts", () => {
  const legacy = publishable();
  delete legacy.tags;
  assert.deepEqual(validate(legacy).tags, [legacy.category]);
  const multi = validate({ ...publishable(), tags: ["ยานยนต์", "smart-gauge"] }, true);
  assert.deepEqual(multi.tags, ["ยานยนต์", "smart-gauge"]);
  assert.deepEqual(validate({ ...legacy, tags: [] }).tags, []);
  rejects({ ...legacy, tags: [] }, true);
  const smartOnly = { ...publishable(), category: "", tags: ["smart-gauge"] };
  assert.equal(validate(smartOnly, true).category, "อิเล็กทรอนิกส์");
  for (const tags of [null, "smart-gauge", [null], [123], [""], [" smart-gauge"], ["x\nx"], ["a".repeat(101)], ["smart-gauge", "smart-gauge"], Array.from({ length: 101 }, (_, i) => `tag-${i}`)]) rejects({ ...legacy, tags });
});

test("materials preserve numeric data, discard empty rows and reject unsafe URLs or missing names", () => {
  const row = { id: uuid(10), name: " สายไฟ ", quantity: 2, price: 12.5, url: " https://example.invalid/item " };
  const base = types.emptySubmission(projectId);
  assert.deepEqual(validate({ ...base, materials: [row] }).materials, [{ ...row, name: "สายไฟ", url: row.url.trim() }]);
  assert.deepEqual(validate({ ...base, materials: [{ ...row, name: "", url: "", price: 0 }] }).materials, []);
  for (const url of ["javascript:alert(1)", "data:text/html,x", "//example.invalid", "/item", "https://user:pass@example.invalid", "https://example.invalid/a\nb", "https://example.invalid/\\x"]) {
    assert.equal(validExternalUrl(url), false, url);
    rejects({ ...base, materials: [{ ...row, url }] });
  }
  for (const url of ["https://example.invalid/item", "http://example.invalid/item"]) assert.equal(validExternalUrl(url), true);
  for (const change of [{ name: "" }, { quantity: -1 }, { quantity: Infinity }, { quantity: NaN }, { price: -1 }, { price: 1000000001 }]) rejects({ ...base, materials: [{ ...row, ...change }] });
});

test("optional mixed text/image/PDF blocks retain order and validate asset references and kinds", () => {
  const image = asset(3), pdf = asset(4, "guide.pdf", "document"), unused = asset(5);
  const blocks = [{ id: uuid(10), type: "text", text: "## คู่มือ" }, { id: uuid(11), type: "image", assetId: image.id }, { id: uuid(12), type: "file", assetId: pdf.id }];
  const document = { ...types.emptySubmission(projectId), assets: [image, pdf, unused], blocks };
  assert.deepEqual(validate(document).blocks, blocks);
  assert.deepEqual(validate(document).assets, [image, pdf]);
  assert.deepEqual(validate({ ...document, blocks: [] }).assets, []);
  for (const block of [{ ...blocks[1], assetId: uuid(99) }, { ...blocks[1], assetId: pdf.id }, { ...blocks[0], type: "html" }]) rejects({ ...document, blocks: [block] });
  for (const change of [{ coverId: pdf.id }, { galleryIds: [pdf.id] }, { galleryIds: [image.id, image.id] }, { modelIds: [image.id] }, { assets: [image, image] }, { blocks: [blocks[0], blocks[0]] }]) rejects({ ...document, ...change });
  const model = asset(6, "part.stl", "model");
  assert.deepEqual(validate({ ...document, assets: [image, pdf, model], modelIds: [model.id] }).modelIds, [model.id]);
});

test("all five contact channels are optional and unique, with no duplicate row IDs", () => {
  const contacts = ["line", "email", "facebook", "phone", "github"].map((channel, i) => ({ id: uuid(20 + i), channel, value: `contact-${i}` }));
  const document = { ...types.emptySubmission(projectId), contacts };
  assert.deepEqual(validate(document).contacts, contacts);
  rejects({ ...document, contacts: [...contacts, { ...contacts[0], id: uuid(30) }] });
  rejects({ ...document, contacts: [{ ...contacts[0], channel: "other" }] });
  rejects({ ...document, contacts: [contacts[0], { ...contacts[1], id: contacts[0].id }] });
  assert.deepEqual(validate({ ...document, contacts: [{ ...contacts[0], value: "  " }] }).contacts, []);
});

test("upload extension, MIME and exact size limits reject unsafe names and SVG", () => {
  for (const [kind, names, limit] of [
    ["image", ["x.jpg", "x.jpeg", "x.PNG", "x.webp"], 8 * 1024 * 1024],
    ["firmware", ["x.bin"], 16 * 1024 * 1024],
    ["document", ["x.pdf", "x.zip"], 50 * 1024 * 1024],
    ["model", ["x.stl", "x.3mf", "x.zip"], 50 * 1024 * 1024],
  ]) for (const name of names) {
    assert.equal(uploadSpec(name, kind, limit).size, limit);
    for (const size of [0, -1, 1.5, NaN, Infinity, "16", limit + 1]) assert.throws(() => uploadSpec(name, kind, size));
  }
  for (const name of ["../x.png", "a/b.png", "a\\b.png", "x\u0000.png", "x\n.png", "x.svg", "x.html", "x.png.exe", "", "a".repeat(256)]) assert.throws(() => uploadSpec(name, "image", 16), name);
  assert.throws(() => uploadSpec("x.pdf", "image", 16));
  assert.throws(() => uploadSpec("x.png", "unknown", 16));
    for (const kind of ["image", "firmware", "model", "document"]) {
      for (const extension of ["constructor", "__proto__", "toString", "hasOwnProperty"]) assert.throws(() => uploadSpec(`filename.${extension}`, kind, 16));
    }
    for (const kind of ["constructor", "__proto__"]) assert.throws(() => uploadSpec("x.png", kind, 16));
  const image = asset(3);
  rejects({ ...publishable(), assets: [{ ...image, mimeType: "image/svg+xml" }] });
});

test("firmware requires SHA-256 and supported board; cross-project paths cannot be forged", () => {
  const firmware = asset(4, "firmware.bin", "firmware");
  const document = { ...types.emptySubmission(projectId), assets: [firmware], firmwareId: firmware.id, boardId: "esp32-c3-supermini" };
  assert.deepEqual(validate(document).assets, [firmware]);
  for (const sha256 of [null, "", "a".repeat(63), "G".repeat(64)]) rejects({ ...document, assets: [{ ...firmware, sha256 }] });
  for (const boardId of ["", "esp32", "esp32-s3"]) rejects({ ...document, boardId });
  for (const path of [`${ownerId}/${uuid(99)}/${firmware.id}.bin`, `${ownerId}/${projectId}/../${firmware.id}.bin`, `${ownerId}/${projectId}/${uuid(99)}.bin`, `https://example.invalid/${firmware.id}.bin`]) rejects({ ...document, assets: [{ ...firmware, path }] });
});

test("hostile JSON, malformed shapes and circular/non-JSON values are not accepted", () => {
  for (const input of [null, [], "{}", 1, {}, { ...publishable(), version: 2 }, { ...publishable(), extra: true }, { ...publishable(), title: "x\u0000" }, { ...publishable(), assets: [null] }, { ...publishable(), summary: "x".repeat(1048577) }, JSON.parse('{"__proto__":{"polluted":true}}')]) rejects(input);
  const circular = types.emptySubmission(projectId);
  circular.blocks.push(circular);
  rejects(circular);
  rejects({ ...types.emptySubmission(projectId), title: 1n });
  rejects({ ...types.emptySubmission(projectId), title: () => "name" });
  assert.equal({}.polluted, undefined);
});

test("article content prefers Markdown and preserves every legacy step and warning", () => {
  const steps = [
    { id: "s1", projectId: "p1", order: 1, title: "ต่อวงจร", description: "รายละเอียดแรก", safetyNote: "ถอดไฟก่อน" },
    { id: "s2", projectId: "p1", order: 2, title: "ทดสอบ", description: "รายละเอียดที่สอง" },
  ];
  assert.equal(content.projectArticle("## บทความใหม่", steps), "## บทความใหม่");
  const legacy = content.projectArticle(undefined, steps);
  for (const text of ["ต่อวงจร", "รายละเอียดแรก", "ถอดไฟก่อน", "ทดสอบ", "รายละเอียดที่สอง"]) assert.ok(legacy.includes(text));
  assert.equal(content.projectArticle("", []), "");
});

test("article URLs allow web and local files but reject executable URLs", () => {
  for (const url of ["https://example.com/guide.pdf", "http://example.com/image.png", "/images/circuit.svg"]) assert.equal(content.safeContentUrl(url), url);
  for (const url of ["javascript:alert(1)", "data:text/html,x", "//evil.example", "/\\\\evil.example", "https://user:pass@example.com", "https://example.com/\nfile", "ftp://example.com", "not a url", ""]) assert.equal(content.safeContentUrl(url), undefined, url);
});

test("client saves validated documents with same-origin/no-store and uploads prepare → storage → complete", async (t) => {
  const calls = [];
  const prepared = { id: uuid(3), path: `${ownerId}/${projectId}/${uuid(3)}.png`, token: "test-token", mimeType: "image/png" };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, options, body });
    return Response.json(body.action === "prepare" ? prepared : body.action === "prepare-thumbnail" ? { path: `${prepared.path}.thumb.webp`, token: "thumb-token" } : body.action === "complete" ? asset(3) : { document: { ...types.emptySubmission(projectId), ...body.patch }, status: "draft", updatedAt: null });
  });
  const client = loadModule("../src/lib/submission-client.ts", {
    "./submission-types": types, "./submission-validation": validation,
    "./supabase/client": { createClient: () => ({ storage: { from: (bucket) => {
      assert.equal(bucket, "project-assets");
      return { uploadToSignedUrl: async (...args) => { calls.push({ upload: args }); return { error: null }; } };
    } } }) },
  });
  assert.equal((await client.saveSubmission(types.emptySubmission(projectId), false)).status, "draft");
  assert.equal(calls[0].url, "/api/projects");
  assert.equal(calls[0].options.credentials, "same-origin");
  assert.equal(calls[0].options.cache, "no-store");
  assert.equal(calls[0].body.deploy, false);
    assert.deepEqual(calls[0].body.discardAssetIds, []);
  assert.equal(calls[0].options.headers["Content-Type"], "application/json");
  await assert.rejects(client.saveSubmission(types.emptySubmission(projectId), true));
  assert.equal(calls.length, 1);
  const file = new File([new Uint8Array(16)], "cover.png", { type: "image/png" });
  assert.deepEqual(await client.uploadSubmissionAsset(projectId, file, "image"), asset(3));
  assert.equal(calls[1].body.action, "prepare");
  const uploaded = calls[2].upload[2];
  assert.equal(uploaded.type, "image/png");
  assert.deepEqual(await uploaded.arrayBuffer(), await file.arrayBuffer());
  assert.deepEqual(calls[2].upload, [prepared.path, prepared.token, uploaded, { contentType: "image/png", cacheControl: "300", upsert: false }]);
  assert.equal(calls[3].body.action, "prepare-thumbnail");
  assert.equal(calls[3].body.path, prepared.path);
  assert.equal(calls[4].upload[0], `${prepared.path}.thumb.webp`);
  assert.equal(calls[4].upload[3].contentType, "image/webp");
  assert.equal(calls[5].body.action, "complete");
  assert.equal(types.projectAssetUrl(projectId, uuid(3), true), `/api/projects/${projectId}/assets/${uuid(3)}?download=1`);
});

test("client checks an ambiguous failed transfer through trusted finalizer without exposing backend details", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    if (body.action === "complete") return Response.json({ error: "not uploaded" }, { status: 400 });
    return Response.json({ id: uuid(3), path: "test-path", token: "test-token", mimeType: "image/png" });
  });
  const client = loadModule("../src/lib/submission-client.ts", {
    "./submission-validation": validation,
    "./supabase/client": { createClient: () => ({ storage: { from: () => ({ uploadToSignedUrl: async () => ({ error: { message: "INTERNAL_SECRET" } }) }) } }) },
  });
  await assert.rejects(client.uploadSubmissionAsset(projectId, new File([new Uint8Array(16)], "x.png"), "image"), (error) => !error.message.includes("INTERNAL_SECRET"));
  assert.deepEqual(requests.map((body) => body.action), ["prepare", "complete"]);
});

test("real Storage SDK multipart uses canonical MIME and unchanged bytes regardless of browser File.type", async (t) => {
  const bytes = new Uint8Array([80, 75, 3, 4, 0, 255, 42]);
  for (const [name, kind, mime, browserTypes] of [
    ["part.3mf", "model", "model/3mf", ["", "application/octet-stream", "application/vnd.ms-package.3dmanufacturing-3dmodel+xml"]],
    ["part.stl", "model", "model/stl", ["", "application/sla"]],
    ["part.zip", "model", "application/zip", ["application/x-zip-compressed"]],
    ["guide.pdf", "document", "application/pdf", [""]],
    ["cover.png", "image", "image/png", ["image/png"]],
  ]) for (const type of browserTypes) {
    const actions = [];
    let storageUploads = 0;
    const file = new File([bytes], name, { type });
    const spec = uploadSpec(name, kind, file.size);
    const prepared = { id: uuid(3), path: `${ownerId}/${projectId}/${uuid(3)}.${spec.extension}`, token: "test-token", mimeType: mime };
    const expected = { ...prepared, name, size: file.size, kind, sha256: null };
    const sdk = createSupabaseClient("https://storage.example.invalid", "test-key", {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      realtime: { transport: class { constructor() { throw new Error("Unexpected realtime connection"); } } },
      global: { fetch: async (_url, options) => {
        actions.push("storage");
        assert.ok(options.body instanceof FormData);
        const part = options.body.get("");
        const thumbnail = kind === "image" && storageUploads++ === 1;
        assert.equal(part.type, thumbnail ? "image/webp" : mime, `${name}: browser MIME ${type}`);
        if (!thumbnail) assert.deepEqual(new Uint8Array(await part.arrayBuffer()), bytes);
        assert.equal(options.body.get("cacheControl"), thumbnail ? "31536000" : "300");
        assert.equal(new Headers(options.headers).get("x-upsert"), thumbnail ? "true" : "false");
        return Response.json({ Key: `project-assets/${prepared.path}` });
      } },
    });
    t.mock.method(globalThis, "fetch", async (_url, options) => {
      const body = JSON.parse(options.body);
      actions.push(body.action);
      return Response.json(body.action === "prepare" ? prepared : body.action === "prepare-thumbnail" ? { path: `${prepared.path}.thumb.webp`, token: "thumb-token" } : expected);
    });
    const client = loadModule("../src/lib/submission-client.ts", {
      "./submission-validation": validation, "./supabase/client": { createClient: () => sdk },
    });
    assert.deepEqual(await client.uploadSubmissionAsset(projectId, file, kind), expected);
    assert.deepEqual(actions, kind === "image" ? ["prepare", "storage", "prepare-thumbnail", "storage", "complete"] : ["prepare", "storage", "complete"]);
    assert.equal(file.type, type);
    t.mock.restoreAll();
  }
});

test("client Save sends only pruned-away original asset IDs for cleanup", async (t) => {
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body); bodies.push(body);
    return Response.json({ document: { ...original, ...body.patch }, status: "draft", updatedAt: null });
  });
  const client = loadModule("../src/lib/submission-client.ts", { "./submission-validation": validation, "./supabase/client": {} });
  const document = publishable(), unused = asset(4);
  document.assets.push(unused);
  const original = structuredClone(document);
  const record = await client.saveSubmission(document, false, { ...original, assets: [document.assets[0]], title: "Original" });
  assert.deepEqual(bodies[0].discardAssetIds, [unused.id]);
  assert.deepEqual(bodies[0].patch.assets, [document.assets[0]]);
  assert.equal(bodies[0].projectId, projectId);
  assert.equal("id" in bodies[0].patch, false);
  assert.deepEqual(record.document, { ...original, ...bodies[0].patch });
  assert.deepEqual(document, original);
});


test("upload retries finalize on the same path without retransferring successful bytes", async (t) => {
  const actions = []; let transfers = 0; let failComplete = true;
  const prepared = { id: uuid(3), path: `${ownerId}/${projectId}/${uuid(3)}.png`, token: "test-token", mimeType: "image/png" };
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body); actions.push(body.action);
    if (body.action === "prepare") return Response.json(prepared);
    if (body.action === "prepare-thumbnail") return Response.json({ path: `${prepared.path}.thumb.webp`, token: "thumb-token" });
    if (failComplete) return Response.json({ error: "finalizer unavailable" }, { status: 503 });
    assert.equal(body.path, prepared.path); return Response.json(asset(3));
  });
  const client = loadModule("../src/lib/submission-client.ts", {
    "./submission-validation": validation,
    "./supabase/client": { createClient: () => ({ storage: { from: () => ({ uploadToSignedUrl: async () => { transfers++; return { error: null }; } }) } }) },
  });
  const file = new File([new Uint8Array(16)], "cover.png");
  await assert.rejects(client.uploadSubmissionAsset(projectId, file, "image"));
  failComplete = false;
  assert.deepEqual(await client.uploadSubmissionAsset(projectId, file, "image"), asset(3));
  await client.uploadSubmissionAsset(projectId, file, "image");
  assert.equal(transfers, 2, "original and thumbnail upload once each across a finalize retry");
  assert.deepEqual(actions, ["prepare", "prepare-thumbnail", "complete", "complete"]);
});

test("staged local metadata validates references without fabricated remote paths and never passes server validation", () => {
  const doc = { ...publishable(), assets: [] };
  const local = { id: doc.coverId, name: "cover.png", kind: "image", size: 16, mimeType: "image/png" };
  assert.throws(() => validate(doc, true));
  const result = validate(doc, true, [local]);
  assert.equal(result.coverId, local.id);
  assert.deepEqual(result.assets, []);
  assert.throws(() => validate({ ...doc, assets: [local] }, true));
});
