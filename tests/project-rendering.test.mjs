import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
const require = createRequire(import.meta.url);
function load(file, imports = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
  const testModule = { exports: {} };
  new Function("require", "module", "exports", outputText)((name) => {
    if (name in imports) return imports[name];
    if (["react/jsx-runtime", "node:fs/promises", "node:path", "next/og"].includes(name)) return require(name);
    throw Error(`Unexpected import ${name}`);
  }, testModule, testModule.exports);
  return testModule.exports;
}
const metadata = load("../src/lib/project-metadata.ts");
const project = { slug: "example", title: "เครื่องรดน้ำต้นไม้", highlight: "ประหยัดน้ำ ใช้งานง่าย", summary: "PRIVATE SUMMARY", cover: "", status: "published" };
test("public metadata uses canonical production origin and highlight only", () => {
  const previous = process.env.NEXT_PUBLIC_SITE_URL;
  process.env.NEXT_PUBLIC_SITE_URL = "https://maker.example/base?preview=1";
  try {
    const result = metadata.projectMetadata(project);
    assert.equal(result.alternates.canonical, "https://maker.example/projects/example");
    assert.equal(result.openGraph.url, result.alternates.canonical);
    assert.equal(result.description, project.highlight);
    assert.equal(result.twitter.card, "summary_large_image");
    assert.equal(result.openGraph.images[0].url, "https://maker.example/projects/example/opengraph-image");
    for (const highlight of [undefined, ""]) {
      const legacy = metadata.projectMetadata({ ...project, highlight });
      assert.equal(legacy.description, "");
      assert.equal(legacy.twitter.description, "");
      assert.ok(!JSON.stringify(legacy).includes(project.summary));
    }
  } finally { if (previous === undefined) delete process.env.NEXT_PUBLIC_SITE_URL; else process.env.NEXT_PUBLIC_SITE_URL = previous; }
});
test("preview metadata exposes no project title, highlight, summary or images", () => {
  const result = metadata.projectMetadata(project, true);
  for (const secret of [project.title, project.highlight, project.summary]) assert.ok(!JSON.stringify(result).includes(secret));
  assert.equal(result.robots.index, false);
  assert.equal(result.robots.noimageindex, true);
  assert.deepEqual(result.openGraph.images, []);
  assert.equal(result.alternates, undefined);
});
const video = load("../src/lib/video.ts");
const { ProjectDocument } = load("../src/components/project-document.tsx", {
  "@/lib/video": video,
  "./project-markdown": { ProjectMarkdown: ({ content }) => React.createElement("p", null, content) },
  "@/lib/submission-types": { projectAssetUrl: (id, asset) => `/api/projects/${id}/assets/${asset}` },
});
test("video rendering allowlists embeds, preserves order and provides safe source links", () => {
  const html = renderToStaticMarkup(React.createElement(ProjectDocument, { projectId: "test", document: { assets: [], blocks: [
    { id: "text", type: "text", text: "Before video" },
    { id: "yt", type: "video", url: "https://youtu.be/dQw4w9WgXcQ" },
    { id: "drive", type: "video", url: "https://drive.google.com/file/d/abcdefghijklm/view" },
    { id: "bad", type: "video", url: "javascript:alert(1)" },
  ] } }));
  assert.equal((html.match(/<iframe/g) || []).length, 2);
  assert.ok(html.indexOf("Before video") < html.indexOf("<iframe"));
  assert.match(html, /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);
  assert.match(html, /sandbox="allow-scripts allow-same-origin allow-presentation"/);
  assert.match(html, /referrerPolicy="no-referrer"/);
  assert.match(html, /ทุกคนที่มีลิงก์/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.ok(!html.includes("javascript:"));
});
test("OG generates a real PNG with Thai title/highlight and never requests draft content", async () => {
  let requestedPreview;
  const { default: image } = load("../src/app/projects/[slug]/opengraph-image.tsx", {
    "next/navigation": { notFound() { throw Error("NOT_FOUND"); } },
    "@/lib/data": { async getProjectBySlug(slug, preview) { requestedPreview = preview; return slug === "missing" ? undefined : project; } },
    "@/lib/project-metadata": metadata,
    "@/lib/theme": { async getSharePalette() { return { background: "#075e9c", foreground: "#fff", accent: "#c5e3f7", muted: "#c5e3f7" }; } },
  });
  const response = await image({ params: Promise.resolve({ slug: "example" }) });
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.subarray(1, 4).toString(), "PNG");
  assert.ok(bytes.length > 1000);
  assert.equal(requestedPreview, undefined);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const originalFetch = globalThis.fetch;
  const originalSite = process.env.NEXT_PUBLIC_SITE_URL;
  process.env.NEXT_PUBLIC_SITE_URL = "https://maker.example";
  project.cover = "/api/projects/example/assets/cover";
  try {
    globalThis.fetch = async (url, options) => {
      assert.equal(url.href, "https://maker.example/api/projects/example/assets/cover");
      assert.equal(options.headers, undefined, "must not forward owner cookies");
      return new Response(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=", "base64"), { headers: { "Content-Type": "image/png" } });
    };
    const withCover = await image({ params: Promise.resolve({ slug: "example" }) });
    assert.equal(Buffer.from(await withCover.arrayBuffer()).subarray(1, 4).toString(), "PNG");
    globalThis.fetch = async () => { throw Error("Cover unavailable"); };
    const withoutCover = await image({ params: Promise.resolve({ slug: "example" }) });
    assert.equal(Buffer.from(await withoutCover.arrayBuffer()).subarray(1, 4).toString(), "PNG");
  } finally {
    globalThis.fetch = originalFetch;
    project.cover = "";
    if (originalSite === undefined) delete process.env.NEXT_PUBLIC_SITE_URL; else process.env.NEXT_PUBLIC_SITE_URL = originalSite;
  }
  await assert.rejects(image({ params: Promise.resolve({ slug: "missing" }) }), /NOT_FOUND/);
});
