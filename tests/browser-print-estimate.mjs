import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { launch } from './simple-flash-harness.mjs';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';

const require = createRequire(import.meta.url);
const origin = 'http://127.0.0.1:3112';
const vertices = [[0,0,0],[10,0,0],[10,10,0],[0,10,0],[0,0,10],[10,0,10],[10,10,10],[0,10,10]];
const faces = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]];
const stl = Buffer.alloc(84 + faces.length * 50);
stl.writeUInt32LE(faces.length, 80);
faces.forEach((face, i) => face.forEach((v, j) => vertices[v].forEach((n, k) => stl.writeFloatLE(n, 84 + i * 50 + 12 + j * 12 + k * 4))));
const model = `<?xml version="1.0"?><model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" unit="millimeter"><resources><object id="1" type="model"><mesh><vertices>${vertices.map(([x,y,z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join('')}</vertices><triangles>${faces.map(([a,b,c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('')}</triangles></mesh></object></resources><build><item objectid="1"/></build></model>`;
const threeMf = Buffer.from(zipSync({
  '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
  '_rels/.rels': strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
  '3D/3dmodel.model': strToU8(model),
}));
const projectThreeMf = Buffer.from(zipSync({
  '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
  '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
  '3D/3dmodel.model': strToU8(model),
  'Metadata/project_settings.config': strToU8(JSON.stringify({ enable_support: '0', layer_height: '9' })),
  'Metadata/': new Uint8Array(),
  'Metadata/cut_information.xml': strToU8('<cut_information>discarded history</cut_information>'),
  'Metadata/arbitrary_slicer_state.json': strToU8('{"ignored":true}'),
  'Metadata/slice_info.config': strToU8('<config/>'),
  'Metadata/plate_1.gcode': strToU8('DO NOT EXECUTE CACHED GCODE'),
  'Metadata/plate_1.gcode.md5': strToU8('unused'),
  'Metadata/filament_sequence.json': strToU8('{}'),
  'Metadata/custom_gcode_per_layer.xml': strToU8('<custom_gcodes/>'),
  'Metadata/model_settings.config': strToU8('<config><object id="1"/><plate><metadata key="plater_id" value="1"/><model_instance><metadata key="object_id" value="1"/><metadata key="instance_id" value="0"/></model_instance></plate></config>'),
}));
// Watertight extruded T: a narrow stem with a broad, unsupported horizontal cap.
const outline = [[8,0],[12,0],[12,12],[30,12],[30,16],[0,16],[0,12],[8,12]];
const tVertices = [0, 8].flatMap(y => outline.map(([x,z]) => [x,y,z]));
const cap = [[0,1,2],[0,2,7],[6,7,2],[6,2,3],[6,3,4],[6,4,5]];
const tFaces = cap.flatMap(([a,b,c]) => [[a,b,c],[a+8,c+8,b+8]]);
outline.forEach((_, a) => { const b = (a + 1) % 8; tFaces.push([a,b+8,b], [a,a+8,b+8]); });
const overhangStl = Buffer.alloc(84 + tFaces.length * 50);
overhangStl.writeUInt32LE(tFaces.length, 80);
tFaces.forEach((face, i) => face.forEach((v, j) => tVertices[v].forEach((n, k) => overhangStl.writeFloatLE(n, 84 + i * 50 + 12 + j * 12 + k * 4))));
let browser;
let page;
let server;
let logs = '';
const results = [];
const diagnostics = { javascript: [], worker: [], console: [], notFound: [], failedRequests: [], blocked: [], workers: [] };
function stopServer() {
  if (!server?.pid || server.exitCode !== null) return;
  if (process.platform === 'win32') {
    try { execFileSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 }); }
    catch { server.kill(); }
  } else server.kill('SIGKILL');
}
const deadline = setTimeout(() => {
  console.error('Browser smoke exceeded 240 seconds');
  stopServer();
  process.exit(1);
}, 240_000);
const interrupted = () => { stopServer(); process.exit(1); };
process.once('SIGINT', interrupted);
process.once('SIGTERM', interrupted);
try {
  // Refuse an occupied port so readiness can never accidentally target another server.
  const { createServer } = await import('node:net');
  const probe = createServer();
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(3112, '127.0.0.1', resolve); });
  await new Promise(resolve => probe.close(resolve));
  server = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', '3112'], {
    env: { ...process.env, NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL || 'https://elephant-maker.vercel.app' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', data => { logs = (logs + data).slice(-16000); });
  server.stderr.on('data', data => { logs = (logs + data).slice(-16000); });
  let spawnError;
  server.once('error', error => { spawnError = error; });
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (spawnError) throw spawnError;
    assert.equal(server.exitCode, null, logs);
    try { if ((await fetch(`${origin}/test-print-estimate`, { signal: AbortSignal.timeout(1000) })).ok) { ready = true; break; } } catch {}
    await sleep(250);
  }
  assert.ok(ready, `Production server not ready: ${logs}`);
  browser = await launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', acceptDownloads: true });
  await context.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || !['GET', 'HEAD'].includes(request.method())) {
      diagnostics.blocked.push(`${request.method()} ${url.origin}${url.pathname}`);
      return route.abort();
    }
    return route.continue();
  });
  page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', error => diagnostics.javascript.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') diagnostics.console.push(message.text()); });
  page.on('response', response => { if (response.status() === 404) diagnostics.notFound.push(response.url()); });
  page.on('requestfailed', request => { if (new URL(request.url()).origin === origin) diagnostics.failedRequests.push(`${request.url()}: ${request.failure()?.errorText}`); });
  page.on('worker', worker => {
    diagnostics.workers.push(worker.url());
    worker.on('console', message => { if (message.type() === 'error') diagnostics.worker.push(message.text()); });
  });
  await page.goto(`${origin}/test-print-estimate`, { waitUntil: 'networkidle' });
  const root = page.locator('.print-estimate-test');
  await root.locator('input[type=file]').waitFor();
  const numbers = root.locator('input[type=number]');
  const comparison = root.locator('.estimate-comparison strong');
  const downloadButton = root.locator('button').last();
  async function report() {
    const pending = page.waitForEvent('download');
    await downloadButton.click();
    const download = await pending;
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString());
  }
  async function overflow(width) {
    await page.setViewportSize({ width, height: 844 });
    const size = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) }));
    assert.ok(size.content <= size.viewport + 1, `Horizontal overflow at ${width}px: ${JSON.stringify(size)}`);
  }
  const supportSelect = root.locator('select');
  assert.equal(await supportSelect.inputValue(), 'normal');
  assert.deepEqual(await supportSelect.locator('option').evaluateAll(options => options.map(option => option.value)), ['off', 'normal', 'tree']);
  let runs = 0;
  async function runEstimate() {
    await root.locator('.estimate-buttons button').first().click();
    await root.locator('.estimate-metrics, .estimate-error').first().waitFor({ timeout: 45_000 });
    assert.equal(await root.locator('.estimate-error').count(), 0, (await root.locator('.estimate-error').allTextContents()).join('\n'));
    runs++;
  }
  async function assertCleared() {
    assert.equal(await root.locator('.estimate-metrics').count(), 0);
    assert.equal(await root.locator('details').count(), 0);
    assert.equal(await comparison.count(), 0);
    assert.equal(await downloadButton.isDisabled(), true);
  }
  for (const [name, buffer] of [['cube.stl', stl], ['cube.3mf', threeMf], ['orca-project.3mf', projectThreeMf]]) {
    await root.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
    await assertCleared();
    await runEstimate();
    await numbers.nth(0).fill('0');
    await numbers.nth(1).fill('10');
    await numbers.nth(2).fill('0');
    await comparison.waitFor();
    const output = await report();
    assert.equal(output.support, 'normal');
    assert.equal(output.file, name);
    assert.ok(Number.isFinite(output.estimatedSeconds) && output.estimatedSeconds > 0);
    if (name === 'orca-project.3mf') {
      assert.ok(output.warnings.some(warning => /geometry-only.*source print settings/i.test(warning)), JSON.stringify(output.warnings));
      await root.locator('details').evaluate(element => { element.open = true; });
      assert.match(await root.locator('details').innerText(), /geometry-only.*source print settings/i);
    }
    assert.ok(output.grams > 0);
    assert.ok(output.layers > 0);
    assert.equal(output.baselineSeconds, 600);
    const expected = (output.estimatedSeconds - 600) / 600 * 100;
    assert.ok(Math.abs(output.differencePercent - expected) < 1e-9);
    assert.equal(await comparison.textContent(), `${expected > 0 ? '+' : ''}${expected.toFixed(2)}%`);
    await numbers.nth(1).fill('20');
    const negative = (output.estimatedSeconds - 1200) / 1200 * 100;
    await page.waitForFunction(text => document.querySelector('.estimate-comparison strong')?.textContent === text, `${negative.toFixed(2)}%`);
    await numbers.nth(1).fill('0');
    assert.equal(await comparison.count(), 0);
    assert.equal(await downloadButton.isDisabled(), true);
    await numbers.nth(1).fill('60');
    assert.equal(await root.getByRole('alert').count(), 1);
    assert.equal(await comparison.count(), 0);
    await numbers.nth(1).fill('10');
    await root.locator('details').evaluate(element => { element.open = true; });
    for (const width of [390, 320]) await overflow(width);
    results.push({ file: name, seconds: output.estimatedSeconds, grams: output.grams, layers: output.layers, percent: output.differencePercent });
  }
  await root.locator('input[type=file]').setInputFiles({ name: 'overhang-t.stl', mimeType: 'application/octet-stream', buffer: overhangStl });
  await assertCleared();
  const supportResults = {};
  for (const support of ['off', 'normal', 'tree']) {
    await supportSelect.selectOption(support);
    await assertCleared();
    await runEstimate();
    const output = await report();
    assert.equal(output.support, support);
    assert.equal(output.file, 'overhang-t.stl');
    assert.ok(Number.isFinite(output.grams) && output.grams > 0);
    assert.ok(Number.isFinite(output.estimatedSeconds) && output.estimatedSeconds > 0);
    await root.locator('details').evaluate(element => { element.open = true; });
    assert.match(await root.locator('details').innerText(), new RegExp(`Support: ${support}`));
    for (const width of [390, 320]) await overflow(width);
    supportResults[support] = output;
    results.push({ file: output.file, support, seconds: output.estimatedSeconds, grams: output.grams, layers: output.layers });
  }
  // Integration signal only: generated support must add material and work, not match a reference slicer.
  for (const support of ['normal', 'tree']) {
    assert.ok(supportResults[support].grams > supportResults.off.grams, `${support} did not add support material: ${JSON.stringify(results)}`);
    assert.ok(supportResults[support].estimatedSeconds > supportResults.off.estimatedSeconds, `${support} did not add print time: ${JSON.stringify(results)}`);
  }
  await supportSelect.selectOption('off');
  await assertCleared();
  assert.equal(diagnostics.workers.filter(url => url.endsWith('/print-estimate/engine/src/slicer.worker.js')).length, runs);
  assert.deepEqual(diagnostics.javascript, []);
  assert.deepEqual(diagnostics.worker, []);
  assert.deepEqual(diagnostics.notFound, []);
  assert.deepEqual(diagnostics.failedRequests, []);
  console.log(JSON.stringify({ passed: true, results, mobileWidths: [390, 320], diagnostics }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ results, diagnostics, pageText: await page?.locator('body').innerText().catch(() => ''), serverLogs: logs }, null, 2));
  throw error;
} finally {
  try { await browser?.close(); } finally {
    stopServer();
    clearTimeout(deadline);
    process.removeListener('SIGINT', interrupted);
    process.removeListener('SIGTERM', interrupted);
  }
}
