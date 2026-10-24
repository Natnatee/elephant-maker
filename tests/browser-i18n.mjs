// pnpm --package=esbuild --package=playwright --shell-mode dlx "node tests/browser-i18n.mjs"
// Real provider/components with isolated auth/navigation. No cloud writes or hardware access.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { transient, launch } from "./simple-flash-harness.mjs";

const bundle = await transient("esbuild").build({
  stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
    import React,{useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {LanguageProvider,LanguageSwitcher,T} from './src/components/language-provider';
    import {SiteHeader} from './src/components/site-header';
    import SubmitForm from './src/components/submit-form';
    import Guide from './src/app/submit/firmware-guide/page';
    import {ProjectExplorer} from './src/components/project-explorer';
    import {emptySubmission} from './src/lib/submission-types';
    function App(){
      const [screen,setScreen]=useState('form');
            const [projects,setProjects]=useState([]);
            window.setProjects=setProjects;
      window.showScreen=(next)=>{history.replaceState(null,'',next==='gallery'?'/':next==='guide'?'/submit/firmware-guide':'/submit');setScreen(next)};
      return <LanguageProvider><SiteHeader/><div className="app-body"><div className="site-content">
        {screen==='form'?<SubmitForm initial={{document:emptySubmission('11111111-1111-4111-8111-111111111111'),status:'draft',updatedAt:null}}/>:screen==='guide'?<Guide/>:<ProjectExplorer projects={projects}/>}
      </div></div></LanguageProvider>;
    }
    createRoot(document.getElementById('root')).render(<App/>);
  ` },
  bundle: true, write: false, outdir: "out", platform: "browser", format: "iife", jsx: "automatic", alias: { "@": path.resolve("src") },
  plugins: [{ name: "isolated-i18n-boundaries", setup(build) {
    build.onResolve({ filter: /^next\/(navigation|link|image)$/ }, args => ({ path: args.path, namespace: "mock" }));
    build.onResolve({ filter: /(?:^|\/)supabase\/client$/ }, () => ({ path: "supabase", namespace: "mock" }));
    build.onResolve({ filter: /project-card-actions$/ }, () => ({ path: "card-actions", namespace: "mock" }));
        build.onResolve({ filter: /submission-client$/ }, () => ({ path: "submission", namespace: "mock" }));
    build.onLoad({ filter: /.*/, namespace: "mock" }, ({ path: name }) => ({ loader: "jsx", resolveDir: process.cwd(), contents:
      name === "next/navigation" ? `export const usePathname=()=>window.location.pathname; export const useRouter=()=>({push(url){(window.routerPushes??=[]).push(url)},replace(){throw Error('Unexpected navigation')}});` :
            name === "card-actions" ? `export function ProjectCardActions(){return null}` :
      name === "next/link" ? `import React from 'react'; export default function Link({children,...props}){return <a {...props}>{children}</a>}` :
      name === "next/image" ? `import React from 'react'; export default function Image({fill,unoptimized,...props}){return <img {...props}/>} ` :
      name === "supabase" ? `export const createClient=()=>({auth:{onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}}}}});` :
      `export async function saveSubmission(){throw Error('Unexpected save')} export async function uploadSubmissionAsset(){throw Error('Unexpected upload')}`,
    }));
  } }],
});
const script = bundle.outputFiles.find(file => file.path.endsWith(".js")).text;
const css = (await readFile("src/app/globals.css", "utf8")).replace('@import "tailwindcss";', "").replace(/@theme inline\s*\{[^}]*\}/, "") + "\n" + await readFile("src/components/submit-form.css", "utf8");
const browser = await launch();
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const requests = [];
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    assert.equal(url.origin, "http://localhost:4179", "No external requests allowed");
    requests.push({ path: url.pathname, method: route.request().method() });
    if (/\.(webp|png)$/.test(url.pathname)) return route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=", "base64") });
    return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="th"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div></body></html>' });
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  async function mount() {
    await page.goto("http://localhost:4179/submit");
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: script });
    await page.locator(".sf-fields").waitFor();
  }
  const english = () => page.locator(".topbar-actions").getByRole("button", { name: "English", exact: true });
  const thai = () => page.locator(".topbar-actions").getByRole("button", { name: "ภาษาไทย", exact: true });
  await mount();
  assert.equal(await page.locator("html").getAttribute("lang"), "th");
  await page.getByLabel("ชื่อโปรเจกต์", { exact: true }).fill("สำรวจโปรเจกต์");
  await page.getByRole("textbox", { name: "สรุปโปรเจกต์", exact: true }).fill("ชื่อและเนื้อหาของผู้ใช้ไม่ต้องแปล");
  await page.getByLabel("อิเล็กทรอนิกส์", { exact: true }).check();
  await page.getByLabel("＋ เพิ่มภาพ", { exact: true }).setInputFiles({ name: "ภาพผู้ใช้.png", mimeType: "image/png", buffer: Buffer.from("local file") });
  await page.waitForFunction(() => !document.querySelector(".sf-fields").disabled);
  const blob = await page.locator(".sf-cover img").getAttribute("src");
  assert.match(blob, /^blob:/);
  await english().click();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  assert.equal(await page.getByLabel("Project name", { exact: true }).inputValue(), "สำรวจโปรเจกต์");
  assert.equal(await page.locator(".sf-cover img").getAttribute("src"), blob, "File/object URL survives locale switch");
  assert.equal(await page.getByLabel("Electronics", { exact: true }).isChecked(), true);
  assert.equal(await page.getByText("The file may contain passwords or personal data. Review it before publishing.", { exact: true }).count(), 1);
  assert.equal(await page.locator(".sidebar-nav").getByText("Firmware guide", { exact: true }).count(), 1);
  await thai().click();
  assert.equal(await page.getByLabel("ชื่อโปรเจกต์", { exact: true }).inputValue(), "สำรวจโปรเจกต์");
  assert.equal(await page.locator(".sf-cover img").getAttribute("src"), blob);
  assert.ok(!requests.some(request => request.method !== "GET"), "Switching language never uploads or saves");
  await english().click();
  page.on("dialog", dialog => dialog.accept());
  await mount();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  assert.equal(await english().getAttribute("aria-pressed"), "true", "Preference survives reload");
  await page.getByLabel('Project name', { exact: true }).fill('Unsaved local form');
    const formRequests = requests.length;
    await page.locator('.site-topbar').getByRole('searchbox').fill('ยังไม่ส่ง & + /?');
    assert.equal(await page.getByLabel('Project name', { exact: true }).inputValue(), 'Unsaved local form', 'Header input preserves unsaved form state');
    assert.equal(requests.length, formRequests, 'Draft search on another page has no network');
    await page.evaluate(() => window.showScreen("guide"));
  await page.getByRole("heading", { name: "Understand your firmware before sharing it", exact: true }).waitFor();
  assert.equal(await page.getByText(/The form supports ESP32-C3 SuperMini and ESP32 CYD/).count(), 1);
  assert.equal(await page.getByText(/Files and edits that have not been deployed/).count(), 1);
  assert.doesNotMatch(await page.locator("main").innerText(), /[\u0e00-\u0e7f]/, "English guide has no untranslated Thai system copy");
  const guideSearch = page.locator('.site-topbar').getByRole('searchbox');
    assert.equal(await guideSearch.inputValue(), '', 'Search draft resets when pathname changes');
    await guideSearch.fill('วงจร & + /?');
    await page.locator('.site-topbar').getByRole('combobox').selectOption('title');
    await guideSearch.press('Enter');
    const pushes = await page.evaluate(() => window.routerPushes);
    assert.equal(pushes.length, 1);
    const destination = new URL(pushes[0], 'http://localhost:4179');
    assert.equal(destination.origin, 'http://localhost:4179');
    assert.equal(destination.pathname, '/');
    assert.equal(destination.searchParams.get('q'), 'วงจร & + /?');
    assert.equal(destination.searchParams.get('sort'), 'title');
    assert.equal(destination.hash, '#explore');
    await page.evaluate(() => { window.routerPushes = []; window.showScreen("gallery"); });
  await page.getByRole("heading", { name: "No projects yet", exact: true }).waitFor();
  assert.equal(await page.locator(".gallery-toolbar").count(), 0, "No duplicate explorer toolbar");
    const search = page.locator(".site-topbar").getByRole("searchbox");
    const sort = page.locator(".site-topbar").getByRole("combobox");
    await page.evaluate(() => window.setProjects([
        { id: 'local-z', slug: 'local-z', title: 'Zebra circuit', summary: 'วงจร local', ownerName: 'Maker', tags: ['อิเล็กทรอนิกส์'], publishedAt: '2026-10-24', cover: '', hasFlash: false, has3d: false },
        { id: 'local-a', slug: 'local-a', title: 'Alpha circuit', summary: 'วงจร local', ownerName: 'Maker', tags: ['อิเล็กทรอนิกส์'], publishedAt: '2026-10-23', cover: '', hasFlash: false, has3d: false },
        { id: 'local-g', slug: 'local-g', title: 'Garden', summary: 'plants', ownerName: 'Maker', tags: ['บ้านและสวน'], publishedAt: '2026-10-22', cover: '', hasFlash: false, has3d: false },
      ]));
      await page.locator('.project-card').first().waitFor();
      assert.deepEqual(await page.locator('.project-card h2').allTextContents(), ['Zebra circuit', 'Alpha circuit', 'Garden']);
      const requestCount = requests.length;
    await search.evaluate(element => { window.searchNode = element; window.explorerNode = document.querySelector('.gallery-explorer'); });
    await page.locator('.category-tabs').getByRole('button', { name: 'Electronics', exact: true }).click();
    await search.fill('circuit');
      await page.waitForFunction(() => document.querySelectorAll('.project-card').length === 2);
      await sort.selectOption('title');
      await page.waitForFunction(() => document.querySelector('.project-card h2')?.textContent === 'Alpha circuit');
      assert.deepEqual(await page.locator('.project-card h2').allTextContents(), ['Alpha circuit', 'Zebra circuit'], 'Global query/sort drive actual explorer results');
      await search.fill("ข้อความของผู้ใช้ & + /?");
    await sort.selectOption("title");
    await page.waitForFunction(() => new URLSearchParams(location.search).get('sort') === 'title');
    assert.equal(new URL(page.url()).searchParams.get('q'), "ข้อความของผู้ใช้ & + /?");
    assert.equal(await page.locator('.category-tabs').getByRole('button', { name: 'Electronics', exact: true }).getAttribute('aria-pressed'), 'true', 'Tag state survives live search');
    assert.equal(await search.evaluate(element => element === window.searchNode && document.querySelector('.gallery-explorer') === window.explorerNode), true, 'No search/explorer remount');
    assert.equal(requests.length, requestCount, 'Home filters use native history without network');
    assert.deepEqual(await page.evaluate(() => window.routerPushes ?? []), [], 'Home updates do not use router.push');
  await thai().click();
  assert.equal(await search.inputValue(), "ข้อความของผู้ใช้ & + /?");
    assert.equal(await sort.inputValue(), "title");
  await english().click();
  await page.evaluate(() => {
    history.replaceState(null, '', '/?q=circuit&sort=newest#explore');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await page.waitForFunction(() => document.querySelector('.site-topbar input[type="search"]')?.value === 'circuit');
  assert.equal(await sort.inputValue(), 'newest', 'URL navigation synchronizes global sort');
  assert.deepEqual(await page.locator('.project-card h2').allTextContents(), ['Zebra circuit', 'Alpha circuit'], 'URL changes synchronize explorer');
  assert.equal(await page.locator('.category-tabs').getByRole('button', { name: 'Electronics', exact: true }).getAttribute('aria-pressed'), 'true');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `No overflow at ${width}px`);
    assert.equal(await page.locator("header.site-topbar").isVisible(), true);
        assert.equal(await search.isVisible(), true);
        assert.equal(await sort.isVisible(), true);
        assert.equal(await page.locator('.site-topbar .upload-button').getAttribute('href'), '/submit');
    assert.equal(await page.locator(".site-sidebar .language-switcher, .site-sidebar a[href='/login'], .site-sidebar a[href='/account']").count(), 0);
    assert.equal(await page.locator(".topbar-actions .topbar-login").getAttribute("href"), "/login");
    assert.equal(await page.locator(".topbar-actions .topbar-login").getAttribute("aria-label"), "Sign in");
    if (width < 1024) {
      const switcher = page.locator(".topbar-actions .language-switcher");
      assert.equal(await switcher.isVisible(), true);
      await switcher.getByRole("button", { name: "ภาษาไทย", exact: true }).click();
      await page.getByRole("button", { name: "เปิดเมนู", exact: true }).click();
      await page.locator(".mobile-nav").getByText("คู่มือเฟิร์มแวร์", { exact: true }).waitFor();
      assert.equal(await page.locator(".mobile-nav .language-switcher, .mobile-nav a[href='/login'], .mobile-nav a[href='/account'], .mobile-nav form[action='/auth/signout']").count(), 0);
      await page.getByRole("button", { name: "ปิดเมนู", exact: true }).first().click();
      await switcher.getByRole("button", { name: "English", exact: true }).click();
    }
  }
  // A storage event updates another tab without navigation; invalid preferences fall back safely.
  await page.evaluate(() => { localStorage.setItem("elephant-maker:language", "th"); window.dispatchEvent(new StorageEvent("storage", { key: "elephant-maker:language", newValue: "th" })); });
  await page.waitForFunction(() => document.documentElement.lang === "th");
  await page.evaluate(() => { localStorage.setItem("elephant-maker:language", "invalid"); window.dispatchEvent(new StorageEvent("storage", { key: "elephant-maker:language", newValue: "invalid" })); });
  assert.equal(await page.locator("html").getAttribute("lang"), "th");
  assert.deepEqual(errors, []);
  await context.close();
  const blocked = await browser.newContext();
  await blocked.addInitScript(() => { Object.defineProperty(Storage.prototype, "getItem", { value() { throw new Error("Storage blocked"); } }); Object.defineProperty(Storage.prototype, "setItem", { value() { throw new Error("Storage blocked"); } }); });
  await blocked.route("**/*", route => route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="th"><body><div id="root"></div></body></html>' }));
  const blockedPage = await blocked.newPage();
  await blockedPage.goto("http://localhost:4179/submit");
  await blockedPage.addStyleTag({ content: css });
  await blockedPage.addScriptTag({ content: script });
  await blockedPage.getByRole("button", { name: "English", exact: true }).first().click();
  await blockedPage.waitForFunction(() => document.documentElement.lang === "en");
  await blocked.close();
  console.log("PASS global search: encoded cross-route router push, live home query/sort/results, no network/remount or tag/input loss, global upload, no duplicate toolbar; real TH/EN provider: default/persistence, live server-label translations, preserved user input/tags/files, no uploads, complete English guide, mobile menu/320–1440px, storage sync/blocked storage; no cloud/hardware calls");
} finally { await browser.close(); }
