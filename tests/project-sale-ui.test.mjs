import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { languageMock } from "./language-mock.mjs";

const require = createRequire(import.meta.url);
const source = path => readFileSync(new URL(path, import.meta.url), "utf8");
function load(path, imports = {}, suffix = "") {
  const { outputText } = ts.transpileModule(source(path) + suffix, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
  const testModule = { exports: {} };
  new Function("require", "module", "exports", outputText)(name => {
    if (name in imports) return imports[name];
    if (name.endsWith(".css")) return {};
    if (name === "react" || name === "react/jsx-runtime") return require(name);
    if (name === "next/cache") return { cacheLife() {}, cacheTag() {} };
    if (name.endsWith("language-provider")) return languageMock;
    throw Error(`Unexpected import ${name}`);
  }, testModule, testModule.exports);
  return testModule.exports;
}
const sale = load("../src/lib/project-sale.ts");
const link = ({ children, ...props }) => React.createElement("a", props, children);
const common = {
  "@/lib/project-sale": sale,
  "next/link": link,
  "next/image": () => null,
};
const card = { id: "sale", slug: "sale", title: "Sale project", ownerName: "Owner", tags: [], hasFlash: false, has3d: false, salePrice: 0 };

test("sale price UI accepts zero and exact cents, rejects invalid legacy values", () => {
  for (const value of [0, 0.29, 1.01, 999999999.99, 1e9]) assert.equal(sale.isSalePrice(value), true);
  for (const value of [undefined, null, "0", -1, 1e9 + 0.01, 0.001, NaN, Infinity]) assert.equal(sale.isSalePrice(value), false);
  assert.equal(sale.formatSalePrice(1234.56), "1,234.56");
});

const { ProjectExplorer } = load("../src/components/project-explorer.tsx", {
  ...common,
  "@/lib/project-search": { useProjectSearch: () => ({ search: "", sort: "newest" }), updateProjectSearch() {} },
  "@/lib/submission-types": { PROJECT_TAGS: [] },
  "@/lib/project-filter": { filterProjects: projects => projects },
  "./icons": { Icon: () => null },
  "./project-card-actions": { ProjectCardActions: () => null },
});
test("explorer adds only the sale badge in the existing capability container, including sale-only cards", () => {
  for (const price of [0, 12.34, null, undefined]) {
    const html = renderToStaticMarkup(React.createElement(ProjectExplorer, { projects: [{ ...card, salePrice: price }] }));
    assert.equal(html.includes('class="card-sale-badge"'), price != null);
    assert.equal(html.includes('class="card-capabilities"'), price != null);
    assert.ok(html.includes("Sale project"));
  }
  const html = renderToStaticMarkup(React.createElement(ProjectExplorer, { projects: [{ ...card, hasFlash: true, has3d: true }] }));
  assert.match(html, /Flash<\/span><span>3D<\/span><span class="card-sale-badge"/);
});

let currentPrice;
let contacts = [];
const { ProjectContent } = load("../src/app/projects/[slug]/page.tsx", {
  ...common,
  "@/lib/project-metadata": {},
  "next/navigation": { notFound() { throw Error("not found"); } },
  "@/lib/data": {
    getProjectDetails: async () => ({ project: { ...card, content: { salePrice: currentPrice, contacts, blocks: [], modelIds: [] } }, owner: { name: "Owner" }, materials: [], files: [], tags: [] }),
    getProjectCards: async () => [{ ...card, id: "related", salePrice: 0 }],
  },
  "@/lib/supabase/server": { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) } }) },
  "@/lib/project-content": { safeContentUrl: value => value },
  "@/components/project-comments": { default: () => null },
  "@/components/project-document": { ProjectDocument: () => null },
  "@/components/project-flash": { default: () => null },
  "@/components/project-gallery": { ProjectGallery: () => null },
  "@/components/project-card-actions": { ProjectCardActions: () => null },
  "@/components/project-owner-edit-link": () => null,
  "@/components/project-engagement": { ProjectEngagement: () => null },
  "@/components/contact-icon": { ContactIcon: () => null },
}, "\nexport { ProjectContent };\n");
test("hero links exact price or free to real contacts section and related cards retain sale-only badge", async () => {
  for (const price of [0, 1234.56, null, undefined]) {
    currentPrice = price;
    contacts = [];
    const html = renderToStaticMarkup(await ProjectContent({ params: Promise.resolve({ slug: "sale" }), searchParams: Promise.resolve({}) }));
    assert.equal(html.includes('href="#project-contacts"'), price != null);
    assert.equal(html.includes('id="project-contacts"'), price != null);
    assert.equal(html.includes("เจ้าของผลงานยังไม่ได้ระบุช่องทางติดต่อ"), price != null);
    if (price === 0) assert.match(html, />ฟรี<\/a>/);
    if (price > 0) assert.match(html, /ราคาขาย 1,234.56 บาท/);
    assert.match(html, /card-capabilities.*card-sale-badge/);
  }
  currentPrice = 10;
  contacts = [{ id: "email", channel: "email", value: "seller@example.test" }];
  const html = renderToStaticMarkup(await ProjectContent({ params: Promise.resolve({ slug: "sale" }), searchParams: Promise.resolve({}) }));
  assert.match(html, /seller@example.test/);
  assert.doesNotMatch(html, /ยังไม่ได้ระบุช่องทางติดต่อ/);
});

test("submission price is optional, directly after Highlight, bounded and included in local preview", () => {
  const text = source("../src/components/submit-form.tsx");
  const highlight = text.indexOf("<label>Highlight");
  const price = text.indexOf('<T text="ราคาขาย (บาท)"');
  const tags = text.indexOf('<fieldset className="sf-tags"');
  assert.ok(highlight < price && price < tags);
  assert.match(text.slice(price, tags), /type="number" min="0" max="1000000000" step="0.01"/);
  assert.match(text.slice(price, tags), /onFocus=\{event => \{ if \(event\.currentTarget\.value === "0"\) event\.currentTarget\.select\(\); \}\}/);
  assert.doesNotMatch(text.slice(price, tags), /required/);
  assert.match(text, /update\("salePrice", event.target.value === "" \? null : event.target.valueAsNumber\)/);
  assert.match(text, /href="#sf-preview-contacts"/);
  assert.match(text, /id="sf-preview-contacts"/);
  assert.match(text, /formatSalePrice\(document.salePrice\)/);
  assert.match(text, /form\?\.reportValidity\(\)/);
});
