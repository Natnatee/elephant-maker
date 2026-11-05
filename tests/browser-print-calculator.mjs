// pnpm --package=playwright --shell-mode dlx "node tests/browser-print-calculator.mjs"
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { launch } from './simple-flash-harness.mjs';
import { zipSync, strToU8 } from 'fflate';

const require = createRequire(import.meta.url);
const origin = 'http://127.0.0.1:3114';
const vertices = [[0,0,0],[10,0,0],[10,10,0],[0,10,0],[0,0,10],[10,0,10],[10,10,10],[0,10,10]];
const faces = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]];
const stl = Buffer.alloc(84 + faces.length * 50);
stl.writeUInt32LE(faces.length, 80);
faces.forEach((face, i) => face.forEach((v, j) => vertices[v].forEach((n, k) => stl.writeFloatLE(n, 84 + i * 50 + 12 + j * 12 + k * 4))));
let server, browser, page, logs = '';
const results = [], errors = [], assets = [], bugs = [];
function stop() {
  if (!server?.pid || server.exitCode !== null) return;
  if (process.platform === 'win32') {
    try { execFileSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 }); } catch { server.kill(); }
  } else server.kill('SIGKILL');
}
const interrupted = () => { stop(); process.exit(1); };
process.once('SIGINT', interrupted);
process.once('SIGTERM', interrupted);
const deadline = setTimeout(() => {
  console.error(JSON.stringify({ error: 'Browser calculator exceeded 300 seconds', results, bugs, logs }));
  stop();
  void browser?.close().finally(() => process.exit(1));
  setTimeout(() => process.exit(1), 3000);
}, 300_000);
try {
  const probe = createServer();
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(3114, '127.0.0.1', resolve); });
  await new Promise(resolve => probe.close(resolve));
  server = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', '3114'], { env: { ...process.env, NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL || 'https://elephant-maker.vercel.app' }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', data => { logs = (logs + data).slice(-12000); });
  server.stderr.on('data', data => { logs = (logs + data).slice(-12000); });
  let spawnError;
  server.once('error', error => { spawnError = error; });
  let ready = false;
  for (let i = 0; i < 90; i++) {
    if (spawnError) throw spawnError;
    assert.equal(server.exitCode, null, logs);
    try { if ((await fetch(`${origin}/print-estimate`, { signal: AbortSignal.timeout(1500) })).ok) { ready = true; break; } } catch {}
    await sleep(250);
  }
  assert.ok(ready, logs);
  for (const pathname of ['/print-estimate', '/test-print-estimate', '/']) {
    const response = await fetch(`${origin}${pathname}`, { method: 'HEAD', signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, 200, pathname);
    assert.equal(response.headers.get('cross-origin-opener-policy'), pathname === '/print-estimate' ? 'same-origin' : null, pathname);
    assert.equal(response.headers.get('cross-origin-embedder-policy'), pathname === '/print-estimate' ? 'require-corp' : null, pathname);
  }
  browser = await launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  await context.addInitScript(() => {
    window.calculatorWorkers = { requests: [], results: [] };
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', ({ data }) => {
          if (data?.type === 'result') window.calculatorWorkers.results.push(data.result);
        });
      }
      postMessage(message, ...rest) {
        if (message?.profile) window.calculatorWorkers.requests.push({ profile: message.profile, ironing: message.ironing, support: message.support, fileName: message.file.name });
        return super.postMessage(message, ...rest);
      }
    };
  });
  page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', error => errors.push(String(error)));
  page.on('response', response => { if (response.url().includes('/orcawasm-test/')) assets.push({ url: response.url(), status: response.status() }); });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.locator('.site-sidebar a[href="/print-estimate"]').click();
  await page.waitForURL(`${origin}/print-estimate`);
  assert.equal(await page.evaluate(() => crossOriginIsolated), true, 'Sidebar must perform full isolated navigation');
  await page.locator('.site-sidebar a[href="/#explore"]').click();
  await page.waitForURL(`${origin}/#explore`);
  assert.equal(await page.evaluate(() => crossOriginIsolated), false, 'Leaving calculator must load a non-isolated document');
  await page.locator('.site-sidebar a[href="/print-estimate"]').click();
  await page.waitForURL(`${origin}/print-estimate`);
  assert.equal(await page.evaluate(() => crossOriginIsolated), true, 'Returning to calculator restores isolation');
  const root = page.locator('.print-calculator');
  const settingsCard = root.locator('[aria-labelledby="calculator-settings"]');
    const selects = settingsCard.locator('.calculator-fields > .calculator-selects select'), toggles = root.locator('.calculator-toggles input[type=checkbox]'), file = root.locator('input[type=file]');
    const supportMode = root.getByLabel('Support', { exact: true });
  await root.locator('h1').waitFor();
  const ad = page.locator('.calculator-ad-slot');
  await ad.waitFor();
  assert.match(await ad.evaluate(node => getComputedStyle(node).backgroundImage), /images\/images\.jpg/);
  const featured = page.locator('.calculator-sidebar a[href="/projects/b6d2cf53-f206-4cad-a1d7-12d74d6acbf7"]');
  await featured.waitFor();
  if (await featured.locator('img').count()) await page.waitForFunction(() => { const image = document.querySelector('.calculator-sidebar .card-image img'); return image?.complete && image.naturalWidth > 0; });
  await settingsCard.locator('.calculator-printer-options summary').click();
  assert.deepEqual(await selects.evaluateAll(nodes => nodes.map(n => n.value)), ['bambu-a1', '0.4', 'PLA']);
  assert.deepEqual(await toggles.evaluateAll(nodes => nodes.map(n => n.checked)), [true]);
  assert.equal(await supportMode.inputValue(), 'tree');
  const options = async index => selects.nth(index).locator('option').evaluateAll(nodes => nodes.map(n => n.value));
  assert.ok((await options(0)).length >= 150, 'Expose only the audited broad model catalog');
  assert.equal(await root.locator('input[type=search]').count(), 0);
  for (const term of ['P1S', 'SPARKX', 'Snapmaker U1']) assert.ok((await selects.nth(0).locator('option').allTextContents()).some(label => label.includes(term)));
  assert.ok(!(await selects.nth(0).locator('option').allTextContents()).some(label => /H2S/i.test(label)), 'H2S has no audited profile yet');
  assert.equal(await root.locator('.calculator-scale select').inputValue(), '1');
  assert.deepEqual(await options(1), ['0.2', '0.4', '0.6', '0.8']);
  assert.deepEqual(await options(2), ['PLA', 'PETG']);
  await selects.nth(0).selectOption('elegoo-cc2');
  assert.deepEqual(await options(1), ['0.4', '0.6', '0.8']);
  assert.deepEqual(await options(2), ['PLA']);
  await selects.nth(0).selectOption('bambu-a1');
  await page.getByRole('button', { name: 'English', exact: true }).first().click();
  await root.getByRole('heading', { name: '3D print time and price estimator', exact: true }).waitFor();
  assert.doesNotMatch(await root.innerText(), /[\u0e00-\u0e7f]/, 'All production calculator translations');
  const estimate = root.getByRole('button', { name: 'Estimate print time', exact: true });
  assert.equal(await estimate.isDisabled(), true);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 900 });
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) bugs.push(`Horizontal overflow at ${width}px before slicing`);
    await toggles.nth(0).uncheck(); await supportMode.selectOption('off');
    assert.deepEqual(await toggles.evaluateAll(nodes => nodes.map(n => n.checked)), [false]);
    assert.equal(await supportMode.inputValue(), 'off');
    await toggles.nth(0).check(); await supportMode.selectOption('tree');
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await file.setInputFiles({ name: 'cube.stl', mimeType: 'application/octet-stream', buffer: stl });
  await root.getByLabel('3D model preview').getByText(/Width: 10\.00 mm/).waitFor();
  await root.getByLabel('3D model preview').locator('canvas').waitFor();
  await root.locator('.calculator-scale select').selectOption('2');
  await root.getByLabel('3D model preview').getByText(/Width: 20\.00 mm/).waitFor();
  await estimate.click();
  await root.locator('.calculator-results, .calculator-error').first().waitFor({ timeout: 185000 });
  assert.equal(await root.locator('.calculator-error').count(), 0, await root.innerText());
  assert.equal(await page.evaluate(() => window.calculatorWorkers.requests.at(-1).fileName), 'scaled-model.stl');
  const scaledLayers = await page.evaluate(() => window.calculatorWorkers.results.at(-1).layers);
  await root.locator('.calculator-scale select').selectOption('1');
  assert.equal(await root.locator('.calculator-results').count(), 0, 'Changing scale invalidates the old result');
  await estimate.click();
  await root.locator('.calculator-results, .calculator-error').first().waitFor({ timeout: 185000 });
  assert.equal(await root.locator('.calculator-error').count(), 0, await root.innerText());
  assert.equal(await page.evaluate(() => window.calculatorWorkers.requests.at(-1).fileName), 'cube.stl');
  assert.ok(scaledLayers > await page.evaluate(() => window.calculatorWorkers.results.at(-1).layers), 'Scaled geometry must produce more sliced layers');
  const xml = `<?xml version="1.0"?><model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" unit="millimeter"><resources><object id="1" type="model"><mesh><vertices>${vertices.map(([x,y,z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join('')}</vertices><triangles>${faces.map(([a,b,c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('')}</triangles></mesh></object></resources><build><item objectid="1"/></build></model>`;
  const archive = zipSync({ '3D/3dmodel.model': strToU8(xml) });
  await file.setInputFiles({ name: 'sample.3mf', mimeType: 'model/3mf', buffer: Buffer.from(archive) });
  await root.getByLabel('3D model preview').getByText(/Width: 10\.00 mm/).waitFor();
  await root.getByLabel('3D model preview').locator('canvas').waitFor();
  await root.locator('.calculator-scale select').selectOption('2');
  await root.getByLabel('3D model preview').getByText(/Width: 20\.00 mm/).waitFor();
  await estimate.click();
  await root.locator('.calculator-results, .calculator-error').first().waitFor({ timeout: 185000 });
  assert.equal(await root.locator('.calculator-error').count(), 0, await root.innerText());
  assert.equal(await page.evaluate(() => window.calculatorWorkers.requests.at(-1).fileName), 'scaled-model.stl');
  await file.setInputFiles({ name: 'cube.stl', mimeType: 'application/octet-stream', buffer: stl });
  await root.locator('.calculator-scale select').selectOption('1');
  async function run(nozzle) {
    await selects.nth(1).selectOption(String(nozzle));
    assert.equal(await root.locator('.calculator-results').count(), 0, 'Changing nozzle clears previous results');
    await estimate.click();
    for (const control of await settingsCard.locator('select, input, .calculator-actions button').all()) {
      if (await control.textContent() === 'Cancel') continue;
      assert.equal(await control.isDisabled(), true, 'Settings and estimate disabled while busy');
    }
    await root.locator('.calculator-results, .calculator-error').first().waitFor({ timeout: 185000 });
    assert.equal(await root.locator('.calculator-error').count(), 0, await root.innerText());
    const result = await page.evaluate(() => window.calculatorWorkers.results.at(-1));
    const request = await page.evaluate(() => window.calculatorWorkers.requests.at(-1));
    assert.equal(request.profile.nozzle, nozzle);
    assert.equal(request.profile.material, 'PLA');
    assert.equal(result.configuration.nozzle, nozzle);
    assert.equal(result.support, 'tree'); assert.equal(result.ironing, true);
    assert.ok(result.estimatedSeconds > 0 && result.grams > 0 && result.layers > 0);
    assert.ok(await root.locator('.calculator-results').innerText().then(text => text.includes(result.grams.toFixed(2))));
    await root.locator('.calculator-details summary').click();
    const details = await root.locator('.calculator-details').innerText();
    assert.ok(details.includes(result.profile));
    assert.ok(details.includes(String(result.layers)));
    assert.match(details, /Ironing: All top surfaces/);
    assert.match(details, /Support: tree/);
    assert.equal(await root.getByRole('button', { name: /download/i }).count(), 0);
    results.push({ nozzle, ...result });
    console.log(JSON.stringify({ nozzle, seconds: result.estimatedSeconds, grams: result.grams, layers: result.layers, configuration: result.configuration }));
    if (nozzle === 0.4) {
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 900 });
        if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) bugs.push(`Horizontal overflow at ${width}px with results/details`);
      }
      await page.setViewportSize({ width: 1280, height: 900 });
    }
  }
  await run(0.4); await run(0.2); await run(0.8);
  assert.equal(new Set(results.map(r => r.layers)).size, 3, 'Native nozzle profiles change layers');
  assert.equal(new Set(results.map(r => r.estimatedSeconds)).size, 3, 'Native nozzle profiles change time');
  assert.equal(new Set(results.map(r => r.grams)).size, 3, 'Native nozzle profiles change material');
  for (const label of ['Bambu Lab P1S', 'Creality SPARKX i7', 'Snapmaker U1']) {
    await selects.nth(0).selectOption({ label });
    await run(0.4);
  }
  // Restore native defaults and obtain a fresh result before each invalidation check.
  for (const change of [() => toggles.nth(0).uncheck(), () => supportMode.selectOption('off'), () => selects.nth(2).selectOption('PETG'), () => selects.nth(0).selectOption('elegoo-cc2'), () => file.setInputFiles({ name: 'other.stl', mimeType: 'application/octet-stream', buffer: stl })]) {
    await selects.nth(0).selectOption('bambu-a1');
    await selects.nth(2).selectOption('PLA');
    await toggles.nth(0).check(); await supportMode.selectOption('tree');
    await run(0.4);
    await change();
    assert.equal(await root.locator('.calculator-results').count(), 0);
  }
  assert.ok(assets.some(a => /slicer-mt\.wasm/.test(a.url) && a.status === 200), 'Real native WASM loaded');
  assert.deepEqual(errors, []);
  assert.deepEqual(bugs, [], 'Mobile layout bugs');
  console.log(JSON.stringify({ passed: true, nativeRuns: results.length, results: results.slice(0, 3).map(({ nozzle, estimatedSeconds, grams, layers, configuration }) => ({ nozzle, estimatedSeconds, grams, layers, configuration })), bugs, errors }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ passed: false, error: String(error), results, bugs, errors, pageText: await page?.locator('body').innerText().catch(() => ''), logs }, null, 2));
  throw error;
} finally {
  try { await browser?.close(); } finally { stop(); clearTimeout(deadline); process.removeListener('SIGINT', interrupted); process.removeListener('SIGTERM', interrupted); }
}
