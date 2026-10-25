import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
function load(path, imports = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const result = { exports: {} };
  new Function("require", "module", "exports", outputText)(name => { if (!(name in imports)) throw Error(name); return imports[name]; }, result, result.exports);
  return result.exports;
}
const helpers = load("../src/lib/notifications.ts");
const id = "11111111-1111-4111-8111-111111111111";
const feed = { items: [{ id, kind: "reply", actor_name: "Maker", project_title: "Project", project_id: id, comment_id: "9223372036854775807", created_at: "2026-10-25T00:00:00Z", read_at: null }], unreadCount: 70 };
function harness({ user = { id }, authError = null, code, offline = false } = {}) {
  const calls = [];
  const routes = load("../src/app/api/notifications/route.ts", {
    "@/lib/notifications": helpers,
    "@/lib/supabase/server": { createClient: async () => {
      if (offline) throw Error("secret");
      return { auth: { getUser: async () => ({ data: { user }, error: authError }) }, rpc: async (...args) => {
        calls.push(args);
        return { data: args[0] === "notifications_feed" ? feed : { success: true }, error: code ? { code, message: "secret" } : null };
      } };
    } },
  });
  return { calls, get: () => routes.GET(new Request("https://maker.test/api/notifications")), post: (body, origin = "https://maker.test", type = "application/json") => routes.POST(new Request("https://maker.test/api/notifications", { method: "POST", headers: { origin, "content-type": type }, body: typeof body === "string" ? body : JSON.stringify(body) })) };
}
test("strict mark commands reject ambiguous commands and identity spoofing", () => {
  for (const value of [null, [], {}, { id: "bad" }, { all: false }, { all: true, id }, { id, recipient_id: id }, { all: true, extra: 1 }]) assert.equal(helpers.notificationCommand(value), null);
  assert.deepEqual(helpers.notificationCommand({ id }), { id });
  assert.deepEqual(helpers.notificationCommand({ all: true }), { all: true });
});
test("private feed preserves contract and total unread beyond page size", async () => {
  const h = harness(); const response = await h.get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("vary"), "Cookie");
  assert.deepEqual(await response.json(), feed);
  assert.deepEqual(h.calls, [["notifications_feed"]]);
});
test("both endpoints reject missing and anonymous sessions before RPC", async () => {
  for (const user of [null, { id, is_anonymous: true }]) {
    const h = harness({ user });
    assert.equal((await h.get()).status, 401);
    assert.equal((await h.post({ all: true })).status, 401);
    assert.equal(h.calls.length, 0);
  }
});
test("mark one and all use owner-scoped RPC without recipient arguments", async () => {
  const h = harness();
  assert.deepEqual(await (await h.post({ id })).json(), { success: true });
  assert.deepEqual(await (await h.post({ all: true })).json(), { success: true });
  assert.deepEqual(h.calls, [["notifications_mark_read", { p_id: id }], ["notifications_mark_read", { p_all: true }]]);
});
test("origin, JSON, malformed commands and byte-bounded streams are checked before DB", async () => {
  const h = harness();
  assert.equal((await h.post({ all: true }, "https://evil.test")).status, 403);
  assert.equal((await h.post({}, undefined, "text/plain")).status, 415);
  for (const value of ["{bad", null, [], {}, { id: "bad" }, { id, all: true }]) assert.equal((await h.post(value)).status, 400);
  assert.equal((await h.post("ก".repeat(400))).status, 413);
  assert.equal(h.calls.length, 0);
});
test("safe errors never expose internal details", async () => {
  for (const [code, status] of [["42501", 401], ["22023", 400], ["XX000", 503]]) {
    const response = await harness({ code }).post({ id });
    assert.equal(response.status, status); assert.ok(!(await response.text()).includes("secret"));
  }
  assert.equal((await harness({ offline: true }).get()).status, 503);
  assert.equal((await harness({ authError: { name: "AuthSessionMissingError" }, user: null }).get()).status, 401);
  assert.equal((await harness({ authError: { name: "AuthRetryableFetchError" } }).get()).status, 503);
});
