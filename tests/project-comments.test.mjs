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
const project = "33333333-3333-4333-8333-333333333333";
const context = { params: Promise.resolve({ id: project }) };
function harness({ user = true, code, offline = false } = {}) {
  const calls = [];
  const routes = load("../src/app/api/projects/[id]/comments/route.ts", {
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
  const post = (body, origin = "https://maker.test", type = "application/json") => routes.POST(new Request("https://maker.test/api/feedback", { method: "POST", headers: { origin, "content-type": type }, body: typeof body === "string" ? body : JSON.stringify(body) }), context);
  return { GET: request => routes.GET(request, context), post, calls };
}
test("public read is bounded, personalized and not cacheable", async () => {
  const h = harness({ user: false });
  const response = await h.GET(new Request("https://maker.test/api/feedback?before=42"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { messages: [], hasOlder: false, authenticated: false });
  assert.deepEqual(h.calls, [["project_comments_feed", { p_project_id: project, p_before: "42" }]]);
  assert.equal((await h.GET(new Request("https://maker.test/api/feedback?before=bad"))).status, 400);
});
test("writes require login and ignore spoofed identity", async () => {
  assert.equal((await harness({ user: false }).post({ action: "post", body: "hello" })).status, 401);
  const h = harness();
  assert.equal((await h.post({ action: "post", body: " hello ", author_id: "spoof" })).status, 201);
  assert.deepEqual(h.calls[0], ["project_comments_write", { p_project_id: project, p_action: "post", p_body: "hello", p_parent_id: null }]);
  assert.equal((await h.post({ action: "like", id: "1", user_id: "spoof" })).status, 200);
  assert.deepEqual(h.calls[1], ["project_comments_write", { p_project_id: project, p_action: "like", p_comment_id: "1" }]);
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

test("reply ids are validated and bound to the selected project RPC", async () => {
  const h = harness();
  assert.equal((await h.post({ action: "post", body: "ตอบกลับ", parent_id: "12", project_id: "spoof" })).status, 201);
  assert.deepEqual(h.calls[0], ["project_comments_write", { p_project_id: project, p_action: "post", p_body: "ตอบกลับ", p_parent_id: "12" }]);
  for (const parent_id of ["0", "01", 12, "9223372036854775808", {}]) {
    assert.equal((await h.post({ action: "post", body: "reply", parent_id })).status, 400);
  }
  assert.equal((await harness({ code: "22023" }).post({ action: "post", body: "reply", parent_id: "12" })).status, 400);
});
test("draft previews do not render or fetch comments; plain text rendering is retained", () => {
  const page = readFileSync(new URL('../src/app/projects/[slug]/page.tsx', import.meta.url), 'utf8');
  assert.match(page, /!preview && project.status === "published" && <ProjectComments/);
  const component = readFileSync(new URL('../src/components/project-comments.tsx', import.meta.url), 'utf8');
  assert.ok(component.includes('<p>{message.body}</p>'));
  assert.ok(!component.includes('dangerouslySetInnerHTML'));
  assert.ok(component.includes('!message.parent_id'));
});
