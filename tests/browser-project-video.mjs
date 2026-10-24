// pnpm --package=playwright --shell-mode dlx "node tests/browser-project-video.mjs"
// Real component/CSS geometry with a mock player; not a Drive playback or automatic fullscreen test.
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import React from "react";
import { languageMock } from "./language-mock.mjs";
import { renderToStaticMarkup } from "react-dom/server";

const require = createRequire(import.meta.url);
function load(file, imports = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } });
  const testModule = { exports: {} };
  new Function("require", "module", "exports", outputText)((name) => {
    if (name in imports) return imports[name];
    if (name === "react/jsx-runtime") return require(name);
    throw new Error(`Unexpected import: ${name}`);
  }, testModule, testModule.exports);
  return testModule.exports;
}
const { ProjectDocument } = load("../src/components/project-document.tsx", {
  "@/components/language-provider": languageMock,
  "@/lib/video": load("../src/lib/video.ts"),
  "./project-markdown": { ProjectMarkdown: () => null },
  "@/lib/submission-types": { projectAssetUrl: () => { throw new Error("Unexpected asset"); } },
});
const html = renderToStaticMarkup(React.createElement(ProjectDocument, { projectId: "fixture", document: { assets: [], blocks: [
  { id: "drive", type: "video", url: "https://drive.google.com/file/d/abcdefghijklm/view" },
  { id: "youtube", type: "video", url: "https://youtu.be/dQw4w9WgXcQ" },
] } }));
const css = readFileSync(new URL("../src/app/projects/[slug]/project-detail.css", import.meta.url), "utf8");
const globals = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8").replace(/^@import\s+.*$/gm, "");
const preflight = readFileSync(new URL("../node_modules/tailwindcss/preflight.css", import.meta.url), "utf8");
const player = `<!doctype html><style>html,body{margin:0;width:100%;height:100%}body{display:grid;place-items:center;background:#222}button{width:44px;height:44px}#fullscreen{position:absolute;right:0;bottom:0}</style><button id="play" aria-label="Play" onclick="this.dataset.playing='true'">▶</button><button id="fullscreen" aria-label="Fullscreen">⛶</button>`;
const packagePath = (process.env.PATH ?? "").split(path.delimiter).map(dir => path.resolve(dir, "../playwright/package.json")).find(existsSync);
if (!packagePath) throw new Error('Run: pnpm --package=playwright --shell-mode dlx "node tests/browser-project-video.mjs"');
const { chromium } = createRequire(packagePath)("playwright");
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || "msedge" });
try {
  for (const width of [320, 390, 768, 1440]) {
    const mobile = width < 800;
    const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: mobile, hasTouch: mobile });
    try {
      await context.route("**/*", route => route.fulfill({ contentType: "text/html", body: player }));
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>${preflight}${globals}${css}body{margin:16px}</style><div class="project-detail-columns"><div class="project-detail-content"><section class="panel project-content-section">${html}</section></div></div>`);
      const drive = page.locator(".project-video").first();
      await drive.locator("iframe").scrollIntoViewIfNeeded();
      await page.frameLocator('iframe[title="วิดีโอ Google Drive"]').getByRole("button", { name: "Play", exact: true }).waitFor();
      assert.equal(await page.locator("figcaption").count(), 0);
      assert.equal(await page.locator(".project-video").nth(1).locator("a").count(), 0);
      assert.equal(await page.locator(".project-video a").count(), 0);
      for (const figure of await page.locator(".project-video").all()) {
        const iframe = figure.locator("iframe");
        await iframe.scrollIntoViewIfNeeded();
        const frameBox = await iframe.boundingBox();
        const containerBox = await figure.boundingBox();
        for (const dimension of ["x", "y", "width", "height"]) assert.ok(Math.abs(frameBox[dimension] - containerBox[dimension]) < 1, `iframe ${dimension} must match container`);
        assert.ok(Math.abs(frameBox.height - frameBox.width * 9 / 16) < 1, "16:9 viewport");
        assert.ok(frameBox.x >= 0 && frameBox.x + frameBox.width <= width, "iframe fits mobile viewport");
        assert.equal(await iframe.getAttribute("allowfullscreen"), "");
        assert.match(await iframe.getAttribute("allow"), /(?:^|;\s*)fullscreen(?:;|$)/);
        const mock = page.frameLocator(`iframe[title="${await iframe.getAttribute("title")}"]`);
        const play = mock.getByRole("button", { name: "Play", exact: true });
        const playBox = await play.boundingBox();
        assert.ok(Math.abs(playBox.x + playBox.width / 2 - (frameBox.x + frameBox.width / 2)) < 1, "play centered horizontally");
        assert.ok(Math.abs(playBox.y + playBox.height / 2 - (frameBox.y + frameBox.height / 2)) < 1, "play centered vertically");
        if (mobile) await play.tap(); else await play.click();
        assert.equal(await play.getAttribute("data-playing"), "true", "center control is reachable");
        const fullscreenBox = await mock.getByRole("button", { name: "Fullscreen", exact: true }).boundingBox();
        assert.ok(fullscreenBox.x + fullscreenBox.width <= frameBox.x + frameBox.width + 1 && fullscreenBox.y + fullscreenBox.height <= frameBox.y + frameBox.height + 1, "bottom-right control not cropped");
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      console.log(`PASS ${width}px: 16:9 container/iframe geometry, centered reachable mock play, uncropped mock fullscreen control, fullscreen attributes, no overlays/captions/overflow; NOT real playback`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
