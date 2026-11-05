import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { launch, mockApi, ready, shape, buildHarness, harnessPage, fixture, mockSerial } from './simple-flash-harness.mjs';

const browser = await launch();
const script = await buildHarness({ modal: true });
const page = await harnessPage(browser, script, [], { skipReady: true });
await page.setViewportSize({ width: 1440, height: 1000 });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const dialog = page.getByRole('dialog', { name: 'ติดตั้ง · Test project', exact: true });
const opener = page.locator('button[aria-haspopup="dialog"]', { hasText: /^Flash$/ });
const close = dialog.getByRole('button', { name: 'ปิดหน้าต่างแฟลช', exact: true });
async function modal() {
  assert.equal(await dialog.evaluate(node => node.open && node.matches(':modal')), true);
}
async function closed() {
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await opener.evaluate(node => node === document.activeElement), true);
}
try {
  assert.equal(await page.evaluate(() => window.flashMock.gets), 0);
  assert.equal(await page.evaluate(() => window.flashMock.requests.length), 0);
  await opener.click();
  await modal();
  assert.equal(await dialog.getByRole('heading').evaluate(node => node === document.activeElement), true);
  await ready(dialog);
  await shape(dialog);
  assert.equal(await dialog.getByRole('button').count(), 2);
  assert.equal(await page.evaluate(() => window.flashMock.requests.length), 0);
  assert.equal(await page.evaluate(() => window.flashMock.opens), 0);
  // Native modal focus containment in both directions.
  for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    assert.equal(await dialog.evaluate(node => node.contains(document.activeElement) || document.activeElement === document.body), true);
    assert.equal(await opener.evaluate(node => node === document.activeElement), false);
  }
  await page.keyboard.press('Escape');
  await closed();
  await opener.click();
  await ready(dialog);
  await dialog.getByRole('button', { name: 'Flash', exact: true }).click();
  await page.waitForFunction(() => window.flashMock.requests.length === 1);
  await page.waitForFunction(() => document.querySelector('dialog[open] header button')?.disabled);
  assert.equal(await close.isDisabled(), true);
  await close.evaluate(node => node.click());
  await page.keyboard.press('Escape');
  await modal();
  await page.evaluate(() => window.flashMock.cancelPicker());
  await dialog.getByRole('log').filter({ hasText: 'ยังไม่ได้ติดตั้ง' }).waitFor();
  await close.click();
  await closed();
  // Previously valid firmware must never survive a fresh mount with a failed preload.
  await page.unroute('**/api/test-flash/**');
  await mockApi(page, 'missing');
  await opener.click();
  await dialog.getByRole('log').filter({ hasText: /ไม่สำเร็จ/ }).waitFor();
  assert.equal(await dialog.getByRole('button', { name: 'Flash', exact: true }).isDisabled(), true);
  assert.equal(await page.evaluate(() => window.flashMock.requests.length), 1);
  await close.click();
  await closed();
  await page.unroute('**/api/test-flash/**');
  await mockApi(page);
  await opener.click();
  await ready(dialog);
  assert.equal(await dialog.getByRole('button', { name: 'Flash', exact: true }).isEnabled(), true);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const bounds = await dialog.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return { fits: rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight,
        overflow: node.scrollWidth > node.clientWidth || document.documentElement.scrollWidth > innerWidth };
    });
    assert.deepEqual(bounds, { fits: true, overflow: false });
    const padding = await dialog.evaluate(node => [node.querySelector('header'), node.querySelector(':scope > div')].map(element => {
      const style = getComputedStyle(element);
      return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft].map(parseFloat);
    }));
    assert.deepEqual(padding, Array.from({ length: 2 }, () => Array(4).fill(width >= 640 ? 24 : 16)));
    assert.equal(await dialog.evaluate(node => node.getBoundingClientRect().width <= 672), true);
    await shape(dialog);
  }
  await page.keyboard.press('Escape');
  await closed();

  await opener.click();
  await ready(dialog);
  await dialog.getByRole('button', { name: 'Flash', exact: true }).click();
  await page.waitForFunction(() => window.flashMock.requests.length === 2);
  await page.evaluate(() => window.flashMock.choose());
  await dialog.getByRole('log').filter({ hasText: '3 วินาที' }).waitFor();
  for (const phase of ['countdown', 'writing']) {
    if (phase === 'writing') await dialog.getByRole('log').filter({ hasText: '25%' }).waitFor();
    assert.equal(await close.isDisabled(), true);
    await close.evaluate(node => node.click());
    await page.keyboard.press('Escape');
    await modal();
  }
  assert.equal(await page.evaluate(() => window.flashMock.installs), 1);
  await page.evaluate(() => window.flashMock.finish());
  await dialog.getByRole('log').filter({ hasText: 'ติดตั้งสำเร็จ' }).waitFor();
  await modal();
  assert.equal(await dialog.getByRole('button', { name: /Flash/ }).count(), 0);
  await dialog.getByRole('button', { name: 'เสร็จสิ้น', exact: true }).click();
  await closed();
  assert.equal(await page.evaluate(() => window.flashMock.opens), 0);
  assert.deepEqual(errors, []);
  const projectId = '00000000-0000-4000-8000-000000000001';
  const fileId = '00000000-0000-4000-8000-000000000002';
  const projectScript = await buildHarness({ modal: true, projectId });
  for (const [boardId, chip, name, flashBytes] of [['esp32-devkit', 'ESP32', 'ESP32 DevKit / WROOM-32', 4194304], ['esp32-s3-n16r8', 'ESP32-S3', 'ESP32-S3 N16R8', 16777216]]) {
    const profilePage = await browser.newPage();
    await mockSerial(profilePage);
    const bytes = fixture(chip);
    const downloadUrl = `/api/projects/${projectId}/firmware?download=1&assetId=${fileId}`;
    await profilePage.route('http://localhost:4179/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' }));
    await profilePage.route('**/api/projects/**', route => route.request().url().includes('download=1')
      ? route.fulfill({ body: bytes, contentType: 'application/octet-stream' })
      : route.fulfill({ json: { id: projectId, fileId, name: 'Synthetic', board: name, boardId, chip, flashBytes, byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), applicationOffset: 65536, scope: 'project', downloadUrl } }));
    await profilePage.goto('http://localhost:4179/');
    await profilePage.addScriptTag({ content: projectScript });
    await profilePage.locator('button[aria-haspopup=dialog]').click();
    const profileDialog = profilePage.getByRole('dialog');
    await ready(profileDialog); // verifies confirmation gates Flash before checking it
    assert.ok((await profileDialog.innerText()).includes(name));
    assert.equal(await profileDialog.locator('img').count(), boardId === 'esp32-devkit' ? 0 : 1);
    await profileDialog.getByRole('button', { name: 'Flash', exact: true }).click();
    await profilePage.waitForFunction(() => !!window.flashMock.choose);
    await profilePage.evaluate(() => window.flashMock.choose());
    await profilePage.waitForFunction(() => window.flashMock.installs === 1);
    await profilePage.evaluate(() => window.flashMock.finish());
    await profileDialog.getByRole('button', { name: 'เสร็จสิ้น', exact: true }).click();
    assert.equal(await profilePage.evaluate(() => window.flashMock.opens), 0);
    await profilePage.close();
    console.log(`PASS synthetic project manifest -> confirmed ${boardId} -> flash UI (no hardware)`);
  }
  console.log('PASS isolated real ProjectFlash + TestFlash / native modal focus + restoration / native Escape / busy close lock / stale firmware gate / physical-board confirmation + three parts / responsive bounds + real utility padding (no projects, DB or hardware)');
} finally { await browser.close(); }
