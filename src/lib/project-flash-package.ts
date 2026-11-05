import { getFlashBoard, type FlashBoardId, type FirmwareChip } from "./flash-boards";
import { safeFlashError } from "./flash-diagnostics";
import type { LocalTestFlashManifest } from "./test-flash-local";
import { validateTestFlashPackage, type TestFlashPackage } from "./test-flash-package";
import { verifyPackageIntegrity } from "./test-flash-device";

export type ProjectFlashPackage = {
  bytes: Uint8Array;
  info: TestFlashPackage;
  boardId?: FlashBoardId;
};

type ProjectFirmwareManifest = {
  id: string;
  name: string;
  chip: FirmwareChip;
  board: string;
  boardId: FlashBoardId;
  flashBytes: number;
  byteLength: number;
  sha256: string;
  applicationOffset: number;
  scope: "project";
  fileId: string;
  downloadUrl: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loadProjectFlashPackage(
  signal: AbortSignal,
  source?: { projectId: string; preview?: boolean },
): Promise<ProjectFlashPackage> {
  const options = {
    cache: "no-store" as const,
    headers: { "x-elephant-local-test": "1" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  };
  let step = "manifest-request";
  let status: number | undefined;
  try {
    if (source && !UUID.test(source.projectId)) throw new Error();
    const path = source ? `/api/projects/${source.projectId}/firmware` : "/api/test-flash/esp32-c3-check";
    const preview = source?.preview ? "?preview=1" : "";
    const requestOptions = source
      ? { cache: options.cache, signal: options.signal, redirect: "error" as const }
      : options;
    const response = await fetch(path + preview, requestOptions);
    status = response.status;
    if (!response.ok) throw new Error();
    step = "manifest-validation";
    const manifest: LocalTestFlashManifest | ProjectFirmwareManifest = await response.json();
    let downloadUrl = "/api/test-flash/esp32-c3-check?download=1";
    if (source) {
      const project = manifest as ProjectFirmwareManifest;
      const board = getFlashBoard(project?.boardId);
      if (!project || project.id !== source.projectId || !UUID.test(project.id) ||
        typeof project.name !== "string" || !(board && project.chip === board.chip && project.board === board.name && project.flashBytes === board.flashBytes) ||
        project.scope !== "project" ||
        !Number.isSafeInteger(project.byteLength) || project.byteLength <= 0 || project.byteLength > project.flashBytes ||
        !Number.isSafeInteger(project.applicationOffset) || project.applicationOffset < 0 ||
        project.applicationOffset >= project.byteLength ||
        typeof project.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(project.sha256) ||
        typeof project.fileId !== "string" || !UUID.test(project.fileId)) throw new Error();
      downloadUrl = `${path}?download=1&assetId=${project.fileId}${source.preview ? "&preview=1" : ""}`;
      if (project.downloadUrl !== downloadUrl) throw new Error();
    } else if (
      !manifest ||
      manifest.id !== "esp32-c3-check" ||
      manifest.name !== "ESP32_C3_CHECK" ||
      manifest.board !== "ESP32-C3 SuperMini" ||
      manifest.chip !== "ESP32-C3" ||
      manifest.scope !== "local-only" ||
      !("includesWifiCredentials" in manifest) || manifest.includesWifiCredentials !== true ||
      manifest.flashBytes !== 4194304 ||
      manifest.applicationOffset !== 65536 ||
      !Number.isSafeInteger(manifest.byteLength) ||
      manifest.byteLength <= 65536 ||
      manifest.byteLength > 4194304 ||
      typeof manifest.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/i.test(manifest.sha256) ||
      !("preparedAt" in manifest) || typeof manifest.preparedAt !== "string" ||
      manifest.preparedAt.length > 64 ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(manifest.preparedAt) ||
      !Number.isFinite(Date.parse(manifest.preparedAt))
    ) throw new Error();
    step = "firmware-download";
    const download = await fetch(downloadUrl, requestOptions);
    status = download.status;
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
    step = "firmware-sha256";
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      (byte) => byte.toString(16).padStart(2, "0")).join("");
    if (digest !== manifest.sha256.toLowerCase()) throw new Error();
    step = "image-validation";
    const info = validateTestFlashPackage(bytes);
    if (info.chip !== manifest.chip || info.flashBytes !== manifest.flashBytes || info.applicationOffset !== manifest.applicationOffset)
      throw new Error();
    step = "image-integrity";
    await verifyPackageIntegrity(bytes, info);
    options.signal.throwIfAborted();
    return { bytes, info, boardId: source ? (manifest as ProjectFirmwareManifest).boardId : "esp32-c3-supermini" };
  } catch (error) {
    signal.throwIfAborted();
    const diagnostic = ` [${step}${status === undefined ? "" : `; HTTP ${status}`}; ${safeFlashError(error)}]`;
    throw new Error((source
      ? "ไม่พบเฟิร์มแวร์ที่พร้อมใช้งาน หรือโหลดและตรวจสอบไม่สำเร็จ กรุณาให้เจ้าของโปรเจกต์ตรวจไฟล์และสิทธิ์เข้าถึง แล้วเปิดหน้าต่างนี้ใหม่"
      : "โหลดหรือตรวจเฟิร์มแวร์ไม่สำเร็จ ใช้ localhost ผ่าน pnpm dev และเตรียมชุดก่อน แล้วเปิดหน้านี้ใหม่") + diagnostic);
  }
}
