import { getFlashBoard, type FlashBoardId } from "./flash-boards";
import { otaSequenceCrc, validateTestFlashPackage } from "./test-flash-package";
import { verifyPackageIntegrity } from "./test-flash-device";

export const FIRMWARE_BACKUP_PRIVACY_WARNING = "Raw flash backup อาจมีรหัสผ่าน Wi-Fi, token, ข้อมูลส่วนตัว หรือข้อมูลเข้ารหัส การเผยแพร่ผลงานอาจเปิดให้ผู้อื่นดาวน์โหลดไฟล์ทั้งหมด การตรวจ firmware ไม่ได้รับรองว่าไม่มีความลับ";
export type FirmwareDepositOptions = { boardId: FlashBoardId; sensitiveDataConsent?: boolean };

/** Local-only conversion; preserves app offsets and partition layout, never relocates code. */
export async function exportFirmwareForDeposit(input: Uint8Array, options: FirmwareDepositOptions) {
  const source = input.slice();
  const info = validateTestFlashPackage(source, true);
  const board = getFlashBoard(options.boardId);
  if (!board || board.chip !== info.chip || info.flashBytes !== board.flashBytes) throw new Error("ชิปหรือขนาด flash ไม่ตรงกับบอร์ดที่เลือก");
  await verifyPackageIntegrity(source, info);
  const end = Math.max(...info.writeRanges.map(range => range.offset + range.byteLength));
  const bytes = new Uint8Array(end).fill(0xff);
  for (const range of info.writeRanges) {
    if (range.kind === "otadata-reset" || range.kind === "otadata") continue;
    bytes.set(source.subarray(range.offset, range.offset + range.byteLength), range.offset);
  }
  const ota = info.writeRanges.find(range => range.kind === "otadata");
  if (ota) {
    let subtype = 0;
    for (let offset = 0x8000; offset < 0x8c00 && source[offset] === 0xaa; offset += 32) {
      const view = new DataView(source.buffer);
      if (source[offset + 2] === 0 && view.getUint32(offset + 4, true) === info.applicationOffset) subtype = source[offset + 3];
    }
    const sequence = subtype - 0x10 + 1;
    const view = new DataView(bytes.buffer);
    view.setUint32(ota.offset, sequence, true);
    view.setUint32(ota.offset + 24, 2, true); // VALID: no source labels or stale rollback record.
    view.setUint32(ota.offset + 28, otaSequenceCrc(sequence), true);
  }
  const checked = await prepareFirmwareDeposit(bytes, { ...options, sensitiveDataConsent: true });
  return { ...checked, sourceApplicationOffset: info.applicationOffset };
}

/** Validate locally before any upload; consent is not a claim that secrets were removed. */
export async function prepareFirmwareDeposit(input: Uint8Array, options: FirmwareDepositOptions) {
  const bytes = input.slice();
  const board = getFlashBoard(options.boardId);
  if (!board) throw new Error("ยังไม่รองรับบอร์ดนี้");
  const info = validateTestFlashPackage(bytes);
  if (info.flashBytes !== board.flashBytes || info.chip !== board.chip) throw new Error("ชิปหรือขนาด flash ไม่ตรงกับบอร์ดที่เลือก");
  if (bytes.length === info.flashBytes && options.sensitiveDataConsent !== true)
    throw new Error(FIRMWARE_BACKUP_PRIVACY_WARNING);
  await verifyPackageIntegrity(bytes, info);
  return { bytes, info, boardId: board.id, fullFlashBackup: bytes.length === info.flashBytes };
}
