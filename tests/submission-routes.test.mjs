import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import ts from "typescript";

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
const http = loadModule("../src/lib/submission-http.ts", { "./submission-validation": validation });
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const projectId = uuid(1), ownerId = uuid(2), assetId = uuid(3);
const origin = "https://app.example.invalid";
const hash = "a".repeat(64);
const params = (extra = {}) => ({ params: Promise.resolve({ id: projectId, assetId, ...extra }) });
function request(path = "/api/projects", body = {}, headers = {}) {
  return new Request(`${origin}${path}`, { method: "POST", headers: { origin, "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
}
function firmwareDocument() {
  return { ...types.emptySubmission(projectId), title: "Firmware", boardId: "esp32-c3-supermini", firmwareId: assetId,
    assets: [{ id: assetId, name: "firmware.bin", kind: "firmware", size: 16, mimeType: "application/octet-stream", path: `${ownerId}/${projectId}/${assetId}.bin`, sha256: hash }] };
}

// A thenable query builder applies filters before returning data, including a
// simulated RLS visibility boundary for files. No network or Supabase SDK runs.
function harness(options = {}) {
  const state = {
    user: { id: ownerId }, project: { id: projectId, owner_id: ownerId, status: "draft", content_data: null },
    draft: null, files: [], tags: [], calls: [], rpcError: null, queryError: null,
    invokeError: null, invokeData: undefined, cleanupThrows: false,
    queue: [], queueWriteError: null, queueReadError: null, filesReadError: null,
    info: { size: 16, contentType: "application/pdf" }, blob: new Blob([new Uint8Array(16)]),
    infoError: null, storageError: null, packageInvalid: false, integrityInvalid: false, flashBytes: 4194304,
    ...options,
  };
  const bucket = {
    createSignedUploadUrl: async (path, config) => { state.calls.push(["prepare", path, config]); return { data: { token: "test-upload-token" }, error: state.storageError }; },
    info: async (path) => { state.calls.push(["info", path]); return { data: state.info, error: state.infoError }; },
    download: async (path) => { state.calls.push(["download", path]); return { data: state.blob, error: state.storageError }; },
    createSignedUrl: async (...args) => { state.calls.push(["sign", ...args]); return { data: { signedUrl: "https://storage.example.invalid/signed-test" }, error: state.storageError }; },
  };
  const db = {
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
    storage: { from: (name) => { assert.equal(name, "project-assets"); return bucket; } },
        functions: { invoke: async (name, options) => {
          state.calls.push(["invoke", name, structuredClone(options)]);
          assert.equal(name, "finalize-project-asset");
          if (state.cleanupThrows) throw new Error("INTERNAL cleanup");
          const body = options.body;
          const data = state.invokeData === undefined ? (body.action === "cleanup" ? { cleaned: true } : {
            asset: { id: body.id, name: body.name, path: body.path, size: body.size, kind: body.kind, mimeType: validation.uploadSpec(body.name, body.kind, body.size).mimeType, sha256: null },
          }) : state.invokeData;
          if (body.action === "cleanup" && !state.invokeError) state.queue = state.queue.filter(row => row.project_id !== body.projectId || !body.assetIds.includes(row.file_id));
                    return { data, error: state.invokeError };
        } },
    rpc: async (name, args) => {
      state.calls.push(["rpc", name, args]);
      if (!state.rpcError) {
        state.draft = { document: structuredClone(args.p_document), updated_at: "2026-10-17T00:00:00Z" };
        if (args.p_deploy) { state.project.status = "published"; state.project.content_data = structuredClone(args.p_document); }
      }
      return { error: state.rpcError };
    },
    from: (table) => {
      const filters = [], memberships = [], query = { inserted: null, countOnly: false, singleRow: false, window: null, upsertRows: null };
      const result = () => {
        state.calls.push(["query", table, [...filters]]);
        if (state.queryError) return { data: null, error: state.queryError };
        if (query.upsertRows) {
                  state.calls.push(["queue-upsert", structuredClone(query.upsertRows), query.upsertOptions]);
                  if (state.queueWriteError) return { data: null, error: state.queueWriteError };
                  for (const row of query.upsertRows) if (!state.queue.some(item => item.project_id === row.project_id && item.file_id === row.file_id)) state.queue.push({ ...row });
                  return { data: null, error: null };
                }
                if (table === "project_asset_cleanup_queue" && state.queueReadError) return { data: null, error: state.queueReadError };
                if (table === "files" && memberships.length && state.filesReadError) return { data: null, error: state.filesReadError };
                if (query.inserted) {
          if (table === "projects") state.project = { ...query.inserted };
          assert.notEqual(table, "files", "user client must never insert file metadata");
          return { data: { ...query.inserted }, error: null };
        }
        let rows = table === "project_tags" ? state.tags : table === "projects" ? [state.project].filter(Boolean) : table === "project_drafts" ? (state.draft ? [{ project_id: projectId, ...state.draft }] : []) : table === "project_asset_cleanup_queue" ? state.queue : state.files;
        rows = rows.filter((row) => filters.every(([key, value]) => row[key] === value) && memberships.every(([key, values]) => values.includes(row[key])));
        if (table === "project_asset_cleanup_queue") rows = [...rows].sort((a, b) => a.file_id.localeCompare(b.file_id));
        if (query.window) rows = rows.slice(query.window[0], query.window[1] + 1);
        if (table === "files" && state.project?.status !== "published" && state.user?.id !== state.project?.owner_id) rows = [];
        return query.countOnly ? { count: rows.length, data: null, error: null } : { data: query.singleRow ? rows[0] ?? null : rows, error: null };
      };
      Object.assign(query, {
        select: (_columns, config) => { query.countOnly = !!config?.head; return query; },
        eq: (key, value) => { filters.push([key, value]); return query; },
        insert: (row) => { query.inserted = row; return query; },
        in: (key, values) => { memberships.push([key, [...values]]); return query; },
                order: (key) => { assert.equal(key, "file_id"); return query; },
                range: (start, end) => { query.window = [start, end]; state.calls.push(["queue-range", start, end]); return query; },
                upsert: (rows, options) => { assert.equal(table, "project_asset_cleanup_queue"); query.upsertRows = rows; query.upsertOptions = options; return query; },
                maybeSingle: async () => { query.singleRow = true; return result(); }, single: async () => { query.singleRow = true; return result(); },
        then: (resolve, reject) => Promise.resolve(result()).then(resolve, reject),
      });
      return query;
    },
  };
  const server = loadModule("../src/lib/submission-server.ts", {
    "./flash-boards": loadModule("../src/lib/flash-boards.ts"),
    "next/headers": { cookies: async () => ({}) }, "next/cache": { revalidateTag: () => {} }, "./supabase/server": { createClient: async () => db },
    "./submission-types": types, "./submission-validation": validation,
    "./test-flash-package": { validateTestFlashPackage: () => {
      if (state.packageInvalid) throw new Error("INTERNAL_PACKAGE_DETAIL");
      return { flashBytes: state.flashBytes, applicationOffset: 65536, chip: state.chip ?? "ESP32-C3" };
    } },
    "./test-flash-device": { verifyPackageIntegrity: async () => { if (state.integrityInvalid) throw new Error("INTERNAL_INTEGRITY_DETAIL"); } },
  });
  const imports = {
    "@/lib/flash-boards": loadModule("../src/lib/flash-boards.ts"),
    "@/lib/submission-server": server, "@/lib/submission-validation": validation, "@/lib/submission-http": http,
    "@/lib/supabase/server": { createClient: async () => db },
    "next/cache": { revalidatePath: (path) => state.calls.push(["revalidate", path]) },
  };
  return { state, server, db, routes: {
    save: loadModule("../src/app/api/projects/route.ts", imports),
    upload: loadModule("../src/app/api/projects/[id]/assets/route.ts", imports),
    asset: loadModule("../src/app/api/projects/[id]/assets/[assetId]/route.ts", imports),
    firmware: loadModule("../src/app/api/projects/[id]/firmware/route.ts", imports),
  } };
}
test("thumbnail upload capability is owner-scoped and only accepts the asset's own image path", async () => {
  const { server, state, db } = harness();
  const path = `${ownerId}/${projectId}/${assetId}.png`;
  const prepared = await server.prepareAssetThumbnail(projectId, { id: assetId, path });
  assert.deepEqual(prepared, { path: `${path}.thumb.webp`, token: "test-upload-token" });
  assert.deepEqual(state.calls.find(call => call[0] === "prepare"), ["prepare", prepared.path, { upsert: false }]);
  await assert.rejects(server.prepareAssetThumbnail(projectId, { id: assetId, path: `${uuid(99)}/${projectId}/${assetId}.png` }), /ข้อมูลภาพย่อไม่ถูกต้อง|ไม่พบผลงาน/);
  db.auth.getUser = async () => ({ data: { user: null }, error: null });
  await assert.rejects(server.prepareAssetThumbnail(projectId, { id: assetId, path }), /กรุณาเข้าสู่ระบบ/);
});
test("cover thumbnail endpoint serves the stored WebP sidecar without changing the original asset", async () => {
  const { routes, state } = harness({ project: { id: projectId, owner_id: ownerId, status: "published", content_data: {} }, files: [{ id: assetId, project_id: projectId, storage_path: `${ownerId}/${projectId}/${assetId}.jpg`, name: "cover.jpg", kind: "image", is_demo: false, mime_type: "image/jpeg" }] });
  const response = await routes.asset.GET(new Request(`${origin}/api/projects/${projectId}/assets/${assetId}?thumbnail=1`), params());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/webp");
  assert.equal(response.headers.get("cache-control"), "public, max-age=0, s-maxage=300, stale-while-revalidate=60");
  assert.deepEqual(state.calls.filter(call => call[0] === "download").map(call => call[1]), [`${ownerId}/${projectId}/${assetId}.jpg.thumb.webp`]);
});
test("sale price survives Save/Deploy RPC, editor reload and public/preview reads", async () => {
  const { server, state, db } = harness();
  const cover = { id: assetId, name: "cover.png", kind: "image", size: 16, mimeType: "image/png", path: `${ownerId}/${projectId}/${assetId}.png`, sha256: null };
  const base = { ...types.emptySubmission(projectId), title: "Sale", summary: "Description", highlight: "Highlight", category: "อิเล็กทรอนิกส์", tags: ["อิเล็กทรอนิกส์"], coverId: assetId, assets: [cover] };
  for (const salePrice of [null, 0, 199.99]) {
    const input = { ...base, salePrice };
    const saved = await server.saveProjectSubmission(input, false);
    assert.equal(saved.document.salePrice, salePrice);
    const rpc = state.calls.filter(call => call[0] === "rpc").at(-1);
    assert.equal(rpc[1], "save_project_submission");
    assert.equal(rpc[2].p_document.salePrice, salePrice);
    assert.equal(rpc[2].p_deploy, false);
    assert.equal((await server.readableProjectDocument(db, projectId, true)).salePrice, salePrice);
    const before = structuredClone(state.project.content_data);
    await server.saveProjectSubmission({ ...input, salePrice: 12.34 }, false);
    assert.deepEqual(state.project.content_data, before, "Save cannot change the live price");
    await server.saveProjectSubmission(input, true);
    assert.equal(state.project.content_data.salePrice, salePrice);
    assert.equal((await server.readableProjectDocument(db, projectId, false)).salePrice, salePrice);
  }
  const legacy = { ...base };
  delete legacy.salePrice;
  assert.equal((await server.saveProjectSubmission(legacy, false)).document.salePrice, null);
});

async function assertFailure(response, status) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  const body = await response.json();
  assert.equal(typeof body.error, "string");
  assert.doesNotMatch(JSON.stringify(body), /INTERNAL|stack|storage_path|postgres/);
}

test("POST strictly checks Origin, streamed body size, JSON and object shape before backend work", async () => {
  const { routes, state } = harness();
  for (const value of ["", "null", "https://evil.example.invalid", `${origin}.evil.invalid`, `${origin}/`]) await assertFailure(await routes.save.POST(request(undefined, {}, { origin: value })), 403);
  const missing = request(); missing.headers.delete("origin");
  await assertFailure(await routes.save.POST(missing), 403);
  for (const body of ["{bad", "null", "[]", "1", '"text"']) await assertFailure(await routes.save.POST(request(undefined, body)), 400);
  await assertFailure(await routes.save.POST(request(undefined, {}, { "content-type": "text/plain" })), 400);
  const body = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('{"padding":"')); controller.enqueue(new Uint8Array(1100001)); controller.close(); } });
  const large = new Request(`${origin}/api/projects`, { method: "POST", headers: { origin, "content-type": "application/json", "content-length": "1" }, body, duplex: "half" });
  await assertFailure(await routes.save.POST(large), 413);
  await assertFailure(await routes.save.POST(request(undefined, { document: types.emptySubmission(projectId), deploy: "false" })), 400);
  assert.deepEqual(state.calls, []);
});

test("saveProjectSubmission keeps published content/status on Save and returns the saved draft via RPC", async () => {
  const published = { title: "original public document" };
  const { state, server } = harness({ project: { id: projectId, owner_id: ownerId, status: "published", content_data: published } });
  const document = { ...types.emptySubmission(projectId), title: "new private edit" };
  const record = await server.saveProjectSubmission(document, false);
  assert.equal(record.status, "published");
  assert.deepEqual(record.document, document);
  assert.equal(record.updatedAt, "2026-10-17T00:00:00Z");
  assert.deepEqual(state.project.content_data, published);
  assert.deepEqual(state.calls.find(([action]) => action === "rpc"), ["rpc", "save_project_submission", { p_project_id: projectId, p_document: document, p_deploy: false }]);
});

test("POST merges only the requested fields into the current document", async () => {
  const existing = { ...types.emptySubmission(projectId), title: "Keep this", summary: "Keep summary", salePrice: 42 };
  const { routes, state } = harness({ draft: { document: existing, updated_at: null } });
  const response = await routes.save.POST(request(undefined, { projectId, patch: { title: "Changed" }, deploy: false }));
  assert.equal(response.status, 200);
  assert.deepEqual(state.draft.document, { ...existing, title: "Changed" });
  assert.equal(state.draft.document.summary, "Keep summary");
  assert.equal(state.draft.document.salePrice, 42);
});

test("POST authenticates, enforces ownership and sanitizes RPC/backend errors", async () => {
  for (const [options, status] of [
    [{ user: null }, 401],
    [{ project: { id: projectId, owner_id: uuid(99), status: "draft" } }, 404],
    [{ rpcError: { code: "42501", message: "INTERNAL postgres" } }, 403],
    [{ rpcError: { code: "XX000", message: "INTERNAL postgres" } }, 400],
    [{ queryError: { message: "INTERNAL postgres" } }, 503],
  ]) {
    const { routes, state } = harness(options);
    await assertFailure(await routes.save.POST(request(undefined, { document: types.emptySubmission(projectId), deploy: false })), status);
    if (status === 401 || status === 404) assert.ok(!state.calls.some(([action]) => action === "rpc"));
  }
  await assertFailure(http.submissionFailure(new Error("INTERNAL stack")), 503);
});

test("legacy editor and API Save retain category and existing relational tags", async () => {
  const legacy = { ...types.emptySubmission(projectId), category: "ยานยนต์" };
  delete legacy.tags;
  const { server, state } = harness({ draft: { document: legacy, updated_at: null }, tags: [{ project_id: projectId, tags: { name: "ESP32" } }] });
  assert.deepEqual((await server.loadSubmissionForEditor(projectId)).document.tags, ["ยานยนต์", "ESP32"]);
  assert.deepEqual((await server.saveProjectSubmission(legacy, false)).document.tags, ["ยานยนต์", "ESP32"]);
  await server.saveProjectSubmission({ ...legacy, tags: [] }, false);
  assert.deepEqual(state.draft.document.tags, []);
});

test("POST Save and Deploy return actual records and invalidate only appropriate pages", async () => {
  const { routes, state } = harness();
  const document = types.emptySubmission(projectId);
  let response = await routes.save.POST(request(undefined, { document, deploy: false }));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).document, document);
  assert.deepEqual(state.calls.filter(([action]) => action === "revalidate"), [["revalidate", "/account"]]);
  const image = { id: assetId, name: "cover.png", kind: "image", size: 16, mimeType: "image/png", path: `${ownerId}/${projectId}/${assetId}.png`, sha256: null };
  const ready = { ...document, title: "ชื่อ", category: types.PROJECT_CATEGORIES[0], tags: [types.PROJECT_CATEGORIES[0]], summary: "summary", highlight: "Highlight", coverId: assetId, assets: [image] };
  response = await routes.save.POST(request(undefined, { document: ready, deploy: true }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "published");
  assert.deepEqual(state.project.content_data, ready);
  assert.deepEqual(state.calls.filter(([action]) => action === "revalidate").slice(1), [["revalidate", "/account"], ["revalidate", "/"], ["revalidate", `/projects/${projectId}`]]);
});

const uploadBody = (change = {}) => ({ action: "complete", id: assetId, name: "guide.pdf", kind: "document", size: 16, path: `${ownerId}/${projectId}/${assetId}.pdf`, ...change });

test("upload prepare generates an owner/project namespace and disallows overwrite", async () => {
  const { routes, state } = harness();
  const response = await routes.upload.POST(request(undefined, uploadBody({ action: "prepare", path: "forged/path" })), params());
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.ok(validation.isProjectId(result.id));
  assert.equal(result.path, `${ownerId}/${projectId}/${result.id}.pdf`);
  assert.equal(result.mimeType, "application/pdf");
  assert.equal(result.token, "test-upload-token");
  assert.deepEqual(state.calls.find(([action]) => action === "prepare"), ["prepare", result.path, { upsert: false }]);
  assert.equal(state.files.length, 0);
});

test("upload complete validates namespace and returns only the service finalizer's asset", async () => {
  const finalized = { id: assetId, name: "guide.pdf", path: uploadBody().path, size: 16, kind: "document", mimeType: "application/pdf", sha256: null };
  const { routes, state } = harness({ invokeData: { asset: finalized } });
  const response = await routes.upload.POST(request(undefined, uploadBody()), params());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), finalized);
  assert.deepEqual(state.calls.find(([action]) => action === "invoke"), ["invoke", "finalize-project-asset", { body: { ...uploadBody(), action: "finalize", projectId } }]);
  assert.deepEqual(state.files, []);
  assert.ok(!state.calls.some(([action, table]) => ["info", "download"].includes(action) || (action === "query" && table === "files")));
  for (const path of [`${uuid(99)}/${projectId}/${assetId}.pdf`, `${ownerId}/${uuid(99)}/${assetId}.pdf`, "../guide.pdf"]) {
    const fresh = harness();
    await assertFailure(await fresh.routes.upload.POST(request(undefined, uploadBody({ path })), params()), 400);
    assert.ok(!fresh.state.calls.some(([action]) => action === "invoke"));
  }
  for (const options of [{ invokeError: { message: "INTERNAL service" } }, { invokeData: {} }, { invokeData: null }]) {
    const fresh = harness(options);
    await assertFailure(await fresh.routes.upload.POST(request(undefined, uploadBody()), params()), 400);
    assert.deepEqual(fresh.state.files, []);
  }
});

test("upload rejects unauthenticated/foreign owners, invalid routes/actions and file limits", async () => {
  for (const [options, status] of [[{ user: null }, 401], [{ project: { id: projectId, owner_id: uuid(99) } }, 404], [{ files: Array.from({ length: 100 }, () => ({ project_id: projectId })) }, 400]]) {
    const { routes, state } = harness(options);
    await assertFailure(await routes.upload.POST(request(undefined, uploadBody({ action: "prepare" })), params()), status);
    assert.ok(!state.calls.some(([action]) => action === "prepare"));
  }
  const { routes } = harness();
  await assertFailure(await routes.upload.POST(request(undefined, uploadBody()), params({ id: "bad" })), 404);
  await assertFailure(await routes.upload.POST(request(undefined, uploadBody({ action: "delete" })), params()), 400);
  await assertFailure(await routes.upload.POST(request(undefined, uploadBody({ action: "prepare", name: "bad.svg", kind: "image" })), params()), 400);
});

test("completion requires auth/ownership before invoking privileged finalization", async () => {
  for (const [options, status] of [[{ user: null }, 401], [{ project: { id: projectId, owner_id: uuid(99) } }, 404]]) {
    const { routes, state } = harness(options);
    await assertFailure(await routes.upload.POST(request(undefined, uploadBody()), params()), status);
    assert.ok(!state.calls.some(([action]) => action === "invoke"));
  }
});

function fileRow(kind = "document") {
  return { id: assetId, project_id: projectId, storage_path: `${ownerId}/${projectId}/${assetId}.${kind === "image" ? "png" : kind === "firmware" ? "bin" : "pdf"}`, name: kind === "image" ? "cover.png" : kind === "firmware" ? "firmware.bin" : "guide.pdf", kind, mime_type: kind === "image" ? "image/png" : "application/octet-stream", is_demo: false, sha256: hash, size_bytes: 16 };
}

test("asset GET respects database visibility and signs only project-scoped accessible files", async () => {
  for (const options of [{ user: null }, { user: { id: uuid(99) } }, { files: [{ ...fileRow(), project_id: uuid(99) }] }, { files: [{ ...fileRow(), is_demo: true }] }]) {
    const { routes, state } = harness({ files: [fileRow()], ...options });
    await assertFailure(await routes.asset.GET(new Request(`${origin}/api/projects/${projectId}/assets/${assetId}`), params()), 404);
    assert.ok(!state.calls.some(([action]) => action === "sign"));
  }
  for (const kind of ["document", "firmware"]) {
    const row = fileRow(kind);
    const { routes, state } = harness({ files: [row], user: null, project: { id: projectId, owner_id: ownerId, status: "published" } });
    const response = await routes.asset.GET(new Request(`${origin}/api/projects/${projectId}/assets/${assetId}`), params());
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "https://storage.example.invalid/signed-test");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(state.calls.find(([action]) => action === "sign"), ["sign", row.storage_path, 300, kind === "image" ? undefined : { download: row.name }]);
    assert.ok(state.calls.some(([action, table, filters]) => action === "query" && table === "files" && filters.some(([key, value]) => key === "project_id" && value === projectId)));
  }
  for (const download of [false, true]) {
    const { routes, state } = harness({ files: [fileRow("image")] });
    const response = await routes.asset.GET(new Request(`${origin}/${download ? "?download=1" : ""}`), params());
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("location"), null);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
    assert.equal(response.headers.get("cache-control"), download ? "private, no-store" : "private, max-age=86400");
    assert.equal(response.headers.get("vary"), "Cookie");
    assert.equal((await response.arrayBuffer()).byteLength, 16);
    assert.ok(!state.calls.some(([action]) => action === "sign"));
  }
  const failed = harness({ files: [fileRow("image")], storageError: new Error("private detail") });
  await assertFailure(await failed.routes.asset.GET(new Request(origin), params()), 503);
});

test("stored firmware validates package, board capacity, integrity and downloaded size before hashing", async () => {
  for (const options of [{ packageInvalid: true }, { integrityInvalid: true }, { flashBytes: 8388608 }, { info: { size: 15 } }, { info: { size: 4194305 } }, { storageError: { message: "INTERNAL" } }]) {
    const { server, db } = harness(options);
    await assert.rejects(server.validateStoredFirmware(db, fileRow("firmware").storage_path), (error) => error instanceof validation.SubmissionError && !error.message.includes("INTERNAL"));
  }
  const { server, db } = harness();
  const checked = await server.validateStoredFirmware(db, fileRow("firmware").storage_path);
  const expected = Buffer.from(await webcrypto.subtle.digest("SHA-256", new Uint8Array(16))).toString("hex");
  assert.equal(checked.sha256, expected);
  assert.equal(checked.info.flashBytes, 4194304);
});

async function firmwareHarness(options = {}) {
  const digest = Buffer.from(await webcrypto.subtle.digest("SHA-256", new Uint8Array(16))).toString("hex");
  const document = firmwareDocument(); document.assets[0].sha256 = digest;
  const result = harness({ draft: { document }, files: [{ ...fileRow("firmware"), sha256: digest }], ...options });
  return { ...result, document, digest };
}

test("CYD manifest and Save bind the selected board to actual validated chip", async () => {
  const { routes, state, server, document } = await firmwareHarness({ chip: "ESP32" });
  document.boardId = "esp32-cyd";
  state.draft.document = document;
  const response = await routes.firmware.GET(new Request(`${origin}/?preview=1`), params());
  assert.equal(response.status, 200);
  const metadata = await response.json();
  assert.equal(metadata.chip, "ESP32");
  assert.equal(metadata.boardId, "esp32-cyd");
  assert.equal(metadata.board, "ESP32-CYD");
  assert.equal((await server.saveProjectSubmission(document, false)).document.boardId, "esp32-cyd");
  state.chip = "ESP32-C3";
  await assert.rejects(server.saveProjectSubmission(document, false), validation.SubmissionError);
  await assertFailure(await routes.firmware.GET(new Request(`${origin}/?preview=1`), params()), 400);
});

test("private firmware requires owner preview and returns hash-bound project metadata/download", async () => {
  const { routes, state, digest } = await firmwareHarness();
  const get = (query) => routes.firmware.GET(new Request(`${origin}/api/projects/${projectId}/firmware${query}`), params());
  await assertFailure(await get(""), 404);
  let response = await get("?preview=1");
  assert.equal(response.status, 200);
  const metadata = await response.json();
  assert.equal(metadata.scope, "project");
  assert.equal(metadata.sha256, digest);
  assert.equal(metadata.byteLength, 16);
  assert.equal(metadata.boardId, "esp32-c3-supermini");
  assert.equal(metadata.downloadUrl, `/api/projects/${projectId}/firmware?download=1&assetId=${assetId}&preview=1`);
  response = await routes.firmware.GET(new Request(`${origin}${metadata.downloadUrl}`), params());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-disposition"), 'attachment; filename="firmware.bin"');
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array(16));
  state.user = { id: uuid(99) };
  await assertFailure(await get("?preview=1"), 404);
  state.user = null;
  await assertFailure(await get("?preview=1"), 404);
});

test("firmware denies changed IDs/hashes/paths/sizes, demo files and invalid packages", async () => {
  for (const [mutate, status] of [
    [(state) => { state.files[0].sha256 = hash; }, 400],
    [(state) => { state.draft.document.assets[0].sha256 = hash; }, 400],
    [(state) => { state.files[0].storage_path = `other/${projectId}/${assetId}.bin`; }, 404],
    [(state) => { state.files[0].size_bytes = 15; }, 400],
    [(state) => { state.files[0].is_demo = true; }, 404],
    [(state) => { state.packageInvalid = true; }, 400],
    [(state) => { state.integrityInvalid = true; }, 400],
    [(state) => { state.files = []; }, 404],
  ]) {
    const { routes, state } = await firmwareHarness();
    mutate(state);
    await assertFailure(await routes.firmware.GET(new Request(`${origin}/?preview=1&download=1`), params()), status);
  }
  const { routes, state } = await firmwareHarness();
  await assertFailure(await routes.firmware.GET(new Request(`${origin}/?preview=1&assetId=${uuid(99)}`), params()), 409);
  assert.ok(!state.calls.some(([action]) => action === "download"));
});

test("published firmware is public only through a valid deployed document; Save rechecks stored hash", async () => {
  const { routes, state, server, document } = await firmwareHarness();
  const coverId = uuid(4);
  const cover = { id: coverId, name: "cover.png", kind: "image", size: 16, mimeType: "image/png", path: `${ownerId}/${projectId}/${coverId}.png`, sha256: null };
  state.project.status = "published";
  state.project.content_data = { ...document, category: types.PROJECT_CATEGORIES[0], tags: [types.PROJECT_CATEGORIES[0]], summary: "summary", highlight: "Highlight", coverId, assets: [...document.assets, cover] };
  state.user = null;
  assert.equal((await routes.firmware.GET(new Request(`${origin}/`), params())).status, 200);
  state.user = { id: ownerId };
  state.files[0].sha256 = hash;
  await assert.rejects(server.saveProjectSubmission(document, false), validation.SubmissionError);
  assert.ok(!state.calls.some(([action]) => action === "rpc"));
});

test("Save snapshots previous draft/live assets and cleans only unprotected IDs after RPC", async () => {
  const image = (n) => ({ id: uuid(n), name: "cover.png", kind: "image", size: 16, mimeType: "image/png", path: `${ownerId}/${projectId}/${uuid(n)}.png`, sha256: null });
  const kept = image(4), live = image(5), removed = image(6), pending = image(7);
  const document = { ...types.emptySubmission(projectId), coverId: kept.id, assets: [kept] };
  const { state, routes } = harness({
    project: { id: projectId, owner_id: ownerId, status: "published", content_data: { assets: [live] } },
    draft: { document: { assets: [removed, kept, live] } },
        files: [removed, pending, live, kept].map(asset => ({ id: asset.id, project_id: projectId })),
  });
  const response = await routes.save.POST(request(undefined, { document, deploy: false, discardAssetIds: [pending.id, removed.id, kept.id, live.id] }));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).document, document);
  assert.deepEqual(state.calls.find(([action]) => action === "invoke"), ["invoke", "finalize-project-asset", { body: { action: "cleanup", projectId, assetIds: [removed.id, pending.id] } }]);
  assert.ok(state.calls.findIndex(([action]) => action === "queue-upsert") < state.calls.findIndex(([action]) => action === "rpc"));
  assert.ok(state.calls.findIndex(([action]) => action === "rpc") < state.calls.findIndex(([action]) => action === "invoke"));
  assert.deepEqual(state.calls.find(([action]) => action === "queue-upsert"), ["queue-upsert", [{ project_id: projectId, file_id: removed.id }, { project_id: projectId, file_id: pending.id }], { ignoreDuplicates: true, onConflict: "project_id,file_id" }]);
  assert.deepEqual(state.project.content_data.assets, [live]);
});

test("Deploy cleans former live assets even when the saved draft already removed them", async () => {
  const image = n => ({ id: uuid(n), name: `image-${n}.png`, path: `${ownerId}/${projectId}/${uuid(n)}.png`, size: 16, kind: "image", mimeType: "image/png", sha256: null });
  const old = image(10), current = image(11);
  const saved = { ...types.emptySubmission(projectId), title: "Updated", category: "อิเล็กทรอนิกส์", tags: ["อิเล็กทรอนิกส์"], summary: "Updated summary", highlight: "Highlight", coverId: current.id, assets: [current] };
  const live = { ...saved, title: "Live", coverId: old.id, assets: [old] };
  const { state, server } = harness({ project: { id: projectId, owner_id: ownerId, status: "published", content_data: live }, draft: { document: saved, updated_at: "2026-10-17T00:00:00Z" }, files: [{ id: old.id, project_id: projectId }] });
  await server.saveProjectSubmission(saved, true);
  assert.deepEqual(state.project.content_data, saved);
  assert.deepEqual(state.calls.find(([action]) => action === "invoke"), ["invoke", "finalize-project-asset", { body: { action: "cleanup", projectId, assetIds: [old.id] } }]);
});

test("discard IDs default to empty, validate before backend calls and never run cleanup on failed Save", async () => {
  for (const discardAssetIds of [{}, "bad", ["bad"], [null], Array(101).fill(assetId)]) {
    const { routes, state } = harness();
    await assertFailure(await routes.save.POST(request(undefined, { document: types.emptySubmission(projectId), deploy: false, discardAssetIds })), 400);
    assert.deepEqual(state.calls, []);
  }
  const fresh = harness();
  assert.equal((await fresh.routes.save.POST(request(undefined, { document: types.emptySubmission(projectId), deploy: false }))).status, 200);
  assert.deepEqual(fresh.state.calls.find(([action]) => action === "invoke"), ["invoke", "finalize-project-asset", { body: { action: "cleanup", projectId, assetIds: [] } }]);
  const failed = harness({ rpcError: { message: "INTERNAL" } });
  await assertFailure(await failed.routes.save.POST(request(undefined, { document: types.emptySubmission(projectId), deploy: false, discardAssetIds: [assetId] })), 400);
  assert.ok(!failed.state.calls.some(([action]) => action === "invoke"));
});

test("cleanup errors or throws cannot turn a successful Save into a failure", async (t) => {
  const warnings = [];
  t.mock.method(console, "warn", (...args) => warnings.push(args));
  for (const options of [{ invokeError: { message: "INTERNAL" } }, { cleanupThrows: true }]) {
    const { routes, state } = harness(options);
    const document = { ...types.emptySubmission(projectId), title: "saved despite cleanup" };
    const response = await routes.save.POST(request(undefined, { document, deploy: false, discardAssetIds: [assetId] }));
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).document, document);
    assert.deepEqual(state.draft.document, document);
  }
  assert.equal(warnings.length, 2);
  assert.doesNotMatch(JSON.stringify(warnings), /INTERNAL/);
});

test("durable cleanup retries queued IDs on later Save after invoke error or throw", async (t) => {
  t.mock.method(console, "warn", () => {});
  for (const options of [{ invokeError: { message: "INTERNAL unavailable" } }, { cleanupThrows: true }]) {
    const { state, server } = harness({ files: [{ id: assetId, project_id: projectId }], ...options });
    const document = types.emptySubmission(projectId);
    assert.deepEqual((await server.saveProjectSubmission(document, false, [assetId])).document, document);
    assert.deepEqual(state.queue, [{ project_id: projectId, file_id: assetId }]);
    state.invokeError = null; state.cleanupThrows = false; state.calls = [];
    assert.deepEqual((await server.saveProjectSubmission(document, false)).document, document);
    assert.deepEqual(state.calls.find(([action]) => action === "invoke")[2].body.assetIds, [assetId]);
    assert.ok(!state.calls.some(([action]) => action === "queue-upsert"));
    assert.deepEqual(state.queue, []);
  }
});

test("cleanup staging fails closed before Save RPC and only queues existing project files", async () => {
  for (const options of [{ filesReadError: { message: "INTERNAL" } }, { queueWriteError: { message: "INTERNAL" } }]) {
    const { routes, state } = harness({ files: [{ id: assetId, project_id: projectId }], ...options });
    await assertFailure(await routes.save.POST(request(undefined, { document: types.emptySubmission(projectId), deploy: false, discardAssetIds: [assetId] })), 503);
    assert.ok(!state.calls.some(([action]) => ["rpc", "invoke"].includes(action)));
    assert.equal(state.draft, null);
  }
  const { state, server } = harness({ files: [{ id: assetId, project_id: uuid(99) }, { id: uuid(4), project_id: projectId }] });
  await server.saveProjectSubmission(types.emptySubmission(projectId), false, [assetId, uuid(4), uuid(5)]);
  assert.deepEqual(state.calls.find(([action]) => action === "queue-upsert")[1], [{ project_id: projectId, file_id: uuid(4) }]);
});

test("post-save queue read failure preserves Save and retries on the next Save", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { state, server } = harness({ queue: [{ project_id: projectId, file_id: assetId }], queueReadError: { message: "INTERNAL" } });
  const document = types.emptySubmission(projectId);
  assert.deepEqual((await server.saveProjectSubmission(document, false)).document, document);
  assert.ok(!state.calls.some(([action]) => action === "invoke"));
  assert.equal(state.queue.length, 1);
  state.queueReadError = null;
  await server.saveProjectSubmission(document, false);
  assert.deepEqual(state.calls.find(([action]) => action === "invoke")[2].body.assetIds, [assetId]);
});

test("cleanup queue pagination reads all project IDs before invoking batches of at most 100", async () => {
  const ids = Array.from({ length: 205 }, (_, i) => uuid(1000 + i));
  const { state, server } = harness({ queue: [...ids].reverse().map(file_id => ({ project_id: projectId, file_id })).concat({ project_id: uuid(99), file_id: uuid(9999) }) });
  await server.saveProjectSubmission(types.emptySubmission(projectId), false);
  assert.deepEqual(state.calls.filter(([action]) => action === "queue-range"), [["queue-range", 0, 99], ["queue-range", 100, 199], ["queue-range", 200, 299]]);
  const invokes = state.calls.filter(([action]) => action === "invoke");
  assert.deepEqual(invokes.map(call => call[2].body.assetIds.length), [100, 100, 5]);
  assert.deepEqual(invokes.flatMap(call => call[2].body.assetIds), ids);
  assert.ok(state.calls.findLastIndex(([action]) => action === "queue-range") < state.calls.findIndex(([action]) => action === "invoke"));
  assert.deepEqual(state.queue, [{ project_id: uuid(99), file_id: uuid(9999) }]);
});

for (const [boardId, chip, flashBytes, name] of [["esp32-devkit", "ESP32", 4194304, "ESP32 DevKit / WROOM-32"], ["esp32-s3-n16r8", "ESP32-S3", 16777216, "ESP32-S3 N16R8"]]) test(`${boardId}: Save, publish validation and firmware manifest preserve board and capacity`, async () => {
  const { routes, state, server, document } = await firmwareHarness({ chip, flashBytes });
  document.boardId = boardId;
  state.draft.document = document;
  const response = await routes.firmware.GET(new Request(`${origin}/?preview=1`), params());
  assert.equal(response.status, 200);
  const metadata = await response.json();
  assert.equal(metadata.chip, chip);
  assert.equal(metadata.boardId, boardId);
  assert.equal(metadata.board, name);
  assert.equal(metadata.flashBytes, flashBytes);
  assert.equal((await server.saveProjectSubmission(document, false)).document.boardId, boardId);
  const coverId = uuid(4);
  const cover = { id: coverId, name: "cover.png", kind: "image", size: 16, mimeType: "image/png", path: `${ownerId}/${projectId}/${coverId}.png`, sha256: null };
  const ready = { ...document, category: types.PROJECT_CATEGORIES[0], tags: [types.PROJECT_CATEGORIES[0]], summary: "summary", highlight: "Highlight", coverId, assets: [...document.assets, cover] };
  const published = await routes.save.POST(request(undefined, { document: ready, deploy: true }));
  assert.equal(published.status, 200);
  assert.equal((await published.json()).status, "published");
  state.user = null;
  const publicManifest = await routes.firmware.GET(new Request(`${origin}/`), params());
  assert.equal(publicManifest.status, 200);
  assert.equal((await publicManifest.json()).boardId, boardId);
  state.user = { id: ownerId };
  state.flashBytes = flashBytes === 16777216 ? 4194304 : 16777216;
  await assert.rejects(server.saveProjectSubmission(document, false), validation.SubmissionError);
  await assertFailure(await routes.firmware.GET(new Request(`${origin}/?preview=1`), params()), 400);
});
