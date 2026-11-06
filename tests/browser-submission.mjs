// Isolated browser: no remote data, uploads or hardware access.
import assert from 'node:assert/strict';
import { buildHarness, harnessPage, launch, screenshot } from './submission-harness.mjs';
const bundle = await buildHarness();
const browser = await launch();
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function settled(page) { await page.waitForFunction(() => !document.querySelector('.sf-fields').disabled); }
async function select(page, label, names) {
  await page.getByLabel(label, { exact: true }).setInputFiles(names.map(name => ({ name, mimeType: name.endsWith('.png') ? 'image/png' : 'application/octet-stream', buffer: Buffer.from(name) })));
  await settled(page);
}
async function ready(page) {
  await page.getByLabel('ชื่อโปรเจกต์', { exact: true }).fill('Local project');
  await page.getByRole('textbox', { name: /^Highlight/ }).fill('Deferred upload');
  await page.getByLabel('อิเล็กทรอนิกส์', { exact: true }).check();
  await page.getByRole('textbox', { name: 'สรุปโปรเจกต์', exact: true }).fill('Summary');
}
try {
  const { page, context, state, errors } = await harnessPage(browser, bundle);
  try {
    assert.deepEqual(await page.locator('.sf-action-buttons button').allTextContents(), ['Preview', 'Deploy']);
    await ready(page);
    await button(page, '＋ เพิ่มวัสดุ').click();
    await page.getByLabel('ชื่อวัสดุ', { exact: true }).fill('Resistor');
    const materialPrice = page.locator('.sf-material input[type="number"]').nth(1);
    await materialPrice.focus();
    await materialPrice.pressSequentially('60');
    assert.equal(await materialPrice.inputValue(), '60', 'focus should select the default zero before typing a new price');
    await page.getByRole('spinbutton', { name: /ราคาขาย/ }).fill('1234.56');
    await select(page, '＋ เพิ่มภาพ', ['cover.png', 'gallery.png']);
    await select(page, '＋ เพิ่มไฟล์ 3D', ['case.stl', 'case.3mf']);
    await select(page, '＋ PDF', ['guide.pdf']);
    await select(page, '＋ ภาพ', ['step.png']);
    assert.equal(state.uploads.length, 0); assert.equal(state.saves.length, 0);
    assert.match(await page.locator('.sf-cover img').getAttribute('src'), /^blob:/);
    await button(page, '＋ ข้อความ').click();
    await page.getByLabel('ข้อความบล็อก 3', { exact: true }).fill('## Local Markdown');
    await button(page, 'Preview').click();
    await page.getByRole('dialog').waitFor();
    const saleLink = page.getByRole('dialog').getByRole('link', { name: /ราคาขาย 1,234\.56 บาท/ });
    assert.equal(await saleLink.getAttribute('href'), '#sf-preview-contacts');
    await saleLink.click();
    assert.equal(await page.getByRole('dialog').locator('#sf-preview-contacts').count(), 1);
    assert.equal(await page.getByRole('dialog').getByRole('heading', { name: 'Local Markdown' }).count(), 1);
    assert.match(await page.getByRole('dialog').getByRole('link', { name: 'guide.pdf ↓' }).getAttribute('href'), /^blob:/);
    assert.equal(state.uploads.length, 0); assert.equal(state.saves.length, 0);
    assert.deepEqual(await page.evaluate(() => window.testState.navigation), []);
    await button(page, 'ปิด Preview').click();
    await screenshot(page, 'local-desktop', 1440); await screenshot(page, 'local-mobile', 390);
    state.failUpload = true;
    await button(page, 'Deploy').click(); await settled(page);
    assert.equal(state.uploads.length, 1); assert.equal(state.saves.length, 0);
    assert.match(await page.getByRole('alert').innerText(), /Upload fixture failed/);
    assert.equal(await page.locator('.sf-thumb').count(), 2);
    state.failUpload = false; state.failSave = true;
    await button(page, 'Deploy').click(); await settled(page);
    assert.equal(state.uploads.length, 7); assert.equal(state.saves.length, 1);
    assert.equal(state.saved, null);
    assert.deepEqual(await page.evaluate(() => window.testState.navigation), []);
    // Remove a finalized file after a failed publication; preserve remaining uploads on retry.
    await button(page, 'ลบ case.stl').click();
    await page.getByLabel('ชื่อโปรเจกต์', { exact: true }).fill('Retry edited title');
    state.failSave = false; state.hold = 'save';
    await button(page, 'Deploy').click();
    await page.waitForFunction(() => document.querySelector('.sf-fields').disabled);
    assert.equal(await button(page, 'Preview').isDisabled(), true);
    await page.locator('.sf-action-buttons button').evaluateAll(buttons => buttons.forEach(button => button.click()));
    while (!state.release) await new Promise(resolve => setTimeout(resolve, 10));
    state.release(); state.release = null; state.hold = null;
    await settled(page);
    assert.equal(state.uploads.length, 7); assert.equal(state.saves.length, 2);
    assert.equal(state.saved.status, 'published'); assert.equal(state.saved.document.title, 'Retry edited title');
    assert.equal(state.saved.document.salePrice, 1234.56);
    assert.equal(state.saved.document.assets.length, 5);
    assert.equal(state.saves.at(-1).discardAssetIds.length, 1);
    assert.equal(state.saved.document.modelIds.length, 1);
    assert.equal(state.saved.document.galleryIds.length, 2);
    assert.ok(state.saved.document.assets.every(asset => !asset.path.startsWith('blob:')));
    assert.equal(state.events.at(-1), 'save');
    assert.deepEqual(errors, []);
    // Existing published assets remain untouched while editing/previewing and on Deploy.
    const edit = await harnessPage(browser, bundle, state.saved);
    try {
      assert.equal(await edit.page.getByRole('spinbutton', { name: /ราคาขาย/ }).inputValue(), '1234.56');
      await edit.page.getByRole('spinbutton', { name: /ราคาขาย/ }).fill('0');
      await edit.page.getByLabel('ชื่อโปรเจกต์', { exact: true }).fill('Published edit');
      await button(edit.page, 'Preview').click(); await edit.page.getByRole('dialog').waitFor();
      assert.equal(await edit.page.getByRole('dialog').getByRole('link', { name: 'ฟรี', exact: true }).count(), 1);
      assert.equal(edit.state.saves.length, 0); assert.equal(edit.state.uploads.length, 0);
      await button(edit.page, 'ปิด Preview').click();
      await button(edit.page, 'Deploy').click(); await settled(edit.page);
      assert.equal(edit.state.uploads.length, 0); assert.equal(edit.state.saves.length, 1);
      assert.equal(edit.state.saved.document.salePrice, 0);
      assert.deepEqual(edit.state.saved.document.assets, state.saved.document.assets);
      assert.deepEqual(edit.errors, []);
    } finally { await edit.context.close(); }
    console.log('PASS selection/Preview have no mutations; Deploy uploads before publish; failures retain local files; retry reuses finalized assets; removed assets discarded on final save; published edit does not reupload; desktop/mobile layouts');
  } finally { await context.close(); }
} finally { await browser.close(); }
