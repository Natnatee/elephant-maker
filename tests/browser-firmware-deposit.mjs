import assert from 'node:assert/strict';
import path from 'node:path';
import { launch, transient, fixture } from './simple-flash-harness.mjs';

const build = await transient('esbuild').build({
  stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import Firmware from './src/components/firmware-readback'; createRoot(document.getElementById('root')).render(<Firmware disabled={false} projectId="draft" initialBoardId="" onBusyChange={()=>{}} onAttached={(asset,boardId)=>{window.attached={asset,boardId}}}/>);`, resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', alias: { '@': path.resolve('src') },
  plugins: [{ name: 'mock-upload-only', setup(build) {
    build.onResolve({ filter: /submission-client$/ }, () => ({ path: 'upload', namespace: 'mock' }));
    build.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: `export async function uploadSubmissionAsset(projectId,file,kind,options){window.uploads.push({projectId,name:file.name,kind,options});return {id:'synthetic',name:file.name};}` }));
  } }],
});
const browser = await launch();
try {
  const page = await browser.newPage();
  await page.route('http://localhost:4179/**', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
  await page.goto('http://localhost:4179/');
  await page.evaluate(() => { window.uploads = []; });
  await page.addScriptTag({ content: build.outputFiles[0].text });
  await page.getByRole('button', { name: 'อัปโหลด .bin', exact: true }).click();
  const picker = page.getByLabel('เลือกไฟล์ firmware .bin', { exact: true });
  assert.equal(await picker.isDisabled(), true);
  await page.getByRole('button', { name: /ESP32-C3 SuperMini/ }).click();
  const full = Buffer.alloc(4194304, 0xff); fixture().copy(full);
  await picker.setInputFiles({ name: 'synthetic-backup.bin', mimeType: 'application/octet-stream', buffer: full });
  const attach = page.getByRole('button', { name: 'แนบ firmware กับฉบับร่าง', exact: true });
  await attach.waitFor();
  assert.equal(await attach.isDisabled(), true);
  assert.equal(await page.evaluate(() => window.uploads.length), 0);
  await page.getByRole('checkbox', { name: /ฉันตรวจข้อมูลลับแล้ว/ }).check();
  await attach.click();
  await page.getByRole('status').filter({ hasText: 'แนบ firmware แล้ว' }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.uploads[0].options), { boardId: 'esp32-c3-supermini', sensitiveDataConsent: true });
  assert.equal(await page.evaluate(() => window.attached.boardId), 'esp32-c3-supermini');
  await page.getByRole('button', { name: /ESP32-CYD/ }).click();
  await picker.setInputFiles({ name: 'wrong-chip.bin', mimeType: 'application/octet-stream', buffer: fixture() });
  await page.getByRole('status').filter({ hasText: 'ไม่ตรง' }).waitFor();
  assert.equal(await page.evaluate(() => window.uploads.length), 1);
  assert.equal(await attach.count(), 0);
  console.log('PASS synthetic full backup: local staging, explicit consent, attach callback, board mismatch before upload; no hardware or remote assets');
} finally { await browser.close(); }
