import { getFlashBoard, type FlashBoardId } from "./flash-boards";
import { validateTestFlashPackage } from "./test-flash-package";
import { verifyPackageIntegrity } from "./test-flash-device";

export const FIRMWARE_BACKUP_PRIVACY_WARNING = "Raw flash backup อาจมีรหัสผ่าน Wi-Fi, token, ข้อมูลส่วนตัว หรือข้อมูลเข้ารหัส การเผยแพร่ผลงานอาจเปิดให้ผู้อื่นดาวน์โหลดไฟล์ทั้งหมด การตรวจ firmware ไม่ได้รับรองว่าไม่มีความลับ";
export type FirmwareDepositOptions = { boardId: FlashBoardId; sensitiveDataConsent?: boolean };

/** Validate locally before any upload; consent is not a claim that secrets were removed. */
export async function prepareFirmwareDeposit(input: Uint8Array, options: FirmwareDepositOptions) {
  const bytes = input.slice();
  const board = getFlashBoard(options.boardId);
  if (!board) throw new Error("ยังไม่รองรับบอร์ดนี้");
  const info = validateTestFlashPackage(bytes);
  if (info.flashBytes !== 4194304 || info.chip !== board.chip) throw new Error("ชิปหรือขนาด flash ไม่ตรงกับบอร์ด 4MB ที่เลือก");
  if (bytes.length === info.flashBytes && options.sensitiveDataConsent !== true)
    throw new Error(FIRMWARE_BACKUP_PRIVACY_WARNING);
  await verifyPackageIntegrity(bytes, info);
  return { bytes, info, boardId: board.id, fullFlashBackup: bytes.length === info.flashBytes };
}
