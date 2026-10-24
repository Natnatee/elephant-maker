import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";

const cache = new Map();
function load(url) {
  if (cache.has(url.href)) return cache.get(url.href);
  const source = readFileSync(url, "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const testModule = { exports: {} };
  new Function("require", "module", "exports", outputText)(name => {
    assert.ok(name.startsWith("./"), `Unexpected import ${name}`);
    return load(new URL(`${name}.ts`, url));
  }, testModule, testModule.exports);
  cache.set(url.href, testModule.exports);
  return testModule.exports;
}
const { translate, messages, isLocale } = load(new URL("../src/lib/i18n/index.ts", import.meta.url));

test("locale allowlist accepts only Thai and English", () => {
  for (const value of ["th", "en"]) assert.equal(isLocale(value), true);
  for (const value of ["TH", "fr", "en-US", null, undefined, "", "<script>"]) assert.equal(isLocale(value), false);
});
test("all system dictionary entries have English copy and preserve placeholders", () => {
  assert.ok(Object.keys(messages).length > 400);
  for (const [thai, english] of Object.entries(messages)) {
    assert.ok(english.trim(), thai);
    assert.doesNotMatch(english, /[\u0e00-\u0e7f]/, `Untranslated entry: ${thai}`);
    const placeholders = text => (text.match(/\{\w+\}/g) || []).sort();
    assert.deepEqual(placeholders(thai), placeholders(english), `Interpolation changed: ${thai}`);
    assert.equal(translate("th", thai), thai);
    assert.equal(translate("en", thai), english);
  }
});
test("translator handles explicit values, whitespace and legacy dynamic system errors", () => {
  assert.equal(translate("en", "พบ {count} โปรเจกต์", { count: 2 }), "2 projects found");
  assert.equal(translate("th", "พบ {count} โปรเจกต์", { count: 2 }), "พบ 2 โปรเจกต์");
  assert.equal(translate("en", "พบ 12 โปรเจกต์"), "12 projects found");
  assert.equal(translate("en", "\n  สำรวจโปรเจกต์\n"), " Explore projects ");
  assert.equal(translate("en", "ชิปไม่ตรงกับเฟิร์มแวร์"), "The chip does not match the firmware");
  assert.match(translate("en", "ชิปไม่ตรงกับ ESP32 CYD ที่เลือก · ยังไม่ได้อ่าน flash"), /ESP32 CYD/);
});
test("interpolation never translates user-supplied values and unknown copy stays intact", () => {
  const name = "สำรวจโปรเจกต์.bin";
  assert.equal(translate("en", "ลบ {name}", { name }), `Remove ${name}`);
  assert.equal(translate("en", "ลบ สำรวจโปรเจกต์.bin"), `Remove ${name}`);
  const arbitrary = "ชื่อผลงานภาษาไทย {notAValue}";
  assert.equal(translate("en", arbitrary), arbitrary);
  assert.equal(translate("en", "ลบ {name}", { name: "<img src=x onerror=alert(1)>" }), "Remove <img src=x onerror=alert(1)>");
});
test("every static T/t Thai literal in application code has a declared translation", () => {
  const normalize = text => text.replace(/\s+/g, " ").trim();
  const keys = new Set(Object.keys(messages).map(normalize));
  const files = [];
  function walk(url) {
    for (const entry of readdirSync(url, { withFileTypes: true })) {
      const child = new URL(entry.name + (entry.isDirectory() ? "/" : ""), url);
      if (entry.isDirectory()) walk(child);
      else if (/\.tsx$/.test(entry.name)) files.push(child);
    }
  }
  walk(new URL("../src/", import.meta.url));
  for (const file of files) {
    const source = ts.createSourceFile(file.pathname, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    function visit(node) {
      let literal;
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "t" && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) literal = node.arguments[0].text;
      if (ts.isJsxAttribute(node) && node.name.getText(source) === "text" && node.initializer && ts.isStringLiteral(node.initializer)) literal = node.initializer.text;
      if (literal && /[\u0e00-\u0e7f]/.test(literal)) assert.ok(keys.has(normalize(literal)), `${file.pathname}: ${literal}`);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
});
