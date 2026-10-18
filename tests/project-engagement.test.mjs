import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

function load(file, imports = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const result = { exports: {} };
  new Function("require", "module", "exports", outputText)((name) => {
    if (!(name in imports)) throw Error(`Unexpected import ${name}`);
    return imports[name];
  }, result, result.exports);
  return result.exports;
}
const helpers = load("../src/lib/project-engagement.ts");
const id = "00000000-0000-4000-8000-000000000001";
const visitor = "00000000-0000-4000-8000-000000000002";
function harness({ cookie, error, fail = false } = {}) {
  const calls = [], writes = [];
  const state = { likes: 3, views: 4, liked: true, bookmarked: false, authenticated: true };
  const routes = load("../src/app/api/projects/[id]/engagement/route.ts", {
    "@/lib/project-engagement": helpers,
    "node:crypto": { randomUUID: () => visitor },
    "next/headers": { cookies: async () => ({ get: () => cookie ? { value: cookie } : undefined, set: (...args) => writes.push(args) }) },
    "@/lib/supabase/server": { createClient: async () => {
      if (fail) throw Error("offline");
      return { rpc: async (...args) => { calls.push(args); return { data: state, error }; } };
    } },
  });
  async function request(body, { origin = "https://maker.test", method = "POST", project = id, contentType = "application/json" } = {}) {
    const req = new Request(`https://maker.test/api/projects/${project}/engagement`, { method, headers: { origin, "content-type": contentType }, ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) });
    return routes[method](req, { params: Promise.resolve({ id: project }) });
  }
  return { request, calls, writes, state };
}

test("commands require explicit boolean state; never toggle on retry", () => {
  for (const body of [null, [], {}, { action: "like" }, { action: "bookmark", active: "true" }, { action: "admin", active: true }]) assert.equal(helpers.engagementCommand(body), null);
  assert.deepEqual(helpers.engagementCommand({ action: "like", active: false, user_id: "spoof" }), { action: "like", active: false });
});
test("GET only reads, never counts a view, and is private/no-store", async () => {
  const h = harness();
  const response = await h.request(null, { method: "GET" });
  assert.deepEqual(await response.json(), h.state);
  assert.equal(h.calls[0][1].p_action, "get");
  assert.equal(h.writes.length, 0);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});
test("view creates an HttpOnly visitor cookie and reuses it on refresh", async () => {
  const h = harness();
  assert.equal((await h.request({ action: "view" })).status, 200);
  assert.equal(h.calls[0][1].p_visitor, visitor);
  assert.equal(h.writes[0][0], "em-visitor");
  assert.deepEqual(h.writes[0][2], { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 31536000 });
  const reused = harness({ cookie: id });
  await reused.request({ action: "view" });
  assert.equal(reused.calls[0][1].p_visitor, id);
  assert.equal(reused.writes.length, 0);
  const bad = harness({ cookie: "bad-token" });
  await bad.request({ action: "view" });
  assert.equal(bad.calls[0][1].p_visitor, visitor);
});
test("reaction identity comes from database auth, not request body", async () => {
  const h = harness();
  await h.request({ action: "bookmark", active: true, user_id: "spoof" });
  assert.deepEqual(h.calls[0], ["project_engagement", { p_project_id: id, p_action: "bookmark", p_active: true }]);
  assert.equal(h.writes.length, 0);
});
test("cross-origin, malformed, oversized and invalid project requests never reach DB", async () => {
  const h = harness();
  assert.equal((await h.request({ action: "view" }, { origin: "https://evil.test" })).status, 403);
  assert.equal((await h.request({ action: "view" }, { project: "bad" })).status, 404);
  assert.equal((await h.request("{bad")).status, 400);
  assert.equal((await h.request({ action: "like" })).status, 400);
  assert.equal((await h.request("x".repeat(257))).status, 413);
  assert.equal((await h.request("{}", { contentType: "text/plain" })).status, 415);
  assert.equal(h.calls.length, 0);
});
test("DB auth/not-found/offline errors return safe actionable status", async () => {
  for (const [code, status] of [["42501", 401], ["P0002", 404], ["XX000", 503]]) {
    const h = harness({ error: { code, message: "PRIVATE DATABASE DETAILS" } });
    const response = await h.request({ action: "like", active: true });
    assert.equal(response.status, status);
    assert.ok(!(await response.text()).includes("PRIVATE DATABASE DETAILS"));
  }
  assert.equal((await harness({ fail: true }).request(null, { method: "GET" })).status, 503);
});
test("share uses native API, clipboard fallback, and respects cancellation", async () => {
  const calls = [];
  const platform = { share: async (data) => calls.push(data), clipboard: { writeText: async (url) => calls.push(url) } };
  assert.equal(await helpers.shareProject("ชื่อผลงาน", "https://maker.test/projects/a", platform), "แชร์แล้ว");
  assert.deepEqual(calls, [{ title: "ชื่อผลงาน", url: "https://maker.test/projects/a" }]);
  platform.share = async () => { throw Object.assign(Error("cancel"), { name: "AbortError" }); };
  assert.equal(await helpers.shareProject("a", "url", platform), "");
  assert.equal(calls.length, 1);
  platform.share = async () => { throw Error("unsupported"); };
  assert.equal(await helpers.shareProject("a", "url", platform), "คัดลอกลิงก์แล้ว");
  assert.equal(calls[1], "url");
  assert.equal(await helpers.shareProject("a", "url2", { clipboard: platform.clipboard }), "คัดลอกลิงก์แล้ว");
});
