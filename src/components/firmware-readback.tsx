"use client";

/* eslint-disable @next/next/no-img-element -- Static board references, usable in isolated browser tests. */
import { useEffect, useRef, useState } from "react";
import { FLASH_BOARDS, getFlashBoard, type FlashBoardId } from "@/lib/flash-boards";
import { prepareFirmwareDeposit, exportFirmwareForDeposit } from "@/lib/firmware-deposit";
import { createReadbackDiagnostics, readFlashWithDigest, readFirmwareBackupWithFallback, safeReadbackError } from "@/lib/firmware-readback";
import { estimateReadRemaining, formatReadDuration } from "@/lib/firmware-read-progress";
import { uploadSubmissionAsset } from "@/lib/submission-client";
import type { SubmissionAsset } from "@/lib/submission-types";

export default function FirmwareReadback({ disabled, projectId, initialBoardId, onBusyChange, onAttached }: {
  disabled: boolean; projectId: string; initialBoardId: string;
  onBusyChange: (busy: boolean) => void;
  onAttached: (asset: SubmissionAsset, boardId: FlashBoardId) => void;
}) {
  const [boardId, setBoardId] = useState<FlashBoardId | "">(getFlashBoard(initialBoardId)?.id ?? "");
  const [route, setRoute] = useState<"usb" | "file">("usb");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [diagnosticsText, setDiagnosticsText] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [pending, setPending] = useState<File | null>(null);
  const [readProgress, setReadProgress] = useState<{ phase: "connecting" | "read" | "verify" | "local" | "upload" | "done" | "error"; percent: number; elapsed: number; remaining: number | null } | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const firstSample = useRef<{ time: number; percent: number } | null>(null);
  const readStarted = useRef(0);
  function stopTimer() { if (timer.current !== null) clearInterval(timer.current); timer.current = null; }
  useEffect(() => () => stopTimer(), []);
  const locked = useRef(false);
  const board = getFlashBoard(boardId);
  const [uploadedName, setUploadedName] = useState("");
  function reset() { stopTimer(); setReadProgress(null); setPending(null); setUploadedName(""); setMessage(""); setDiagnosticsText(""); setCopyStatus(""); }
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
  async function upload(file: File, selected: FlashBoardId) {
    setMessage("กำลังเตรียมไฟล์…");
    setReadProgress(previous => previous && ({ ...previous, phase: "local", remaining: null }));
    if (!/\.bin$/i.test(file.name)) throw new Error("เลือกไฟล์ .bin เท่านั้น");
    const bytes = new Uint8Array(await file.arrayBuffer());
    // The visible notice + explicit upload action authorizes upload, not a claim of sanitization.
    const options = { boardId: selected, sensitiveDataConsent: true };
    let prepared = file;
    if (bytes.length === 4194304) {
      const result = await exportFirmwareForDeposit(bytes, options);
      prepared = new File([new Uint8Array(result.bytes)], file.name.replace(/\.bin$/i, "-publish.bin"), { type: "application/octet-stream" });
    } else await prepareFirmwareDeposit(bytes, options);
    setMessage("กำลังอัปโหลด…");
    setReadProgress(previous => previous && ({ ...previous, phase: "upload", remaining: null }));
    const asset = await uploadSubmissionAsset(projectId, prepared, "firmware", options);
    onAttached(asset, selected);
    setPending(null);
    setUploadedName(prepared.name);
    setMessage("อัปโหลดเฟิร์มแวร์แล้ว");
    setReadProgress(previous => previous && ({ ...previous, phase: "done", percent: 100, remaining: null }));
  }
  async function uploadFile() {
    if (!pending || !board || locked.current || disabled) return;
    start(); stopTimer(); setMessage(""); beginProgress("local");
    try { await upload(pending, board.id); }
    catch (error) {
      setMessage(error instanceof Error ? error.message : "อัปโหลดไม่สำเร็จ ลองอีกครั้ง");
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
      const loader = new ESPLoader({ transport, baudrate: baud, romBaudrate: 115200, debugLogging: false, terminal: { clean() {}, write() {}, writeLine() {} } });
      return { close: async () => { try { await activeTransport.disconnect(); } finally { transport = undefined; } }, loader: {
        main: async () => {
          try { await loader.main(); }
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
      if (result.boardId !== board.id) throw new Error("ชิปไม่ตรงกับบอร์ดที่เลือก");
      await upload(new File([new Uint8Array(result.bytes)], `${result.boardId}-backup.bin`, { type: "application/octet-stream" }), result.boardId);
    } catch (error) {
      diagnostics.failure(error);
      const phase = diagnostics.snapshot().phase;
      const phaseLabel = { connect: "เชื่อมต่อ", detect: "ตรวจขนาด flash", "read-command": "เริ่มอ่าน", "read-data": "รับข้อมูล", "read-digest": "ตรวจ MD5 ของช่วงข้อมูล", "verify-md5": "ตรวจ MD5 ทั้ง flash", close: "ปิดพอร์ต" }[phase];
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
    <h3>Firmware <small>ไม่บังคับ</small></h3>
    {!uploadedName && <>
    <div className="sf-board-grid" role="group" aria-label="เลือกบอร์ดจริงของคุณ">{FLASH_BOARDS.map(item => <button key={item.id} type="button" disabled={disabled || busy} aria-pressed={boardId === item.id} onClick={() => { reset(); setBoardId(item.id);  }}><img src={item.image} alt={item.name} width={180} height={120} /><span>{item.name}</span><small>{item.chip} · {item.flashSize}</small></button>)}</div>
    <p className="sf-hint">เลือกบอร์ดจริงของคุณ · USB ตรวจได้เฉพาะชิป ไม่ยืนยันรุ่นแผงวงจร</p>
    <div className="sf-firmware-routes" role="group" aria-label="วิธีเพิ่ม firmware">{(["usb", "file"] as const).map(value => <button type="button" key={value} disabled={disabled || busy} aria-pressed={route === value} onClick={() => { reset(); setRoute(value); }}>{value === "usb" ? "อ่านจาก USB" : "อัปโหลด .bin"}</button>)}</div>
    {route === "usb" ? <p className="sf-hint">เชื่อมต่อ USB เพื่ออ่านและอัปโหลด ไม่เขียนหรือลบบอร์ด หลังอ่านอาจต้องกด RESET</p> : <label className="sf-upload">เลือกไฟล์ .bin<input aria-label="เลือกไฟล์ firmware .bin" type="file" accept=".bin" disabled={disabled || busy || !board} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file && !locked.current) { reset(); setPending(file); } }} /></label>}
    {pending && <p className="sf-hint">{pending.name} · ยังไม่อัปโหลด</p>}
    <p className="sf-hint">ไฟล์อาจมีรหัสผ่านหรือข้อมูลส่วนตัว ตรวจสอบก่อนเผยแพร่</p>
    <button className="sf-primary" type="button" disabled={disabled || busy || !board || (route === "file" && !pending)} onClick={() => void (route === "usb" ? read() : uploadFile())}>อัปโหลดเฟิร์มแวร์</button>
    </>}
    {readProgress && <div className="sf-read-progress" aria-label="ความคืบหน้าการอ่าน firmware">
      <p>{({ connecting: "กำลังเชื่อมต่อ / รอเลือกพอร์ต", read: readProgress.percent === 100 ? "รับข้อมูลครบ กำลังตรวจ MD5 ก่อนยืนยันสำเร็จ" : "กำลังอ่าน flash", verify: "กำลังตรวจสอบ MD5", local: "กำลังเตรียมไฟล์", upload: "กำลังอัปโหลด", done: "อัปโหลดเฟิร์มแวร์แล้ว", error: "ดำเนินการไม่สำเร็จ" })[readProgress.phase]}</p>
      <div className="sf-read-progress-bar"><progress aria-label="ความคืบหน้า firmware" max={100} value={["read", "verify", "done"].includes(readProgress.phase) ? readProgress.percent : undefined} />{["read", "verify", "done"].includes(readProgress.phase) && <span>{readProgress.percent}%</span>}</div>
      <p>ใช้เวลา {formatReadDuration(readProgress.elapsed)}{readProgress.phase === "read" && readProgress.percent < 100 ? readProgress.remaining === null ? " · เหลือประมาณ กำลังคำนวณ… · รวมประมาณ กำลังคำนวณ…" : ` · เหลือประมาณ ${formatReadDuration(readProgress.remaining)} · รวมประมาณ ${formatReadDuration(readProgress.elapsed + readProgress.remaining)} (เฉพาะอ่าน ไม่รวมตรวจสอบ)` : !["done", "error"].includes(readProgress.phase) ? " · เหลือประมาณ กำลังคำนวณ…" : ""}</p>
    </div>}
    <p role="status">{message}</p>
    {uploadedName && <div className="sf-firmware-pending"><p>{uploadedName}</p><p className="sf-hint">อัปโหลดไปยัง Storage แล้ว · เพิ่มไฟล์ 3D ต่อได้ กด Save เพื่อบันทึกโปรเจกต์ หรือ Deploy เพื่อเผยแพร่</p></div>}
    {diagnosticsText && <details><summary>รายละเอียดการอ่าน (ไม่มีข้อมูล firmware)</summary><p className="sf-hint">เก็บเฉพาะขั้นตอน ความเร็ว ตำแหน่ง จำนวน bytes เวลา และรหัสข้อผิดพลาดในเครื่อง ไม่อัปโหลดอัตโนมัติ</p><button type="button" onClick={() => void copyDiagnostics()}>คัดลอก diagnostics</button><span role="status">{copyStatus}</span><pre style={{ maxHeight: "20rem", overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{diagnosticsText}</pre></details>}
  </div>;
}
