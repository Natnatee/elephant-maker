export const SUPERMINI_BOARD = {
  id: "esp32-c3-supermini",
  name: "ESP32-C3 SuperMini",
  chip: "ESP32-C3",
  flashBytes: 4194304,
  bootloaderOffset: 0,
  imageChipId: 5,
  flashSize: "4 MB",
  image: "/board/esp32c3Supermini.webp",
  usbFilters: [{ usbVendorId: 0x303a, usbProductId: 0x1001 }],
  prepareSteps: [
    "เสียบ ESP32-C3 SuperMini ด้วยสาย USB ที่ส่งข้อมูลได้ และปิดโปรแกรมอื่นที่ใช้บอร์ด",
    "กด BOOT ค้าง กดแล้วปล่อย RESET จากนั้นปล่อย BOOT",
    "กด Flash แล้วเลือกบอร์ดของคุณหากมีหน้าต่างให้เลือก",
  ],
  afterFlash: "กดแล้วปล่อย RESET โดยไม่ต้องกด BOOT เพื่อเริ่มโปรแกรม",
} as const;

export const CYD_BOARD = {
  id: "esp32-cyd",
  name: "ESP32-CYD",
  chip: "ESP32",
  flashBytes: 4194304,
  bootloaderOffset: 0x1000,
  imageChipId: 0,
  flashSize: "4 MB",
  image: "/board/esp32-cyd.jpg",
  usbFilters: [],
  prepareSteps: ["เสียบ USB ที่ส่งข้อมูลได้ และปิด Serial Monitor หรือโปรแกรมอื่นที่ใช้พอร์ต", "กด Flash แล้วเลือกพอร์ตของบอร์ด ระบบเข้าโหมดดาวน์โหลดอัตโนมัติ ไม่ต้องกด BOOT หรือ RESET ก่อน", "เฉพาะเมื่อเชื่อมต่อไม่สำเร็จ: ตรวจชื่อปุ่มบนบอร์ดจริงกับคู่มือรุ่นนั้นก่อนใช้ปุ่มเข้าโหมดดาวน์โหลด อย่าเดาว่าปุ่มใดคือ BOOT/RESET"],
  afterFlash: "ใช้ปุ่มรีเซ็ตที่ตรวจชื่อกับคู่มือบอร์ดแล้ว หรือถอดเสียบ USB ใหม่เพื่อเริ่มโปรแกรม โดยไม่กดปุ่มเข้าโหมดดาวน์โหลด",
} as const;

export const DEVKIT_BOARD = {
  ...CYD_BOARD,
  id: "esp32-devkit",
  name: "ESP32 DevKit / WROOM-32",
  image: "/board/esp32.jpg",
} as const;
export const S3_BOARD = {
  ...SUPERMINI_BOARD,
  id: "esp32-s3-n16r8",
  name: "ESP32-S3 N16R8",
  chip: "ESP32-S3",
  imageChipId: 9,
  flashBytes: 16777216,
  flashSize: "16 MB · 8 MB PSRAM (N16R8)",
  image: "/board/esp32s3.jpg",
  usbFilters: [],
  prepareSteps: ["เสียบสาย USB ที่ส่งข้อมูลได้ เลือกพอร์ต UART หรือ USB ของบอร์ดตามคู่มือ", "หากเชื่อมต่อไม่ได้ กด BOOT ค้าง กดแล้วปล่อย RESET/EN จากนั้นปล่อย BOOT", "ยืนยันว่าบอร์ดจริงเป็น N16R8: การตรวจชิปและ Flash ไม่ยืนยัน PSRAM หรือ pinout"],
} as const;
export const FLASH_BOARDS = [SUPERMINI_BOARD, CYD_BOARD, DEVKIT_BOARD, S3_BOARD] as const;
export type FlashBoardId = typeof FLASH_BOARDS[number]["id"];
export type FirmwareChip = typeof FLASH_BOARDS[number]["chip"];
export function getFlashBoard(id: unknown) {
  return FLASH_BOARDS.find(board => board.id === id);
}
export function getFlashBoardForChip(chip: unknown) {
  return FLASH_BOARDS.find(board => board.chip === chip);
}
export function firmwareBootloaderOffset(chip: FirmwareChip) {
  return chip === "ESP32" ? 0x1000 : 0;
}

export type FlashErrorStage = "file" | "connect" | "flash";

export function explainFlashError(error: unknown, stage: FlashErrorStage) {
  const detail = error instanceof Error ? error.message : "ไม่ทราบสาเหตุ";
  const thaiDetail = /[\u0e00-\u0e7f]/.test(detail)
    ? detail
    : "ดูรายละเอียดในหัวข้อแก้ปัญหา";
  if (stage === "file")
    return `ทำต่อไม่ได้: ${thaiDetail} — ตรวจชุดเฟิร์มแวร์ก่อน ยังไม่ได้เขียน Flash`;
  if (stage === "flash")
    return `ติดตั้งยังไม่สำเร็จ: ${thaiDetail} — อาจเขียนไปแล้วบางส่วน ห้ามถือว่าพร้อมใช้งาน เข้าโหมด BOOT ตามขั้นตอน แล้วเชื่อมต่อเพื่อติดตั้งใหม่`;
  if (/open|access|in use|busy|NetworkError/i.test(detail))
    return "เปิดพอร์ตไม่ได้ — ปิด Serial Monitor และโปรแกรมอื่นที่ใช้บอร์ด ตรวจสาย USB แล้วเข้าโหมด BOOT ตามขั้นตอนก่อนลองอีกครั้ง ยังไม่ได้เขียน Flash";
  if (
    /connect|sync|serial data|timed? ?out|timeout|packet|head of/i.test(detail)
  )
    return "เชื่อมต่อกับโหมดดาวน์โหลดไม่สำเร็จ — กด BOOT ค้าง → กดแล้วปล่อย RESET → ปล่อย BOOT จากนั้นเลือกพอร์ตของบอร์ดอีกครั้ง ยังไม่ได้เขียน Flash";
  return `ตรวจบอร์ดไม่ผ่าน: ${thaiDetail} — ยังไม่ได้เขียน Flash หากรุ่นชิป ขนาด Flash หรือการป้องกันไม่ตรง อย่าฝืนติดตั้ง`;
}
