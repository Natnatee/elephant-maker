import type { ESPLoader, Transport } from "esptool-js";
import SparkMD5 from "spark-md5";
import type { FlashDiagnostic } from "./flash-diagnostics";
import {
  validateTestFlashPackage,
  type TestFlashPackage,
} from "./test-flash-package";

export type FlashDevice = {
  loader: ESPLoader;
  transport: Transport;
  description: string;
  revision: number;
  flashBytes: number;
  flashSize: string;
};

export async function prepareC3DownloadSession(
  loader: Pick<ESPLoader, "writeReg" | "readReg">,
) {
  // C3 RTC watchdog registers are volatile, not eFuse. Prevent USB download-mode resets.
  // Register definitions: Espressif ESP32-C3 RTC_CNTL, as used by esptool's C3 target.
  await loader.writeReg(0x600080a8, 0x50d83aa1);
  try {
    await loader.writeReg(0x60008090, 0);
  } finally {
    await loader.writeReg(0x600080a8, 0);
  }
  await loader.writeReg(0x600080b0, 0x8f1d312a);
  try {
    await loader.writeReg(
      0x600080ac,
      (await loader.readReg(0x600080ac)) | 0x80000000,
    );
  } finally {
    await loader.writeReg(0x600080b0, 0);
  }
}

export async function assertDeviceSecurity(loader: Pick<ESPLoader, "chip" | "readReg" | "getSecurityInfo">) {
  if (loader.chip.CHIP_NAME === "ESP32") {
    // Classic ESP32 ROM lacks GET_SECURITY_INFO. Read BLOCK0 eFuses only.
    const word0 = await loader.readReg(0x3ff5a000);
    const word6 = await loader.readReg(0x3ff5a018);
    if ((word0 & (0x7f << 20)) || (word6 & ((1 << 4) | (1 << 5) | (1 << 7) | (1 << 8) | (1 << 9))))
      throw new Error("ESP32 เปิด Flash Encryption / Secure Boot / download restrictions หยุดก่อนเขียน");
    return;
  }
  if (loader.chip.CHIP_NAME !== "ESP32-C3" && loader.chip.CHIP_NAME !== "ESP32-S3") throw new Error("ไม่รองรับชิปนี้ หยุดก่อนเขียน");
  const security = await loader.getSecurityInfo();
  if (security.chipId !== (loader.chip.CHIP_NAME === "ESP32-S3" ? 9 : 5) || security.parsedFlags.SECURE_BOOT_EN !== false || security.parsedFlags.SECURE_DOWNLOAD_ENABLE !== false || security.parsedFlags.DIS_DOWNLOAD_DCACHE !== false || security.parsedFlags.DIS_DOWNLOAD_ICACHE !== false || security.flashCryptCnt !== 0)
    throw new Error("สถานะความปลอดภัย Secure Boot / Flash Encryption / Secure Download ไม่รองรับ หยุดก่อนเขียน");
}

export async function inspectFlashDevice(
  port: SerialPort,
  log: (line: string) => void,
  diagnose: (update: Partial<FlashDiagnostic>) => void = () => {},
): Promise<FlashDevice> {
  const { ESPLoader, Transport } = await import("esptool-js");
  const transport = new Transport(port, false);
  const loader = new ESPLoader({
    transport,
    baudrate: 115200,
    romBaudrate: 115200,
    debugLogging: false,
    terminal: { clean() {}, write: log, writeLine: log },
  });
  try {
    // Match readback's main() handshake without starting its stub before security checks.
    diagnose({ step: "connect" });
    await loader.connect("default_reset", 7);
        diagnose({ step: "chip", detectedChip: ["ESP32", "ESP32-C3", "ESP32-S3"].includes(loader.chip.CHIP_NAME) ? loader.chip.CHIP_NAME : "unsupported" });
    if (loader.chip.CHIP_NAME !== "ESP32-C3" && loader.chip.CHIP_NAME !== "ESP32" && loader.chip.CHIP_NAME !== "ESP32-S3") {
      throw new Error(
        `พบ ${loader.chip.CHIP_NAME} แต่หน้านี้รองรับ ESP32 / ESP32-C3 / ESP32-S3 เท่านั้น`,
      );
    }
    diagnose({ step: "security" });
    await assertDeviceSecurity(loader);
    diagnose({ step: "watchdog" });
    if (loader.chip.CHIP_NAME === "ESP32-C3") await prepareC3DownloadSession(loader);
    diagnose({ step: "revision" });
        const description = await loader.chip.getChipDescription(loader);
    const c3 = loader.chip as typeof loader.chip & {
      getMajorChipVersion(loader: ESPLoader): Promise<number>;
      getMinorChipVersion(loader: ESPLoader): Promise<number>;
    };
    const revision = loader.chip.CHIP_NAME === "ESP32"
      ? (await (loader.chip as typeof loader.chip & { getChipRevision(loader: ESPLoader): Promise<number> }).getChipRevision(loader)) * 100
      : (await c3.getMajorChipVersion(loader)) * 100 + (await c3.getMinorChipVersion(loader));
    diagnose({ revision, step: "stub" });
        await loader.chip.postConnect?.(loader);
    // This helper executes in RAM only; it does not replace firmware in Flash.
    await loader.runStub();
    if (!loader.IS_STUB)
      throw new Error("เริ่มตัวช่วยใน RAM ไม่สำเร็จ จึงหยุดก่อนเขียน");
    diagnose({ stub: loader.IS_STUB, step: "capacity" });
        const flashSize = await loader.detectFlashSize();
    if (!flashSize)
      throw new Error("ตรวจขนาด Flash ไม่ได้ จึงยังไม่อนุญาตให้แฟลช");
    const match = /^(1|2|4|8|16)MB$/.exec(flashSize);
    if (!match) throw new Error("ขนาด Flash นี้อยู่นอกขอบเขตทดลอง 1–16 MB");
    const flashBytes = Number(match[1]) * 1024 * 1024;
    if (flashBytes <= 0) throw new Error("ขนาด Flash ที่อ่านได้ไม่ถูกต้อง");
    diagnose({ flashBytes });
        return { loader, transport, description, revision, flashBytes, flashSize };
  } catch (error) {
    await transport.disconnect().catch(() => {});
    throw error;
  }
}

export function checkFlashCompatibility(
  device: Pick<FlashDevice, "flashBytes" | "revision"> & { loader?: Pick<ESPLoader, "chip"> },
  bytes: Uint8Array,
  info: TestFlashPackage,
) {
  if (device.loader && device.loader.chip.CHIP_NAME !== info.chip)
    throw new Error("ชิปไม่ตรงกับเฟิร์มแวร์ หยุดก่อนเขียน");
  if (device.flashBytes !== info.flashBytes)
    throw new Error("ขนาด Flash ของบอร์ดไม่ตรงกับชุดเฟิร์มแวร์ หยุดก่อนเขียน");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const offset of [info.chip === "ESP32" ? 0x1000 : 0, info.applicationOffset]) {
    const legacyMinimum = bytes[offset + 14];
    const minimum = view.getUint16(offset + 15, true);
    const maximum = view.getUint16(offset + 17, true);
    const useFull =
      maximum !== 0 &&
      !(maximum === 65535 && minimum === 0 && legacyMinimum !== 0);
    const compatible = useFull
      ? device.revision >= minimum && device.revision <= maximum
      : (info.chip === "ESP32" ? Math.floor(device.revision / 100) : device.revision % 100) >= legacyMinimum;
    if (!compatible) {
      throw new Error(
        "revision ของชิปไม่อยู่ในช่วงที่เฟิร์มแวร์รองรับ หยุดก่อนเขียน",
      );
    }
  }
}

export async function verifyPackageIntegrity(
  bytes: Uint8Array,
  info: TestFlashPackage,
) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const offset of [info.chip === "ESP32" ? 0x1000 : 0, info.applicationOffset]) {
    if (bytes[offset + 23] !== 1) continue;
    let cursor = offset + 24;
    for (let segment = 0; segment < bytes[offset + 1]; segment++) {
      cursor += 8 + view.getUint32(cursor + 4, true);
    }
    const end = offset + Math.ceil((cursor - offset + 1) / 16) * 16;
    const actual = new Uint8Array(
      await crypto.subtle.digest("SHA-256", bytes.slice(offset, end).buffer),
    );
    if (!actual.every((value, index) => value === bytes[end + index]))
      throw new Error("SHA-256 ของ firmware image ไม่ตรง ไฟล์อาจเสียหาย");
  }
  for (let cursor = 0x8000; cursor < 0x8c00; cursor += 32) {
    const magic = view.getUint16(cursor, true);
    if (magic === 0xffff) break;
    if (magic === 0xebeb) {
      const actual = SparkMD5.ArrayBuffer.hash(
        bytes.slice(0x8000, cursor).buffer,
      );
      const expected = Array.from(bytes.slice(cursor + 16, cursor + 32), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      if (actual !== expected)
        throw new Error("MD5 ของ partition table ไม่ตรง ไฟล์อาจเสียหาย");
      break;
    }
  }
}

export type FlashInstallResult = {
  reset: "attempted" | "manual-required";
};

export async function installFlashPackage(
  device: FlashDevice,
  bytes: Uint8Array,
  reportProgress: (written: number, total: number) => void,
): Promise<FlashInstallResult> {
  // Snapshot the package before asynchronous verification and device operations.
  bytes = bytes.slice();
  const info = validateTestFlashPackage(bytes);
  checkFlashCompatibility(device, bytes, info);
  await verifyPackageIntegrity(bytes, info);
  // Recheck cached ROM security information before issuing the first destructive command.
  await assertDeviceSecurity(device.loader);
  const fileArray = info.writeRanges.map((range) => ({
    address: range.offset,
    // Reset only the validated OTA metadata partition, including both selection sectors.
    data: range.kind === "otadata-reset"
      ? new Uint8Array(range.byteLength).fill(0xff)
      : bytes.slice(range.offset, range.offset + range.byteLength),
  }));
  const totalBytes = fileArray.reduce((sum, file) => sum + file.data.length, 0);
  const completed = fileArray.map(() => 0);
  await device.loader.writeFlash({
    fileArray,
    flashMode: "keep",
    flashFreq: "keep",
    flashSize: "keep",
    eraseAll: false,
    compress: true,
    calculateMD5Hash: (image) =>
      SparkMD5.ArrayBuffer.hash(new Uint8Array(image).buffer),
    reportProgress: (index, written, total) => {
      if (!fileArray[index] || total <= 0) return;
      completed[index] = Math.max(completed[index], Math.floor(
        fileArray[index].data.length * Math.min(1, Math.max(0, written / total)),
      ));
      reportProgress(completed.reduce((sum, count) => sum + count, 0), totalBytes);
    },
  });
  // writeFlash has verified every range's MD5 before reset can disconnect native USB.
  if (typeof device.loader.after === "function") {
    try {
      // esptool-js 0.7 HardReset only waits and releases RTS. Assert EN first;
      // release GPIO0 (DTR) so the chip boots the application, not the ROM loader.
      // Use Transport APIs to retain the Windows usbser.sys DTR workaround.
      await device.transport.setDTR(false);
      await device.transport.setRTS(true);
      await device.loader.after("hard_reset");
      return { reset: "attempted" };
    } catch {
      // Firmware is verified; the parent can prompt RESET if USB reset is unavailable.
    }
  }
  return { reset: "manual-required" };
}
