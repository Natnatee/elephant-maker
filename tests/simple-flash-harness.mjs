import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { languageMockPlugin } from './language-mock.mjs';

export function transient(name) {
  const entry = (process.env.PATH || '').split(path.delimiter)
    .map(dir => path.resolve(dir, `../${name}/package.json`)).find(existsSync);
  if (!entry) throw new Error(`Use pnpm --package=esbuild --package=playwright --shell-mode dlx "node tests/browser-test-flash.mjs" (missing ${name})`);
  return createRequire(entry)(name);
}
export async function launch() {
  return transient('playwright').chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' });
}
export const origin = process.env.TEST_BASE_URL || 'http://localhost:3000';
export function fixture(chip = 'ESP32-C3') {
  const bytes = Buffer.alloc(0x10030, 0xff);
  for (const offset of [chip === 'ESP32' ? 0x1000 : 0, 0x10000]) {
    bytes.fill(0, offset, offset + 48);
    bytes[offset] = 0xe9; bytes[offset + 1] = 1; bytes[offset + 3] = chip === "ESP32-S3" ? 0x40 : 0x20;
    bytes.writeUInt16LE(chip === 'ESP32' ? 0 : chip === 'ESP32-S3' ? 9 : 5, offset + 12);
    bytes.writeUInt32LE(0x3fc80000, offset + 24);
    bytes.writeUInt32LE(4, offset + 28);
    bytes[offset + 47] = 0xef;
  }
  bytes.fill(0, 0x8000, 0x8020);
  bytes.writeUInt16LE(0x50aa, 0x8000);
  bytes.writeUInt32LE(0x10000, 0x8004);
  bytes.writeUInt32LE(0x100000, 0x8008);
  return bytes;
}
export async function mockApi(page, mode = 'valid') {
  const bytes = fixture();
  const calls = [];
  await page.route('**/api/test-flash/**', async route => {
    const request = route.request();
    assert.equal(request.method(), 'GET');
    assert.equal(request.headers()['x-elephant-local-test'], '1');
    const url = new URL(request.url());
    assert.equal(url.pathname, '/api/test-flash/esp32-c3-check');
    calls.push(url.search);
    if (mode === 'missing') return route.fulfill({ status: 404, body: '' });
    if (url.searchParams.get('download') === '1') return route.fulfill({ body: bytes, contentType: 'application/octet-stream' });
    return route.fulfill({ json: {
      id: 'esp32-c3-check', name: 'ESP32_C3_CHECK', chip: mode === 'metadata' ? 'ESP32' : 'ESP32-C3',
      board: 'ESP32-C3 SuperMini', flashBytes: 4194304, byteLength: bytes.length,
      sha256: mode === 'digest' ? '0'.repeat(64) : createHash('sha256').update(bytes).digest('hex'),
      applicationOffset: 65536, scope: 'local-only', includesWifiCredentials: true,
      preparedAt: '2026-10-14T00:00:00.000Z',
    } });
  });
  return calls;
}
export async function mockSerial(page, granted = []) {
  await page.addInitScript(({ granted }) => {
    const state = window.flashMock = { gets: 0, requests: [], opens: 0, inspections: [], installs: 0, closes: 0, compatible: true, reset: 'automatic' };
    const ports = granted.map((matching, index) => ({
      id: index,
      getInfo: () => ({ usbVendorId: matching ? 0x303a : 0x1234, usbProductId: 0x1001 }),
      open: () => { state.opens++; throw new Error('No real serial transport allowed'); },
    }));
    const serial = new EventTarget();
    serial.getPorts = async () => { state.gets++; return ports; };
    serial.requestPort = options => {
      state.requests.push({ options, active: navigator.userActivation.isActive });
      return new Promise((resolve, reject) => {
        state.cancelPicker = () => reject(new DOMException('Cancelled', 'NotFoundError'));
        state.choose = () => resolve({ id: 'chosen', getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }) });
      });
    };
    state.unplug = () => { const event = new Event('disconnect'); Object.defineProperty(event, 'target', { value: state.selected }); serial.dispatchEvent(event); };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: serial });
  }, { granted });
}
export async function ready(scope) {
  await scope.getByRole('log').filter({ hasText: 'เฟิร์มแวร์พร้อม' }).waitFor();
  assert.equal(await scope.getByRole('button', {name: 'Flash', exact: true}).isDisabled(), true);
  await scope.getByRole('checkbox').check();
}
export async function shape(scope) {
  assert.equal(await scope.locator('input[type=checkbox]').count(), 1);
  const log = scope.getByRole('log');
  assert.equal(await log.getAttribute('aria-live'), 'polite');
  const root = log.locator('..');
  assert.equal(await root.locator(':scope > *').count(), 3);
  assert.equal(await root.getByRole('button').count(), 1);
}
export async function buildHarness({ modal = false, projectId } = {}) {
  const component = modal ? 'ProjectFlash' : 'TestFlash';
  const componentPath = modal ? 'project-flash' : 'test-flash';
  let styles = '';
  if (modal) {
    // Compile the real utility definitions, rather than faking modal layout in CSS.
    const require = createRequire(path.resolve('package.json'));
    const tailwind = require('tailwindcss');
    const css = ['theme.css', 'preflight.css', 'utilities.css']
      .map(file => readFileSync(require.resolve(`tailwindcss/${file}`), 'utf8')).join('\n');
    const sources = ['project-flash', 'test-flash'].map(name =>
      readFileSync(path.resolve(`src/components/${name}.tsx`), 'utf8')).join('\n');
    const candidates = [...sources.matchAll(/className="([^"]+)"/g)].flatMap(match => match[1].split(/\s+/));
    styles = (await tailwind.compile(css)).build(candidates);
  }
  const result = await transient('esbuild').build({
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import ${component} from './src/components/${componentPath}'; const style = document.createElement('style'); style.textContent = ${JSON.stringify(styles)}; document.head.append(style); createRoot(document.getElementById('root')).render(React.createElement(${component}, ${JSON.stringify(modal ? {title: 'Test project', projectId} : {projectId})}));`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
    alias: { '@': path.resolve('src') },
    plugins: [languageMockPlugin(), { name: 'fake-device-only-at-ui-boundary', setup(build) {
      build.onResolve({ filter: /test-flash-device$/ }, args => args.importer.replaceAll('\\', '/').endsWith('/components/test-flash.tsx') ? { path: 'device', namespace: 'fake' } : undefined);
      build.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: `
        export async function inspectFlashDevice(port) {
          const s = window.flashMock; s.inspections.push(port.id); s.selected = port;
                    if (s.inspectError) throw Error(s.inspectError);
          return {transport: {setDeviceLostCallback(fn) {s.lost = fn}, async disconnect() {s.closes++; if (s.failCleanup) throw Error('cleanup failed')}}};
        }
        export function checkFlashCompatibility() {if (!window.flashMock.compatible) throw Error('incompatible');}
        export async function installFlashPackage(device, bytes, progress) {
          const s = window.flashMock; s.installs++; s.byteLength = bytes.length;
          progress(1, 4); await new Promise(resolve => {s.finish = resolve}); progress(4,4);
          if (s.failWrite) throw Error('write failed');
          if (s.reset === 'reset-disconnect') s.lost?.();
          return {reset:['automatic', 'cleanup-failure', 'reset-disconnect'].includes(s.reset) ? 'attempted' : s.reset};
        }`, loader: 'js' }));
    } }],
  });
  return result.outputFiles[0].text;
}
export async function harnessPage(browser, script, granted = [], { skipReady = false } = {}) {
  const page = await browser.newPage();
  await mockSerial(page, granted);
  await page.route('http://localhost:4179/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' }));
  await mockApi(page);
  await page.goto('http://localhost:4179/');
  await page.addScriptTag({ content: script });
  if (!skipReady) await ready(page);
  return page;
}
