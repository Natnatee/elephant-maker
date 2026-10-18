import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

// Use a temporary Playwright package without adding an app dependency.
const packagePath = (process.env.PATH ?? "").split(path.delimiter)
  .map((dir) => path.resolve(dir, "../playwright/package.json")).find(existsSync);
if (!packagePath) throw new Error('Run: pnpm --package=playwright --shell-mode dlx "node tests/browser-smoke.mjs"');
const { chromium } = createRequire(packagePath)("playwright");
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || "msedge" });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.setDefaultTimeout(20000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const origin = process.env.TEST_BASE_URL || "http://localhost:3000";
const expectedNavigation = ["/#explore", "/submit", "/submit/firmware-guide"];

async function openGallery() {
  const response = await page.goto(origin, { waitUntil: "networkidle" });
  assert.equal(response.status(), 200);
  await page.locator("#explore .project-card, #explore .empty-state").first().waitFor();
  await page.getByRole("heading", { name: "โปรเจกต์ทั้งหมด", exact: true }).waitFor();
}
async function assertLoginRedirect(target) {
  await page.goto(new URL(target, origin).href, { waitUntil: "networkidle" });
  await page.waitForURL((url) => url.pathname === "/login");
  const url = new URL(page.url());
  assert.equal(url.searchParams.get("next"), target);
  await page.getByRole("button", { name: "ดำเนินการต่อด้วย Google", exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: /facebook|tiktok/i }).count(), 0);
  assert.equal(await page.locator('a[href*="provider=facebook"]').count(), 0);
}

try {
  await openGallery();
  assert.match(await page.title(), /Elephant Maker/);
  assert.ok((await page.locator('meta[name="description"]').getAttribute("content"))?.trim());
  assert.equal(await page.locator("html").getAttribute("lang"), "th");
  const icon = page.locator('link[rel="icon"]').first();
  const iconResponse = await page.request.get(new URL(await icon.getAttribute("href"), origin).href);
  assert.equal(iconResponse.status(), 200);
  assert.match(iconResponse.headers()["content-type"], /image\//);
  console.log("PASS home metadata and current icon route");

  await page.locator(".site-sidebar").waitFor();
  assert.deepEqual(await page.locator(".sidebar-nav a").evaluateAll((links) => links.map((link) => link.getAttribute("href"))), expectedNavigation);
  assert.equal(await page.locator(".sidebar-nav").getByRole("link", { name: "ผลงานของฉัน", exact: true }).count(), 0);
  assert.equal(await page.locator('.sidebar-nav a[aria-current="page"]').getAttribute("href"), "/#explore");
  assert.equal(await page.locator(".gallery-toolbar a[href='/submit']").isVisible(), true);
  assert.equal(await page.locator(".gallery-title .badge, .project-demo-note").count(), 0);
  assert.doesNotMatch(await page.locator("#explore").innerText(), /ข้อมูลตัวอย่าง|โปรเจกต์ตัวอย่าง|SAMPLE PROJECT|SIMULATION ONLY/i);

  const theme = await page.evaluate(() => {
    const probe = document.createElement("span");
    document.body.appendChild(probe);
    const color = (token) => { probe.style.color = `var(${token})`; return getComputedStyle(probe).color; };
    const checks = {
      primary: getComputedStyle(document.querySelector(".gallery-toolbar .primary")).backgroundColor === color("--accent"),
      logo: getComputedStyle(document.querySelector(".brand svg rect")).fill === color("--brand"),
    };
    probe.remove();
    return checks;
  });
  assert.deepEqual(theme, { primary: true, logo: true });
  console.log("PASS three navigation links, submit action, theme tokens and no mock labels");

  const cards = page.locator("#explore .project-card");
  const count = await cards.count();
  if (!count) {
    await page.getByRole("heading", { name: "ยังไม่มีผลงาน", exact: true }).waitFor();
    assert.equal(await page.locator(".empty-state").getByRole("link", { name: "ฝากผลงานแรก", exact: true }).getAttribute("href"), "/submit");
    assert.match(await page.locator(".results-heading").innerText(), /พบ 0 โปรเจกต์/);
    console.log("PASS live gallery is empty with a useful submission link (no seed data created)");
  } else {
    const first = cards.first();
    const href = await first.locator(".project-card-link").getAttribute("href");
    const title = (await first.locator("h2").innerText()).trim();
    assert.match(href, /^\/projects\/[0-9a-f-]{36}$/i);
    assert.ok(title);
    assert.ok((await first.locator(".card-author").innerText()).trim());
    await page.getByRole("searchbox", { name: "ค้นหาโปรเจกต์" }).fill(title);
    await page.waitForFunction((title) => [...document.querySelectorAll("#explore .project-card h2")].some((heading) => heading.textContent.trim() === title), title);
    await page.getByRole("button", { name: "ล้างตัวกรองทั้งหมด" }).click();
    await page.waitForFunction((count) => document.querySelectorAll("#explore .project-card").length === count, count);
    // An impossible-length term avoids relying on any submitted project's wording.
    await page.getByRole("searchbox", { name: "ค้นหาโปรเจกต์" }).fill("no-match-".repeat(100));
    await page.getByRole("heading", { name: "ไม่พบผลงานที่ตรงกับคำค้น", exact: true }).waitFor();
    await page.getByRole("button", { name: "ดูโปรเจกต์ทั้งหมด", exact: true }).click();
    await page.waitForFunction((count) => document.querySelectorAll("#explore .project-card").length === count, count);
    await page.locator(`.project-card-link[href="${href}"]`).click();
    await page.locator("#project-title").waitFor();
    assert.equal((await page.locator("#project-title").innerText()).trim(), title);
    await page.locator("#summary-title").waitFor();
    console.log(`PASS live gallery search/reset and first published detail (${count} visible cards)`);
  }

  await assertLoginRedirect("/submit");
  await assertLoginRedirect("/account");
  const callback = await page.request.get(`${origin}/auth/callback?error=unsafe-message`, { maxRedirects: 0 });
  assert.equal(callback.status(), 303);
  assert.equal(new URL(callback.headers().location, origin).pathname, "/login");
  assert.equal(new URL(callback.headers().location, origin).searchParams.get("error"), "oauth_failed");
  const denied = await page.request.post(`${origin}/auth/signout`, { headers: { origin: "https://evil.invalid" }, maxRedirects: 0 });
  assert.equal(denied.status(), 403);
  console.log("PASS anonymous submit/account redirects preserve next; no Facebook login; callback/CSRF guards");

  const guide = await page.goto(`${origin}/submit/firmware-guide`, { waitUntil: "networkidle" });
  assert.equal(guide.status(), 200);
  assert.ok((await page.locator("main h1").innerText()).trim());
  console.log("PASS public firmware guide route");

  await page.setViewportSize({ width: 390, height: 844 });
  await openGallery();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.equal(await page.locator(".site-sidebar").isVisible(), false);
  const toggle = page.getByRole("button", { name: "เปิดเมนู", exact: true });
  await toggle.click();
  const mobile = page.getByRole("navigation", { name: "เมนูมือถือ" });
  await mobile.waitFor();
  assert.deepEqual(await mobile.locator(".sidebar-link").evaluateAll((links) => links.map((link) => link.getAttribute("href"))), expectedNavigation);
  assert.equal(await mobile.locator(".sidebar-link").first().evaluate((link) => link === document.activeElement), true);
  await page.keyboard.press("Escape");
  await mobile.waitFor({ state: "detached" });
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await toggle.evaluate((button) => button === document.activeElement), true);
  assert.deepEqual(errors, []);
  console.log("PASS mobile width/menu keyboard focus and no uncaught page errors");
} finally {
  await browser.close();
}
