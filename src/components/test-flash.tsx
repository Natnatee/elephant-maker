"use client";

import { useEffect, useRef, useState } from "react";
import { SUPERMINI_BOARD } from "@/lib/flash-boards";
import { loadProjectFlashPackage, type ProjectFlashPackage } from "@/lib/project-flash-package";
import { checkFlashCompatibility, inspectFlashDevice, installFlashPackage, type FlashDevice } from "@/lib/test-flash-device";

export type TestFlashProps = {
  embedded?: boolean;
  projectTitle?: string;
  projectId?: string;
  preview?: boolean;
  onBusyChange?: (busy: boolean) => void;
};

type Phase = "loading" | "ready" | "connecting" | "countdown" | "writing" | "success" | "error";
const matchesBoard = (port: SerialPort) => {
  const info = port.getInfo();
  return SUPERMINI_BOARD.usbFilters.some((filter) =>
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

export default function TestFlash({ onBusyChange, projectId, preview }: TestFlashProps = {}) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [message, setMessage] = useState("กำลังโหลดและตรวจเฟิร์มแวร์…");
  const [progress, setProgress] = useState(0);
  const [hasFirmware, setHasFirmware] = useState(false);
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
        if (!prefetch.signal.aborted) ports.current = granted.filter(matchesBoard);
      }).catch(() => {});
      void loadProjectFlashPackage(prefetch.signal, projectId === undefined ? undefined : { projectId, preview }).then((loaded) => {
        if (prefetch.signal.aborted) return;
        firmware.current = loaded;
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
    if (busy.current || !loaded || !supportedBrowser()) return;
    busy.current = true;
    const controller = new AbortController();
    flow.current = controller;
    const { signal } = controller;
    let current: FlashDevice | null = null;
    let startedWriting = false;
    try {
      // Keep the chooser in the original user activation, before any await.
      const choice = ports.current.length === 1
        ? Promise.resolve(ports.current[0])
        : navigator.serial.requestPort({ filters: SUPERMINI_BOARD.usbFilters.map((filter) => ({ ...filter })) });
      onBusyChange?.(true);
      setPhase("connecting");
      setProgress(0);
      setMessage("กำลังเชื่อมต่อและตรวจบอร์ด…");
      const port = await choice;
      signal.throwIfAborted();
      if (!matchesBoard(port)) throw new Error("บอร์ดไม่ตรงกับโปรเจกต์นี้");
      ports.current = [port];
      selectedPort.current = port;
      current = await inspectFlashDevice(port, () => {});
      signal.throwIfAborted();
      device.current = current;
      current.transport.setDeviceLostCallback(() => controller.abort());
      checkFlashCompatibility(current, loaded.bytes, loaded.info);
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
      setPhase("writing");
      setMessage("กำลังติดตั้ง อย่าถอดสายหรือออกจากหน้านี้");
      await installFlashPackage(current, loaded.bytes, (written, total) => {
        if (mounted.current && total > 0) setProgress(Math.min(100, Math.floor(written / total * 100)));
      });
      // A verified install may disconnect USB as part of its final reset.
      if (mounted.current) {
        setProgress(100);
        setPhase("success");
        setMessage("ติดตั้งสำเร็จ กดปุ่ม RESET บนบอร์ดเพื่อเริ่มใช้งาน โดยไม่ต้องกด BOOT");
      }
    } catch (error) {
      if (signal.aborted && selectedPort.current) ports.current = [];
      if (mounted.current) {
        setPhase("error");
        setMessage(startedWriting
          ? "ติดตั้งไม่สำเร็จ อาจเขียนไปแล้วบางส่วน ทำตามขั้นตอน BOOT / RESET แล้วลองใหม่"
          : signal.aborted || (error instanceof DOMException && error.name === "NotFoundError")
            ? "หยุดแล้ว ยังไม่ได้ติดตั้ง กด Flash เพื่อลองใหม่"
            : error instanceof Error && /พบ .*แต่|ไม่ตรง|revision/.test(error.message)
                          ? "บอร์ดไม่ตรงกับโปรเจกต์นี้ กรุณาตรวจบอร์ดแล้วลองใหม่"
                          : "ตรวจบอร์ดไม่ผ่าน ตรวจสายและทำตามขั้นตอน BOOT / RESET แล้วลองใหม่");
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
      }
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1 text-sm">
        {SUPERMINI_BOARD.prepareSteps.map((step) => <p key={step}>{step}</p>)}
      </div>
      <div role="log" aria-live="polite" aria-atomic="true" className="min-h-32 whitespace-pre-wrap rounded border border-[var(--border)] p-4 text-sm">
        {message}
        {phase === "writing" && <p>{progress}%</p>}
      </div>
      <button type="button" onClick={() => void flash()}
        disabled={phase === "loading" || phase === "connecting" || phase === "writing" || !hasFirmware}
        className="button primary w-full disabled:opacity-50">
        {phase === "countdown" ? "ยกเลิก" : phase === "writing" ? `กำลังติดตั้ง…${progress}%` : phase === "success" ? "Flash อีกครั้ง" : "Flash"}
      </button>
    </div>
  );
}
