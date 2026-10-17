import type { LocalTestFlashManifest } from "./test-flash-local";
import { validateTestFlashPackage, type TestFlashPackage } from "./test-flash-package";
import { verifyPackageIntegrity } from "./test-flash-device";

export type ProjectFlashPackage = {
  bytes: Uint8Array;
  info: TestFlashPackage;
};

export async function loadProjectFlashPackage(signal: AbortSignal): Promise<ProjectFlashPackage> {
  const options = {
    cache: "no-store" as const,
    headers: { "x-elephant-local-test": "1" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  };
  try {
    const response = await fetch("/api/test-flash/esp32-c3-check", options);
    if (!response.ok) throw new Error();
    const manifest: LocalTestFlashManifest = await response.json();
    if (
      !manifest ||
      manifest.id !== "esp32-c3-check" ||
      manifest.name !== "ESP32_C3_CHECK" ||
      manifest.board !== "ESP32-C3 SuperMini" ||
      manifest.chip !== "ESP32-C3" ||
      manifest.scope !== "local-only" ||
      manifest.includesWifiCredentials !== true ||
      manifest.flashBytes !== 4194304 ||
      manifest.applicationOffset !== 65536 ||
      !Number.isSafeInteger(manifest.byteLength) ||
      manifest.byteLength <= 65536 ||
      manifest.byteLength > 4194304 ||
      typeof manifest.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/i.test(manifest.sha256) ||
      typeof manifest.preparedAt !== "string" ||
      manifest.preparedAt.length > 64 ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(manifest.preparedAt) ||
      !Number.isFinite(Date.parse(manifest.preparedAt))
    ) throw new Error();
    const download = await fetch("/api/test-flash/esp32-c3-check?download=1", options);
    if (!download.ok || !download.body) throw new Error();
    const reader = download.body.getReader();
    const bytes = new Uint8Array(manifest.byteLength);
    let length = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (length + value.length > bytes.length) throw new Error();
        bytes.set(value, length);
        length += value.length;
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    if (length !== manifest.byteLength) throw new Error();
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      (byte) => byte.toString(16).padStart(2, "0")).join("");
    if (digest !== manifest.sha256.toLowerCase()) throw new Error();
    const info = validateTestFlashPackage(bytes);
    if (info.flashBytes !== manifest.flashBytes || info.applicationOffset !== manifest.applicationOffset)
      throw new Error();
    await verifyPackageIntegrity(bytes, info);
    options.signal.throwIfAborted();
    return { bytes, info };
  } catch {
    signal.throwIfAborted();
    throw new Error("โหลดหรือตรวจเฟิร์มแวร์ไม่สำเร็จ ใช้ localhost ผ่าน pnpm dev และเตรียมชุดก่อน แล้วเปิดหน้านี้ใหม่");
  }
}
