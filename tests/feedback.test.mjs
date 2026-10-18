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
const helpers = load("../src/lib/feedback.ts");
test("text is trimmed, bounded by Unicode characters, and rejects null bytes", () => {
  for (const value of [null, {}, " \n\t", "x".repeat(2001), "a\0b"]) assert.equal(helpers.feedbackBody(value), null);
  assert.equal(helpers.feedbackBody("  สวัสดี\nครับ  "), "สวัสดี\nครับ");
  assert.equal(helpers.feedbackBody("😀".repeat(2000)), "😀".repeat(2000));
  assert.equal(helpers.feedbackBody("<script>alert(1)</script>"), "<script>alert(1)</script>");
});
test("cursor cannot overflow bigint or inject filters; pagination keeps newest 50", () => {
  for (const id of ["0", "-1", "1 or true", "9223372036854775808", 1, "01"]) assert.equal(helpers.validFeedbackId(id), false);
  assert.ok(helpers.validFeedbackId("9223372036854775807"));
  const rows = Array.from({ length: 51 }, (_, i) => ({ id: String(i + 1) }));
  assert.deepEqual(helpers.feedbackPage(rows, false), { messages: rows.slice(1), hasOlder: true, authenticated: false });
});
function harness({ user = true, code, offline = false } = {}) {
  const calls = [];
  const routes = load("../src/app/api/feedback/route.ts", {
    "@/lib/feedback": helpers,
    "@/lib/supabase/server": { createClient: async () => {
      if (offline) throw Error("secret");
      return {
        auth: { getUser: async () => ({ data: { user: user ? { id: "real-session" } : null } }) },
        rpc: async (...args) => { calls.push(args); return { data: [], error: code ? { code, message: "secret" } : null }; },
        from: table => ({ insert: async body => { calls.push([table, body]); return { error: code ? { code } : null }; } }),
      };
    } },
  });
  const post = (body, origin = "https://maker.test", type = "application/json") => routes.POST(new Request("https://maker.test/api/feedback", { method: "POST", headers: { origin, "content-type": type }, body: typeof body === "string" ? body : JSON.stringify(body) }));
  return { ...routes, post, calls };
}
test("public read is bounded, personalized and not cacheable", async () => {
  const h = harness({ user: false });
  const response = await h.GET(new Request("https://maker.test/api/feedback?before=42"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { messages: [], hasOlder: false, authenticated: false });
  assert.deepEqual(h.calls, [["feedback_feed", { p_before: "42" }]]);
  assert.equal((await h.GET(new Request("https://maker.test/api/feedback?before=bad"))).status, 400);
});
test("writes require login and ignore spoofed identity", async () => {
  assert.equal((await harness({ user: false }).post({ action: "post", body: "hello" })).status, 401);
  const h = harness();
  assert.equal((await h.post({ action: "post", body: " hello ", author_id: "spoof" })).status, 201);
  assert.deepEqual(h.calls[0], ["feedback_messages", { body: "hello" }]);
  assert.equal((await h.post({ action: "like", id: "1", user_id: "spoof" })).status, 200);
  assert.deepEqual(h.calls[1], ["feedback_toggle_like", { p_message_id: "1" }]);
});
test("reject cross-origin, invalid JSON/text/actions and oversized streams before DB", async () => {
  const h = harness();
  assert.equal((await h.post({}, "https://evil.test")).status, 403);
  assert.equal((await h.post({}, undefined, "text/plain")).status, 415);
  for (const value of ["{bad", null, {}, { action: "post", body: " " }, { action: "like", id: "bad" }]) assert.equal((await h.post(value)).status, 400);
  assert.equal((await h.post("x".repeat(16385))).status, 413);
  assert.equal(h.calls.length, 0);
});
test("safe failures never leak database errors", async () => {
  for (const [code, status] of [["42501", 401], ["P0002", 404], ["XX000", 503]]) {
    const response = await harness({ code }).post({ action: "like", id: "1" });
    assert.equal(response.status, status);
    assert.ok(!(await response.text()).includes("secret"));
  }
  assert.equal((await harness({ offline: true }).GET(new Request("https://maker.test/api/feedback"))).status, 503);
});
