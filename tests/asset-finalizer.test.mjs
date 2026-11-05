import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import SparkMD5 from "spark-md5";
import ts from "typescript";

function loadModule(path, imports = {}, globals = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const testModule = { exports: {} };
  new Function("require", "module", "exports", ...Object.keys(globals), outputText)((name) => {
    if (!(name in imports)) throw new Error(`Unexpected import: ${name}`);
    return imports[name];
  }, testModule, testModule.exports, ...Object.values(globals));
  return testModule.exports;
}
const packageModule = loadModule("../supabase/functions/finalize-project-asset/test-flash-package.ts");
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ownerId = uuid(1), projectId = uuid(2), assetId = uuid(3);
const serviceKey = "fake-service-key-never-return";
const png = () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0, 0, 0, 0, 0]);
function body(change = {}) {
  return { action: "finalize", projectId, id: assetId, name: "cover.png", kind: "image", size: 16, path: `${ownerId}/${projectId}/${assetId}.png`, ...change };
}
function request(value = body(), headers = {}) {
  return new Request("https://edge.example.invalid/finalize-project-asset", { method: "POST", headers: { authorization: "Bearer fake-user-token", "content-type": "application/json", ...headers }, body: typeof value === "string" ? value : JSON.stringify(value) });
}
function harness(options = {}) {
  const state = { user: { id: ownerId }, owner: ownerId, calls: [], authError: null, projectError: null, rpcError: null,
    existing: null, info: { size: 16, contentType: "image/png" }, blob: new Blob([png()]), infoError: null, downloadError: null,
    cleanupRows: [], tombstones: [], removeError: null, pendingError: null, markError: null, ...options };
      state.tombstones = state.tombstones.map(row => ({ project_id: projectId, storage_removed_at: null, ...row }));
  const admin = {
    auth: { getUser: async (token) => { state.calls.push(["auth", token]); return { data: { user: state.user }, error: state.authError }; } },
    from: (table) => {
      const filters = [], memberships = [];
      let update = null, limit = Infinity;
      const matches = row => filters.every(([key, value]) => row[key] === value) && memberships.every(([key, values]) => values.includes(row[key]));
      const result = () => {
        assert.equal(table, "retired_project_assets");
        state.calls.push([update ? "mark" : "pending", structuredClone(filters), structuredClone(memberships), update, limit]);
        if (update) {
          if (state.markError) return { error: state.markError };
          for (const row of state.tombstones.filter(matches)) Object.assign(row, update);
          return { error: null };
        }
        if (state.pendingError) return { data: null, error: state.pendingError };
        return { data: state.tombstones.filter(matches).sort((a, b) => a.id.localeCompare(b.id)).slice(0, limit).map(row => ({ ...row })), error: null };
      };
      const query = {
        select: () => query,
        eq: (key, value) => { filters.push([key, value]); return query; },
                is: (key, value) => { filters.push([key, value]); return query; },
                in: (key, values) => { memberships.push([key, [...values]]); return query; },
                order: (key) => { assert.equal(key, "id"); return query; },
                limit: (value) => { limit = value; return query; },
                update: (value) => { update = value; return query; },
                then: (resolve, reject) => Promise.resolve().then(result).then(resolve, reject),
        maybeSingle: async () => {
          state.calls.push(["query", table, filters]);
          assert.ok(["projects", "files"].includes(table));
          return table === "projects" ? { data: state.owner ? { owner_id: state.owner } : null, error: state.projectError } : { data: state.existing, error: null };
        },
        insert: () => assert.fail("Edge must register via service RPC, not insert directly"),
      };
      return query;
    },
    rpc: async (name, args) => {
      state.calls.push(["rpc", name, structuredClone(args)]);
      assert.ok(["register_project_asset", "cleanup_project_assets"].includes(name));
      if (name === "cleanup_project_assets" && !state.rpcError) {
              for (const row of state.cleanupRows) if (!state.tombstones.some(item => item.id === row.id && item.project_id === projectId)) state.tombstones.push({ project_id: projectId, storage_removed_at: null, ...row });
            }
            return { data: name === "register_project_asset" ? args.p_asset : state.cleanupRows, error: state.rpcError };
    },
    storage: { from: (bucket) => {
      assert.equal(bucket, "project-assets");
      return {
        info: async (path) => { state.calls.push(["info", path]); return { data: state.info, error: state.infoError }; },
        download: async (path) => { state.calls.push(["download", path]); return { data: state.blob, error: state.downloadError }; },
        remove: async (paths) => { state.calls.push(["remove", paths]); return { error: state.removeError }; },
      };
    } },
  };
  let handler;
  loadModule("../supabase/functions/finalize-project-asset/index.ts", {
    "@supabase/supabase-js": { createClient: (...args) => { state.calls.push(["client", ...args]); return admin; } },
    "spark-md5": SparkMD5,
    "./test-flash-package.ts": packageModule,
  }, { Deno: { env: { get: (key) => ({ SUPABASE_URL: "https://backend.example.invalid", SUPABASE_SERVICE_ROLE_KEY: serviceKey })[key] }, serve: (callback) => { handler = callback; } } });
  assert.equal(typeof handler, "function");
  return { state, handler };
}
async function failure(response, status) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  const result = await response.json();
  assert.equal(typeof result.error, "string");
  assert.doesNotMatch(JSON.stringify(result), /INTERNAL|fake-service-key|stack|postgres/);
}
const noRpc = (state) => assert.ok(!state.calls.some(([action]) => action === "rpc"));

// Synthetic merged C3 package: real parser, XOR, image SHA and partition MD5.
// All bytes are generated in memory; no firmware fixture or device is needed.
function firmwareBytes(chip = "ESP32-C3", full = false) {
  const bytes = new Uint8Array(full ? (chip === "ESP32-S3" ? 16777216 : 4194304) : 0x10050).fill(255);
  const view = new DataView(bytes.buffer);
  for (const offset of [chip === "ESP32" ? 0x1000 : 0, 0x10000]) {
    bytes.fill(0, offset, offset + 80);
    bytes[offset] = 0xe9; bytes[offset + 1] = 1; bytes[offset + 3] = chip === "ESP32-S3" ? 0x40 : 0x20;
    view.setUint16(offset + 12, chip === "ESP32" ? 0 : chip === "ESP32-S3" ? 9 : 5, true);
    bytes[offset + 23] = 1;
    view.setUint32(offset + 28, 4, true);
    bytes.set([1, 2, 3, 4], offset + 32);
    bytes[offset + 47] = 0xef ^ 1 ^ 2 ^ 3 ^ 4;
    bytes.set(createHash("sha256").update(bytes.slice(offset, offset + 48)).digest(), offset + 48);
  }
  bytes.fill(0, 0x8000, 0x8020);
  view.setUint16(0x8000, 0x50aa, true);
  view.setUint32(0x8004, 0x10000, true);
  view.setUint32(0x8008, 0x10000, true);
  view.setUint16(0x8020, 0xebeb, true);
  bytes.set(createHash("md5").update(bytes.slice(0x8000, 0x8020)).digest(), 0x8030);
  assert.equal(packageModule.validateTestFlashPackage(bytes).flashBytes, chip === "ESP32-S3" ? 16777216 : 4194304);
  return bytes;
}
function firmwareOptions(bytes) {
  return { info: { size: bytes.length, contentType: "application/octet-stream" }, blob: new Blob([bytes]) };
}
function firmwareBody(bytes) {
  return body({ name: "firmware.bin", kind: "firmware", size: bytes.length, path: `${ownerId}/${projectId}/${assetId}.bin` });
}

test("Edge rejects missing/malformed bearer and invalid users before project queries or RPC", async () => {
  for (const authorization of ["", "Basic fake", "Bearer", "Bearer one two"]) {
    const { handler, state } = harness();
    await failure(await handler(request(body(), { authorization })), 401);
    assert.deepEqual(state.calls, []);
  }
  const missing = harness(), req = request(); req.headers.delete("authorization");
  await failure(await missing.handler(req), 401);
  assert.deepEqual(missing.state.calls, []);
  for (const options of [{ user: null }, { authError: { message: "INTERNAL auth" } }]) {
    const { handler, state } = harness(options);
    await failure(await handler(request()), 401);
    assert.deepEqual(state.calls.filter(([action]) => action === "auth"), [["auth", "fake-user-token"]]);
    noRpc(state);
    assert.ok(!state.calls.some(([action]) => action === "query"));
  }
});

test("Edge independently verifies project ownership; client owner IDs cannot authorize a request", async () => {
  for (const options of [{ owner: uuid(99) }, { owner: null }, { user: { id: uuid(99) } }]) {
    const { handler, state } = harness(options);
    await failure(await handler(request(body({ ownerId, userId: ownerId }))), 404);
    noRpc(state);
    assert.ok(!state.calls.some(([action]) => action === "info"));
  }
  const { handler, state } = harness();
  const response = await handler(request(body({ ownerId: uuid(99), userId: uuid(99) })));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.asset.path, body().path);
  const call = state.calls.find(([action]) => action === "rpc");
  assert.equal(call[2].p_owner_id, ownerId);
  assert.equal(call[2].p_project_id, projectId);
  assert.deepEqual(state.calls.find(([action]) => action === "client").slice(1), ["https://backend.example.invalid", serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }]);
  assert.ok(!JSON.stringify(result).includes(serviceKey));
});

test("Edge registers only after actual image magic and stored metadata verification", async () => {
  const images = [
    ["cover.png", "image/png", png()],
    ["cover.jpg", "image/jpeg", new Uint8Array([255, 216, 255, 0])],
    ["cover.webp", "image/webp", new TextEncoder().encode("RIFF1234WEBP")],
  ];
  for (const [name, mimeType, bytes] of images) {
    const { handler, state } = harness({ info: { size: bytes.length, contentType: mimeType }, blob: new Blob([bytes]) });
    const input = body({ name, size: bytes.length, path: `${ownerId}/${projectId}/${assetId}.${name.split(".").at(-1)}` });
    const response = await handler(request(input));
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.asset, { id: assetId, name, path: input.path, size: bytes.length, mimeType, kind: "image", sha256: null });
    const actions = state.calls.map(([action]) => action);
    assert.ok(actions.indexOf("info") < actions.indexOf("download"));
    assert.ok(actions.indexOf("download") < actions.indexOf("rpc"));
    assert.deepEqual(state.calls.find(([action]) => action === "rpc"), ["rpc", "register_project_asset", { p_owner_id: ownerId, p_project_id: projectId, p_asset: result.asset }]);
  }
  for (const options of [
    { blob: new Blob([new Uint8Array(16)]) }, { blob: new Blob([png().slice(0, 8)]) },
    { info: { size: 15, contentType: "image/png" } }, { info: { size: 16, contentType: "image/svg+xml" } },
    { infoError: { message: "INTERNAL storage" } }, { downloadError: { message: "INTERNAL storage" } },
  ]) {
    const { handler, state } = harness(options);
    await failure(await handler(request()), 400);
    noRpc(state);
  }
});

test("Edge validates real firmware structure, SHA and MD5 before registration and computes trusted hash", async () => {
  const bytes = firmwareBytes();
  const { handler, state } = harness(firmwareOptions(bytes));
  const response = await handler(request(firmwareBody(bytes)));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.asset.sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(state.calls.find(([action]) => action === "rpc")[1], "register_project_asset");
  for (const mutate of [
    (b) => { b[0] = 0; }, // image magic
    (b) => { b[12] = 0; }, // wrong chip
    (b) => { b[48] ^= 1; }, // bootloader SHA
    (b) => { b[0x10030] ^= 1; }, // application SHA
    (b) => { b[0x8030] ^= 1; }, // partition MD5
    (b) => { b[3] = 0x30; }, // valid 8 MiB structure, wrong board capacity
  ]) {
    const corrupt = bytes.slice(); mutate(corrupt);
    const fresh = harness(firmwareOptions(corrupt));
    await failure(await fresh.handler(request(firmwareBody(corrupt))), 400);
    noRpc(fresh.state);
  }
});

test("Edge accepts classic ESP32 merged/full backup and checks SHA at 0x1000 independently", async () => {
  for (const full of [false, true]) {
    const bytes = firmwareBytes("ESP32", full);
    const { handler } = harness(firmwareOptions(bytes));
    const response = await handler(request(firmwareBody(bytes)));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).asset.sha256, createHash("sha256").update(bytes).digest("hex"));
    bytes[0x1030] ^= 1;
    const invalid = harness(firmwareOptions(bytes));
    await failure(await invalid.handler(request(firmwareBody(bytes))), 400);
    noRpc(invalid.state);
  }
});

test("Edge rejects forged paths, SVG and prototype extension/kind names before registration", async () => {
  for (const change of [
    { path: `${uuid(99)}/${projectId}/${assetId}.png` }, { path: `${ownerId}/${uuid(99)}/${assetId}.png` },
    { name: "../cover.png" }, { name: "cover.svg" }, { name: "filename.constructor" }, { name: "filename.__proto__" },
    { kind: "constructor" }, { kind: "__proto__" }, { size: 0 }, { size: 8 * 1024 * 1024 + 1 },
  ]) {
    const { handler, state } = harness();
    await failure(await handler(request(body(change))), 400);
    noRpc(state);
    assert.ok(!state.calls.some(([action]) => action === "info"));
  }
});

test("Edge idempotent completion only returns matching existing registration", async () => {
  const existing = { id: assetId, project_id: projectId, name: "cover.png", kind: "image", storage_path: body().path, size_bytes: 16, mime_type: "image/png", sha256: null };
  const { handler, state } = harness({ existing });
  assert.equal((await handler(request())).status, 200);
  noRpc(state);
  assert.ok(!state.calls.some(([action]) => action === "download"));
  for (const change of [{ project_id: uuid(99) }, { storage_path: "foreign/path" }, { name: "other.png" }, { size_bytes: 15 }, { mime_type: "text/html" }, { kind: "document" }]) {
    const fresh = harness({ existing: { ...existing, ...change } });
    await failure(await fresh.handler(request()), 409);
    noRpc(fresh.state);
  }
});

test("Edge cleanup drains reference-checked tombstones, never all requested IDs", async () => {
  const path = body().path;
  const { handler, state } = harness({ cleanupRows: [{ id: assetId, path }] });
  const response = await handler(request({ action: "cleanup", projectId, assetIds: [assetId, uuid(4), assetId], ownerId: uuid(99) }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { cleaned: true });
  assert.deepEqual(state.calls.find(([action]) => action === "rpc"), ["rpc", "cleanup_project_assets", { p_owner_id: ownerId, p_project_id: projectId, p_asset_ids: [assetId, uuid(4)] }]);
  assert.deepEqual(state.calls.find(([action]) => action === "remove"), ["remove", [path, `${path}.thumb.webp`]]);
  assert.ok(state.calls.findIndex(([action]) => action === "rpc") < state.calls.findIndex(([action]) => action === "remove"));
  const protectedOnly = harness({ cleanupRows: [] });
  assert.equal((await protectedOnly.handler(request({ action: "cleanup", projectId, assetIds: [assetId] }))).status, 200);
  assert.ok(!protectedOnly.state.calls.some(([action]) => action === "remove"));
  for (const row of [
    { id: uuid(99), path }, { id: assetId, path: `${uuid(99)}/${projectId}/${assetId}.png` },
    { id: assetId, path: `${ownerId}/${uuid(99)}/${assetId}.png` },
    { id: assetId, path: `${ownerId}/${projectId}/${assetId}.svg` }, { id: assetId, path: `${path}/../x` },
  ]) {
    const fresh = harness({ tombstones: [row] });
    await failure(await fresh.handler(request({ action: "cleanup", projectId, assetIds: [assetId] })), 503);
    assert.ok(!fresh.state.calls.some(([action]) => action === "remove"));
  }
});

test("Edge methods/body limits/JSON and cleanup ID limits fail closed without RPC", async () => {
  for (const method of ["GET", "PUT", "DELETE", "OPTIONS"]) {
    const { handler, state } = harness();
    await failure(await handler(new Request("https://edge.example.invalid/", { method })), 405);
    assert.deepEqual(state.calls, []);
  }
  for (const input of ["{bad", "null", "[]", "1", { action: "invalid", projectId }, { action: "cleanup", projectId, assetIds: ["bad"] }, { action: "cleanup", projectId, assetIds: Array(101).fill(assetId) }, { action: "cleanup", projectId, assetIds: {} }]) {
    const { handler, state } = harness();
    await failure(await handler(request(input)), 400);
    noRpc(state);
  }
  for (const req of [request({}, { "content-length": "16385" }), request("x".repeat(16385), { "content-length": "1" }), new Request("https://edge.example.invalid/", { method: "POST", headers: { authorization: "Bearer fake-user-token" } })]) {
    const { handler, state } = harness();
    await failure(await handler(req), req.body ? 413 : 400);
    noRpc(state);
  }
  const { handler, state } = harness();
  assert.equal((await handler(request({ action: "cleanup", projectId, assetIds: [] }))).status, 200);
  noRpc(state);
});

test("Edge never leaks service/backend details when RPC or storage cleanup fails", async () => {
  const failedRegister = harness({ rpcError: { message: `INTERNAL postgres ${serviceKey}` } });
  await failure(await failedRegister.handler(request()), 400);
  for (const options of [{ rpcError: { message: `INTERNAL ${serviceKey}` } }, { cleanupRows: [{ id: assetId, path: body().path }], removeError: { message: `INTERNAL ${serviceKey}` } }]) {
    const { handler } = harness(options);
    await failure(await handler(request({ action: "cleanup", projectId, assetIds: [assetId] })), 503);
  }
});

test("Edge retries failed physical removal from tombstones with empty IDs and no cleanup RPC", async () => {
  const path = body().path;
  const { state, handler } = harness({ cleanupRows: [{ id: assetId, path }], removeError: { message: "INTERNAL storage" } });
  await failure(await handler(request({ action: "cleanup", projectId, assetIds: [assetId] })), 503);
  assert.equal(state.tombstones.length, 1);
  assert.equal(state.tombstones[0].storage_removed_at, null);
  assert.ok(!state.calls.some(([action]) => action === "mark"));
  state.removeError = null; state.calls = [];
  const response = await handler(request({ action: "cleanup", projectId, assetIds: [] }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { cleaned: true });
  noRpc(state);
  assert.deepEqual(state.calls.find(([action]) => action === "remove"), ["remove", [path, `${path}.thumb.webp`]]);
  assert.ok(Number.isFinite(Date.parse(state.tombstones[0].storage_removed_at)));
  const mark = state.calls.find(([action]) => action === "mark");
  assert.deepEqual(mark[1], [["project_id", projectId], ["storage_removed_at", null]]);
  assert.deepEqual(mark[2], [["id", [assetId]]]);
  assert.ok(state.calls.findIndex(([action]) => action === "remove") < state.calls.findIndex(([action]) => action === "mark"));
  state.calls = [];
  assert.equal((await handler(request({ action: "cleanup", projectId, assetIds: [] }))).status, 200);
  assert.ok(!state.calls.some(([action]) => ["remove", "mark", "rpc"].includes(action)));
});

test("Edge retries removal after marking fails, but never marks when storage remove fails", async () => {
  const { state, handler } = harness({ tombstones: [{ id: assetId, path: body().path }], markError: { message: "INTERNAL" } });
  await failure(await handler(request({ action: "cleanup", projectId, assetIds: [] })), 503);
  assert.equal(state.tombstones[0].storage_removed_at, null);
  assert.equal(state.calls.filter(([action]) => action === "remove").length, 1);
  state.markError = null;
  assert.equal((await handler(request({ action: "cleanup", projectId, assetIds: [] }))).status, 200);
  assert.equal(state.calls.filter(([action]) => action === "remove").length, 2);
  assert.ok(state.tombstones[0].storage_removed_at);
});

test("Edge empty IDs drain only pending project tombstones in batches, including older unrelated IDs", async () => {
  const pending = Array.from({ length: 105 }, (_, i) => ({ id: uuid(100 + i), path: `${ownerId}/${projectId}/${uuid(100 + i)}.png` }));
  const ignored = [
    { id: uuid(999), path: "foreign/path", project_id: uuid(99) },
    { id: uuid(998), path: "already/removed", storage_removed_at: "2026-10-17T00:00:00Z" },
  ];
  const { state, handler } = harness({ tombstones: [...pending, ...ignored] });
  assert.equal((await handler(request({ action: "cleanup", projectId, assetIds: [] }))).status, 200);
  noRpc(state);
  const removes = state.calls.filter(([action]) => action === "remove");
  assert.deepEqual(removes.map(call => call[1].length), [200, 10]);
  assert.deepEqual(removes.flatMap(call => call[1]), pending.flatMap(row => [row.path, `${row.path}.thumb.webp`]));
  assert.ok(state.tombstones.slice(0, 105).every(row => row.storage_removed_at));
  assert.equal(state.tombstones[105].storage_removed_at, null);
  assert.equal(state.tombstones[106].storage_removed_at, ignored[1].storage_removed_at);
});

test("Edge validates tombstone paths even when empty IDs skip metadata RPC, and fails closed on pending query errors", async () => {
  for (const options of [
    { tombstones: [{ id: assetId, path: `${ownerId}/${uuid(99)}/${assetId}.png` }] },
    { tombstones: [{ id: assetId, path: `${uuid(99)}/${projectId}/${assetId}.png` }] },
    { pendingError: { message: "INTERNAL" } },
  ]) {
    const { state, handler } = harness(options);
    await failure(await handler(request({ action: "cleanup", projectId, assetIds: [] })), 503);
    noRpc(state);
    assert.ok(!state.calls.some(([action]) => ["remove", "mark"].includes(action)));
  }
});

test("Edge S3 16MB original and sparse export validate hashes at offset zero; oversized and mismatched headers fail", async () => {
  for (const full of [false, true]) {
    const bytes = firmwareBytes("ESP32-S3", full);
    const { handler, state } = harness(firmwareOptions(bytes));
    const response = await handler(request(firmwareBody(bytes)));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).asset.sha256, createHash("sha256").update(bytes).digest("hex"));
    bytes[0x30] ^= 1;
    const corrupt = harness(firmwareOptions(bytes));
    await failure(await corrupt.handler(request(firmwareBody(bytes))), 400);
    noRpc(corrupt.state);
    assert.ok(state.calls.some(call => call[0] === "rpc"));
  }
  const tooLarge = harness();
  await failure(await tooLarge.handler(request(firmwareBody(new Uint8Array(16777217)))), 400);
  noRpc(tooLarge.state);
});
