import assert from 'node:assert/strict';
import { launch, origin, mockApi, mockSerial, ready, shape } from './simple-flash-harness.mjs';

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await mockSerial(page);

await mockApi(page);
const dialog = page.getByRole('dialog', { name: 'ติดตั้ง · เทสesp32c3', exact: true });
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
  await page.goto(origin);
  const card = page.locator('.project-card').filter({ has: page.getByRole('heading', { name: 'เทสesp32c3', exact: true }) });
  assert.equal(await card.count(), 1);
  await card.getByRole('heading', { name: 'เทสesp32c3', exact: true }).click();
  await page.waitForURL('**/projects/test-esp32c3');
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
  }
  await page.keyboard.press('Escape');
  await closed();
  await page.goto(`${origin}/projects/k-line-read-only-demo`);
  assert.equal(await page.getByRole('button', { name: 'Flash', exact: true }).isDisabled(), true);
  assert.equal(await page.locator('[aria-haspopup="dialog"]').count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS project native modal / focus trap + restoration / native Escape / busy close lock / stale firmware gate / responsive / legacy gate (all API + serial mocked)');
} finally { await browser.close(); }
