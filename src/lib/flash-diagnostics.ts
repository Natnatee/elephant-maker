export type FlashStep = "manifest" | "port" | "connect" | "chip" | "security" | "watchdog" | "revision" | "stub" | "capacity" | "compatibility" | "countdown" | "write";
export type FlashDiagnostic = { step: FlashStep; expectedChip?: string; detectedChip?: string; revision?: number; flashBytes?: number; stub?: boolean };

// Only retain recognized error fragments, never arbitrary logs, payloads or URLs.
export function safeFlashError(error: unknown): string {
  const text = error instanceof Error ? error.message : "";
  const known = text.match(/(?:ชิปไม่ตรงกับเฟิร์มแวร์|ขนาด Flash ของบอร์ดไม่ตรงกับชุดเฟิร์มแวร์|revision ของชิปไม่อยู่ในช่วงที่เฟิร์มแวร์รองรับ|ESP32 เปิด Flash Encryption \/ Secure Boot \/ download restrictions|สถานะความปลอดภัย Secure Boot \/ Flash Encryption \/ Secure Download ไม่รองรับ|เริ่มตัวช่วยใน RAM ไม่สำเร็จ|ตรวจขนาด Flash ไม่ได้|SHA-256 ของ firmware image ไม่ตรง|MD5 ของ partition table ไม่ตรง|Failed to connect|No serial data received|Invalid head of packet|Invalid response|Invalid packet|Failed to read|Failed to write|Failed to change baud rate|The port is already open|The port is not open|The device has been lost|Unable to claim interface|Timed? out|Timeout|Failed to open|port is already open|Access denied|NetworkError|SecurityError|NotAllowedError|MD5)/i);
  const name = error instanceof Error && ["NetworkError", "SecurityError", "NotAllowedError", "InvalidStateError", "NotFoundError", "TimeoutError", "AbortError"].includes(error.name) ? error.name : "Error";
  return known ? `${name}: ${known[0]}` : `${name}: unrecognized error (raw detail withheld)`;
}

export function explainInstallFailure(error: unknown, diagnostic: FlashDiagnostic, writing: boolean) {
  const detail = safeFlashError(error);
  const advice = /security|Secure|Encryption/i.test(detail) || diagnostic.step === "security"
    ? "ตรวจ Secure Boot / Flash Encryption / download restrictions อย่าปิดการป้องกันหรือฝืนติดตั้ง"
    : diagnostic.step === "compatibility" || diagnostic.step === "chip" || diagnostic.step === "revision" || diagnostic.step === "capacity"
      ? "ตรวจรุ่นชิป revision และขนาด Flash ให้ตรงกับเฟิร์มแวร์"
      : diagnostic.step === "port" || /open|Access|NetworkError|NotAllowed|InvalidState/i.test(detail)
        ? "ปิด Serial Monitor และโปรแกรมที่ใช้พอร์ต แล้วเลือกพอร์ต USB ของบอร์ดใหม่"
        : "ตรวจสาย USB ที่ส่งข้อมูลได้ กด BOOT ค้าง → กดแล้วปล่อย RESET → ปล่อย BOOT แล้วลองใหม่";
  return `ขั้นตอน ${diagnostic.step} ไม่สำเร็จ · ${detail}\n${advice}\n${writing ? "อาจเขียนไปแล้วบางส่วน ยังไม่ถือว่าพร้อมใช้งาน" : "ยังไม่ได้เขียน Flash"}`;
}
