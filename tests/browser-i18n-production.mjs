// Bounded production server + real RSC/hydration. No authenticated writes or hardware access.
// pnpm --package=playwright --shell-mode dlx "node tests/browser-i18n-production.mjs"
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import { launch } from "./simple-flash-harness.mjs";
const require = createRequire(import.meta.url);
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3102";
const server = process.env.TEST_BASE_URL ? null : spawn(process.execPath, [require.resolve("next/dist/bin/next"), process.argv.includes("--dev") ? "dev" : "start", "--hostname", "127.0.0.1", "--port", "3102"], { stdio: "inherit" });
let browser;
try {
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    if (server && server.exitCode !== null) throw Error("Production test server exited before readiness");
    try {
      if ((await fetch(`${origin}/submit/firmware-guide`, { signal: AbortSignal.timeout(1500) })).ok) { ready = true; break; }
    } catch {}
    await sleep(500);
  }
  assert.ok(ready, "Production test server ready within deadline");
  browser = await launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => { errors.push(error.message); console.error("Browser runtime error:", page.url(), error.message); });
  page.on("console", message => { if (message.type() === "error") console.error("Browser console:", message.text()); });
  async function globalControls() {
      await page.locator('header.site-topbar').waitFor({state:'visible'});
      assert.equal(await page.locator('header.site-topbar').isVisible(), true);
      assert.equal(await page.locator('.site-topbar').getByRole('searchbox').isVisible(), true);
      assert.equal(await page.locator('.site-topbar').getByRole('combobox').isVisible(), true);
      assert.equal(await page.locator('.site-topbar .upload-button').getAttribute('href'), '/submit');
      assert.equal(await page.locator('.gallery-toolbar').count(), 0, 'No duplicate gallery toolbar');
    }
    await page.goto(`${origin}/submit/firmware-guide`);
  await page.getByRole("heading", { name: "เตรียม firmware อย่างเข้าใจ ก่อนแบ่งปัน", exact: true }).waitFor();
    await globalControls();
  await page.getByRole("button", { name: "English", exact: true }).first().click();
  await page.getByRole("heading", { name: "Understand your firmware before sharing it", exact: true }).waitFor();
  assert.equal(await page.locator("html").getAttribute("lang"), "en");
  assert.doesNotMatch(await page.locator("main").innerText(), /[\u0e00-\u0e7f]/);
  await page.reload();
  await page.getByRole("heading", { name: "Understand your firmware before sharing it", exact: true }).waitFor();
  assert.equal(await page.locator(".site-topbar").isVisible(), true);
  assert.equal(await page.locator(".site-sidebar .language-switcher, .site-sidebar a[href='/login'], .site-sidebar a[href='/account']").count(), 0);
  const login = page.locator(".topbar-actions .topbar-login");
  assert.equal(await login.getAttribute("href"), "/login");
  assert.equal(await login.getAttribute('aria-label'), "Sign in");
  await login.click();
  await page.getByRole("button", { name: "Continue with Google", exact: true }).waitFor();
    await globalControls();
  assert.equal(await page.locator("html").getAttribute("lang"), "en");
  await page.getByRole("button", { name: "ภาษาไทย", exact: true }).first().click();
  await page.getByRole("button", { name: "ดำเนินการต่อด้วย Google", exact: true }).waitFor();
  await page.goto(`${origin}/`);
    await page.locator('.gallery-explorer').waitFor();
    await globalControls();
    assert.equal(await page.getByRole('searchbox').count(), 1, 'Exactly one global search on home');
    const search = page.locator('.site-topbar').getByRole('searchbox');
    await search.fill('navbar-live-test & + /?');
    await page.waitForFunction(() => new URLSearchParams(location.search).get('q') === 'navbar-live-test & + /?');
    await page.locator('.site-topbar').getByRole('combobox').selectOption('title');
    await page.waitForFunction(() => new URLSearchParams(location.search).get('sort') === 'title');
    assert.equal(await search.inputValue(), 'navbar-live-test & + /?');
    await page.locator('.site-topbar').getByRole('button', {name:'ล้างคำค้น',exact:true}).click();
    await page.waitForFunction(() => !new URLSearchParams(location.search).has('q'));
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await globalControls();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `No overflow ${width}px`);
          if (width < 1024) assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--topbar-height').trim()), '168px', 'Fresh two-row mobile header CSS');
    }
    assert.deepEqual(errors, [], "No hydration/runtime errors");
  await context.close();
  console.log("PASS production RSC/hydration: global search/sort/upload on guide/login/home, no duplicate gallery toolbar, fresh mobile CSS/320–1440px, TH default, full EN guide, html lang, reload persistence, Next client navigation to login, TH switch back; no login/upload/serial actions");
} finally {
  await browser?.close();
  if (server?.pid && server.exitCode === null) {
    if (process.platform === "win32") {
      try { execFileSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" }); }
      catch { server.kill(); }
    } else server.kill("SIGTERM");
  }
}
