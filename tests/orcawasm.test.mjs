import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
const workerSource = readFileSync(new URL('../public/orcawasm-test/worker.js', import.meta.url), 'utf8');
const helpers = { TextEncoder, TextDecoder };
vm.runInNewContext(workerSource, helpers);
const { nativeProfile, referenceConfig, statistics, stlPlacement, validate3mfArchive, supportConfig, printConfig } = helpers.orcaTest;
function binaryStl(vertices = [[0,0,0], [10,0,0], [0,10,10]]) {
  const bytes = new Uint8Array(134);
  const view = new DataView(bytes.buffer);
  view.setUint32(80, 1, true);
  vertices.forEach((v, i) => v.forEach((n, axis) => view.setFloat32(96 + i * 12 + axis * 4, n, true)));
  return bytes;
}
function asciiStl(vertices) {
  return new TextEncoder().encode('solid test\nfacet normal 0 0 0\nouter loop\n' + vertices.map(v => 'vertex ' + v.join(' ')).join('\n') + '\nendloop\nendfacet\nendsolid test');
}
test('T3 selects comma numeric and semicolon string filament/cooling vectors only', () => {
  const p = referenceConfig('T3\n; CONFIG_BLOCK_START\n; filament_flow_ratio = 0.95,0.98,0.98,1\n; fan_min_speed = 20,20,50,33\n; nozzle_temperature = 250,235,210,255\n; slow_down_layer_time = 10,8,4,7\n; pressure_advance = 0.052,0.02,0.04,0.03\n; filament_type = PETG;PETG;PLA;PETG\n; adaptive_pressure_advance_model = "0,0;1";"2,2";"3,3";"4,4"\n; machine_max_speed_x = 500,200\n; printable_area = 0x0,256x0,256x256,0x256\n; extruder_offset = 0x0,0x0\n; CONFIG_BLOCK_END');
  assert.equal(p.filament_flow_ratio, '1'); assert.equal(p.fan_min_speed, '33');
  assert.equal(p.nozzle_temperature, '255'); assert.equal(p.slow_down_layer_time, '7');
  assert.equal(p.pressure_advance, '0.03'); assert.equal(p.filament_type, 'PETG');
  assert.equal(p.adaptive_pressure_advance_model, '"4,4"');
  assert.equal(p.machine_max_speed_x, '500,200');
  assert.equal(p.printable_area, '0x0,256x0,256x256,0x256');
  assert.equal(p.extruder_offset, '0x0,0x0');
  assert.throws(() => referenceConfig('T3\n; CONFIG_BLOCK_START\n; fan_min_speed = 10,20\n; CONFIG_BLOCK_END'), /no active T3 slot/);
});
test('binary/ASCII bounds deterministically center XY and ground minZ', () => {
  for (const make of [binaryStl, asciiStl]) {
    const p = stlPlacement(make([[120,120,5], [136,120,5], [120,136,15]]));
    assert.equal(p.matrix[3], 0); assert.equal(p.matrix[7], 0); assert.equal(p.matrix[11], -5);
    assert.equal(p.triangles, 1);
    const shifted = stlPlacement(make([[-100,-200,-30], [-90,-200,-30], [-100,-190,-20]]));
    assert.equal(shifted.matrix[3], 223); assert.equal(shifted.matrix[7], 323); assert.equal(shifted.matrix[11], 30);
    assert.throws(() => stlPlacement(make([[0,0,0], [257,0,0], [0,10,10]])), /256/);
  }
});
test('STL validation rejects count mismatch, missing vertices, nonfinite/flat/huge geometry', () => {
  const count = binaryStl(); new DataView(count.buffer).setUint32(80, 2, true);
  assert.throws(() => stlPlacement(count), /STL/);
  assert.throws(() => stlPlacement(binaryStl([[NaN,0,0], [10,0,0], [0,10,10]])), /non-finite/);
  assert.throws(() => stlPlacement(binaryStl([[0,0,0], [10,0,0], [0,10,0]])), /positive XYZ/);
  assert.throws(() => stlPlacement(new Uint8Array(257 * 1024 * 1024)), /256 MiB/);
  assert.throws(() => stlPlacement(asciiStl([[0,0,0], [10,0,0]])), /Malformed ASCII/);
  const solidHeader = binaryStl(); solidHeader.set(new TextEncoder().encode('solid binary'));
  assert.equal(stlPlacement(solidHeader).triangles, 1);
});
test('3MF archive preflight bounds expanded size and rejects malformed input', () => {
  const zip = new Uint8Array(68); const view = new DataView(zip.buffer);
  view.setUint32(0, 0x02014b50, true); view.setUint32(46, 0x06054b50, true);
  view.setUint16(54, 1, true); view.setUint16(56, 1, true); view.setUint32(58, 46, true);
  validate3mfArchive(zip);
  view.setUint32(24, 257 * 1024 * 1024, true);
  assert.throws(() => validate3mfArchive(zip), /256 MiB/);
  assert.throws(() => validate3mfArchive(new Uint8Array(4)), /Invalid 3MF/);
});
test('support overrides reset inherited style in every mode', () => {
  for (const mode of ['off', 'normal', 'tree']) assert.equal(supportConfig(mode).support_style, 'default');
  assert.equal(supportConfig('tree').support_type, 'tree(auto)');
  assert.equal(supportConfig('off').enable_support, '0');
});
test('print options map to bounded native settings, not arbitrary overrides', () => {
  const options = { layerHeight: 0.12, infillPercent: 25, infillPattern: 'gyroid', wallLoops: 3, supportMode: 'tree', supportOnBuildPlateOnly: true, brimWidth: 5 };
  const config = printConfig(options, 0.4);
  assert.equal(config.layer_height, '0.12'); assert.equal(config.sparse_infill_density, '25%'); assert.equal(config.wall_loops, '3');
  assert.equal(config.sparse_infill_pattern, 'gyroid'); assert.equal(config.brim_type, 'outer_only'); assert.equal(config.support_on_build_plate_only, '1');
  assert.equal(printConfig(undefined, 0.4).layer_height, undefined);
  assert.throws(() => printConfig({ ...options, layerHeight: 0.3 }, 0.2), /Invalid print options/);
  assert.throws(() => printConfig({ ...options, infillPattern: 'unknown' }, 0.4), /Invalid print options/);
  assert.throws(() => printConfig({ ...options, gcode: 'M112' }, 0.4), /Invalid print options/);
});
test('native profile preserves typed arrays and strips metadata', () => {
  const p = nativeProfile({ name: 'preset', nozzle_diameter: ['0.4'], machine_max_speed_x: ['500', '200'] });
  assert.equal(p.nozzle_diameter[0], '0.4'); assert.equal(p.machine_max_speed_x[1], '200'); assert.equal(p.name, undefined);
});
test('reference config selects T3 slot index 3, never runs commands', () => {
  const p = referenceConfig('T3\n; CONFIG_BLOCK_START\n; filament_density = 1;2;3;4\n; layer_height = 0.2\n; CONFIG_BLOCK_END\nM112');
  assert.equal(p.filament_density, '4'); assert.equal(p.layer_height, '0.2');
  assert.throws(() => referenceConfig('M112'), /CONFIG_BLOCK/);
});
test('statistics are native output only; missing data fails', () => {
  const p = statistics('; estimated printing time (normal mode) = 1h 2m 3s\n; filament used [g] = 1.5, 2.5\n; total layer number: 50');
  assert.equal(p.estimatedSeconds, 3723); assert.equal(p.grams, 4); assert.equal(p.layers, 50);
  assert.throws(() => statistics(''), /missing valid/);
});
test('isolated engine has no ThreeSlicer dependency', () => {
  assert.doesNotMatch(workerSource, /three-slicer|print-estimate-engine|import\s+["']/ );
});
function browserHarness() {
  const workers = [];
  const exports = {};
  let timeout;
  class Worker {
    constructor(url) { this.url = url; workers.push(this); }
    postMessage(data) { this.input = data; }
    terminate() { this.terminated = true; }
  }
  const source = readFileSync(new URL('../src/lib/orcawasm-estimate.ts', import.meta.url), 'utf8');
  const catalog = JSON.parse(readFileSync(new URL('../src/assets/print-calculator-profiles.json', import.meta.url)));
  const profileExports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/print-calculator-profiles.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText, { exports: profileExports, require: () => catalog, structuredClone });
  const settingsExports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/print-calculator-settings.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: settingsExports });
  const context = { exports, require: name => name === './print-calculator-profiles' ? profileExports : name === './print-calculator-settings' ? settingsExports : {}, Worker, SharedArrayBuffer, crossOriginIsolated: true, DOMException, setTimeout: fn => { timeout = fn; return 1; }, clearTimeout() {} };
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText, context);
  return { estimate: exports.estimateOrcaWasm, getProfile: profileExports.getCalculatorProfileById, workers, expire: () => timeout() };
}
test('browser cancellation terminates worker and rejects AbortError', async () => {
  const h = browserHarness(); const controller = new AbortController();
  const promise = h.estimate({ name: 'cube.stl', size: 100 }, { signal: controller.signal });
  controller.abort();
  await assert.rejects(promise, { name: 'AbortError' });
  assert.equal(h.workers[0].terminated, true);
});
test('browser timeout terminates worker with actionable error', async () => {
  const h = browserHarness(); const promise = h.estimate({ name: 'cube.stl', size: 100 });
  h.expire(); await assert.rejects(promise, /300 seconds/);
  assert.equal(h.workers[0].terminated, true);
});
test('browser rejects oversize models before creating workers', async () => {
  const h = browserHarness(); await assert.rejects(h.estimate({ name: 'large.stl', size: 61 * 1024 * 1024 }), /60 MiB/);
  assert.equal(h.workers.length, 0);
});
test('browser sends allowlisted selected profile and rejects tampering before worker creation', async () => {
  const h = browserHarness();
  const profile = h.getProfile('bambu-a1-0.4-pla');
  const promise = h.estimate({ name: 'cube.stl', size: 100 }, { profile });
  await Promise.resolve();
  assert.equal(h.workers[0].input.profile.id, profile.id);
  h.workers[0].onmessage({ data: { type: 'result', result: { profile: 'selected' } } });
  assert.equal((await promise).profile, 'selected');
  profile.machine.machine_start_gcode = 'M112';
  await assert.rejects(h.estimate({ name: 'cube.stl', size: 100 }, { profile }), /committed catalog/);
  assert.equal(h.workers.length, 1);
});
test('Bambu statistics use total estimated time rather than model-only time', () => {
  const p = statistics('; model printing time: 6m 8s; total estimated time: 6m 27s\n; filament used [g] = 0.74\n; total layer number: 50');
  assert.equal(p.estimatedSeconds, 387);
});
test('bed selection honors enabled profile defaults and never invents temperatures', () => {
  const { selectBedType } = helpers.orcaTest;
  const textured = { textured_plate_temp: ['60'], textured_plate_temp_initial_layer: ['65'] };
  const hot = { hot_plate_temp: ['60'], hot_plate_temp_initial_layer: ['60'] };
  assert.equal(selectBedType({}, textured), 'Textured PEI Plate');
  assert.equal(selectBedType({ default_bed_type: 'High Temp Plate' }, { ...textured, ...hot }), 'High Temp Plate');
  assert.equal(selectBedType({ default_bed_type: 'Textured PEI Plate' }, { ...hot, textured_plate_temp: ['0'], textured_plate_temp_initial_layer: ['0'] }), 'High Temp Plate');
  assert.equal(selectBedType({}, { hot_plate_temp: '60', hot_plate_temp_initial_layer: '60' }), 'High Temp Plate');
  assert.throws(() => selectBedType({}, { ...textured, textured_plate_temp_initial_layer: ['0'] }), /No supported bed/);
  assert.throws(() => selectBedType({}, { hot_plate_temp: ['NaN'], hot_plate_temp_initial_layer: ['60'] }), /No supported bed/);
  assert.throws(() => selectBedType({}, {}), /No supported bed/);
});
test('A1 and CC2 retain Textured PEI Plate for all existing choices', () => {
  const catalog = JSON.parse(readFileSync(new URL('../src/assets/print-calculator-profiles.json', import.meta.url)));
  for (const p of catalog.profiles.filter(p => ['bambu-a1', 'elegoo-cc2'].includes(p.printerId))) {
    assert.equal(helpers.orcaTest.selectBedType(p.machine, p.filament), 'Textured PEI Plate', p.id);
  }
});
const artifactPath = fileURLToPath(new URL('../public/orcawasm-test/assets/slicer-mt.js', import.meta.url));
for (const selected of [null, ...JSON.parse(readFileSync(new URL('../src/assets/print-calculator-profiles.json', import.meta.url))).profiles]) test(`real native cube slice: ${selected?.id ?? 'legacy CC2 PETG'}`,  { skip: !process.env.ORCAWASM_SMOKE, timeout: 180000 }, async () => {
  assert.ok(existsSync(artifactPath), 'Run node scripts/prepare-orcawasm.mjs');
  const require = createRequire(import.meta.url);
  globalThis.navigator ??= { hardwareConcurrency: 4 };
  const artifact = require(artifactPath).OneSlicerEngine;
  const vertices = [[0,0,0],[10,0,0],[10,10,0],[0,10,0],[0,0,10],[10,0,10],[10,10,10],[0,10,10]];
  const faces = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]];
  const cube = new TextEncoder().encode('solid cube\n' + faces.map(f => 'facet normal 0 0 0\nouter loop\n' + f.map(i => 'vertex ' + vertices[i].join(' ')).join('\n') + '\nendloop\nendfacet').join('\n') + '\nendsolid cube');
  const mesh = process.env.ORCAWASM_MODEL ? new Uint8Array(readFileSync(process.env.ORCAWASM_MODEL)) : cube;
  const modelName = process.env.ORCAWASM_MODEL ?? 'cube.stl';
  const profile = selected ?? JSON.parse(readFileSync(new URL('../src/assets/print-estimate-profile.json', import.meta.url)));
  // Extract config + actual tool selection from a large local reference without feeding
  // its toolpaths into the engine or bypassing the public 60 MiB file limit.
  const referenceSource = process.env.ORCAWASM_REFERENCE ? readFileSync(process.env.ORCAWASM_REFERENCE, 'utf8') : undefined;
  const referenceText = referenceSource === undefined ? undefined : (referenceSource.match(/^T\d+.*$/m)?.[0] ?? 'T0') + '\n' + referenceSource.match(/;\s*CONFIG_BLOCK_START[\s\S]*?;\s*CONFIG_BLOCK_END/)?.[0];
  const result = await new Promise((resolve, reject) => {
    const context = { TextEncoder, TextDecoder, URL, performance, location: { href: 'http://localhost/orcawasm-test/worker.js' }, importScripts() {}, OneSlicerEngine: { createEngine: ({ runtime }) => artifact.createEngine({ runtime: { ...runtime, wasmBinary: readFileSync(artifactPath.replace(/\.js$/, '.wasm')), mainScriptUrlOrBlob: artifactPath, locateFile: name => fileURLToPath(new URL('../public/orcawasm-test/assets/' + name, import.meta.url)) } }) }, postMessage(message) { if (message.type === 'result') resolve(message.result); if (message.type === 'error') reject(new Error(message.message)); } };
    vm.runInNewContext(workerSource, context);
    context.onmessage({ data: { file: { name: modelName, size: mesh.byteLength, arrayBuffer: async () => mesh.buffer }, profile, referenceText, support: selected ? 'tree' : 'off', ironing: !!selected, ...(process.env.ORCAWASM_PRINT_OPTIONS ? { printOptions: { layerHeight: 0.12, infillPercent: 25, infillPattern: 'gyroid', wallLoops: 3, supportMode: 'tree', supportOnBuildPlateOnly: true, brimWidth: 5 } } : {}), engineVersion: 'patch29' } });
  });
  assert.ok(result.estimatedSeconds > 0); assert.ok(result.grams > 0); assert.ok(result.layers > 0);
    assert.equal(result.configuration.bedType, helpers.orcaTest.selectBedType(profile.machine, referenceText ? { ...profile.filament, ...referenceConfig(referenceText) } : profile.filament));
    if (selected?.printerId === 'snapmaker-u1') {
      assert.equal(result.configuration.bedType, 'High Temp Plate');
      assert.equal(result.support, 'tree');
      assert.equal(result.ironing, true);
    }
  console.log('Native cube:', result);
});
