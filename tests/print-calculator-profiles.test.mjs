import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { createHash } from 'node:crypto';
const catalog = JSON.parse(readFileSync(new URL('../src/assets/print-calculator-profiles.json', import.meta.url)));
const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/print-calculator-profiles.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText, { exports, require: () => catalog, structuredClone });
test('pinned flattened profiles explicitly support the selected machine', () => {
  assert.equal(catalog.revision, '8cdc68a6a042448622edac88199dece40246c647');
  for (const p of catalog.profiles) {
    for (const part of ['machine', 'process', 'filament']) { assert.equal(p[part].inherits, undefined); assert.equal(p[part].include, undefined); }
    assert.ok(p.process.compatible_printers.includes(p.profile.printer));
    assert.ok(p.filament.compatible_printers.includes(p.profile.printer));
    assert.equal(Number(p.machine.nozzle_diameter[0]), p.nozzle);
    assert.equal(p.filament.filament_type[0], p.material);
    assert.match(p.profile.process, /Standard/);
    assert.equal(Number(p.process.layer_height), p.nozzle / 2);
  }
});
test('selected printer set, restricted nozzles and genuine material choices', () => {
  assert.deepEqual(Array.from(exports.nozzleChoices), [0.2, 0.4]);
  assert.deepEqual(Array.from(exports.materialChoices), ['PLA', 'PETG', 'ABS', 'TPU', 'ASA']);
  assert.equal(exports.getCalculatorProfile('bambu-a1', 0.4, 'PLA').id, 'bambu-a1-0.4-pla');
  assert.throws(() => exports.getCalculatorProfile('elegoo-cc2', 0.2, 'PLA'), /Unsupported/);
  assert.equal(exports.getCalculatorProfile('elegoo-cc2', 0.4, 'PETG').id, 'elegoo-cc2-0.4-petg');
  assert.equal(exports.getCalculatorProfile('elegoo-cc2', 0.4, 'TPU').id, 'elegoo-cc2-0.4-tpu');
  assert.throws(() => exports.getCalculatorProfile('elegoo-cc2', 0.4, 'ASA'), /Unsupported/);
  assert.throws(() => exports.getCalculatorProfile('unknown', 0.4, 'PLA'), /Unsupported/);
  assert.deepEqual(Array.from(new Set(catalog.profiles.map(p => p.label))).sort(), [
    'Anycubic Kobra X',
    'Bambu Lab A1', 'Bambu Lab A1 mini', 'Bambu Lab A2L',
    'Bambu Lab H2C', 'Bambu Lab H2D', 'Bambu Lab H2D Pro', 'Bambu Lab H2S',
    'Bambu Lab P1S', 'Bambu Lab P2S', 'Bambu Lab X2D',
    'Creality K1C', 'Creality K2 Plus', 'Creality K2 Pro', 'Creality SPARKX i7', 'Elegoo Centauri', 'Elegoo Centauri Carbon 2', 'Snapmaker U1',
  ].sort());
});
test('catalog validation rejects native settings injection and returns detached copies', () => {
  const p = exports.getCalculatorProfileById('bambu-a1-0.4-pla');
  assert.equal(exports.validateCalculatorProfile(p).id, p.id);
  p.machine.machine_start_gcode = 'M112';
  assert.throws(() => exports.validateCalculatorProfile(p), /committed catalog/);
  assert.notEqual(exports.getCalculatorProfileById(p.id).machine.machine_start_gcode, 'M112');
});
test('every exposed profile has exact native smoke evidence and bounded unique choices', () => {
  const audit = JSON.parse(readFileSync(new URL('../scripts/print-calculator-profile-audit.json', import.meta.url)));
  assert.equal(audit.revision, catalog.revision);
  const fileHash = path => createHash('sha256').update(readFileSync(new URL(path, import.meta.url))).digest('hex');
  assert.equal(audit.workerSha256, fileHash('../public/orcawasm-test/worker.js'));
  assert.equal(audit.harnessSha256, fileHash('./orcawasm.test.mjs'));
  assert.equal(audit.auditSchema, 'cube-v2');
  assert.ok(Buffer.byteLength(JSON.stringify(catalog)) < 3 * 1024 * 1024);
  assert.equal(new Set(catalog.profiles.map(p => p.id)).size, catalog.profiles.length);
  assert.equal(exports.listPrinters().length, 18);
  assert.equal(catalog.profiles.length, 110);
  assert.ok(exports.getCalculatorProfile('bambu-lab-p1s', 0.4, 'PLA'));
  assert.ok(exports.getCalculatorProfile('creality-sparkx-i7', 0.4, 'PLA'));
  for (const nozzle of exports.nozzleChoices) {
    const u1 = exports.getCalculatorProfile('snapmaker-u1', nozzle, 'PLA');
    assert.equal(audit.results.find(r => r.id === u1.id)?.bedType, 'High Temp Plate');
  }
  assert.throws(() => exports.getCalculatorProfile('snapmaker-u1', 0.2, 'TPU'), /Unsupported/);
  assert.ok(exports.getCalculatorProfile('snapmaker-u1', 0.4, 'TPU'));
  for (const p of catalog.profiles) {
    const hash = createHash('sha256').update(JSON.stringify(p)).digest('hex');
    assert.ok(audit.results.some(r => r.id === p.id && r.sha256 === hash && r.passed), p.id);
    for (const part of ['process', 'filament']) assert.ok(!p[part].compatible_printers_condition?.trim());
  }
  const first = exports.listPrinters(); first[0].label = 'mutated';
  assert.notEqual(exports.listPrinters()[0].label, 'mutated');
});
const helpers = { TextEncoder, TextDecoder };
vm.runInNewContext(readFileSync(new URL('../public/orcawasm-test/worker.js', import.meta.url), 'utf8'), helpers);
test('bed bounds support offset rectangular beds and reject malformed polygons', () => {
  const bed = helpers.orcaTest.bedBounds({ printable_area: ['-10x20','190x20','190x120','-10x120'], printable_height: '180' });
  assert.deepEqual(Array.from(bed.min), [-10,20,0]);
  assert.deepEqual(Array.from(bed.max), [190,120,180]);
  const mesh = new TextEncoder().encode('solid t\nfacet normal 0 0 0\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 10\nendloop\nendfacet\nendsolid t');
  const p = helpers.orcaTest.stlPlacement(mesh, bed);
  assert.equal(p.matrix[3], 85); assert.equal(p.matrix[7], 65);
  assert.throws(() => helpers.orcaTest.bedBounds({ printable_area: ['0x0','100x0','50x100'], printable_height: 100 }), /Invalid/);
});
