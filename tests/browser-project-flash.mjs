import assert from 'node:assert/strict';
import { launch, mockApi, ready, shape, buildHarness, harnessPage } from './simple-flash-harness.mjs';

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
  console.log('PASS isolated real ProjectFlash + TestFlash / native modal focus + restoration / native Escape / busy close lock / stale firmware gate / no inputs + three parts / responsive bounds + real utility padding (no projects, DB or hardware)');
} finally { await browser.close(); }
