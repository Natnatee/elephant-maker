import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { webcrypto, createHash } from "node:crypto";
import ts from "typescript";
import SparkMD5 from "spark-md5";

const cache = new Map();
function load(name) {
  if (cache.has(name)) return cache.get(name);
  const source = readFileSync(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  const testModule = { exports: {} };
  new Function("module", "exports", "require", "crypto", outputText)(testModule, testModule.exports, id => id === "spark-md5" ? SparkMD5 : load(id.replace(/^\.\//, "")), webcrypto);
  cache.set(name, testModule.exports);
  return testModule.exports;
}
const { validateTestFlashPackage: validate } = load("test-flash-package");
const { prepareFirmwareDeposit } = load("firmware-deposit");
const { assertDeviceSecurity, installFlashPackage, verifyPackageIntegrity } = load("test-flash-device");
function image(bytes, offset, chip, hash = true) {
  bytes.fill(0, offset, offset + 48);
  const view = new DataView(bytes.buffer);
  bytes[offset] = 0xe9; bytes[offset + 1] = 1; bytes[offset + 3] = 0x20;
  view.setUint16(offset + 12, chip === "ESP32" ? 0 : 5, true);
  bytes[offset + 23] = Number(hash);
  view.setUint32(offset + 24, 0x3ffb0000, true);
  view.setUint32(offset + 28, 4, true);
  bytes.fill(0x12, offset + 32, offset + 36);
  bytes[offset + 47] = 0xef;
  if (hash) bytes.set(createHash("sha256").update(bytes.subarray(offset, offset + 48)).digest(), offset + 48);
}
function fixture(chip = "ESP32", full = false) {
  const bytes = new Uint8Array(full ? 4194304 : 0x10050).fill(0xff);
  image(bytes, chip === "ESP32" ? 0x1000 : 0, chip);
  const view = new DataView(bytes.buffer);
  function entry(i, type, subtype, offset, size) {
    const cursor = 0x8000 + i * 32;
    bytes.fill(0, cursor, cursor + 32);
    view.setUint16(cursor, 0x50aa, true); bytes[cursor + 2] = type; bytes[cursor + 3] = subtype;
    view.setUint32(cursor + 4, offset, true); view.setUint32(cursor + 8, size, true);
  }
  entry(0, 1, 2, 0x9000, 0x3000); // synthetic NVS, never a real device dump
  entry(1, 1, 0, 0xc000, 0x2000);
  entry(2, 0, 0x10, 0x10000, 0x100000);
  entry(3, 0, 0x11, 0x110000, 0x100000);
  image(bytes, 0x10000, chip);
  if (full) { bytes.fill(0x42, 0x9000, 0xc000); bytes.fill(0x27, 0xc000, 0xe000); }
  return bytes;
}
for (const chip of ["ESP32", "ESP32-C3"]) for (const full of [false, true]) test(`${chip}: ${full ? "full backup" : "merged"} validates and writes only safe sparse ranges`, async () => {
  const bytes = fixture(chip, full), before = bytes.slice();
  const info = validate(bytes);
  assert.equal(info.chip, chip);
  assert.equal(info.writeRanges[0].offset, chip === "ESP32" ? 0x1000 : 0);
  await verifyPackageIntegrity(bytes, info);
  const boardId = chip === "ESP32" ? "esp32-cyd" : "esp32-c3-supermini";
  if (full) await assert.rejects(prepareFirmwareDeposit(bytes, { boardId }), /Wi-Fi/);
  const result = await prepareFirmwareDeposit(bytes, { boardId, sensitiveDataConsent: true });
  assert.equal(result.fullFlashBackup, full);
  let written;
  const loader = { chip: { CHIP_NAME: chip }, readReg: async () => 0,
    getSecurityInfo: async () => ({ chipId: 5, parsedFlags: {}, flashCryptCnt: 0 }),
    writeFlash: async options => { written = options; } };
  await installFlashPackage({ loader, revision: 300, flashBytes: 4194304 }, bytes, () => {});
  assert.equal(written.eraseAll, false);
  assert.deepEqual(written.fileArray.map(x => x.address), [chip === "ESP32" ? 0x1000 : 0, 0x8000, 0xc000, 0x10000]);
  assert.ok(written.fileArray[2].data.every(b => b === 0xff));
  assert.deepEqual(bytes, before);
});

test("profile/chip mismatch, corrupt hashes, encrypted partitions and multiple apps fail closed", async () => {
  const bytes = fixture("ESP32", true);
  await assert.rejects(prepareFirmwareDeposit(bytes, { boardId: "esp32-c3-supermini", sensitiveDataConsent: true }), /ชิป/);
  bytes[0x1030] ^= 1;
  await assert.rejects(verifyPackageIntegrity(bytes, validate(bytes)), /SHA-256/);
  const encrypted = fixture(); encrypted[0x801c] = 1;
  assert.throws(() => validate(encrypted), /encrypted/);
  const multiple = fixture("ESP32", true); image(multiple, 0x110000, "ESP32");
  assert.throws(() => validate(multiple), /หลาย application/);
});

test("classic security checks read-only eFuses and never fall back to unsupported ROM security command", async () => {
  for (const [word0, word6] of [[1 << 20, 0], [0, 1 << 4], [0, 1 << 5], [0, 1 << 7], [0, 1 << 8], [0, 1 << 9]]) {
    const registers = [];
    await assert.rejects(assertDeviceSecurity({ chip: { CHIP_NAME: "ESP32" }, readReg: async address => { registers.push(address); return address === 0x3ff5a000 ? word0 : word6; }, getSecurityInfo: () => assert.fail("classic ROM command not supported") }), /หยุดก่อนเขียน/);
    assert.deepEqual(registers, [0x3ff5a000, 0x3ff5a018]);
  }
});

test("install rejects connected chip mismatch before any destructive command", async () => {
  await assert.rejects(installFlashPackage({ loader: { chip: { CHIP_NAME: "ESP32-C3" }, writeFlash: () => assert.fail("must not write") }, revision: 300, flashBytes: 4194304 }, fixture(), () => {}), /ชิป/);
});

test("Deno structural validation copy stays byte-identical", () => {
  assert.equal(readFileSync(new URL("../supabase/functions/finalize-project-asset/test-flash-package.ts", import.meta.url), "utf8"), readFileSync(new URL("../src/lib/test-flash-package.ts", import.meta.url), "utf8"));
});
