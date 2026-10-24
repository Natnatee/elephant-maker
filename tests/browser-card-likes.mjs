// pnpm --package=esbuild --package=playwright --shell-mode dlx "node tests/browser-card-likes.mjs"
// Real card actions; all engagement API calls are intercepted, no production writes.
import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { transient, launch } from "./simple-flash-harness.mjs";
const result = await transient("esbuild").build({
  stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import {ProjectCardActions} from './src/components/project-card-actions';
    import {LanguageProvider,LanguageSwitcher} from './src/components/language-provider';
    createRoot(document.getElementById('root')).render(<LanguageProvider><LanguageSwitcher/><ProjectCardActions id="fixture" title="User project"/><ProjectCardActions id="fixture" title="User project"/></LanguageProvider>);
  ` },
  bundle: true, write: false, outdir: "out", platform: "browser", format: "iife", jsx: "automatic", alias: { "@": path.resolve("src") },
  plugins: [{ name: "mock-link", setup(build) {
    build.onResolve({ filter: /^next\/link$/ }, () => ({ path: "link", namespace: "mock" }));
    build.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ loader: "jsx", resolveDir: process.cwd(), contents: "import React from 'react';export default function Link(props){return <a {...props}/>}" }));
  } }],
});
const browser = await launch();
try {
  const context = await browser.newContext();
  const state = { likes: 3, views: 0, liked: false, bookmarked: false, authenticated: true };
  const commands = [];
  const errors = [];
  let fail = false;
  await context.route("**/*", route => {
    const request = route.request();
    assert.equal(new URL(request.url()).origin, "http://localhost:4180");
    if (request.url().endsWith("/engagement")) {
      if (request.method() === "POST") {
        const command = request.postDataJSON(); commands.push(command);
        assert.ok(["like", "bookmark"].includes(command.action), "Card never records views");
        if (fail) return route.fulfill({ status: 500, json: { error: "โหลดข้อมูลไม่สำเร็จ" } });
        if (command.action === "like") { if (state.liked !== command.active) state.likes += command.active ? 1 : -1; state.liked = command.active; }
        else state.bookmarked = command.active;
      }
      return route.fulfill({ json: state });
    }
    return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="th"><body><div id="root"></div></body></html>' });
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  async function mount() {
    await page.goto("http://localhost:4180/");
    await page.addStyleTag({ content: await readFile("src/components/project-engagement.css", "utf8") });
    await page.addScriptTag({ content: result.outputFiles.find(file => file.path.endsWith(".js")).text });
    await page.waitForFunction(() => document.querySelector(".card-like span")?.textContent === "3");
  }
  await mount();
  const buttons = page.locator(".card-like");
  const counts = page.locator(".card-like span");
  assert.deepEqual(await counts.allTextContents(), ["3", "3"]);
  await buttons.first().click();
  await page.waitForFunction(() => [...document.querySelectorAll(".card-like span")].every(node => node.textContent === "4"));
  assert.equal(await buttons.first().getAttribute("aria-pressed"), "true");
  await buttons.first().click();
  await page.waitForFunction(() => [...document.querySelectorAll(".card-like span")].every(node => node.textContent === "3"));
  await page.locator(".card-bookmark").first().click();
  await page.waitForFunction(() => document.querySelector(".card-bookmark").getAttribute("aria-pressed") === "true");
  assert.deepEqual(await counts.allTextContents(), ["3", "3"]);
  fail = true;
  await buttons.first().click();
  await page.getByRole("status").first().getByText("โหลดข้อมูลไม่สำเร็จ", { exact: true }).waitFor();
  assert.deepEqual(await counts.allTextContents(), ["3", "3"], "Failed writes do not invent a new total");
  fail = false;
  state.authenticated = false;
  await mount();
  const beforeGuest = commands.length;
  await buttons.first().click();
  await page.getByRole("link", { name: "เข้าสู่ระบบ", exact: true }).waitFor();
  assert.equal(commands.length, beforeGuest, "Guests cannot write a reaction");
  assert.deepEqual(await counts.allTextContents(), ["3", "3"]);
  state.likes = 0;
  await page.reload();
  await page.addScriptTag({ content: result.outputFiles.find(file => file.path.endsWith(".js")).text });
  await page.waitForFunction(() => document.querySelector(".card-like span")?.textContent === "0");
  assert.deepEqual(errors, []);
  console.log("PASS card like totals: persisted initial count, like/unlike, synchronized cards, bookmark unchanged, failed write, guest no-write, zero visible; mocked API only");
  await context.close();
} finally { await browser.close(); }
