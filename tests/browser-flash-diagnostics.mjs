import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { launch, buildHarness, harnessPage, fixture, ready } from './simple-flash-harness.mjs';

const browser = await launch();
const projectId = '00000000-0000-4000-8000-000000000001';
try {
  const script = await buildHarness({ modal: true, projectId });
  const page = await harnessPage(browser, script, [], { skipReady: true });
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  const bytes = fixture('ESP32');
  await page.route('**/api/projects/*/firmware*', async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.has('download')) return route.fulfill({ body: bytes });
    await hold;
    await route.fulfill({ json: { id: projectId, name: 'Smart-Weather', chip: 'ESP32', board: 'ESP32-CYD', boardId: 'esp32-cyd', flashBytes: 4194304, byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), applicationOffset: 65536, scope: 'project', fileId: projectId, downloadUrl: `/api/projects/${projectId}/firmware?download=1&assetId=${projectId}` } });
  });
  await page.getByRole('button', { name: 'Flash', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('กำลังตรวจรุ่นบอร์ดจากเฟิร์มแวร์…').waitFor();
  assert.equal(await dialog.locator('img').count(), 0);
  assert.equal(await dialog.getByText(/ESP32-C3/).count(), 0);
  assert.equal(await dialog.getByRole('button', { name: 'Flash', exact: true }).isDisabled(), true);
  release();
  await ready(dialog);
  await dialog.getByText('ESP32-CYD · ESP32 · 4 MB', { exact: true }).waitFor();
  await page.evaluate(() => { window.flashMock.inspectError = 'Failed to open port password=secret-value https://private.example/token'; });
  await dialog.getByRole('button', { name: 'Flash', exact: true }).click();
  await page.waitForFunction(() => window.flashMock.requests.length === 1);
  assert.deepEqual(await page.evaluate(() => window.flashMock.requests[0].options.filters), []);
  await page.evaluate(() => window.flashMock.choose());
  await dialog.getByRole('log').filter({ hasText: 'Failed to open' }).waitFor();
  await dialog.locator('summary').click();
  const diagnostic = await dialog.locator('details').textContent();
  assert.match(diagnostic, /expectedChip.*ESP32/);
  assert.doesNotMatch(diagnostic, /secret-value|private.example|password/);
  assert.equal(await page.evaluate(() => window.flashMock.installs), 0);
  await page.evaluate(() => { delete window.flashMock.inspectError; });
  await dialog.getByRole('button', { name: 'Flash', exact: true }).click();
  await dialog.getByRole('log').filter({ hasText: '3 วินาที' }).waitFor();
  await dialog.getByRole('button', { name: 'ยกเลิก', exact: true }).click();
  await dialog.getByRole('log').filter({ hasText: 'ยังไม่ได้ติดตั้ง' }).waitFor();
  await page.waitForTimeout(3100);
  assert.equal(await page.evaluate(() => window.flashMock.installs), 0);
  console.log('PASS neutral loading → CYD manifest; no C3 placeholder; unfiltered CYD chooser; safe actionable original transport error; no hardware');
} finally { await browser.close(); }
