"use client";

import { useLanguage, T } from "@/components/language-provider";

/* eslint-disable @next/next/no-img-element -- Static board references, usable in isolated browser tests. */
import { useEffect, useRef, useState } from "react";
import { FLASH_BOARDS, getFlashBoard, type FlashBoardId } from "@/lib/flash-boards";
import { validateTestFlashPackage } from "@/lib/test-flash-package";
import { assertDeviceSecurity, prepareC3DownloadSession } from "@/lib/test-flash-device";
import { prepareFirmwareDeposit, exportFirmwareForDeposit } from "@/lib/firmware-deposit";
import { createReadbackDiagnostics, recordReadbackSdkMessage, readFlashWithDigest, readFirmwareBackupWithFallback, safeReadbackError } from "@/lib/firmware-readback";
import { estimateReadRemaining, formatReadDuration } from "@/lib/firmware-read-progress";
import type { FirmwareDepositOptions } from "@/lib/firmware-deposit";

export default function FirmwareReadback({ disabled, initialBoardId, onBusyChange, onAttached, onPendingChange }: {
  disabled: boolean; initialBoardId: string;
  onBusyChange: (busy: boolean) => void;
  onPendingChange?: () => void;
  onAttached: (file: File, boardId: FlashBoardId, options: FirmwareDepositOptions) => void;
}) {
  const { t } = useLanguage();
  const [boardId, setBoardId] = useState<FlashBoardId | "">(getFlashBoard(initialBoardId)?.id ?? "");
  const [route, setRoute] = useState<"usb" | "file">("usb");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [diagnosticsText, setDiagnosticsText] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [pending, setPending] = useState<File | null>(null);
  const [readProgress, setReadProgress] = useState<{ phase: "connecting" | "read" | "verify" | "local" | "done" | "error"; percent: number; elapsed: number; remaining: number | null } | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const firstSample = useRef<{ time: number; percent: number } | null>(null);
  const readStarted = useRef(0);
  function stopTimer() { if (timer.current !== null) clearInterval(timer.current); timer.current = null; }
  useEffect(() => () => stopTimer(), []);
  const locked = useRef(false);
  const board = getFlashBoard(boardId);
  const [preparedName, setPreparedName] = useState("");
  function reset() { stopTimer(); setReadProgress(null); setPending(null); setPreparedName(""); setMessage(""); setDiagnosticsText(""); setCopyStatus(""); }
  async function copyDiagnostics() {
    try { await navigator.clipboard.writeText(diagnosticsText); setCopyStatus("คัดลอกแล้ว"); }
    catch { setCopyStatus("คัดลอกไม่ได้ กรุณาเลือกข้อความด้านล่าง"); }
  }
  function start() { locked.current = true; setBusy(true); onBusyChange(true); }
  function finish() { locked.current = false; setBusy(false); onBusyChange(false); }
  function beginProgress(phase: "connecting" | "local") {
    readStarted.current = performance.now();
    firstSample.current = null;
    setReadProgress({ phase, percent: 0, elapsed: 0, remaining: null });
    timer.current = setInterval(() => {
      const now = performance.now();
      setReadProgress(previous => previous && ({ ...previous, elapsed: now - readStarted.current, remaining: previous.phase === "read" ? estimateReadRemaining(firstSample.current, previous.percent, now) : null }));
    }, 1000);
  }
  function endProgress() {
    stopTimer();
    setReadProgress(previous => previous && ({ ...previous, elapsed: performance.now() - readStarted.current, remaining: null }));
  }
  async function prepare(file: File, selected: FlashBoardId) {
    setMessage("กำลังเตรียมไฟล์…");
    setReadProgress(previous => previous && ({ ...previous, phase: "local", remaining: null }));
    if (!/\.bin$/i.test(file.name)) throw new Error("เลือกไฟล์ .bin เท่านั้น");
    if (!file.size || file.size > 16777216) throw new Error("ไฟล์ต้องมีขนาดมากกว่า 0 และไม่เกิน 16 MiB");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sourceInfo = validateTestFlashPackage(bytes, true);
    // Preparation preserves the sensitive-data notice; publication happens only on Deploy.
    const options = { boardId: selected, sensitiveDataConsent: true };
    let prepared = file;
    if (bytes.length === sourceInfo.flashBytes) {
      const result = await exportFirmwareForDeposit(bytes, options);
      prepared = new File([new Uint8Array(result.bytes)], file.name.replace(/\.bin$/i, "-publish.bin"), { type: "application/octet-stream" });
    } else await prepareFirmwareDeposit(bytes, options);
    onAttached(prepared, selected, options);
    setPending(null);
    setPreparedName(prepared.name);
    setMessage("พร้อมอัปโหลดตอน Deploy");
    setReadProgress(previous => previous && ({ ...previous, phase: "done", percent: 100, remaining: null }));
  }
  async function prepareFile() {
    if (!pending || !board || locked.current || disabled) return;
    start(); stopTimer(); setMessage(""); beginProgress("local");
    try { await prepare(pending, board.id); }
    catch (error) {
      setMessage(error instanceof Error ? error.message : "เตรียมไฟล์ไม่สำเร็จ ลองอีกครั้ง");
      setReadProgress(previous => previous && ({ ...previous, phase: "error" }));
    } finally { endProgress(); finish(); }
  }
  async function read() {
    if (locked.current || disabled || !board) return;
    if (!window.isSecureContext || !("serial" in navigator)) { setMessage("ใช้ Chrome หรือ Edge บนคอม ผ่าน HTTPS หรือ localhost"); return; }
    start(); reset();
    beginProgress("connecting");
    const diagnostics = createReadbackDiagnostics();
    let transport: import("esptool-js").Transport | undefined;
    try {
      const choice = navigator.serial.requestPort({ filters: board.usbFilters.map(filter => ({ ...filter })) });
      setMessage("กำลังเชื่อมต่อ… หากไม่ได้ให้กด BOOT ค้าง กด RESET แล้วปล่อย BOOT");
      const port = await choice;
      const [{ ESPLoader, Transport }, { default: SparkMD5 }] = await Promise.all([import("esptool-js"), import("spark-md5")]);
      const result = await readFirmwareBackupWithFallback(async baud => {
      transport = new Transport(port, false);
      const activeTransport = transport;
      const hash = (bytes: Uint8Array) => SparkMD5.ArrayBuffer.hash(new Uint8Array(bytes).buffer);
      const loader = new ESPLoader({ transport, baudrate: baud, romBaudrate: 115200, serialOptions: { bufferSize: 65536 }, debugLogging: false, terminal: { clean() {}, write() {}, writeLine(message) { recordReadbackSdkMessage(diagnostics, message); } } });
      return { close: async () => { try { await activeTransport.disconnect(); } finally { transport = undefined; } }, loader: {
        main: async () => {
          try {
            await loader.connect("default_reset", 7);
            if (loader.chip?.CHIP_NAME !== board.chip) throw new Error("ชิปไม่ตรงกับบอร์ดที่เลือก");
            diagnostics.update({ phase: "security" });
            await assertDeviceSecurity(loader);
            if (loader.chip.CHIP_NAME === "ESP32-C3") await prepareC3DownloadSession(loader);
            await loader.chip.postConnect?.(loader);
            diagnostics.update({ phase: "stub" });
            await loader.runStub();
            if (!loader.IS_STUB) throw new Error("stub required");
            if (baud !== 115200) {
              diagnostics.update({ phase: "change-baud" });
              await loader.changeBaud();
            }
            diagnostics.update({ phase: "verify-baud" });
          }
          finally { diagnostics.update({ actualBaud: activeTransport.baudrate, stub: loader.IS_STUB }); }
          if (activeTransport.baudrate !== baud) throw new Error(`เปลี่ยนเป็น ${baud} baud ไม่สำเร็จ จะลองความเร็วต่ำลง`);
          if (loader.chip?.CHIP_NAME !== board.chip) throw new Error(`ชิปไม่ตรงกับ ${board.name} ที่เลือก · ยังไม่ได้อ่าน flash`);
        },
        get chip() { return loader.chip; },
        detectFlashSize: () => loader.detectFlashSize(),
        readFlash: (address, size, progress) => {
          setMessage("กำลังอ่าน flash — อย่าถอดสาย");
          setReadProgress(previous => previous && ({ ...previous, phase: "read" }));
          return readFlashWithDigest(loader, address, size, hash, progress, diagnostics);
        },
        flashMd5sum: (address, size) => {
          setMessage("กำลังตรวจสอบ MD5 — อย่าถอดสาย");
          setReadProgress(previous => previous && ({ ...previous, phase: "verify", remaining: null }));
          return loader.flashMd5sum(address, size);
        },
      } };
      }, bytes => SparkMD5.ArrayBuffer.hash(new Uint8Array(bytes).buffer), value => {
        const now = performance.now();
        const percent = Math.min(100, Math.max(0, value));
        firstSample.current ??= { time: now, percent };
        setReadProgress(previous => previous && ({ ...previous, percent, elapsed: now - readStarted.current, remaining: estimateReadRemaining(firstSample.current, percent, now) }));
      }, baud => {
        firstSample.current = null;
        setMessage(`เชื่อมต่อที่ ${baud} baud · ถ้าล้มเหลวจะอ่านใหม่ทั้งหมดด้วยความเร็วต่ำลง`);
        setReadProgress(previous => previous && ({ ...previous, phase: "connecting", percent: 0, remaining: null }));
      }, diagnostics);
      if (result.chip !== board.chip || result.flashBytes !== board.flashBytes) throw new Error("ชิปไม่ตรงกับบอร์ดที่เลือก");
      await prepare(new File([new Uint8Array(result.bytes)], `${board.id}-backup.bin`, { type: "application/octet-stream" }), board.id);
    } catch (error) {
      diagnostics.failure(error);
      const phase = diagnostics.snapshot().phase;
      const phaseLabel = { connect: "เชื่อมต่อ", security: "ตรวจความปลอดภัย", stub: "โหลดตัวอ่านเข้า RAM", "change-baud": "เปลี่ยนความเร็วพอร์ต", "verify-baud": "ยืนยันความเร็วพอร์ต", detect: "ตรวจขนาด flash", "read-command": "เริ่มอ่าน", "read-data": "รับข้อมูล", "read-digest": "ตรวจ MD5 ของช่วงข้อมูล", "verify-md5": "ตรวจ MD5 ทั้ง flash", close: "ปิดพอร์ต" }[phase];
      setMessage(`ดำเนินการไม่สำเร็จ · ${phaseLabel}: ${safeReadbackError(error)}`);
      setReadProgress(previous => previous && ({ ...previous, phase: "error", remaining: null }));
    }
    finally {
      endProgress();
      if (transport) { try { await transport.disconnect(); } catch (error) { diagnostics.failure(error, "close"); } }
      setDiagnosticsText(diagnostics.text());
      finish();
    }
  }
  return <div className="sf-asset-group">
    <h3>Firmware <small><T text="ไม่บังคับ" /></small></h3>
    {!preparedName && <>
    <div className="sf-board-grid" role="group" aria-label={t("เลือกบอร์ดจริงของคุณ")}>{FLASH_BOARDS.map(item => <button key={item.id} type="button" disabled={disabled || busy} aria-pressed={boardId === item.id} onClick={() => { reset(); setBoardId(item.id);  }}>{item.image ? <img src={item.image} alt={item.name} width={180} height={120} /> : <span aria-hidden="true">▣</span>}<span>{item.name}</span><small>{item.chip} · {item.flashSize}</small></button>)}</div>
    <p className="sf-hint"><T text="เลือกบอร์ดจริงของคุณ · USB ตรวจได้เฉพาะชิป ไม่ยืนยันรุ่นแผงวงจร" /></p>
    <div className="sf-firmware-routes" role="group" aria-label={t("วิธีเพิ่ม firmware")}>{(["usb", "file"] as const).map(value => <button type="button" key={value} disabled={disabled || busy} aria-pressed={route === value} onClick={() => { reset(); setRoute(value); }}>{value === "usb" ? t("อ่านจาก USB") : t("เลือก .bin")}</button>)}</div>
    {route === "usb" ? <p className="sf-hint"><T text="เชื่อมต่อ USB เพื่ออ่านและเตรียมไฟล์ในเครื่อง ไม่เขียนหรือลบบอร์ด หลังอ่านอาจต้องกด RESET" /></p> : <label className="sf-upload"><T text="เลือกไฟล์ .bin" /><input aria-label={t("เลือกไฟล์ firmware .bin")} type="file" accept=".bin" disabled={disabled || busy || !board} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file && !locked.current) { reset(); setPending(file); onPendingChange?.(); } }} /></label>}
    {pending && <p className="sf-hint">{pending.name}<T text=" · ยังไม่อัปโหลด" /></p>}
    <p className="sf-hint"><T text="ไฟล์อาจมีรหัสผ่านหรือข้อมูลส่วนตัว ตรวจสอบก่อนเผยแพร่" /></p>
    <button className="sf-primary" type="button" disabled={disabled || busy || !board || (route === "file" && !pending)} onClick={() => void (route === "usb" ? read() : prepareFile())}>{route === "usb" ? t("อ่านเฟิร์มแวร์") : t("เตรียมเฟิร์มแวร์")}</button>
    </>}
    {readProgress && <div className="sf-read-progress" aria-label={t("ความคืบหน้าการอ่าน firmware")}>
      <p>{({ connecting: t("กำลังเชื่อมต่อ / รอเลือกพอร์ต"), read: readProgress.percent === 100 ? t("รับข้อมูลครบ กำลังตรวจ MD5 ก่อนยืนยันสำเร็จ") : t("กำลังอ่าน flash"), verify: t("กำลังตรวจสอบ MD5"), local: t("กำลังเตรียมไฟล์"), done: t("พร้อมอัปโหลดตอน Deploy"), error: t("ดำเนินการไม่สำเร็จ") })[readProgress.phase]}</p>
      <div className="sf-read-progress-bar"><progress aria-label={t("ความคืบหน้า firmware")} max={100} value={["read", "verify", "done"].includes(readProgress.phase) ? readProgress.percent : undefined} />{["read", "verify", "done"].includes(readProgress.phase) && <span>{readProgress.percent}%</span>}</div>
      <p><T text="ใช้เวลา " />{formatReadDuration(readProgress.elapsed)}{readProgress.phase === "read" && readProgress.percent < 100 ? readProgress.remaining === null ? t(" · เหลือประมาณ กำลังคำนวณ… · รวมประมาณ กำลังคำนวณ…") : t(" · เหลือประมาณ {remaining} · รวมประมาณ {total} (เฉพาะอ่าน ไม่รวมตรวจสอบ)", { remaining: formatReadDuration(readProgress.remaining), total: formatReadDuration(readProgress.elapsed + readProgress.remaining) }) : !["done", "error"].includes(readProgress.phase) ? t(" · เหลือประมาณ กำลังคำนวณ…") : ""}</p>
    </div>}
    <p role="status">{t(message)}</p>
    {preparedName && <div className="sf-firmware-pending"><p>{preparedName}</p><p className="sf-hint"><T text="ไฟล์อยู่ในเครื่อง · พร้อมอัปโหลดตอน Deploy · ปิดหรือรีโหลดหน้าจะสูญเสียไฟล์ที่เตรียมไว้" /></p></div>}
    {diagnosticsText && <details><summary><T text="รายละเอียดการอ่าน (ไม่มีข้อมูล firmware)" /></summary><p className="sf-hint"><T text="เก็บเฉพาะขั้นตอน ความเร็ว ตำแหน่ง จำนวน bytes เวลา และรหัสข้อผิดพลาดในเครื่อง ไม่อัปโหลดอัตโนมัติ" /></p><button type="button" onClick={() => void copyDiagnostics()}><T text="คัดลอก diagnostics" /></button><span role="status">{t(copyStatus)}</span><pre style={{ maxHeight: "20rem", overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{diagnosticsText}</pre></details>}
  </div>;
}
