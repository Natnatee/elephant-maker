"use client";

/* eslint-disable @next/next/no-img-element -- Static board references, usable in isolated browser tests. */
import { useEffect, useRef, useState } from "react";
import { FLASH_BOARDS, getFlashBoard, type FlashBoardId } from "@/lib/flash-boards";
import { FIRMWARE_BACKUP_PRIVACY_WARNING, prepareFirmwareDeposit } from "@/lib/firmware-deposit";
import { readFirmwareBackup } from "@/lib/firmware-readback";
import { uploadSubmissionAsset } from "@/lib/submission-client";
import type { SubmissionAsset } from "@/lib/submission-types";

export default function FirmwareReadback({ disabled, projectId, initialBoardId, onBusyChange, onAttached }: {
  disabled: boolean; projectId: string; initialBoardId: string;
  onBusyChange: (busy: boolean) => void;
  onAttached: (asset: SubmissionAsset, boardId: FlashBoardId) => void;
}) {
  const [boardId, setBoardId] = useState<FlashBoardId | "">(getFlashBoard(initialBoardId)?.id ?? "");
  const [route, setRoute] = useState<"usb" | "file">("usb");
  const [readConsent, setReadConsent] = useState(false);
  const [shareConsent, setShareConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<{ file: File; url: string; full: boolean; boardId: FlashBoardId; valid: boolean } | null>(null);
  const locked = useRef(false);
  const board = getFlashBoard(boardId);
  const downloadUrl = pending?.url;
    useEffect(() => () => { if (downloadUrl) URL.revokeObjectURL(downloadUrl); }, [downloadUrl]);

  function reset() { setPending(null); setShareConsent(false); setMessage(""); }
  function start() { locked.current = true; setBusy(true); onBusyChange(true); }
  function finish() { locked.current = false; setBusy(false); onBusyChange(false); }
  async function stage(file: File, selected: FlashBoardId) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Local inspection only: upload consent is collected separately before network access.
    const local = { file, url: URL.createObjectURL(file), full: bytes.length === 4194304, boardId: selected, valid: false };
    setPending(local);
    const checked = await prepareFirmwareDeposit(bytes, { boardId: selected, sensitiveDataConsent: true });
    setPending({ ...local, full: checked.fullFlashBackup, valid: true });
    setShareConsent(false);
    setMessage("ตรวจไฟล์แล้ว · ยังไม่อัปโหลด กดแนบเพื่อเพิ่มในฉบับร่าง");
  }
  async function choose(file?: File) {
    if (!file || !board || locked.current || disabled) return;
    start(); reset();
    try {
      if (!/\.bin$/i.test(file.name)) throw new Error("เลือกไฟล์ .bin เท่านั้น");
      await stage(file, board.id);
    } catch (error) { setMessage(error instanceof Error ? error.message : "ตรวจไฟล์ไม่สำเร็จ"); }
    finally { finish(); }
  }
  async function read() {
    if (locked.current || disabled || !readConsent || !board) return;
    if (!window.isSecureContext || !("serial" in navigator)) { setMessage("ใช้ Chrome หรือ Edge บนคอม ผ่าน HTTPS หรือ localhost"); return; }
    start(); reset();
    let transport: import("esptool-js").Transport | undefined;
    try {
      const choice = navigator.serial.requestPort({ filters: board.usbFilters.map(filter => ({ ...filter })) });
      setMessage("กำลังเชื่อมต่อ… หากไม่ได้ให้กด BOOT ค้าง กด RESET แล้วปล่อย BOOT");
      const port = await choice;
      const [{ ESPLoader, Transport }, { default: SparkMD5 }] = await Promise.all([import("esptool-js"), import("spark-md5")]);
      transport = new Transport(port);
      const loader = new ESPLoader({ transport, baudrate: 115200, romBaudrate: 115200, debugLogging: false, terminal: { clean() {}, write() {}, writeLine() {} } });
      const result = await readFirmwareBackup({
        main: async () => { await loader.main(); if (loader.chip?.CHIP_NAME !== board.chip) throw new Error(`ชิปไม่ตรงกับ ${board.name} ที่เลือก · ยังไม่ได้อ่าน flash`); },
        get chip() { return loader.chip; },
        detectFlashSize: () => loader.detectFlashSize(),
        readFlash: (address, size, progress) => loader.readFlash(address, size, progress),
        flashMd5sum: (address, size) => loader.flashMd5sum(address, size),
      }, bytes => SparkMD5.ArrayBuffer.hash(new Uint8Array(bytes).buffer), percent => setMessage(`กำลังอ่าน flash ${percent}% — อย่าถอดสาย`));
      if (result.boardId !== board.id) throw new Error("ชิปไม่ตรงกับบอร์ดที่เลือก");
      await stage(new File([new Uint8Array(result.bytes)], `${result.boardId}-backup.bin`, { type: "application/octet-stream" }), result.boardId);
    } catch (error) { setMessage(error instanceof Error ? error.message : "อ่าน firmware ไม่สำเร็จ"); }
    finally {
      if (transport) { try { await transport.disconnect(); } catch { /* Port may already be disconnected. */ } }
      finish();
    }
  }
  async function attach() {
    if (!pending?.valid || locked.current || disabled || (pending.full && !shareConsent)) return;
    start();
    try {
      const asset = await uploadSubmissionAsset(projectId, pending.file, "firmware", { boardId: pending.boardId, sensitiveDataConsent: shareConsent });
      onAttached(asset, pending.boardId);
      reset(); setMessage("แนบ firmware แล้ว · กด Save เพื่อบันทึกฉบับร่าง");
    } catch (error) { setMessage(error instanceof Error ? error.message : "แนบไม่สำเร็จ ลองอีกครั้ง"); }
    finally { finish(); }
  }
  return <div className="sf-asset-group">
    <h3>Firmware <small>ไม่บังคับ</small></h3>
    <div className="sf-board-grid" role="group" aria-label="เลือกบอร์ดจริงของคุณ">{FLASH_BOARDS.map(item => <button key={item.id} type="button" disabled={disabled || busy} aria-pressed={boardId === item.id} onClick={() => { reset(); setBoardId(item.id); setReadConsent(false); }}><img src={item.image} alt={item.name} width={180} height={120} /><span>{item.name}</span><small>{item.chip} · {item.flashSize}</small></button>)}</div>
    <p className="sf-hint">เลือกบอร์ดจริงของคุณ · USB ตรวจได้เฉพาะชิป ไม่ยืนยันรุ่นแผงวงจร</p>
    <div className="sf-firmware-routes" role="group" aria-label="วิธีเพิ่ม firmware">{(["usb", "file"] as const).map(value => <button type="button" key={value} disabled={disabled || busy} aria-pressed={route === value} onClick={() => { reset(); setRoute(value); }}>{value === "usb" ? "อ่านจาก USB" : "อัปโหลด .bin"}</button>)}</div>
    {route === "usb" ? <>
      <p className="sf-hint">อ่าน flash 4 MB ลงเครื่อง ไม่เขียนหรือลบบอร์ด หลังอ่านอาจต้องกด RESET</p>
      <label className="sf-consent"><input type="checkbox" checked={readConsent} disabled={disabled || busy} onChange={event => setReadConsent(event.target.checked)} />ยินยอมอ่าน backup ทั้งหมด ซึ่งอาจมีรหัสผ่านและข้อมูลส่วนตัว</label>
      <button type="button" disabled={disabled || busy || !board || !readConsent} onClick={() => void read()}>{busy ? "กำลังดำเนินการ…" : "เชื่อมต่อและอ่าน firmware"}</button>
    </> : <label className="sf-upload">เลือกไฟล์ merged .bin<input aria-label="เลือกไฟล์ firmware .bin" type="file" accept=".bin" disabled={disabled || busy || !board} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; void choose(file); }} /></label>}
    {pending && <div className="sf-firmware-pending"><p>{pending.file.name} · {(pending.file.size / 1048576).toFixed(2)} MB</p><a href={pending.url} download={pending.file.name}>ดาวน์โหลดเพื่อตรวจสอบ</a>
      {pending.full && <><p className="sf-hint">{FIRMWARE_BACKUP_PRIVACY_WARNING}</p><label className="sf-consent"><input type="checkbox" checked={shareConsent} disabled={disabled || busy} onChange={event => setShareConsent(event.target.checked)} />ฉันตรวจข้อมูลลับแล้ว และยินยอมอัปโหลดไฟล์ทั้งหมดซึ่งผู้อื่นอาจดาวน์โหลดได้เมื่อเผยแพร่</label></>}
      {pending.valid && <button type="button" disabled={disabled || busy || (pending.full && !shareConsent)} onClick={() => void attach()}>แนบ firmware กับฉบับร่าง</button>}
    </div>}
    <p role="status">{message}</p>
  </div>;
}
