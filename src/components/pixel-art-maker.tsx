"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PixelIcon, type PixelIconName } from "./pixel-icons";
import { DEFAULT_PIXEL_ARTS } from "@/lib/default-pixel-arts";
import "./pixel-art-maker.css";

const W = 128;
const H = 64;
const N = W * H;
const ON_COLOR = "#5ef2ff";

// 5x7 column font (bit0 = top row) for ASCII 32..90. Lowercase maps to uppercase.
const FONT: Record<string, number[]> = {
  " ": [0, 0, 0, 0, 0], "!": [0, 0, 0x5f, 0, 0], "\"": [0, 7, 0, 7, 0], "#": [0x14, 0x7f, 0x14, 0x7f, 0x14],
  "$": [0x24, 0x2a, 0x7f, 0x2a, 0x12], "%": [0x23, 0x13, 0x08, 0x64, 0x62], "&": [0x36, 0x49, 0x55, 0x22, 0x50],
  "'": [0, 5, 3, 0, 0], "(": [0, 0x1c, 0x22, 0x41, 0], ")": [0, 0x41, 0x22, 0x1c, 0], "*": [0x14, 8, 0x3e, 8, 0x14],
  "+": [8, 8, 0x3e, 8, 8], ",": [0, 0x50, 0x30, 0, 0], "-": [8, 8, 8, 8, 8], ".": [0, 0x60, 0x60, 0, 0],
  "/": [0x20, 0x10, 8, 4, 2], "0": [0x3e, 0x51, 0x49, 0x45, 0x3e], "1": [0, 0x42, 0x7f, 0x40, 0],
  "2": [0x42, 0x61, 0x51, 0x49, 0x46], "3": [0x21, 0x41, 0x45, 0x4b, 0x31], "4": [0x18, 0x14, 0x12, 0x7f, 0x10],
  "5": [0x27, 0x45, 0x45, 0x45, 0x39], "6": [0x3c, 0x4a, 0x49, 0x49, 0x30], "7": [1, 0x71, 9, 5, 3],
  "8": [0x36, 0x49, 0x49, 0x49, 0x36], "9": [6, 0x49, 0x49, 0x29, 0x1e], ":": [0, 0x36, 0x36, 0, 0],
  ";": [0, 0x56, 0x36, 0, 0], "<": [8, 0x14, 0x22, 0x41, 0], "=": [0x14, 0x14, 0x14, 0x14, 0x14],
  ">": [0, 0x41, 0x22, 0x14, 8], "?": [2, 1, 0x51, 9, 6], "@": [0x32, 0x49, 0x79, 0x41, 0x3e],
  A: [0x7e, 0x11, 0x11, 0x11, 0x7e], B: [0x7f, 0x49, 0x49, 0x49, 0x36], C: [0x3e, 0x41, 0x41, 0x41, 0x22],
  D: [0x7f, 0x41, 0x41, 0x22, 0x1c], E: [0x7f, 0x49, 0x49, 0x49, 0x41], F: [0x7f, 9, 9, 9, 1],
  G: [0x3e, 0x41, 0x49, 0x49, 0x7a], H: [0x7f, 8, 8, 8, 0x7f], I: [0, 0x41, 0x7f, 0x41, 0],
  J: [0x20, 0x40, 0x41, 0x3f, 1], K: [0x7f, 8, 0x14, 0x22, 0x41], L: [0x7f, 0x40, 0x40, 0x40, 0x40],
  M: [0x7f, 2, 0x0c, 2, 0x7f], N: [0x7f, 4, 8, 0x10, 0x7f], O: [0x3e, 0x41, 0x41, 0x41, 0x3e],
  P: [0x7f, 9, 9, 9, 6], Q: [0x3e, 0x41, 0x51, 0x21, 0x5e], R: [0x7f, 9, 0x19, 0x29, 0x46],
  S: [0x46, 0x49, 0x49, 0x49, 0x31], T: [1, 1, 0x7f, 1, 1], U: [0x3f, 0x40, 0x40, 0x40, 0x3f],
  V: [0x1f, 0x20, 0x40, 0x20, 0x1f], W: [0x7f, 0x20, 0x18, 0x20, 0x7f], X: [0x63, 0x14, 8, 0x14, 0x63],
  Y: [7, 8, 0x70, 8, 7], Z: [0x61, 0x51, 0x49, 0x45, 0x43],
};

type Tool = "pencil" | "eraser" | "fill" | "line" | "rect" | "rectFill" | "circle" | "circleFill" | "text" | "select";
type Pt = { x: number; y: number };
type Box = { x: number; y: number; w: number; h: number };
type Drag =
  | { kind: "draw"; last: Pt; color: number; buf: Uint8Array; brush: number }
  | { kind: "shape"; start: Pt; color: number; buf: Uint8Array }
  | { kind: "select"; start: Pt }
  | { kind: "move"; start: Pt; origin: Box; base: Uint8Array; lifted: Uint8Array; buf: Uint8Array };
type Artwork = { id: number; code: string; title: string; bitmap_hex: string; created_at: string };

const TOOL_GROUPS: { label: string; tools: { id: Tool; icon: PixelIconName; name: string; key?: string }[] }[] = [
  {
    label: "DRAW",
    tools: [
      { id: "pencil", icon: "pencil", name: "ดินสอ", key: "B" },
      { id: "eraser", icon: "eraser", name: "ยางลบ", key: "E" },
      { id: "fill", icon: "fill", name: "เทสี", key: "G" },
      { id: "text", icon: "text", name: "ข้อความ", key: "T" },
    ],
  },
  {
    label: "SHAPE",
    tools: [
      { id: "line", icon: "line", name: "เส้นตรง", key: "L" },
      { id: "select", icon: "select", name: "ครอบ/ย้าย", key: "M" },
      { id: "rect", icon: "rect", name: "สี่เหลี่ยม", key: "R" },
      { id: "rectFill", icon: "rectFill", name: "สี่เหลี่ยมทึบ" },
      { id: "circle", icon: "circle", name: "วงกลม", key: "O" },
      { id: "circleFill", icon: "circleFill", name: "วงกลมทึบ" },
    ],
  },
];

const KEYMAP: Record<string, Tool> = { b: "pencil", e: "eraser", g: "fill", t: "text", l: "line", m: "select", r: "rect", o: "circle" };

// ---------- pixel helpers ----------
const plot = (b: Uint8Array, x: number, y: number, c: number) => {
  if (x >= 0 && x < W && y >= 0 && y < H) b[y * W + x] = c;
};

// Multi-pixel brush stamp
function plotBrush(b: Uint8Array, cx: number, cy: number, size: number, c: number) {
  if (size <= 1) {
    plot(b, cx, cy, c);
    return;
  }
  const half = Math.floor(size / 2);
  const x0 = cx - half;
  const y0 = cy - half;
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      plot(b, x0 + dx, y0 + dy, c);
    }
  }
}

// Bresenham line with brush stamping
function lineBrush(b: Uint8Array, x0: number, y0: number, x1: number, y1: number, size: number, c: number) {
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    plotBrush(b, x0, y0, size, c);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

function line(b: Uint8Array, x0: number, y0: number, x1: number, y1: number, c: number) {
  lineBrush(b, x0, y0, x1, y1, 1, c);
}

function rect(b: Uint8Array, a: Pt, z: Pt, fill: boolean, c: number) {
  const x0 = Math.min(a.x, z.x), x1 = Math.max(a.x, z.x), y0 = Math.min(a.y, z.y), y1 = Math.max(a.y, z.y);
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      if (fill || x === x0 || x === x1 || y === y0 || y === y1) plot(b, x, y, c);
}

function ellipse(b: Uint8Array, a: Pt, z: Pt, fill: boolean, c: number) {
  const x0 = Math.min(a.x, z.x), x1 = Math.max(a.x, z.x), y0 = Math.min(a.y, z.y), y1 = Math.max(a.y, z.y);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2 + 0.5, ry = (y1 - y0) / 2 + 0.5;
  const inside = (x: number, y: number) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      if (inside(x, y) && (fill || !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1))) plot(b, x, y, c);
}

function flood(b: Uint8Array, sx: number, sy: number, c: number) {
  const target = b[sy * W + sx];
  if (target === c) return;
  const stack = [sy * W + sx];
  while (stack.length) {
    const i = stack.pop()!;
    if (b[i] !== target) continue;
    b[i] = c;
    const x = i % W;
    if (x > 0) stack.push(i - 1);
    if (x < W - 1) stack.push(i + 1);
    if (i >= W) stack.push(i - W);
    if (i < N - W) stack.push(i + W);
  }
}

function stampText(b: Uint8Array, x: number, y: number, str: string, size: number, c: number) {
  let cx = x;
  for (const ch of str.toUpperCase()) {
    const glyph = FONT[ch] ?? FONT["?"];
    for (let col = 0; col < 5; col++)
      for (let row = 0; row < 7; row++)
        if (glyph[col] & (1 << row))
          for (let sy = 0; sy < size; sy++) for (let sx = 0; sx < size; sx++) plot(b, cx + col * size + sx, y + row * size + sy, c);
    cx += 6 * size;
    if (cx >= W) break;
  }
}

const constrain = (a: Pt, z: Pt): Pt => {
  const d = Math.max(Math.abs(z.x - a.x), Math.abs(z.y - a.y));
  return { x: a.x + Math.sign(z.x - a.x || 1) * d, y: a.y + Math.sign(z.y - a.y || 1) * d };
};
const normBox = (a: Pt, z: Pt): Box => ({
  x: Math.min(a.x, z.x), y: Math.min(a.y, z.y), w: Math.abs(z.x - a.x) + 1, h: Math.abs(z.y - a.y) + 1,
});
const inBox = (p: Pt, s: Box) => p.x >= s.x && p.x < s.x + s.w && p.y >= s.y && p.y < s.y + s.h;

// SSD1306 page layout: 8 pages x 128 columns, bit0 = top pixel of page.
function toHex(g: Uint8Array) {
  let hex = "";
  for (let page = 0; page < 8; page++)
    for (let x = 0; x < W; x++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) if (g[(page * 8 + bit) * W + x]) byte |= 1 << bit;
      hex += byte.toString(16).padStart(2, "0");
    }
  return hex;
}
function fromHex(hex: string) {
  const g = new Uint8Array(N);
  if (!/^[0-9a-f]{2048}$/i.test(hex)) return g;
  let i = 0;
  for (let page = 0; page < 8; page++)
    for (let x = 0; x < W; x++) {
      const byte = parseInt(hex.slice(i, i + 2), 16);
      i += 2;
      for (let bit = 0; bit < 8; bit++) g[(page * 8 + bit) * W + x] = (byte >> bit) & 1;
    }
  return g;
}

const thumbCache = new Map<string, string>();
function thumbnail(hex: string) {
  const cached = thumbCache.get(hex);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(W, H);
  const g = fromHex(hex);
  for (let i = 0; i < N; i++) {
    const o = i * 4;
    img.data[o] = g[i] ? 0x5e : 3;
    img.data[o + 1] = g[i] ? 0xf2 : 6;
    img.data[o + 2] = g[i] ? 0xff : 10;
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL();
  thumbCache.set(hex, url);
  return url;
}
const pad3 = (n: number) => String(n).padStart(3, "0");

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function downloadCHeader(pixels: Uint8Array, title: string, code?: string | null) {
  const safeName = (title || (code ? `eye_${code}` : "eye_bitmap"))
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/^_+|_+$/g, "") || "eye_bitmap";
  const hex = toHex(pixels);
  const bytes: string[] = [];
  for (let i = 0; i < hex.length; i += 2) {
    bytes.push(`0x${hex.slice(i, i + 2)}`);
  }
  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    lines.push(`    ${bytes.slice(i, i + 16).join(", ")},`);
  }
  const litCount = pixels.reduce((sum, v) => sum + v, 0);
  const content = `#pragma once
#include <stdint.h>

// 128x64 SSD1306 OLED monochrome bitmap (Page format: 8 pages x 128 bytes = 1024 bytes)
// Generated by ElephantMaker Pixel Art Maker${code ? ` [Code: ${code}]` : ""}
// Title: ${title || "Untitled"}
// Lit pixels: ${litCount} / 8192
static const uint8_t ${safeName}[1024] = {
${lines.join("\n")}
};
`;
  saveBlob(new Blob([content], { type: "text/x-c;charset=utf-8" }), `${safeName}.h`);
}

function downloadPng(pixels: Uint8Array, title: string, code?: string | null) {
  const safeName = (title || (code ? `eye_${code}` : "pixel_art"))
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/^_+|_+$/g, "") || "pixel_art";
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(W, H);
  for (let i = 0; i < N; i++) {
    const o = i * 4;
    const on = pixels[i];
    img.data[o] = on ? 0x5e : 0;
    img.data[o + 1] = on ? 0xf2 : 0;
    img.data[o + 2] = on ? 0xff : 0;
    img.data[o + 3] = on ? 255 : 0;
  }
  ctx.putImageData(img, 0, 0);
  canvas.toBlob((blob) => {
    if (blob) saveBlob(blob, `${safeName}.png`);
  });
}

function downloadBin(pixels: Uint8Array, title: string, code?: string | null) {
  const safeName = (title || (code ? `eye_${code}` : "eye_bitmap"))
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/^_+|_+$/g, "") || "eye_bitmap";
  const hex = toHex(pixels);
  const u8 = new Uint8Array(1024);
  for (let i = 0; i < 1024; i++) {
    u8[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  saveBlob(new Blob([u8], { type: "application/octet-stream" }), `${safeName}.bin`);
}

// ---------- Main Component ----------
export function PixelArtMaker() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const miniRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const dropRef = useRef<HTMLDivElement>(null);

  const [pixels, setPixels] = useState<Uint8Array>(() => new Uint8Array(N));
  const [preview, setPreview] = useState<Uint8Array | null>(null);
  const [past, setPast] = useState<Uint8Array[]>([]);
  const [future, setFuture] = useState<Uint8Array[]>([]);
  const [tool, setToolState] = useState<Tool>("pencil");
  // Default zoom 7x fills the stage completely (896x448)
  const [zoom, setZoom] = useState(7);
  const [dots, setDots] = useState(true);
  const [brushSize, setBrushSize] = useState(1);
  const [hover, setHover] = useState<Pt | null>(null);
  const [selection, setSelection] = useState<Box | null>(null);
  const [text, setText] = useState("HELLO");
  const [textSize, setTextSize] = useState(1);

  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ code: string; hex: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [recent, setRecent] = useState<Artwork[]>(DEFAULT_PIXEL_ARTS);
  const [dropOpen, setDropOpen] = useState(false);
  const [searchCode, setSearchCode] = useState("");
  const [loadedCode, setLoadedCode] = useState<string | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [gallerySearch, setGallerySearch] = useState("");
  const [message, setMessage] = useState<{ tone: "error" | "info"; text: string } | null>(null);

  const view = preview ?? pixels;
  const litCount = useMemo(() => view.reduce((sum, v) => sum + v, 0), [view]);

  const filteredGallery = useMemo(() => {
    const q = gallerySearch.trim().toLowerCase();
    if (!q) return recent;
    return recent.filter((a) => a.code.toLowerCase().includes(q) || a.title.toLowerCase().includes(q));
  }, [recent, gallerySearch]);

  const setTool = useCallback((t: Tool) => {
    setToolState(t);
    if (t !== "select") setSelection(null);
  }, []);

  const commit = useCallback((next: Uint8Array) => {
    setPast((p) => [...p.slice(-49), pixels]);
    setFuture([]);
    setPixels(next);
  }, [pixels]);

  const undo = useCallback(() => {
    if (!past.length) return;
    setFuture((f) => [pixels, ...f]);
    setPixels(past[past.length - 1]);
    setPast((p) => p.slice(0, -1));
  }, [past, pixels]);

  const redo = useCallback(() => {
    if (!future.length) return;
    setPast((p) => [...p, pixels]);
    setPixels(future[0]);
    setFuture((f) => f.slice(1));
  }, [future, pixels]);

  const invert = useCallback(() => {
    const next = new Uint8Array(pixels);
    if (selection) {
      for (let y = selection.y; y < selection.y + selection.h; y++)
        for (let x = selection.x; x < selection.x + selection.w; x++) if (x < W && y < H) next[y * W + x] ^= 1;
    } else for (let i = 0; i < N; i++) next[i] ^= 1;
    commit(next);
  }, [pixels, selection, commit]);

  const clear = useCallback(() => {
    const next = new Uint8Array(pixels);
    if (selection) {
      for (let y = selection.y; y < selection.y + selection.h; y++)
        for (let x = selection.x; x < selection.x + selection.w; x++) if (x < W && y < H) next[y * W + x] = 0;
    } else next.fill(0);
    commit(next);
  }, [pixels, selection, commit]);

  const applyArtwork = useCallback((art: Artwork) => {
    commit(fromHex(art.bitmap_hex));
    setLoadedCode(art.code);
    setTitle(art.title ? `${art.title} (fork)` : "");
    setMessage({ tone: "info", text: `เปิดผลงาน ${art.code} สำเร็จ` });
  }, [commit]);

  const loadByCode = useCallback(async (code: string) => {
    const clean = code.trim();
    if (!clean) return;
    try {
      const res = await fetch(`/api/pixel-art?code=${encodeURIComponent(clean)}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setMessage({ tone: "error", text: data.error || "ไม่พบผลงานรหัสนี้" });
        return;
      }
      applyArtwork(data.item);
    } catch {
      setMessage({ tone: "error", text: "ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์" });
    }
  }, [applyArtwork]);

  const loadRecent = useCallback(async () => {
    try {
      const res = await fetch("/api/pixel-art", { cache: "no-store" });
      const data = await res.json();
      if (res.ok && data.ok && Array.isArray(data.items)) setRecent(data.items);
    } catch { /* silent */ }
  }, []);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setMessage(null);
    try {
      const hex = toHex(pixels);
      const res = await fetch("/api/pixel-art", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bitmap_hex: hex, title: title.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setMessage({ tone: "error", text: data.error || "บันทึกไม่สำเร็จ" });
        return;
      }
      setSaved({ code: data.code, hex });
      setLoadedCode(data.code);
      setCopied(false);
      void loadRecent();
    } catch {
      setMessage({ tone: "error", text: "เกิดข้อผิดพลาดในการเชื่อมต่อ" });
    } finally {
      setSaving(false);
    }
  };

  // Mouse wheel over canvas to change brush/eraser size
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      if (tool === "pencil" || tool === "eraser") {
        e.preventDefault();
        setBrushSize((s) => {
          if (e.deltaY < 0) return Math.min(8, s + 1);
          if (e.deltaY > 0) return Math.max(1, s - 1);
          return s;
        });
      }
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [tool]);

  // Click outside to close dropdown
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (dropRef.current && !dropRef.current.contains(e.target as Node)) setDropOpen(false);
    };
    document.addEventListener("pointerdown", handler);
    return () => document.removeEventListener("pointerdown", handler);
  }, []);

  // Keyboard shortcuts
  const keyActions = useRef({ undo, redo, invert, clear, setTool });
  useEffect(() => {
    keyActions.current = { undo, redo, invert, clear, setTool };
  }, [undo, redo, invert, clear, setTool]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === "z") {
        e.preventDefault();
        if (e.shiftKey) keyActions.current.redo();
        else keyActions.current.undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && k === "y") {
        e.preventDefault();
        keyActions.current.redo();
        return;
      }
      if (k === "delete" || k === "backspace") {
        e.preventDefault();
        keyActions.current.clear();
        return;
      }
      if (k === "i" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        keyActions.current.invert();
        return;
      }
      if (k === "escape") {
        setSelection(null);
        return;
      }
      // Bracket keys [ and ] change brush size
      if (k === "[") {
        setBrushSize((s) => Math.max(1, s - 1));
        return;
      }
      if (k === "]") {
        setBrushSize((s) => Math.min(8, s + 1));
        return;
      }
      const mapped = KEYMAP[k];
      if (mapped) keyActions.current.setTool(mapped);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Initial load
  useEffect(() => {
    let unmounted = false;
    (async () => {
      try {
        const res = await fetch("/api/pixel-art", { cache: "no-store" });
        const data = await res.json();
        if (!unmounted && res.ok && data.ok && Array.isArray(data.items)) setRecent(data.items);
      } catch { /* silent */ }
    })();
    return () => { unmounted = true; };
  }, []);

  // Pointer drawing handlers
  const canvasCoord = (e: React.PointerEvent<HTMLCanvasElement>): Pt => {
    const rectCanvas = e.currentTarget.getBoundingClientRect();
    const x = Math.floor((e.clientX - rectCanvas.left) / zoom);
    const y = Math.floor((e.clientY - rectCanvas.top) / zoom);
    return { x: Math.max(0, Math.min(W - 1, x)), y: Math.max(0, Math.min(H - 1, y)) };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const p = canvasCoord(e);
    const rightClick = e.button === 2;
    const color = rightClick ? 0 : 1;

    if (tool === "text") {
      const next = new Uint8Array(pixels);
      stampText(next, p.x, p.y, text, textSize, color);
      commit(next);
      return;
    }
    if (tool === "fill") {
      const next = new Uint8Array(pixels);
      flood(next, p.x, p.y, color);
      commit(next);
      return;
    }
    if (tool === "pencil" || tool === "eraser") {
      const drawColor = tool === "eraser" ? 0 : color;
      const buf = new Uint8Array(pixels);
      plotBrush(buf, p.x, p.y, brushSize, drawColor);
      dragRef.current = { kind: "draw", last: p, color: drawColor, buf, brush: brushSize };
      setPreview(buf);
      return;
    }
    if (tool === "select") {
      if (selection && inBox(p, selection)) {
        const base = new Uint8Array(pixels);
        const lifted = new Uint8Array(selection.w * selection.h);
        for (let y = 0; y < selection.h; y++)
          for (let x = 0; x < selection.w; x++) {
            const bx = selection.x + x, by = selection.y + y;
            lifted[y * selection.w + x] = base[by * W + bx];
            base[by * W + bx] = 0;
          }
        dragRef.current = { kind: "move", start: p, origin: selection, base, lifted, buf: new Uint8Array(pixels) };
      } else {
        dragRef.current = { kind: "select", start: p };
        setSelection(null);
      }
      return;
    }
    // Shape tools (line, rect, circle)
    dragRef.current = { kind: "shape", start: p, color, buf: new Uint8Array(pixels) };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = canvasCoord(e);
    setHover(p);
    const d = dragRef.current;
    if (!d) return;

    if (d.kind === "draw") {
      lineBrush(d.buf, d.last.x, d.last.y, p.x, p.y, d.brush, d.color);
      d.last = p;
      setPreview(new Uint8Array(d.buf));
    } else if (d.kind === "select") {
      setSelection(normBox(d.start, p));
    } else if (d.kind === "move") {
      const dx = p.x - d.start.x, dy = p.y - d.start.y;
      const nextBox = { ...d.origin, x: d.origin.x + dx, y: d.origin.y + dy };
      const buf = new Uint8Array(d.base);
      for (let y = 0; y < d.origin.h; y++)
        for (let x = 0; x < d.origin.w; x++) {
          const bit = d.lifted[y * d.origin.w + x];
          if (bit) plot(buf, nextBox.x + x, nextBox.y + y, 1);
        }
      d.buf = buf;
      setSelection(nextBox);
      setPreview(buf);
    } else if (d.kind === "shape") {
      const buf = new Uint8Array(pixels);
      const end = e.shiftKey && (tool.startsWith("rect") || tool.startsWith("circle")) ? constrain(d.start, p) : p;
      if (tool === "line") line(buf, d.start.x, d.start.y, end.x, end.y, d.color);
      else if (tool === "rect") rect(buf, d.start, end, false, d.color);
      else if (tool === "rectFill") rect(buf, d.start, end, true, d.color);
      else if (tool === "circle") ellipse(buf, d.start, end, false, d.color);
      else if (tool === "circleFill") ellipse(buf, d.start, end, true, d.color);
      d.buf = buf;
      setPreview(buf);
    }
  };

  const onPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    if (d.kind === "draw" || d.kind === "shape" || d.kind === "move") commit(d.buf);
    setPreview(null);
  };

  // Render canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const gap = dots && zoom >= 4 ? 1 : 0;
    const s = zoom - gap;
    ctx.fillStyle = "#04070b";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (gap) {
      ctx.fillStyle = "#09121a";
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!view[y * W + x]) ctx.fillRect(x * zoom, y * zoom, s, s);
    }
    ctx.fillStyle = ON_COLOR;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (view[y * W + x]) ctx.fillRect(x * zoom, y * zoom, s, s);

    if (hover && !dragRef.current) {
      if (tool === "text") {
        const ghost = new Uint8Array(N);
        stampText(ghost, hover.x, hover.y, text, textSize, 1);
        ctx.fillStyle = "rgba(255, 204, 51, 0.75)";
        for (let i = 0; i < N; i++) if (ghost[i]) ctx.fillRect((i % W) * zoom, Math.floor(i / W) * zoom, s, s);
      } else if (tool === "pencil" || tool === "eraser") {
        // Show square matching brushSize
        const half = Math.floor(brushSize / 2);
        const bx = (hover.x - half) * zoom;
        const by = (hover.y - half) * zoom;
        const bw = brushSize * zoom;
        const bh = brushSize * zoom;
        ctx.strokeStyle = tool === "eraser" ? "#ff5c8a" : "#ffcc33";
        ctx.lineWidth = 1;
        ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
      } else if (tool !== "select") {
        ctx.strokeStyle = "#ffcc33";
        ctx.lineWidth = 1;
        ctx.strokeRect(hover.x * zoom + 0.5, hover.y * zoom + 0.5, zoom - 1, zoom - 1);
      }
    }
  }, [view, hover, zoom, dots, tool, text, textSize, brushSize]);

  // Mini preview render
  useEffect(() => {
    const ctx = miniRef.current?.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(W, H);
    for (let i = 0; i < N; i++) {
      const o = i * 4, on = view[i];
      img.data[o] = on ? 0x5e : 3;
      img.data[o + 1] = on ? 0xf2 : 6;
      img.data[o + 2] = on ? 0xff : 10;
      img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [view]);

  const copyCode = async () => {
    if (!saved) return;
    try { await navigator.clipboard.writeText(saved.code); setCopied(true); } catch { /* blocked */ }
  };

  const loaded = recent.find((r) => r.code === loadedCode);

  return (
    <div className="pxm">
      {/* ---------- compact header ---------- */}
      <header className="pxm-head">
        <div className="pxm-head-left">
          <span className="pxm-logo"><PixelIcon name="heart" size={18} /></span>
          <h1 className="pxm-title-text">PIXEL ART MAKER</h1>
          <span className="pxm-chip">128×64 OLED</span>
        </div>
        <p className="pxm-tagline">วาดหน้าจอหุ่นยนต์ · บันทึกรับรหัส 5 หลักไปสั่งทำหรือแฟลชได้ทันที (ไม่ต้องล็อกอิน)</p>
      </header>

      {/* ---------- main studio body ---------- */}
      <div className="pxm-body">
        {/* Left tools palette */}
        <aside className="pxm-tools" aria-label="เครื่องมือวาด">
          {TOOL_GROUPS.map((group) => (
            <div key={group.label} className="pxm-tool-section">
              <span className="pxm-group-label">{group.label}</span>
              <div className="pxm-tool-grid">
                {group.tools.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`pxm-tool${tool === t.id ? " on" : ""}`}
                    data-tip={t.key ? `${t.name} · ${t.key}` : t.name}
                    aria-label={t.name}
                    aria-pressed={tool === t.id}
                    onClick={() => setTool(t.id)}
                  >
                    <PixelIcon name={t.icon} size={22} />
                  </button>
                ))}
              </div>
            </div>
          ))}

          {/* Edit actions */}
          <div className="pxm-tool-section">
            <span className="pxm-group-label">EDIT</span>
            <div className="pxm-tool-grid">
              <button type="button" className="pxm-tool" data-tip="ย้อนกลับ · Ctrl+Z" aria-label="ย้อนกลับ" onClick={undo} disabled={!past.length}><PixelIcon name="undo" size={20} /></button>
              <button type="button" className="pxm-tool" data-tip="ทำซ้ำ · Ctrl+Y" aria-label="ทำซ้ำ" onClick={redo} disabled={!future.length}><PixelIcon name="redo" size={20} /></button>
              <button type="button" className="pxm-tool" data-tip="สลับสี · I" aria-label="สลับสี" onClick={invert}><PixelIcon name="invert" size={20} /></button>
              <button type="button" className="pxm-tool danger" data-tip={selection ? "ลบส่วนที่ครอบ · Del" : "ล้างจอ"} aria-label="ล้างจอ" onClick={clear}><PixelIcon name="trash" size={20} /></button>
            </div>
          </div>
        </aside>

        {/* Center stage with canvas */}
        <section className="pxm-stage">
          <div className="pxm-stage-bar">
            <div className="pxm-stage-left">
              <span className="pxm-tag-model">SSD1306 (128 × 64)</span>
              {/* Brush size indicator for pencil & eraser */}
              {(tool === "pencil" || tool === "eraser") && (
                <div className="pxm-brush-control" title="หมุนลูกกลิ้งเมาส์ หรือกด [ ] เพื่อปรับขนาด">
                  <span>ขนาด</span>
                  <button type="button" className="pxm-brush-btn" onClick={() => setBrushSize((s) => Math.max(1, s - 1))}>-</button>
                  <span className="pxm-brush-val">{brushSize}px</span>
                  <button type="button" className="pxm-brush-btn" onClick={() => setBrushSize((s) => Math.min(8, s + 1))}>+</button>
                  <span className="pxm-brush-tip">🖱️ หมุนเมาส์ปรับได้</span>
                </div>
              )}
              {tool === "text" && (
                <div className="pxm-text-bar">
                  <input
                    className="pxm-text-input"
                    value={text}
                    maxLength={21}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="TEXT (A-Z, 0-9)"
                    aria-label="ข้อความที่ต้องการพิมพ์"
                  />
                  {[1, 2, 3].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`pxm-text-size-btn${textSize === n ? " on" : ""}`}
                      onClick={() => setTextSize(n)}
                    >
                      {n}×
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="pxm-stage-right">
              <button
                type="button"
                className={`pxm-mini-btn${dots ? " on" : ""}`}
                onClick={() => setDots((v) => !v)}
                aria-pressed={dots}
              >
                <PixelIcon name="grid" size={13} />
                <span>ตารางพิกเซล</span>
              </button>

              <div className="pxm-zoom-group" role="group" aria-label="ระดับซูม">
                <span className="pxm-zoom-label">ซูม</span>
                {[4, 5, 6, 7, 8].map((z) => (
                  <button
                    key={z}
                    type="button"
                    className={`pxm-zoom-btn${zoom === z ? " on" : ""}`}
                    onClick={() => setZoom(z)}
                  >
                    {z}×
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* OLED screen canvas bezel */}
          <div className="pxm-bezel">
            <div className="pxm-screen" style={{ width: W * zoom, height: H * zoom }}>
              <canvas
                ref={canvasRef}
                width={W * zoom}
                height={H * zoom}
                className={`pxm-canvas tool-${tool}`}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onPointerLeave={() => setHover(null)}
                onContextMenu={(e) => e.preventDefault()}
              />
              {selection && (
                <div
                  className="pxm-ants"
                  style={{ left: selection.x * zoom, top: selection.y * zoom, width: selection.w * zoom, height: selection.h * zoom }}
                />
              )}
            </div>
          </div>

          {/* Stage status */}
          <div className="pxm-status">
            <span>X {hover ? pad3(hover.x) : "---"}</span>
            <span>Y {hover ? pad3(hover.y) : "---"}</span>
            <span className="grow" />
            <span>ON {String(litCount).padStart(4, "0")} / 8192 ({((litCount / N) * 100).toFixed(1)}%)</span>
            <span>1024 B (SSD1306)</span>
          </div>
        </section>

        {/* Right side: Hardware preview, Save, and Open */}
        <aside className="pxm-side">
          {/* 1. Real 1:1 hardware preview */}
          <div className="pxm-card">
            <div className="pxm-card-title">HARDWARE PREVIEW</div>
            <div className="pxm-card-body">
              <div className="pxm-mini-screen">
                <canvas ref={miniRef} width={W} height={H} />
              </div>
              <p className="pxm-card-note">หน้าตาบนจอจริง 0.96″</p>
            </div>
          </div>

          {/* 2. Save Section */}
          <div className="pxm-card">
            <div className="pxm-card-title">SAVE & DOWNLOAD</div>
            <div className="pxm-card-body">
              <input
                className="pxm-input"
                value={title}
                maxLength={80}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="ตั้งชื่อผลงาน (Optional)"
                aria-label="ชื่อผลงาน"
              />
              <button
                type="button"
                className="pxm-side-btn pxm-save-btn"
                onClick={save}
                disabled={saving}
              >
                <PixelIcon name="save" size={15} />
                <span>{saving ? "กำลังบันทึก..." : "💾 บันทึกรับรหัส 5 หลัก"}</span>
              </button>

              <div className="pxm-download-section">
                <span className="pxm-download-label">ดาวน์โหลดไฟล์:</span>
                <div className="pxm-download-grid">
                  <button
                    type="button"
                    className="pxm-side-btn pxm-btn-dl"
                    onClick={() => downloadCHeader(pixels, title, loadedCode)}
                    title="ดาวน์โหลด C Header (.h) สำหรับเฟิร์มแวร์ CH32V003 / Arduino"
                  >
                    <PixelIcon name="download" size={12} />
                    <span>.H (C)</span>
                  </button>
                  <button
                    type="button"
                    className="pxm-side-btn pxm-btn-dl"
                    onClick={() => downloadPng(pixels, title, loadedCode)}
                    title="ดาวน์โหลดภาพ PNG (128x64)"
                  >
                    <PixelIcon name="download" size={12} />
                    <span>.PNG</span>
                  </button>
                  <button
                    type="button"
                    className="pxm-side-btn pxm-btn-dl"
                    onClick={() => downloadBin(pixels, title, loadedCode)}
                    title="ดาวน์โหลดไฟล์ไบนารีดิบ 1024 Bytes (.bin)"
                  >
                    <PixelIcon name="download" size={12} />
                    <span>.BIN</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 3. Open Section (Code Search & Recent Dropdown) */}
          <div className="pxm-card">
            <div className="pxm-card-title">OPEN</div>
            <div className="pxm-card-body">
              <div className="pxm-side-search">
                <input
                  className="pxm-input pxm-search-input"
                  value={searchCode}
                  inputMode="numeric"
                  maxLength={5}
                  onChange={(e) => setSearchCode(e.target.value.replace(/\D/g, ""))}
                  onKeyDown={(e) => { if (e.key === "Enter") void loadByCode(searchCode); }}
                  placeholder="00001"
                  aria-label="ค้นหารหัสผลงาน 5 หลัก"
                />
                <button
                  type="button"
                  className="pxm-side-btn pxm-btn-view"
                  onClick={() => loadByCode(searchCode)}
                  aria-label="ดูภาพผลงาน"
                >
                  <PixelIcon name="search" size={13} />
                  <span>ดูภาพ</span>
                </button>
              </div>

              <div className="pxm-drop" ref={dropRef}>
                <button
                  type="button"
                  className="pxm-drop-btn"
                  onClick={() => setDropOpen((v) => !v)}
                  aria-expanded={dropOpen}
                  aria-label="เลือกดูผลงานล่าสุด"
                >
                  <span>{loaded ? `${loaded.code} ${loaded.title || "ไม่มีชื่อ"}` : "— ผลงานล่าสุด —"}</span>
                  <PixelIcon name="chevron" size={13} />
                </button>
                {dropOpen && (
                  <ul className="pxm-drop-list" role="listbox">
                    {recent.length === 0 && <li className="pxm-empty">ยังไม่มีผลงาน — เป็นคนแรกเลย!</li>}
                    {recent.map((art) => (
                      <li key={art.code}>
                        <button type="button" onClick={() => { applyArtwork(art); setDropOpen(false); }}>
                          {/* eslint-disable-next-line @next/next/no-img-element -- generated data URL */}
                          <img src={thumbnail(art.bitmap_hex)} alt="" width={44} height={22} />
                          <span className="pxm-drop-meta">
                            <b>{art.code}</b>
                            <span>{art.title || "ไม่มีชื่อ"}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <button
                type="button"
                className="pxm-side-btn pxm-btn-gallery"
                onClick={() => { setGalleryOpen(true); setDropOpen(false); }}
                title="เปิดแกลเลอรีดูผลงานทั้งหมดพร้อมกัน"
              >
                <span>🖼️ ดูคลังผลงานทั้งหมด ({recent.length})</span>
              </button>
            </div>
          </div>

          {message && <div className={`pxm-toast ${message.tone}`}>{message.text}</div>}
        </aside>
      </div>

      {/* ---------- save success modal ---------- */}
      {saved && (
        <div className="pxm-modal" onClick={() => setSaved(null)}>
          <div className="pxm-modal-card" role="dialog" aria-modal="true" aria-label="บันทึกสำเร็จ" onClick={(e) => e.stopPropagation()}>
            <div className="pxm-modal-head">
              SAVED CODE!
              <button type="button" className="pxm-modal-close" onClick={() => setSaved(null)} aria-label="ปิด"><PixelIcon name="close" size={14} /></button>
            </div>
            <div className="pxm-modal-body">
              {/* eslint-disable-next-line @next/next/no-img-element -- generated data URL */}
              <img className="pxm-modal-art" src={thumbnail(saved.hex)} alt="ผลงานที่บันทึก" width={192} height={96} />
              <p style={{ margin: 0, fontSize: 13, color: "var(--dim)" }}>รหัสผลงานสำหรับสั่งทำหรือแฟลชลงชิป</p>
              <div className="pxm-digits" aria-label={`รหัส ${saved.code}`}>
                {saved.code.split("").map((d, i) => <span key={i} style={{ animationDelay: `${i * 70}ms` }}>{d}</span>)}
              </div>
              <div className="pxm-modal-actions">
                <button type="button" className="pxm-side-btn pxm-save-btn" onClick={copyCode}>
                  <PixelIcon name="copy" size={16} /> {copied ? "COPIED!" : "COPY CODE"}
                </button>
                <button
                  type="button"
                  className="pxm-side-btn"
                  onClick={() => downloadCHeader(pixels, title, saved.code)}
                  title="ดาวน์โหลดไฟล์ C Header (.h)"
                >
                  <PixelIcon name="download" size={14} /> DOWNLOAD .H
                </button>
                <button
                  type="button"
                  className="pxm-side-btn"
                  onClick={() => downloadPng(pixels, title, saved.code)}
                  title="ดาวน์โหลดภาพ PNG"
                >
                  <PixelIcon name="download" size={14} /> .PNG
                </button>
                <button type="button" className="pxm-side-btn" onClick={() => setSaved(null)}>วาดต่อ</button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* ---------- gallery modal ---------- */}
      {galleryOpen && (
        <div className="pxm-modal" onClick={() => setGalleryOpen(false)}>
          <div className="pxm-modal-card pxm-gallery-modal" role="dialog" aria-modal="true" aria-label="คลังผลงานทั้งหมด" onClick={(e) => e.stopPropagation()}>
            <div className="pxm-modal-head">
              <span>OLED ARTWORKS GALLERY</span>
              <button type="button" className="pxm-modal-close" onClick={() => setGalleryOpen(false)} aria-label="ปิด"><PixelIcon name="close" size={14} /></button>
            </div>
            <div className="pxm-gallery-body">
              <div className="pxm-gallery-toolbar">
                <input
                  className="pxm-input pxm-gallery-search"
                  value={gallerySearch}
                  onChange={(e) => setGallerySearch(e.target.value)}
                  placeholder="ค้นหาชื่อ หรือรหัส (เช่น 00001, Cat, Spidey)..."
                  autoFocus
                />
                <span className="pxm-gallery-count">{filteredGallery.length} ผลงาน</span>
              </div>
              <div className="pxm-gallery-grid">
                {filteredGallery.length === 0 && (
                  <div className="pxm-gallery-empty">ไม่พบผลงานที่ตรงกับคำค้นหา</div>
                )}
                {filteredGallery.map((art) => (
                  <button
                    key={art.code}
                    type="button"
                    className={`pxm-gallery-card${loadedCode === art.code ? " on" : ""}`}
                    onClick={() => {
                      applyArtwork(art);
                      setGalleryOpen(false);
                    }}
                  >
                    <div className="pxm-gallery-preview">
                      {/* eslint-disable-next-line @next/next/no-img-element -- generated data URL */}
                      <img src={thumbnail(art.bitmap_hex)} alt={art.title || art.code} width={128} height={64} />
                    </div>
                    <div className="pxm-gallery-info">
                      <span className="pxm-gallery-code">{art.code}</span>
                      <span className="pxm-gallery-title" title={art.title}>{art.title || "ไม่มีชื่อ"}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
