import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
const source = readFileSync(new URL("../src/lib/project-search.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
function load(window = {}) {
  const testModule = { exports: {} };
  new Function("require", "module", "exports", "window", outputText)(name => {
    assert.equal(name, "react");
    return { useSyncExternalStore() { throw Error("Hook must not be called outside React"); } };
  }, testModule, testModule.exports, window);
  return testModule.exports;
}
const { projectSearchParams, projectSearchUrl } = load();
test("global search parses query and allowlists sort values", () => {
  assert.deepEqual(projectSearchParams(""), { search: "", sort: "newest" });
  assert.deepEqual(projectSearchParams("?q=circuit&sort=title"), { search: "circuit", sort: "title" });
  assert.deepEqual(projectSearchParams("?q=%E0%B9%84%E0%B8%97%E0%B8%A2&sort=unknown"), { search: "ไทย", sort: "newest" });
});
test("cross-page search always creates a local encoded gallery URL", () => {
  for (const query of ["วงจร & + /?", "//evil.test/path", "https://evil.test/?x=1", "<script>"]) {
    const url = new URL(projectSearchUrl(query, "title"), "https://maker.example");
    assert.equal(url.origin, "https://maker.example");
    assert.equal(url.pathname, "/");
    assert.equal(url.searchParams.get("q"), query);
    assert.equal(url.searchParams.get("sort"), "title");
    assert.equal(url.hash, "#explore");
  }
  assert.equal(projectSearchUrl("", "unknown"), "/#explore");
});
test("live gallery filters preserve unrelated query/hash and notify without navigation requests", () => {
  const calls = [];
  const window = {
    location: { href: "https://maker.example/?keep=1&q=old&sort=title#explore" },
    history: { replaceState(state, unused, url) { calls.push({ state, url }); window.location.href = new URL(url, window.location.href).href; } },
    dispatchEvent(event) { calls.push(event.type); },
  };
  const { updateProjectSearch } = load(window);
  updateProjectSearch("new & query", "newest");
  let url = new URL(window.location.href);
  assert.equal(url.searchParams.get("q"), "new & query");
  assert.equal(url.searchParams.get("keep"), "1");
  assert.equal(url.searchParams.has("sort"), false);
  assert.equal(url.hash, "#explore");
  assert.equal(calls[1], "elephant-maker:project-filters");
  updateProjectSearch("", "title");
  url = new URL(window.location.href);
  assert.equal(url.searchParams.has("q"), false);
  assert.equal(url.searchParams.get("sort"), "title");
  assert.equal(calls.length, 4);
});
