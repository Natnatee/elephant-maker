import test from "node:test";
import { languageMock } from "./language-mock.mjs";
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
    if (name === "@/components/language-provider" || name === "./language-provider") return languageMock;
    if (["react", "react/jsx-runtime", "node:fs/promises", "node:path", "next/og", "next/image"].includes(name)) return require(name);
    throw Error(`Unexpected import ${name}`);
  }, testModule, testModule.exports);
  return testModule.exports;
}
const metadata = load("../src/lib/project-metadata.ts");
const project = { slug: "example", title: "เครื่องรดน้ำต้นไม้", highlight: "ประหยัดน้ำ ใช้งานง่าย", summary: "PRIVATE SUMMARY", cover: "", status: "published" };
const { ProjectExplorer } = load("../src/components/project-explorer.tsx", {
  "next/link": ({ href, children, ...props }) => React.createElement("a", { href, ...props }, children),
  "next/image": props => React.createElement("img", { src: props.src, alt: props.alt, loading: props.loading, fetchPriority: props.fetchPriority, className: props.className }),
  "@/lib/project-search": { useProjectSearch: () => ({ search: "", sort: "newest" }), updateProjectSearch() {} },
  "@/lib/project-filter": { filterProjects: projects => projects },
  "@/lib/project-sale": { isSalePrice: value => typeof value === "number" && value >= 0 },
  "@/lib/submission-types": { PROJECT_TAGS: [] },
  "./icons": { Icon: () => null },
  "./project-card-actions": { ProjectCardActions: () => null },
});
test("home project cards SSR title and prioritize cover while keeping summary/tags hidden", () => {
  const html = renderToStaticMarkup(React.createElement(ProjectExplorer, { projects: [{
    id: "project-1", slug: "example", title: "เครื่องรดน้ำต้นไม้", summary: "คู่มือทำตามได้", category: "บ้านและสวน",
    cover: "/cover.jpg", coverThumbnail: "/cover-thumb.jpg", publishedAt: "2026-01-01", featured: false,
    ownerName: "Maker", tags: ["บ้านและสวน", "ป้ายทดสอบแท็ก"], salePrice: null, hasFlash: false, has3d: false,
  }] }));
  assert.match(html, /<h2[^>]*>เครื่องรดน้ำต้นไม้<\/h2>/);
  assert.doesNotMatch(html, /คู่มือทำตามได้|ป้ายทดสอบแท็ก/);
  assert.match(html, /src="\/cover-thumb.jpg"/);
  assert.match(html, /loading="eager"/);
  assert.match(html, /fetchPriority="high"/);
});
test("public metadata uses canonical production origin and highlight only", () => {
  const previous = process.env.NEXT_PUBLIC_SITE_URL;
  process.env.NEXT_PUBLIC_SITE_URL = "https://maker.example/base?preview=1";
  try {
    const result = metadata.projectMetadata({ ...project, cover: "https://maker.example/portrait.jpg" });
    assert.deepEqual(result.openGraph.images, [{ url: "https://maker.example/projects/example/opengraph-image", width: 1200, height: 630, type: "image/png", alt: `${project.title} | Elephant Maker` }]);
    assert.deepEqual(result.twitter.images, result.openGraph.images);
    assert.ok(!JSON.stringify(result).includes("portrait.jpg"));
    assert.equal(result.alternates.canonical, "https://maker.example/projects/example");
    assert.equal(result.openGraph.url, result.alternates.canonical);
    assert.equal(result.description, project.highlight);
    assert.equal(result.title, project.title);
    assert.equal(result.openGraph.title, `${project.title} : ${project.highlight}`);
    assert.equal(result.twitter.title, result.openGraph.title);
    assert.equal(result.twitter.card, "summary_large_image");
    assert.equal(result.openGraph.images[0].url, "https://maker.example/projects/example/opengraph-image");
    for (const highlight of [undefined, ""]) {
      const legacy = metadata.projectMetadata({ ...project, highlight });
      assert.equal(legacy.openGraph.title, project.title);
      assert.equal(legacy.twitter.title, project.title);
      assert.equal(legacy.description, "");
      assert.equal(legacy.twitter.description, "");
      assert.ok(!JSON.stringify(legacy).includes(project.summary));
    }
  } finally { if (previous === undefined) delete process.env.NEXT_PUBLIC_SITE_URL; else process.env.NEXT_PUBLIC_SITE_URL = previous; }
});
test("production metadata never advertises a loopback origin", () => {
  const keys = ["NODE_ENV", "NEXT_PUBLIC_SITE_URL", "VERCEL_PROJECT_PRODUCTION_URL"];
  const previous = keys.map((key) => process.env[key]);
  try {
    process.env.NODE_ENV = "production";
    process.env.VERCEL_PROJECT_PRODUCTION_URL = "elephant-maker.vercel.app";
    for (const origin of ["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000", "http://dev.localhost:3000"]) {
      process.env.NEXT_PUBLIC_SITE_URL = origin;
      const result = metadata.projectMetadata(project);
      assert.equal(result.metadataBase.href, "https://elephant-maker.vercel.app/");
      assert.equal(result.openGraph.images[0].url, "https://elephant-maker.vercel.app/projects/example/opengraph-image");
      assert.equal(result.openGraph.url, result.alternates.canonical);
    }
    process.env.NEXT_PUBLIC_SITE_URL = "https://maker.example";
    assert.equal(metadata.publicSiteUrl().origin, "https://maker.example");
    process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    assert.throws(() => metadata.publicSiteUrl(), /Set NEXT_PUBLIC_SITE_URL/);
    process.env.NODE_ENV = "development";
    assert.equal(metadata.publicSiteUrl().origin, "http://localhost:3000");
  } finally {
    keys.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; });
  }
});
test("preview metadata exposes no project title, highlight, summary or images", () => {
  const result = metadata.projectMetadata(project, true);
  for (const secret of [project.title, project.highlight, project.summary]) assert.ok(!JSON.stringify(result).includes(secret));
  assert.equal(result.robots.index, false);
  assert.equal(result.robots.noimageindex, true);
  assert.deepEqual(result.openGraph.images, []);
  assert.deepEqual(result.twitter.images, []);
  assert.equal(result.alternates, undefined);
});
test("firmware guide describes Preview and Deploy without obsolete draft or upload limits", () => {
  const { default: FirmwareGuidePage } = load("../src/app/submit/firmware-guide/page.tsx", {
    "next/link": ({ children, ...props }) => React.createElement("a", props, children),
  });
  const html = renderToStaticMarkup(React.createElement(FirmwareGuidePage));
  assert.match(html, /Preview/);
  assert.match(html, /Deploy/);
  assert.match(html, /ไม่อัปโหลดไฟล์ ไม่บันทึก และไม่เผยแพร่/);
  assert.match(html, /อัปโหลดไฟล์จริง/);
  assert.match(html, /ไม่มีปุ่มบันทึกร่างหรือ auto-save/);
  assert.match(html, /ไม่เกิน 16 MiB/);
  assert.match(html, /CYD/);
  assert.match(html, /ข้อมูลสูญหาย/);
  assert.doesNotMatch(html, /ฟอร์มต้นแบบ|เปิดร่างที่บันทึกไว้|ให้กดบันทึกร่างตอนนี้|ไม่มีเซิร์ฟเวอร์อัปโหลด/);
});
const video = load("../src/lib/video.ts");
const { ProjectDocument } = load("../src/components/project-document.tsx", {
  "@/lib/video": video,
  "./project-markdown": { ProjectMarkdown: ({ content }) => React.createElement("p", null, content) },
  "@/lib/submission-types": { projectAssetUrl: (id, asset) => `/api/projects/${id}/assets/${asset}` },
});
test("article images optimize only public content and preserve authenticated/local previews", () => {
  const document = { assets: [{ id: "photo", name: "photo.png", kind: "image" }], blocks: [{ id: "image", type: "image", assetId: "photo" }] };
  const render = props => renderToStaticMarkup(React.createElement(ProjectDocument, { projectId: "test", document, ...props }));
  const publicHtml = render({ optimizeImages: true });
  assert.doesNotMatch(publicHtml, /\/_next\/image\?/);
  assert.match(publicHtml, /src="\/api\/projects\/test\/assets\/photo"/);
  assert.match(publicHtml, /loading="lazy"/);
  assert.doesNotMatch(render({}), /\/_next\/image\?/);
  assert.doesNotMatch(render({ optimizeImages: true, resolveAsset: () => ({ name: "local.png", kind: "image", url: "blob:local-preview" }) }), /\/_next\/image\?/);
});

test("video rendering allowlists embeds, preserves order and hides captions", () => {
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
  assert.equal((html.match(/referrerPolicy="strict-origin-when-cross-origin"/g) || []).length, 2);
  assert.match(html, /allow="encrypted-media; fullscreen; picture-in-picture"/);
  assert.match(html, /allowFullScreen=""/);
  assert.ok(!html.includes("<a "), "video figures have no source links or overlays");
  assert.ok(!html.includes("ทุกคนที่มีลิงก์"));
  assert.ok(!html.includes("<figcaption"));
  assert.ok(!html.includes("javascript:"));
});
test("video editor sends origin referrer required by YouTube without exposing the page path", () => {
  const source = readFileSync(new URL("../src/components/submit-form.tsx", import.meta.url), "utf8");
  const iframes = source.match(/<iframe\b[^>]*>/g) || [];
  assert.ok(iframes.length > 0);
  for (const iframe of iframes) assert.match(iframe, /referrerPolicy="strict-origin-when-cross-origin"/);
});
test("OG generates only a centered cover or neutral PNG and never requests draft content", async () => {
  let requestedPreview;
  let rendered;
  const { ImageResponse } = require("next/og");
  function assertLandscape(bytes) {
    assert.equal(bytes.subarray(1, 4).toString(), "PNG");
    assert.equal(bytes.readUInt32BE(16), 1200);
    assert.equal(bytes.readUInt32BE(20), 630);
  }
  const { default: image, size, contentType } = load("../src/app/projects/[slug]/opengraph-image.tsx", {
    "next/og": { ImageResponse: class extends ImageResponse {
      constructor(element, options) { super(element, options); rendered = element; }
    } },
    "next/navigation": { notFound() { throw Error("NOT_FOUND"); } },
    "@/lib/data": { async getProjectBySlug(slug, preview) { requestedPreview = preview; return slug === "missing" ? undefined : project; } },
    "@/lib/project-metadata": metadata,
    "@/lib/theme": { async getSharePalette() { return { background: "#075e9c", foreground: "#fff", accent: "#c5e3f7", muted: "#c5e3f7" }; } },
  });
  const response = await image({ params: Promise.resolve({ slug: "example" }) });
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.deepEqual(size, { width: 1200, height: 630 });
  assert.equal(contentType, "image/png");
  assert.match(response.headers.get("content-type"), /image\/png/);
  assertLandscape(bytes);
  const textOnly = renderToStaticMarkup(rendered);
  function assertNoText() {
    const markup = renderToStaticMarkup(rendered);
    assert.equal(markup.replace(/<[^>]*>/g, ""), "");
    for (const text of [project.title, project.highlight, project.summary, "ELEPHANT MAKER"]) {
      if (text) assert.ok(!markup.includes(text));
    }
    assert.doesNotMatch(markup, /gradient|rgba|padding|border/);
    return markup;
  }
  assertNoText();
  assert.doesNotMatch(textOnly, /<img/);
  assert.match(textOnly, /background:#e5e7eb/);
  assert.ok(bytes.length > 1000);
  assert.equal(requestedPreview, undefined);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const originalFetch = globalThis.fetch;
  const originalSite = process.env.NEXT_PUBLIC_SITE_URL;
  process.env.NEXT_PUBLIC_SITE_URL = "https://maker.example";
  project.cover = "/api/projects/example/assets/cover";
  try {
    const portrait = Buffer.from(await new ImageResponse(React.createElement("div", { style: { display: "flex", width: "100%", height: "100%", background: "red" } }), { width: 300, height: 900 }).arrayBuffer());
    globalThis.fetch = async (url, options) => {
      assert.equal(url.href, "https://maker.example/api/projects/example/assets/cover");
      assert.equal(options.headers, undefined, "must not forward owner cookies");
      return new Response(portrait, { headers: { "Content-Type": "image/png" } });
    };
    const withCover = await image({ params: Promise.resolve({ slug: "example" }) });
    assertLandscape(Buffer.from(await withCover.arrayBuffer()));
    const coverMarkup = assertNoText();
    assert.equal((coverMarkup.match(/<div/g) || []).length, 1);
    assert.equal((coverMarkup.match(/<img/g) || []).length, 1);
    assert.match(coverMarkup, /width="1200" height="630"/);
    assert.match(coverMarkup, /object-fit:cover/);
    assert.match(coverMarkup, /object-position:center/);
    assert.ok(!coverMarkup.includes(project.summary));
    assert.equal(project.cover, "/api/projects/example/assets/cover");
    assert.equal(portrait.readUInt32BE(16), 300);
    assert.equal(portrait.readUInt32BE(20), 900);
    globalThis.fetch = async () => { throw Error("Cover unavailable"); };
    const withoutCover = await image({ params: Promise.resolve({ slug: "example" }) });
    assertLandscape(Buffer.from(await withoutCover.arrayBuffer()));
    assert.doesNotMatch(assertNoText(), /<img/);
    for (const response of [
      new Response("denied", { status: 403, headers: { "Content-Type": "image/png" } }),
      new Response("not an image", { headers: { "Content-Type": "text/html" } }),
      new Response("corrupt image", { headers: { "Content-Type": "image/png" } }),
    ]) {
      globalThis.fetch = async () => response;
      const fallback = await image({ params: Promise.resolve({ slug: "example" }) });
      assertLandscape(Buffer.from(await fallback.arrayBuffer()));
      assert.doesNotMatch(assertNoText(), /<img/);
    }
    globalThis.fetch = async () => { throw Error("Cover unavailable"); };
    project.highlight = undefined;
    const noHighlight = await image({ params: Promise.resolve({ slug: "example" }) });
    assertLandscape(Buffer.from(await noHighlight.arrayBuffer()));
    assert.ok(!renderToStaticMarkup(rendered).includes(project.summary));
  } finally {
    globalThis.fetch = originalFetch;
    project.cover = "";
    project.highlight = "ประหยัดน้ำ ใช้งานง่าย";
    if (originalSite === undefined) delete process.env.NEXT_PUBLIC_SITE_URL; else process.env.NEXT_PUBLIC_SITE_URL = originalSite;
  }
  await assert.rejects(image({ params: Promise.resolve({ slug: "missing" }) }), /NOT_FOUND/);
});
test("project detail loading and gallery render centered spinner, skeletons and eager gated thumbnails", () => {
  const { default: ProjectLoading } = load("../src/app/projects/[slug]/loading.tsx");
  const loadingHtml = renderToStaticMarkup(React.createElement(ProjectLoading));
  assert.match(loadingHtml, /class="project-loading"/);
  assert.match(loadingHtml, /class="project-loading-spinner"/);
  assert.match(loadingHtml, /กำลังโหลดรายละเอียดผลงาน…/);

  const pageSource = readFileSync(new URL("../src/app/projects/[slug]/page.tsx", import.meta.url), "utf8");
  assert.match(pageSource, /className="project-loading"/);
  assert.match(pageSource, /className="project-loading-spinner"/);

  const { ProjectGallery } = load("../src/components/project-gallery.tsx", {
    "next/image": props => React.createElement("img", { src: props.src, alt: props.alt, loading: props.loading, className: props.className }),
  });
  const galleryHtml = renderToStaticMarkup(React.createElement(ProjectGallery, {
    cover: "/api/projects/p1/assets/cover",
    title: "ตัวอย่าง",
    images: [{ src: "/api/projects/p1/assets/second", alt: "รูปที่สอง" }],
  }));
  assert.match(galleryHtml, /class="project-gallery-main image-skeleton"/);
  assert.equal((galleryHtml.match(/class="project-gallery-thumbnail[^"]*image-skeleton"/g) || []).length, 2);
  assert.equal((galleryHtml.match(/disabled=""/g) || []).length, 2);
  assert.equal((galleryHtml.match(/loading="eager"/g) || []).length, 3);
});
