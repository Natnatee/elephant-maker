export interface ReadbackLoader {
  chip: { CHIP_NAME: string } | null;
  main(): Promise<unknown>;
  detectFlashSize(): Promise<string | undefined>;
  readFlash(address: number, size: number, progress: (packet: Uint8Array, done: number, total: number) => void): Promise<Uint8Array>;
  flashMd5sum(address: number, size: number): Promise<string>;
}

export async function readFirmwareBackup(loader: ReadbackLoader, md5: (bytes: Uint8Array) => string, progress: (percent: number) => void) {
  await loader.main();
  const chip = loader.chip?.CHIP_NAME;
  if (chip !== "ESP32" && chip !== "ESP32-C3") throw new Error("รองรับการสำรองเฉพาะ ESP32 และ ESP32-C3");
  const size = await loader.detectFlashSize();
  const sizes: Record<string, number> = { "1MB": 1048576, "2MB": 2097152, "4MB": 4194304, "8MB": 8388608, "16MB": 16777216 };
  const flashBytes = size ? sizes[size] : undefined;
  if (!flashBytes) throw new Error("ตรวจขนาด flash ไม่สำเร็จ จะไม่เดาขนาดแทนอุปกรณ์");
  if (flashBytes !== 4194304) throw new Error("รองรับเฉพาะโปรไฟล์ C3 SuperMini / CYD ขนาด flash 4MB");
  const bytes = await loader.readFlash(0, flashBytes, (_packet, done, total) => progress(Math.floor(done / total * 100)));
  if (bytes.length !== flashBytes) throw new Error("อ่าน flash ไม่ครบ กรุณาลองใหม่");
  const expected = await loader.flashMd5sum(0, flashBytes);
  if (md5(bytes).toLowerCase() !== expected.toLowerCase()) throw new Error("ข้อมูลที่อ่านไม่ตรงกับ flash กรุณาลองใหม่");
  return { bytes, chip, flashBytes, boardId: chip === "ESP32" ? "esp32-cyd" as const : "esp32-c3-supermini" as const, boardIdentityVerified: false as const };
}
