"use client";

import { useLanguage, T } from "@/components/language-provider";

import { useEffect, useRef, useState } from "react";

import { getFlashBoard, getFlashBoardForChip } from "@/lib/flash-boards";
import { loadProjectFlashPackage, type ProjectFlashPackage } from "@/lib/project-flash-package";
import { checkFlashCompatibility, inspectFlashDevice, installFlashPackage, type FlashDevice } from "@/lib/test-flash-device";

import { explainInstallFailure, safeFlashError, type FlashDiagnostic } from "@/lib/flash-diagnostics";

export type TestFlashProps = {
  embedded?: boolean;
  projectTitle?: string;
  projectId?: string;
  preview?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onClose?: () => void;
};

type Phase = "loading" | "ready" | "connecting" | "countdown" | "writing" | "success" | "error";
const matchesBoard = (port: SerialPort, board: ReturnType<typeof getFlashBoardForChip>) => {
  if (!board || board.usbFilters.length === 0) return true;
  const info = port.getInfo();
  return board.usbFilters.some((filter) =>
    info.usbVendorId === filter.usbVendorId && info.usbProductId === filter.usbProductId);
};
const supportedBrowser = () => window.isSecureContext && "serial" in navigator &&
  /(?:Chrome|Edg)\//.test(navigator.userAgent) && !/Android|Mobile|EdgA|EdgiOS/.test(navigator.userAgent);

function delay(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, 1000);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export default function TestFlash({ onBusyChange, onClose, projectId, preview }: TestFlashProps = {}) {
  const { t } = useLanguage();
  const [phase, setPhase] = useState<Phase>("loading");
  const [message, setMessage] = useState("กำลังโหลดและตรวจเฟิร์มแวร์…");
  const [progress, setProgress] = useState(0);
  const [hasFirmware, setHasFirmware] = useState(false);
  const [boardConfirmed, setBoardConfirmed] = useState(false);
  const [board, setBoard] = useState<ReturnType<typeof getFlashBoardForChip>>();
  const [diagnostics, setDiagnostics] = useState<string>("");
  const firmware = useRef<ProjectFlashPackage | null>(null);
  const ports = useRef<SerialPort[]>([]);
  const busy = useRef(false);
  const writing = useRef(false);
  const flow = useRef<AbortController | null>(null);
  const device = useRef<FlashDevice | null>(null);
  const selectedPort = useRef<SerialPort | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    const prefetch = new AbortController();
    firmware.current = null;
    queueMicrotask(() => {
      if (prefetch.signal.aborted) return;
      setHasFirmware(false);
            setBoard(undefined);
            setDiagnostics("");
      setProgress(0);
      setPhase("loading");
      setMessage("กำลังโหลดและตรวจเฟิร์มแวร์…");
    });
    const supported = supportedBrowser();
    if (!supported) {
      queueMicrotask(() => {
        if (prefetch.signal.aborted) return;
        setPhase("error");
        setMessage("กรุณาใช้ Chrome หรือ Edge บนคอม ผ่าน HTTPS หรือ localhost");
      });
    } else {
      void navigator.serial.getPorts().then((granted) => {
        if (!prefetch.signal.aborted) ports.current = granted;
      }).catch(() => {});
      void loadProjectFlashPackage(prefetch.signal, projectId === undefined ? undefined : { projectId, preview }).then((loaded) => {
        if (prefetch.signal.aborted) return;
        const profile = loaded.boardId ? getFlashBoard(loaded.boardId) : getFlashBoardForChip(loaded.info.chip);
        if (!profile) throw new Error("ไม่รองรับบอร์ดนี้");
        firmware.current = loaded;
        setBoardConfirmed(false);
        setBoard(profile);
        setHasFirmware(true);
        setPhase("ready");
        setMessage("เฟิร์มแวร์พร้อม กด Flash เพื่อติดตั้ง");
      }).catch((error: unknown) => {
        if (prefetch.signal.aborted) return;
        setPhase("error");
        setMessage(error instanceof Error ? error.message : "เตรียมไฟล์ไม่สำเร็จ กรุณาลองใหม่ภายหลัง");
      });
    }
    const disconnect = (event: Event) => {
      ports.current = ports.current.filter((port) => port !== event.target);
      if (event.target === selectedPort.current) flow.current?.abort();
    };
    const protect = (event: BeforeUnloadEvent) => {
      if (writing.current) { event.preventDefault(); event.returnValue = ""; }
    };
    const protectNavigation = (event: MouseEvent) => {
      if (writing.current && event.target instanceof Element && event.target.closest("a[href]")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    if (supported) navigator.serial.addEventListener("disconnect", disconnect);
    window.addEventListener("beforeunload", protect);
    document.addEventListener("click", protectNavigation, true);
    return () => {
      mounted.current = false;
      prefetch.abort();
      flow.current?.abort();
      const current = device.current;
      device.current = null;
      if (current) {
        current.transport.setDeviceLostCallback(null);
        void current.transport.disconnect().catch(() => {});
      }
      if (supported) navigator.serial.removeEventListener("disconnect", disconnect);
      window.removeEventListener("beforeunload", protect);
      document.removeEventListener("click", protectNavigation, true);
    };
  }, [projectId, preview]);

  async function flash() {
    if (phase === "countdown") { flow.current?.abort(); return; }
    const loaded = firmware.current;
    if (busy.current || !loaded || !board || !boardConfirmed || !supportedBrowser()) return;
    busy.current = true;
    const controller = new AbortController();
    flow.current = controller;
    const { signal } = controller;
    let current: FlashDevice | null = null;
    let startedWriting = false;
    let installed = false;
    const diagnostic: FlashDiagnostic = { step: "port", expectedChip: loaded.info.chip };
    setDiagnostics("");
    try {
      // Keep the chooser in the original user activation, before any await.
      const matchingPorts = ports.current.filter(port => matchesBoard(port, board));
      const choice = matchingPorts.length === 1
        ? Promise.resolve(matchingPorts[0])
        : navigator.serial.requestPort({ filters: board.usbFilters.map((filter) => ({ ...filter })) });
      onBusyChange?.(true);
      setPhase("connecting");
      setProgress(0);
      setMessage("กำลังเชื่อมต่อและตรวจบอร์ด…");
      const port = await choice;
      signal.throwIfAborted();
      if (!matchesBoard(port, board)) throw new Error("บอร์ดไม่ตรงกับโปรเจกต์นี้");
      ports.current = [port];
      selectedPort.current = port;
      current = await inspectFlashDevice(port, () => {}, update => Object.assign(diagnostic, update));
      signal.throwIfAborted();
      device.current = current;
      current.transport.setDeviceLostCallback(() => controller.abort());
      diagnostic.step = "compatibility";
            checkFlashCompatibility(current, loaded.bytes, loaded.info);
            diagnostic.step = "countdown";
      setPhase("countdown");
      for (let seconds = 3; seconds > 0; seconds--) {
        signal.throwIfAborted();
        setMessage(`โปรแกรมเดิมจะถูกแทนที่ เริ่มติดตั้งใน ${seconds} วินาที — กดยกเลิกเพื่อหยุด`);
        await delay(signal);
      }
      signal.throwIfAborted();
      if (!mounted.current) return;
      writing.current = true;
      startedWriting = true;
            diagnostic.step = "write";
      setPhase("writing");
      setMessage("กำลังติดตั้ง อย่าถอดสายหรือออกจากหน้านี้");
      const result = await installFlashPackage(current, loaded.bytes, (written, total) => {
        if (mounted.current && total > 0) setProgress(Math.min(100, Math.floor(written / total * 100)));
      });
      // A verified install may disconnect USB as part of its final reset.
      installed = true;
      if (mounted.current) {
        setProgress(100);
        setMessage(result.reset === "attempted"
          ? "ติดตั้งสำเร็จ ตรวจ MD5 แล้ว · ส่งสัญญาณรีเซ็ตแล้ว แต่ยังไม่ได้ยืนยันการบูตหรือภาพบนจอ"
          : `ติดตั้งสำเร็จ ตรวจ MD5 แล้ว · รีเซ็ตอัตโนมัติไม่สำเร็จ ${board.afterFlash} ไม่ต้องแฟลชซ้ำ · ยังไม่ได้ยืนยันการบูตหรือภาพบนจอ`);
      }
    } catch (error) {
      if (signal.aborted && selectedPort.current) ports.current = [];
      if (mounted.current) {
        setPhase("error");
        const cancelled = !startedWriting && ((diagnostic.step === "countdown" && signal.aborted) || (error instanceof DOMException && error.name === "NotFoundError"));
        setMessage(cancelled ? "หยุดแล้ว ยังไม่ได้ติดตั้ง กด Flash เพื่อลองใหม่" : explainInstallFailure(error, diagnostic, startedWriting));
        if (!cancelled) setDiagnostics(JSON.stringify({ ...diagnostic, error: safeFlashError(error) }, null, 2));
      }
    } finally {
      if (current) {
        current.transport.setDeviceLostCallback(null);
        await current.transport.disconnect().catch(() => {});
      }
      if (flow.current === controller) {
        device.current = null;
        selectedPort.current = null;
        writing.current = false;
        busy.current = false;
        flow.current = null;
        onBusyChange?.(false);
        // Finish must be actionable immediately, after serial cleanup unlocks close().
        if (installed && mounted.current) setPhase("success");
      }
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1 text-sm">
        {board ? <>
          {/* eslint-disable-next-line @next/next/no-img-element -- Static board reference shared with the standalone harness. */}
          {board.image ? <img src={board.image} alt={board.name} width={180} height={120} className="h-28 w-44 object-contain" /> : <span aria-hidden="true">▣</span>}
          <p>{board.name} · {board.chip} · {board.flashSize}</p>
          <p><T text="ตรวจว่าบอร์ดจริงตรงกับภาพ · USB ยืนยันได้เฉพาะชิป" /></p>
          <label className="flex gap-2"><input type="checkbox" checked={boardConfirmed} disabled={phase === "connecting" || phase === "countdown" || phase === "writing"} onChange={event => setBoardConfirmed(event.target.checked)} />{t("ยืนยันว่าบอร์ดจริงตรงกับโปรไฟล์นี้ (USB ไม่ยืนยัน PCB / PSRAM / pinout)")}</label>
          {board.prepareSteps.map((step) => <p key={step}>{t(step)}</p>)}
        </> : <p><T text="กำลังตรวจรุ่นบอร์ดจากเฟิร์มแวร์…" /></p>}
        <p><T text="ติดตั้งเฉพาะโปรแกรม ไม่ล้าง flash ทั้งหมด และไม่คัดลอก NVS/ไฟล์ข้อมูลจาก backup" /></p>
      </div>
      <div role="log" aria-live="polite" aria-atomic="true" className="min-h-32 whitespace-pre-wrap rounded border border-[var(--border)] p-4 text-sm">
        {message.split("\n").map(line => {
                  const failure = /^ขั้นตอน (\w+) ไม่สำเร็จ · ([A-Za-z]+): (.+)$/.exec(line);
                  return failure ? t("ขั้นตอน {step} ไม่สำเร็จ · {detail}", { step: failure[1], detail: `${failure[2]}: ${t(failure[3])}` }) : t(line);
                }).join("\n")}
        {phase === "writing" && <p>{progress}%</p>}
        {diagnostics && <details><summary><T text="รายละเอียดวินิจฉัย (ไม่มีข้อมูลเฟิร์มแวร์หรือรหัสผ่าน)" /></summary><pre className="overflow-x-auto whitespace-pre-wrap break-words">{diagnostics}</pre></details>}
      </div>
      <button type="button" onClick={() => {
        if (phase !== "success") { void flash(); return; }
        if (busy.current) return;
        if (onClose) { onClose(); return; }
        setProgress(0);
        setDiagnostics("");
        setPhase("ready");
        setMessage("เฟิร์มแวร์พร้อม กด Flash เพื่อติดตั้ง");
      }}
        disabled={phase === "loading" || phase === "connecting" || phase === "writing" || !hasFirmware || (!boardConfirmed && phase !== "success")}
        className="button primary w-full disabled:opacity-50">
        {phase === "countdown" ? t("ยกเลิก") : phase === "writing" ? t("กำลังติดตั้ง…{progress}%", { progress }) : phase === "success" ? t("เสร็จสิ้น") : "Flash"}
      </button>
    </div>
  );
}
