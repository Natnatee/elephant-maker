import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { createHash } from "node:crypto";
import { ESPLoader, Transport } from "esptool-js";

const source = readFileSync(new URL("../src/lib/firmware-readback.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const testModule = { exports: {} };
new Function("module", "exports", outputText)(testModule, testModule.exports);
const { readFirmwareBackup, readFirmwareBackupWithFallback, readFlashWithDigest, createReadbackDiagnostics, recordReadbackSdkMessage, safeReadbackError } = testModule.exports;

const helperSource = readFileSync(new URL("../src/lib/firmware-read-progress.ts", import.meta.url), "utf8");
const helperModule = { exports: {} };
new Function("module", "exports", ts.transpileModule(helperSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(helperModule, helperModule.exports);
const { formatReadDuration, estimateReadRemaining } = helperModule.exports;
test("read duration uses mm:ss and h:mm:ss", () => {
  for (const [ms, text] of [[0, "00:00"], [61000, "01:01"], [3601000, "1:00:01"], [-1, "00:00"]]) assert.equal(formatReadDuration(ms), text);
});
test("ETA needs elapsed progress samples and never reports zero at verification", () => {
  assert.equal(estimateReadRemaining(null, 20, 5000), null);
  const first = { time: 10000, percent: 10 };
  assert.equal(estimateReadRemaining(first, 20, 11000), null);
  assert.equal(estimateReadRemaining(first, 10, 15000), null);
  assert.equal(estimateReadRemaining(first, 30, 14000), 14000);
  assert.equal(estimateReadRemaining(first, 30, 18000), 28000);
  assert.equal(estimateReadRemaining(first, 100, 18000), null);
});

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
  assert.equal(progress.at(-1), 100);
  assert.ok(progress.every((value, i) => !i || value >= progress[i - 1]));
  assert.deepEqual(calls, ["connect", "detect", ...Array.from({ length: 64 }, (_, i) => ["read", i * 65536, 65536]), ["md5", 0, 4194304]]);
});

test("refuses unknown chip before reading", async () => {
  const { loader, calls } = device("ESP32-S2");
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
test("fallback restarts from zero and discards all failed chunks", async () => {
  const attempts = [], closed = [];
  const result = await readFirmwareBackupWithFallback(async baud => {
    attempts.push(baud);
    const { loader } = device();
    const read = loader.readFlash;
    loader.readFlash = async (address, size, progress) => {
      if (baud === 921600 && address > 0) throw new Error("serial timeout");
      const bytes = await read(address, size, progress);
      bytes.fill(baud === 921600 ? 99 : 7);
      return bytes;
    };
    return { loader, close: async () => closed.push(baud) };
  }, bytes => { assert.ok(bytes.every(b => b === 7)); return "abcd"; }, () => {}, () => {});
  assert.equal(result.bytes.length, 4194304);
  assert.deepEqual(attempts, [921600, 460800]);
  assert.deepEqual(closed, attempts);
});

test("fallback on MD5 mismatch and stops after 115200", async () => {
  const attempts = [];
  await assert.rejects(readFirmwareBackupWithFallback(async baud => {
    attempts.push(baud);
    return { loader: device().loader, close: async () => {} };
  }, () => "wrong", () => {}, () => {}), /ไม่ตรง/);
  assert.deepEqual(attempts, [921600, 460800, 115200]);
});

test("connect rejection participates in fallback", async () => {
  const attempts = [];
  await readFirmwareBackupWithFallback(async baud => {
    attempts.push(baud);
    if (baud === 921600) throw new Error("open failed");
    return { loader: device().loader, close: async () => {} };
  }, () => "abcd", () => {}, () => {});
  assert.deepEqual(attempts, [921600, 460800]);
});

test("close errors cannot override primary errors or prevent fallback", async () => {
  const primary = new Error("primary");
  const attempts = [];
  await assert.rejects(readFirmwareBackupWithFallback(async baud => {
    attempts.push(baud);
    const { loader } = device();
    loader.main = async () => { throw primary; };
    return { loader, close: async () => { throw new Error("close"); } };
  }, () => "abcd", () => {}, () => {}), error => error === primary);
  assert.deepEqual(attempts, [921600, 460800, 115200]);
});

test("close error preserves verified backup and is diagnosed", async () => {
  const diagnostics = createReadbackDiagnostics();
  const result = await readFirmwareBackupWithFallback(async () => ({ loader: device().loader, close: async () => { throw new Error("secret-close-payload"); } }), () => "abcd", () => {}, () => {}, diagnostics);
  assert.equal(result.bytes.length, 4194304);
  assert.match(diagnostics.text(), /close/);
  assert.doesNotMatch(diagnostics.text(), /secret-close-payload/);
});

test("diagnostics are bounded metadata, never arbitrary error messages", () => {
  const diagnostics = createReadbackDiagnostics(() => 100);
  for (let address = 0; address < 400; address++) diagnostics.update({ phase: "read-data", address });
  diagnostics.failure(new Error("token=PRIVATE firmware=deadbeef"));
  const report = JSON.parse(diagnostics.text());
  assert.equal(report.events.length, 256);
  assert.doesNotMatch(diagnostics.text(), /PRIVATE|deadbeef|token=/);
});

test("baud diagnostics retain only allowlisted SDK outcomes and distinguish framing failures", () => {
  const diagnostics = createReadbackDiagnostics();
  diagnostics.update({ phase: "change-baud" });
  for (const [message, outcome] of [
    ["Unable to use 921600 baud. Continuing at 115200 baud.", "host-change-failed"],
    ["The board reset while the serial port was reopened. Continuing at 115200 baud.", "reopened-unresponsive"],
    ["The board stopped responding after changing baud rate. Continuing at 115200 baud.", "unresponsive"],
  ]) {
    recordReadbackSdkMessage(diagnostics, message);
    assert.equal(diagnostics.snapshot().baudOutcome, outcome);
  }
  recordReadbackSdkMessage(diagnostics, "firmware=PRIVATE packet=deadbeef");
  diagnostics.failure(new Error("เปลี่ยนเป็น 921600 baud ไม่สำเร็จ จะลองความเร็วต่ำลง"));
  const failure = JSON.parse(diagnostics.text()).failures.at(-1);
  assert.equal(failure.phase, "change-baud");
  assert.equal(failure.error, "baud-change-failed");
  assert.equal(safeReadbackError(new Error("Invalid head of packet (0xab)")), "invalid-packet-head");
  assert.equal(safeReadbackError(new Error("Invalid SLIP escape (0xdb, 0xab)")), "invalid-slip-escape");
  assert.doesNotMatch(diagnostics.text(), /PRIVATE|deadbeef|0xab/);
});

const hash = bytes => createHash("md5").update(bytes).digest("hex");
function slip(bytes) {
  return Uint8Array.from([0xc0, ...Array.from(bytes).flatMap(byte => byte === 0xc0 ? [0xdb, 0xdc] : byte === 0xdb ? [0xdb, 0xdd] : [byte]), 0xc0]);
}
function unslip(bytes) {
  const result = [];
  for (let i = 1; i < bytes.length - 1; i++) {
    result.push(bytes[i] === 0xdb ? bytes[++i] === 0xdc ? 0xc0 : 0xdb : bytes[i]);
  }
  return Uint8Array.from(result);
}

// Exercise the installed SDK's command framing, SLIP parser, buffer and MD5 command.
function protocolDevice(t, mode = "normal") {
  let input, awaitingDigest = false, expectedSize = 0, data;
  const commands = [], acks = [], timers = [];
  const readable = new ReadableStream({ start(controller) { input = controller; } });
  const send = bytes => {
    const wire = slip(bytes);
    if (mode !== "fragmented") { input.enqueue(wire); return; }
    // USB chunks are not SLIP packets. Include cuts immediately after escapes.
    let start = 0;
    for (let i = 0; i < wire.length; i++) {
      if (wire[i] === 0xdb || i - start >= 57) {
        input.enqueue(wire.slice(start, i + 1));
        start = i + 1;
      }
    }
    if (start < wire.length) input.enqueue(wire.slice(start));
  };
  const sendBlock = offset => {
    let block = data.slice(offset, offset + 4096);
    if (mode === "oversize") block = new Uint8Array(4097);
    if (mode === "extra-57") block = new Uint8Array(4153);
    if (mode === "extra-58") block = new Uint8Array(4154);
    if (mode === "short-data") block = new Uint8Array(32);
    send(block);
  };
  const writable = new WritableStream({ write(wire) {
    const packet = unslip(wire);
    if (packet.length === 4) {
      const done = new DataView(packet.buffer).getUint32(0, true);
      acks.push(done);
      if (done === expectedSize) {
        awaitingDigest = true;
        const deliver = () => {
          awaitingDigest = false;
          if (mode === "timeout") return;
          const digest = Uint8Array.from(Buffer.from(hash(data), "hex"));
          if (mode === "mismatch") digest[0] ^= 1;
          send(mode === "short-digest" ? digest.slice(0, 15) : digest);
        };
        if (mode === "delayed") timers.push(setTimeout(deliver, 15));
        else deliver();
      } else {
        assert.equal(done % 4096, 0, "ACK must end at a complete data packet");
        sendBlock(done);
      }
      return;
    }
    const op = packet[1];
    commands.push(op);
    assert.equal(awaitingDigest, false, "new command sent before delayed digest");
    assert.ok(op === 0xd2 || op === 0x13, "unexpected command (must never write/erase flash)");
    const responseHeader = Uint8Array.from([1, op, 2, 0, 0, 0, 0, 0]);
    if (op === 0x13) {
      const digest = Uint8Array.from(Buffer.from(hash(data), "hex"));
      send(Uint8Array.from([...responseHeader, ...digest, 0, 0]));
      return;
    }
    const fields = new DataView(packet.buffer, packet.byteOffset + 8, 16);
    expectedSize = fields.getUint32(4, true);
    assert.equal(fields.getUint32(8, true), 4096);
    assert.equal(fields.getUint32(12, true), 1);
    data = Uint8Array.from({ length: expectedSize }, (_, index) => (index + fields.getUint32(0, true)) % 256);
    send(Uint8Array.from([...responseHeader, 0, 0]));
    sendBlock(0);
  } });
  const transport = new Transport({ readable, writable, getInfo: () => ({}) }, false);
  const loop = transport.readLoop();
  const originalRead = transport.read.bind(transport);
  transport.read = timeout => originalRead(["timeout", "short-data"].includes(mode) ? 25 : timeout);
  const loader = new ESPLoader({ transport, baudrate: 115200, debugLogging: false, terminal: { clean() {}, write() {}, writeLine() {} } });
  loader.IS_STUB = true;
  t.after(async () => { timers.forEach(clearTimeout); input.close(); await loop; });
  return { loader, commands, acks, transport };
}

for (const mode of ["normal", "delayed", "fragmented"]) test(`protocol consumes digest across two chunks and MD5 transition: ${mode}`, async t => {
  const { loader, commands, acks, transport } = protocolDevice(t, mode);
  const progress = [];
  const first = await readFlashWithDigest(loader, 0, 8192, hash, (_packet, done) => progress.push(done));
  assert.equal(first.length, 8192);
  assert.equal(transport.inWaiting(), 0);
  const second = await readFlashWithDigest(loader, 8192, 4096, hash, () => {});
  assert.equal(await loader.flashMd5sum(8192, 4096), hash(second));
  assert.equal(transport.inWaiting(), 0);
  assert.deepEqual(commands, [0xd2, 0xd2, 0x13]);
  assert.deepEqual(acks, [4096, 8192, 4096]);
  assert.deepEqual(progress, [4096, 8192]);
});

for (const [mode, error] of [["oversize", /packet length/], ["extra-57", /packet length/], ["extra-58", /packet length/], ["short-data", /packet length/], ["short-digest", /digest length/], ["mismatch", /digest mismatch/], ["timeout", /Serial data stream stopped/]]) test(`protocol rejects ${mode}`, async t => {
  const { loader, commands, acks } = protocolDevice(t, mode);
  const diagnostics = createReadbackDiagnostics();
  await assert.rejects(readFlashWithDigest(loader, 0, 4096, hash, () => {}, diagnostics), error);
  assert.deepEqual(commands, [0xd2]);
  const invalidData = ["oversize", "extra-57", "extra-58", "short-data"].includes(mode);
  assert.deepEqual(acks, invalidData ? [] : [4096]);
  assert.equal(diagnostics.snapshot().phase, invalidData ? "read-data" : "read-digest");
});

test("protocol handles the full 64 KiB application chunk with cumulative ACKs", async t => {
  const { loader, acks, transport } = protocolDevice(t);
  const bytes = await readFlashWithDigest(loader, 0x3f0000, 65536, hash, () => {});
  assert.equal(bytes.length, 65536);
  assert.deepEqual(acks, Array.from({ length: 16 }, (_, index) => (index + 1) * 4096));
  assert.equal(transport.inWaiting(), 0);
});

test("protocol rejects ROM mode without sending commands", async t => {
  const { loader, commands } = protocolDevice(t);
  loader.IS_STUB = false;
  await assert.rejects(readFlashWithDigest(loader, 0, 4096, hash, () => {}), /stub required/);
  assert.deepEqual(commands, []);
});

test("propagates disconnect failure", async () => {
  const { loader } = device();
  loader.readFlash = async () => { throw new Error("disconnected"); };
  await assert.rejects(readFirmwareBackup(loader, () => "abcd", () => {}), /disconnected/);
});

test("S3 reads all detected 16MB in bounded chunks and checks whole-range MD5", async () => {
  const { loader, calls } = device("ESP32-S3", "16MB");
  const result = await readFirmwareBackup(loader, () => "abcd", () => {});
  assert.equal(result.boardId, "esp32-s3-n16r8");
  assert.equal(result.boardIdentityVerified, false);
  assert.equal(result.bytes.length, 16777216);
  assert.equal(calls.filter(call => Array.isArray(call) && call[0] === "read").length, 256);
  assert.deepEqual(calls.at(-1), ["md5", 0, 16777216]);
});
for (const [chip, size] of [["ESP32-S3", "4MB"], ["ESP32-S3", "8MB"], ["ESP32", "16MB"], ["ESP32-C3", "16MB"]]) test(`rejects unsupported profile capacity before read: ${chip} ${size}`, async () => {
  const { loader, calls } = device(chip, size);
  await assert.rejects(readFirmwareBackup(loader, () => "abcd", () => {}), /ขนาด flash/);
  assert.deepEqual(calls, ["connect", "detect"]);
});
