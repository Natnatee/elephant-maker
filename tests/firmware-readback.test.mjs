import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/firmware-readback.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const testModule = { exports: {} };
new Function("module", "exports", outputText)(testModule, testModule.exports);
const { readFirmwareBackup } = testModule.exports;

function device(chip = "ESP32", size = "4MB") {
  const calls = [];
  return { calls, loader: {
    chip: { CHIP_NAME: chip },
    async main() { calls.push("connect"); },
    async detectFlashSize() { calls.push("detect"); return size; },
    async readFlash(address, length, progress) {
      calls.push(["read", address, length]);
      progress(new Uint8Array(), length, length);
      return new Uint8Array(length);
    },
    async flashMd5sum(address, length) { calls.push(["md5", address, length]); return "abcd"; },
  } };
}

for (const chip of ["ESP32", "ESP32-C3"]) test(`reads detected full flash without changing chip identity: ${chip}`, async () => {
  const { loader, calls } = device(chip);
  const progress = [];
  const result = await readFirmwareBackup(loader, () => "ABCD", value => progress.push(value));
  assert.equal(result.chip, chip);
  assert.equal(result.bytes.length, 4194304);
  assert.deepEqual(progress, [100]);
  assert.deepEqual(calls, ["connect", "detect", ["read", 0, 4194304], ["md5", 0, 4194304]]);
});

test("refuses unknown chip before reading", async () => {
  const { loader, calls } = device("ESP32-S3");
  await assert.rejects(readFirmwareBackup(loader, () => "abcd", () => {}), /ESP32/);
  assert.deepEqual(calls, ["connect"]);
});
for (const size of [undefined, "32MB", "garbage"]) test(`never guesses unknown flash size: ${size}`, async () => {
  const { loader, calls } = device("ESP32", size === undefined ? "" : size);
  await assert.rejects(readFirmwareBackup(loader, () => "abcd", () => {}), /ขนาด flash/);
  assert.deepEqual(calls, ["connect", "detect"]);
});
test("rejects truncated read", async () => {
  const { loader } = device();
  loader.readFlash = async () => new Uint8Array(10);
  await assert.rejects(readFirmwareBackup(loader, () => "abcd", () => {}), /ไม่ครบ/);
});
test("rejects corrupt read", async () => {
  const { loader } = device();
  await assert.rejects(readFirmwareBackup(loader, () => "bad", () => {}), /ไม่ตรง/);
});
test("propagates disconnect failure", async () => {
  const { loader } = device();
  loader.readFlash = async () => { throw new Error("disconnected"); };
  await assert.rejects(readFirmwareBackup(loader, () => "abcd", () => {}), /disconnected/);
});
