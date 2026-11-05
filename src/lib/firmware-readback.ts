import type { ESPLoader } from "esptool-js";

type ReadPhase = "connect" | "security" | "stub" | "change-baud" | "verify-baud" | "detect" | "read-command" | "read-data" | "read-digest" | "verify-md5" | "close";
type BaudOutcome = "not-attempted" | "host-change-failed" | "reopened-unresponsive" | "unresponsive" | "secure-mode";
type ReadMetadata = { baudOutcome: BaudOutcome; phase: ReadPhase; attempt: number; requestedBaud: number; actualBaud: number; address: number; size: number; received: number; packetLength: number; ackBytes: number; bufferBytes: number; timeoutMs: number; stub: boolean };

export function safeReadbackError(error: unknown): string {
  // Never include arbitrary SDK messages: they can contain packet hex or device data.
  const message = error instanceof Error ? error.message : "";
  if (/timeout|stream stopped|No serial data/i.test(message)) return "timeout";
  if (/digest mismatch|ข้อมูลที่อ่านไม่ตรง/i.test(message)) return "digest-mismatch";
  if (/packet length/i.test(message)) return "invalid-packet-length";
  if (/digest length/i.test(message)) return "invalid-digest-length";
  if (/stub required/i.test(message)) return "stub-required";
  if (/Invalid head of packet/i.test(message)) return "invalid-packet-head";
  if (/Invalid SLIP escape/i.test(message)) return "invalid-slip-escape";
  if (/เปลี่ยนเป็น .*baud ไม่สำเร็จ/i.test(message)) return "baud-change-failed";
  if (error instanceof Error && error.name === "NotFoundError") return "port-not-selected";
  if (error instanceof Error && error.name === "NetworkError") return "serial-network-error";
  return "read-failed";
}

export function createReadbackDiagnostics(now: () => number = () => performance.now()) {
  const started = now();
  let state: ReadMetadata = { baudOutcome: "not-attempted", phase: "connect", attempt: 0, requestedBaud: 0, actualBaud: 0, address: 0, size: 0, received: 0, packetLength: 0, ackBytes: 0, bufferBytes: 0, timeoutMs: 0, stub: false };
  const events: object[] = [];
  const failures: object[] = [];
  function record(error?: string) {
    const event = { ...state, elapsedMs: Math.round(now() - started), ...(error ? { error } : {}) };
    events.push(event);
    if (error) { failures.push(event); if (failures.length > 12) failures.shift(); }
    if (events.length > 256) events.shift();
  }
  return {
    update(metadata: Partial<ReadMetadata>) {
      const boundary = metadata.phase !== undefined && metadata.phase !== state.phase || metadata.address !== undefined && metadata.address !== state.address || metadata.attempt !== undefined && metadata.attempt !== state.attempt;
      state = { ...state, ...metadata };
      if (boundary) record();
    },
    failure(error: unknown, phase?: ReadPhase) {
      const previous = state;
      if (phase) state = { ...state, phase };
      record(safeReadbackError(error));
      state = previous;
    },
    snapshot: () => ({ ...state }),
    text: () => JSON.stringify({ version: 1, failures, events }, null, 2),
  };
}
export type ReadbackDiagnostics = ReturnType<typeof createReadbackDiagnostics>;

export function recordReadbackSdkMessage(diagnostics: ReadbackDiagnostics, message: string) {
  // Retain only known SDK outcomes, never arbitrary terminal output or packet data.
  if (message.includes("Unable to use ") && message.includes(" baud. Continuing at ")) diagnostics.update({ baudOutcome: "host-change-failed" });
  else if (message.includes("board reset while the serial port was reopened")) diagnostics.update({ baudOutcome: "reopened-unresponsive" });
  else if (message.includes("board stopped responding after changing baud rate")) diagnostics.update({ baudOutcome: "unresponsive" });
  else if (message.includes("Baud rate change is not supported in secure download mode")) diagnostics.update({ baudOutcome: "secure-mode" });
}


// Self-authored implementation of the official stub READ_FLASH protocol:
// https://docs.espressif.com/projects/esptool/en/latest/esp32/advanced-topics/serial-protocol.html#reading-flash
// SDK public APIs handle command framing and SLIP; no SDK/Python implementation is copied.
export async function readFlashWithDigest(
  loader: Pick<ESPLoader, "IS_STUB" | "checkCommand" | "transport">,
  address: number,
  size: number,
  md5: (bytes: Uint8Array) => string,
  progress: (packet: Uint8Array, done: number, total: number) => void,
  diagnostics?: ReadbackDiagnostics,
): Promise<Uint8Array> {
  if (!loader.IS_STUB) throw new Error("stub required");
  if (!Number.isSafeInteger(address) || address < 0 || !Number.isSafeInteger(size) || size <= 0 || size > 65536 || address + size > 0x100000000) throw new Error("invalid read range");
  const packetSize = 4096;
  const timeoutMs = 100000; // Preserve the installed SDK's data-read timeout.
  const request = new Uint8Array(16);
  const fields = new DataView(request.buffer);
  // Acknowledge each packet before the stub sends another: bound serial backlog
  // while the browser decodes SLIP and updates the UI.
  [address, size, packetSize, 1].forEach((value, index) => fields.setUint32(index * 4, value, true));
  diagnostics?.update({ phase: "read-command", address, size, received: 0, ackBytes: 0, packetLength: 0, timeoutMs: 3000 });
  const result = await loader.checkCommand("read flash", 0xd2, request);
  if (result !== 0) throw new Error("read command rejected");
  const bytes = new Uint8Array(size);
  let received = 0;
  while (received < size) {
    diagnostics?.update({ phase: "read-data", received, timeoutMs, bufferBytes: loader.transport.inWaiting() });
    const packet = await loader.transport.read(timeoutMs);
    diagnostics?.update({ packetLength: packet.length });
    if (packet.length !== Math.min(packetSize, size - received)) throw new Error("invalid packet length");
    bytes.set(packet, received);
    received += packet.length;
    const ack = new Uint8Array(4);
    new DataView(ack.buffer).setUint32(0, received, true);
    await loader.transport.write(ack);
    diagnostics?.update({ received, ackBytes: received });
    progress(packet, received, size);
  }
  diagnostics?.update({ phase: "read-digest", received, bufferBytes: loader.transport.inWaiting() });
  const digest = await loader.transport.read(timeoutMs);
  diagnostics?.update({ packetLength: digest.length });
  if (digest.length !== 16) throw new Error("invalid digest length");
  const expected = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  if (md5(bytes).toLowerCase() !== expected) throw new Error("digest mismatch");
  return bytes;
}

export interface ReadbackLoader {
  chip: { CHIP_NAME: string } | null;
  main(): Promise<unknown>;
  detectFlashSize(): Promise<string | undefined>;
  readFlash(address: number, size: number, progress: (packet: Uint8Array, done: number, total: number) => void): Promise<Uint8Array>;
  flashMd5sum(address: number, size: number): Promise<string>;
}

export async function readFirmwareBackupWithFallback(
  connect: (baud: number) => Promise<{ loader: ReadbackLoader; close: () => Promise<void> }>,
  md5: (bytes: Uint8Array) => string,
  progress: (percent: number) => void,
  retry: (baud: number) => void,
  diagnostics?: ReadbackDiagnostics,
) {
  for (const [index, baud] of [921600, 460800, 115200].entries()) {
    let session: Awaited<ReturnType<typeof connect>> | undefined;
    diagnostics?.update({ phase: "connect", baudOutcome: "not-attempted", attempt: index + 1, requestedBaud: baud, actualBaud: 0, address: 0, size: 0, received: 0, ackBytes: 0, packetLength: 0, bufferBytes: 0, timeoutMs: 0, stub: false });
    retry(baud);
    progress(0);
    try {
      session = await connect(baud);
      return await readFirmwareBackup(session.loader, md5, progress, diagnostics);
    } catch (error) {
      diagnostics?.failure(error);
      if (baud === 115200) throw error;
    } finally {
      if (session) {
        // Cleanup must not replace the primary failure or discard a verified backup.
        try { await session.close(); }
        catch (error) { diagnostics?.failure(error, "close"); }
      }
    }
  }
  throw new Error("อ่าน flash ไม่สำเร็จ");
}

export async function readFirmwareBackup(loader: ReadbackLoader, md5: (bytes: Uint8Array) => string, progress: (percent: number) => void, diagnostics?: ReadbackDiagnostics) {
  await loader.main();
  diagnostics?.update({ phase: "detect" });
  const chip = loader.chip?.CHIP_NAME;
  if (chip !== "ESP32" && chip !== "ESP32-C3" && chip !== "ESP32-S3") throw new Error("รองรับการสำรองเฉพาะ ESP32 / ESP32-C3 / ESP32-S3");
  const size = await loader.detectFlashSize();
  const sizes: Record<string, number> = { "1MB": 1048576, "2MB": 2097152, "4MB": 4194304, "8MB": 8388608, "16MB": 16777216 };
  const flashBytes = size ? sizes[size] : undefined;
  if (!flashBytes) throw new Error("ตรวจขนาด flash ไม่สำเร็จ จะไม่เดาขนาดแทนอุปกรณ์");
  if (flashBytes !== (chip === "ESP32-S3" ? 16777216 : 4194304)) throw new Error("ขนาด flash ไม่ตรงกับโปรไฟล์: ESP32/C3 4MB หรือ S3 N16R8 16MB");
  // Keep transactions bounded; never reuse data from a failed attempt.
  const bytes = new Uint8Array(flashBytes);
  for (let address = 0; address < flashBytes; address += 65536) {
    const size = Math.min(65536, flashBytes - address);
    diagnostics?.update({ phase: "read-command", address, size, received: 0 });
    const chunk = await loader.readFlash(address, size, (_packet, done) => progress(Math.floor((address + Math.min(done, size)) / flashBytes * 100)));
    if (chunk.length !== size) throw new Error("อ่าน flash ไม่ครบ กรุณาลองใหม่");
    bytes.set(chunk, address);
  }
  diagnostics?.update({ phase: "verify-md5", address: 0, size: flashBytes, received: flashBytes, timeoutMs: Math.max(3000, 8000 * flashBytes / 1000000) });
  const expected = await loader.flashMd5sum(0, flashBytes);
  if (md5(bytes).toLowerCase() !== expected.toLowerCase()) throw new Error("ข้อมูลที่อ่านไม่ตรงกับ flash กรุณาลองใหม่");
  return { bytes, chip, flashBytes, boardId: chip === "ESP32-S3" ? "esp32-s3-n16r8" as const : chip === "ESP32" ? "esp32-cyd" as const : "esp32-c3-supermini" as const, boardIdentityVerified: false as const };
}
