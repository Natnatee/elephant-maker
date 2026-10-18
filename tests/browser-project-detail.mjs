import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const packagePath = (process.env.PATH ?? "").split(path.delimiter)
  .map((dir) => path.resolve(dir, "../playwright/package.json")).find(existsSync);
if (!packagePath) throw new Error('Run: pnpm --package=playwright --shell-mode dlx "node tests/browser-project-detail.mjs"');
const { chromium } = createRequire(packagePath)("playwright");
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || "msedge" });
const page = await browser.newPage();
page.setDefaultTimeout(20000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const origin = process.env.TEST_BASE_URL || "http://localhost:3000";

async function assertNotFound(target) {
  await page.goto(new URL(target, origin).href, { waitUntil: "networkidle" });
  // Next may already have streamed a 200 shell before notFound(); check the rendered boundary.
  await page.getByRole("heading", { name: "ยังไม่พบโปรเจกต์นี้", exact: true }).waitFor();
  assert.equal(await page.locator(".project-detail-hero, #project-title, #content-title, #contact-title").count(), 0);
  assert.equal(await page.getByRole("link", { name: "แก้ไขผลงาน", exact: true }).count(), 0);
}

try {
  const response = await page.goto(origin, { waitUntil: "networkidle" });
  assert.equal(response.status(), 200);
  await page.locator("#explore .project-card, #explore .empty-state").first().waitFor();
  const cards = page.locator("#explore .project-card");
  const publishedHrefs = await cards.locator(".project-card-link").evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  assert.equal(new Set(publishedHrefs).size, publishedHrefs.length);
  const first = cards.first();
  if (!publishedHrefs.length) {
    await page.getByRole("heading", { name: "ยังไม่มีผลงาน", exact: true }).waitFor();
    assert.equal(await page.locator(".empty-state a").getAttribute("href"), "/submit");
    assert.doesNotMatch(await page.locator("#explore").innerText(), /ข้อมูลตัวอย่าง|โปรเจกต์ตัวอย่าง|SAMPLE PROJECT/i);
    console.log("PASS empty real gallery and submission link");
    console.log("SKIP published detail/layout/assets/OG/preview checks: no deployed projects; no fixtures seeded");
  } else {
    const href = publishedHrefs[0];
    assert.match(href, /^\/projects\/[0-9a-f-]{36}$/i);
    const title = (await first.locator("h2").innerText()).trim();
    const owner = (await first.locator(".card-author").innerText()).trim();
    const hasFlash = await first.locator(".card-capabilities").getByText("Flash", { exact: true }).count() > 0;
    const has3d = await first.locator(".card-capabilities").getByText("3D", { exact: true }).count() > 0;
    let ogUrl;

    for (const width of [1560, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      const detail = await page.goto(new URL(href, origin).href, { waitUntil: "networkidle" });
      assert.equal(detail.status(), 200);
      await page.locator("#project-title").waitFor();
      assert.equal((await page.locator("#project-title").innerText()).trim(), title);
      assert.equal((await page.locator(".project-hero-meta").innerText()).trim(), owner);
      assert.ok((await page.locator(".project-hero-category").innerText()).trim());
      await page.getByRole("heading", { name: "สรุปผลงาน", exact: true }).waitFor();
      assert.ok((await page.locator('section[aria-labelledby="summary-title"] p').innerText()).trim());
      assert.equal(await page.getByRole("link", { name: "แก้ไขผลงาน", exact: true }).count(), 0);
      assert.equal(await page.locator(".project-demo-note").count(), 0);
      assert.doesNotMatch(await page.locator(".project-hero-info").innerText(), /ข้อมูลโปรเจกต์ตัวอย่าง|SIMULATION ONLY/i);
      assert.equal(await page.getByRole("button", { name: "Flash", exact: true }).count(), Number(hasFlash));
      assert.equal(await page.locator(".project-hero-buttons").getByText("Download 3D", { exact: true }).count(), Number(has3d));

      // Optional submitted sections are checked only when present, never against fixture counts.
      const materials = page.locator('section[aria-labelledby="materials-title"]');
      if (await materials.count()) {
        assert.ok(await materials.locator("tbody tr").count() > 0);
        for (const link of await materials.locator("a").all()) {
          assert.match(await link.getAttribute("href"), /^https?:\/\//);
          assert.match(await link.getAttribute("rel"), /noopener/);
        }
      }
      const content = page.locator('section[aria-labelledby="content-title"]');
      if (await content.count()) {
        assert.ok(await content.locator(".project-markdown, figure, a[download]").count() > 0);
        assert.equal(await content.locator('script, a[href^="javascript:"], a[href^="data:"]').count(), 0);
        for (const pdf of await content.locator('object[type="application/pdf"]').all()) {
          assert.match(await pdf.getAttribute("data"), /^\/api\/projects\/[^/]+\/assets\/[^/?]+$/);
          assert.ok(await pdf.getAttribute("aria-label"));
        }
      }
      const contacts = page.locator('section[aria-labelledby="contact-title"]');
      if (await contacts.count()) {
        assert.ok(await contacts.locator("li").count() > 0);
        for (const item of await contacts.locator("li").all()) {
          assert.ok((await item.innerText()).trim());
          const label = await item.locator("strong").innerText();
          if (/LINE|อีเมล|โทรศัพท์/.test(label)) assert.equal(await item.locator("a").count(), 0);
        }
      }
      const modelDownloads = page.locator('.project-hero-buttons a[download]');
      for (const link of await modelDownloads.all()) {
        assert.match(await link.getAttribute("href"), /^\/api\/projects\/[^/]+\/assets\/[^/?]+\?download=1$/);
      }
      if (has3d) assert.ok(await modelDownloads.count() > 0);

      const gallery = page.locator(".project-gallery-main");
      if (await gallery.count()) {
        const image = gallery.locator("img");
        assert.match(await image.getAttribute("src"), /^\/api\/projects\/[^/]+\/assets\//);
        await image.evaluate((img) => img.decode());
        assert.equal(await image.evaluate((img) => img.naturalWidth > 0), true);
        const thumbs = page.locator(".project-gallery-thumbnail");
        if (await thumbs.count() > 1) {
          const second = thumbs.nth(1);
          const expected = await second.locator("img").getAttribute("src");
          await second.click();
          assert.equal(await second.getAttribute("aria-pressed"), "true");
          assert.equal(await image.getAttribute("src"), expected);
        }
      } else {
        assert.equal(await page.locator(".project-detail-hero .empty-state").innerText(), "ยังไม่มีภาพผลงาน");
      }

      const related = await page.locator(".project-related .project-card-link").evaluateAll((links) => links.map((link) => link.getAttribute("href")));
      for (const item of related) {
        assert.notEqual(item, href);
        assert.ok(publishedHrefs.includes(item), "Related project must come from the live public gallery");
      }
      if (!related.length) await page.getByText("ยังไม่มีโปรเจกต์ที่เกี่ยวข้อง", { exact: true }).waitFor();
      const layout = await page.evaluate(() => {
        const content = document.querySelector(".project-detail-content").getBoundingClientRect();
        const related = document.querySelector(".project-related").getBoundingClientRect();
        return { sideBySide: related.left >= content.right, below: related.top >= content.bottom, overflow: document.documentElement.scrollWidth > innerWidth };
      });
      assert.equal(layout.overflow, false);
      assert.ok(width > 1100 ? layout.sideBySide : layout.below, JSON.stringify(layout));
      await page.waitForFunction((title) => document.title.includes(title) && document.querySelector('meta[property="og:title"]')?.content === title, title);
      assert.equal(await page.locator('meta[property="og:type"]').getAttribute("content"), "article");
      assert.equal(await page.locator('meta[property="og:description"]').getAttribute("content"), await page.locator('meta[name="description"]').getAttribute("content"));
      ogUrl = await page.locator('meta[property="og:image"]').first().getAttribute("content");
      console.log(`PASS first real published detail, conditional sections/assets and layout at ${width}px`);
    }
    // Use Next's generated metadata URL, including its current route suffix/hash.
    const og = new URL(ogUrl, origin);
    assert.ok(og.pathname.startsWith(`${href}/opengraph-image`));
    const image = await page.request.get(new URL(`${og.pathname}${og.search}`, origin).href);
    assert.equal(image.status(), 200);
    assert.match(image.headers()["content-type"], /^image\/png/);
    const png = await image.body();
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(png.readUInt32BE(16), 1200);
    assert.equal(png.readUInt32BE(20), 630);
    console.log("PASS real project metadata and generated OG image route");

    await assertNotFound(`${href}?preview=1`);
    console.log("PASS anonymous preview denied even for a published project");
  }

  await assertNotFound("/projects/not-a-project-id");
  await assertNotFound("/projects/not-a-project-id?preview=1");
  console.log("PASS invalid public/preview routes render not-found, not project content");

  // An existing private draft may be supplied for read-only authorization verification.
  // Never fabricate an existing draft or create a user/project in this live-DB suite.
  if (process.env.TEST_PRIVATE_DRAFT_ID) {
    const id = process.env.TEST_PRIVATE_DRAFT_ID;
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    assert.equal(publishedHrefs.includes(`/projects/${id}`), false);
    await assertNotFound(`/projects/${id}`);
    await assertNotFound(`/projects/${id}?preview=1`);
    console.log("PASS supplied private draft is absent from gallery and denied publicly/in preview");
  } else {
    console.log("SKIP known private-draft access checks: TEST_PRIVATE_DRAFT_ID not supplied");
  }
  assert.deepEqual(errors, []);
  console.log("PASS no uncaught browser errors; no remote data created or modified");
} finally {
  await browser.close();
}
