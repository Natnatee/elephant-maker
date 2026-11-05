import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { launch } from './simple-flash-harness.mjs';

const require = createRequire(import.meta.url);
const origin = 'http://127.0.0.1:3113';
// Production by default; ORCAWASM_SERVER_MODE=dev avoids racing another production build.
const mode = process.env.ORCAWASM_SERVER_MODE || 'start';
assert.ok(['start', 'dev'].includes(mode));
const vertices = [[0,0,0],[10,0,0],[10,10,0],[0,10,0],[0,0,10],[10,0,10],[10,10,10],[0,10,10]];
const faces = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]];
const stl = Buffer.alloc(84 + faces.length * 50);
stl.writeUInt32LE(faces.length, 80);
faces.forEach((face, i) => face.forEach((v, j) => vertices[v].forEach((n, k) => stl.writeFloatLE(n, 84 + i * 50 + 12 + j * 12 + k * 4))));
const results = [];
const diagnostics = { javascript: [], worker: [], console: [], notFound: [], failedRequests: [], workers: [], assets: [] };
let browser, page, server;
let logs = '';
function stopServer() {
  if (!server?.pid || server.exitCode !== null) return;
  if (process.platform === 'win32') {
    try { execFileSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 }); }
    catch { server.kill(); }
  } else server.kill('SIGKILL');
}
const deadline = setTimeout(() => {
  console.error(JSON.stringify({ error: 'Browser OrcaWasm exceeded 240 seconds', results, diagnostics, serverLogs: logs }, null, 2));
  stopServer();
  void browser?.close().finally(() => process.exit(1));
  setTimeout(() => process.exit(1), 3000);
}, 240_000);
const interrupted = () => { stopServer(); process.exit(1); };
process.once('SIGINT', interrupted);
process.once('SIGTERM', interrupted);
try {
  const probe = createServer();
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(3113, '127.0.0.1', resolve); });
  await new Promise(resolve => probe.close(resolve));
  server = spawn(process.execPath, [require.resolve('next/dist/bin/next'), mode, '--hostname', '127.0.0.1', '--port', '3113'], {
    env: { ...process.env, NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL || 'https://elephant-maker.vercel.app' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', data => { logs = (logs + data).slice(-16000); });
  server.stderr.on('data', data => { logs = (logs + data).slice(-16000); });
  let spawnError;
  server.once('error', error => { spawnError = error; });
  let ready = false;
  for (let i = 0; i < 90; i++) {
    if (spawnError) throw spawnError;
    assert.equal(server.exitCode, null, logs);
    try { if ((await fetch(`${origin}/test-orcawasm`, { signal: AbortSignal.timeout(1500) })).ok) { ready = true; break; } } catch {}
    await sleep(250);
  }
  assert.ok(ready, `Server not ready: ${logs}`);
  const headers = [];
  for (const pathname of ['/test-orcawasm', '/orcawasm-test/worker.js', '/orcawasm-test/assets/slicer-mt.js', '/test-print-estimate']) {
    const response = await fetch(`${origin}${pathname}`, { method: 'HEAD', signal: AbortSignal.timeout(20_000) });
    assert.equal(response.status, 200, pathname);
    const coop = response.headers.get('cross-origin-opener-policy');
    const coep = response.headers.get('cross-origin-embedder-policy');
    headers.push({ pathname, coop, coep });
    if (pathname === '/test-print-estimate') {
      assert.equal(coop, null, 'Original page must remain unisolated');
      assert.equal(coep, null, 'Original page must remain unisolated');
    } else {
      assert.equal(coop, 'same-origin', pathname);
      assert.equal(coep, 'require-corp', pathname);
    }
  }
  console.log(JSON.stringify({ headers }));
  browser = await launch();
  const targets = await browser.newBrowserCDPSession();
  diagnostics.pthreads = [];
  targets.on('Target.targetCreated', ({ targetInfo }) => {
    if (targetInfo.type === 'worker' && /slicer-mt\.js/.test(targetInfo.url)) diagnostics.pthreads.push(targetInfo.url);
  });
  targets.on('Target.targetInfoChanged', ({ targetInfo }) => {
    if (targetInfo.type === 'worker' && /slicer-mt\.js/.test(targetInfo.url)) diagnostics.pthreads.push(targetInfo.url);
  });
  await targets.send('Target.setDiscoverTargets', { discover: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', acceptDownloads: true });
  page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', error => diagnostics.javascript.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') diagnostics.console.push(message.text()); });
  page.on('response', response => {
    if (response.status() === 404) diagnostics.notFound.push(response.url());
    if (response.url().includes('/orcawasm-test/')) diagnostics.assets.push({ url: response.url(), status: response.status() });
  });
  page.on('requestfailed', request => diagnostics.failedRequests.push(`${request.url()}: ${request.failure()?.errorText}`));
  page.on('worker', worker => {
    diagnostics.workers.push(worker.url());
    worker.on('console', message => { if (message.type() === 'error') diagnostics.worker.push(message.text()); });
  });
  await page.goto(`${origin}/test-orcawasm`, { waitUntil: 'networkidle' });
  assert.deepEqual(await page.evaluate(() => ({ isolated: crossOriginIsolated, shared: typeof SharedArrayBuffer })), { isolated: true, shared: 'function' });
  const root = page.locator('.print-estimate-test');
  const inputs = root.locator('input[type=file]');
  assert.equal(await inputs.count(), 2);
  assert.equal(await inputs.nth(0).getAttribute('accept'), '.stl,.3mf');
  assert.equal(await inputs.nth(1).getAttribute('accept'), '.gcode');
  assert.equal(await root.locator('select').inputValue(), 'tree');
  async function run(name) {
    const started = Date.now();
    await root.locator('.estimate-buttons button').first().click();
    await root.locator('.estimate-metrics, .estimate-error').first().waitFor({ timeout: 185_000 });
    if (await root.locator('.estimate-error').count()) {
      const error = await root.locator('.estimate-error').innerText();
      results.push({ file: name, error, wallMs: Date.now() - started });
      console.log(JSON.stringify(results.at(-1)));
      return false;
    }
    const pending = page.waitForEvent('download');
    await root.locator('button').last().click();
    const stream = await (await pending).createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const output = JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(output.file, name);
    assert.equal(output.support, 'tree');
    assert.ok(Number.isFinite(output.estimatedSeconds) && output.estimatedSeconds > 0);
    assert.ok(Number.isFinite(output.grams) && output.grams > 0);
    assert.ok(output.layers > 0);
    assert.equal(output.baselineSeconds, 26249);
    assert.ok(Math.abs(output.differencePercent - (output.estimatedSeconds - 26249) / 26249 * 100) < 1e-9);
    results.push({ ...output, wallMs: Date.now() - started, weightDifferenceGrams: output.grams - 223.17, weightDifferencePercent: (output.grams - 223.17) / 223.17 * 100 });
    console.log(JSON.stringify(results.at(-1), null, 2));
    return true;
  }
  await inputs.nth(0).setInputFiles({ name: 'cube.stl', mimeType: 'application/octet-stream', buffer: stl });
  const ironingToggle = page.getByRole('checkbox', { name: 'Ironing: All top surfaces' });
  assert.equal(await ironingToggle.isChecked(), true);
  const cubePassed = await run('cube.stl');
  assert.equal(results.at(-1).ironing, true);
  const ironedSeconds = results.at(-1).estimatedSeconds;
  await ironingToggle.uncheck();
  assert.equal(await root.locator('.estimate-metrics').count(), 0);
  await run('cube.stl');
  assert.equal(results.at(-1).ironing, false);
  assert.ok(ironedSeconds > results.at(-1).estimatedSeconds, 'Native ironing must increase cube print time');
  await ironingToggle.check();
  await inputs.nth(0).setInputFiles(path.resolve('public/Bärenlagerfeuer+Bambu.3mf'));
  await inputs.nth(1).setInputFiles(path.resolve('public/ECC2_0.4_Barenlagerfeuer+Bambu_Generic PETG _0.2_7h17m.gcode'));
  assert.equal(await root.locator('.estimate-metrics').count(), 0);
  const modelPassed = await run('Bärenlagerfeuer+Bambu.3mf');
  assert.deepEqual(diagnostics.javascript, []);
  assert.deepEqual(diagnostics.worker, []);
  assert.deepEqual(diagnostics.notFound, []);
  assert.ok(diagnostics.workers.some(url => url.endsWith('/orcawasm-test/worker.js')), 'Real engine worker was not launched');
  assert.ok(diagnostics.assets.some(asset => /slicer-mt\.wasm/.test(asset.url) && asset.status === 200), 'Native WASM was not fetched');
  assert.ok(cubePassed && modelPassed, 'Native slicing failed; see exact UI errors above');
  assert.ok(diagnostics.pthreads.length > 0, 'No native pthread worker observed through CDP');
  console.log(JSON.stringify({ passed: true, mode, results, diagnostics }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ passed: false, results, diagnostics, pageText: await page?.locator('body').innerText().catch(() => ''), serverLogs: logs }, null, 2));
  throw error;
} finally {
  try { await browser?.close(); } finally {
    stopServer();
    clearTimeout(deadline);
    process.removeListener('SIGINT', interrupted);
    process.removeListener('SIGTERM', interrupted);
  }
}
