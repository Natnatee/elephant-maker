"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PixelIcon, type PixelIconName } from "./pixel-icons";
import { DEFAULT_PIXEL_ARTS } from "@/lib/default-pixel-arts";
import "./pixel-art-maker.css";

const DEFAULT_W = 128;
const DEFAULT_H = 64;
const ON_COLOR = "#5ef2ff";

export type ScreenPreset = {
  id: string;
  name: string;
  w: number;
  h: number;
  desc: string;
  defaultZoom: number;
};

export const SCREEN_PRESETS: ScreenPreset[] = [
  { id: "128x64", name: "128 × 64", w: 128, h: 64, desc: "OLED 0.96″ / 1.3″ (SSD1306/SH1106)", defaultZoom: 7 },
  { id: "128x32", name: "128 × 32", w: 128, h: 32, desc: "OLED 0.91″ (SSD1306 แนวนอนยาว)", defaultZoom: 8 },
  { id: "72x40",  name: "72 × 40",  w: 72,  h: 40, desc: "OLED 0.42″ (SSD1306 จอจิ๋ว)", defaultZoom: 10 },
  { id: "64x48",  name: "64 × 48",  w: 64,  h: 48, desc: "OLED 0.66″ (D1 Mini Shield)", defaultZoom: 9 },
  { id: "128x128",name: "128 × 128",w: 128, h: 128, desc: "OLED 1.5″ จัตุรัส (SH1107)", defaultZoom: 4 },
];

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
const plot = (b: Uint8Array, x: number, y: number, c: number, w: number, h: number) => {
  if (x >= 0 && x < w && y >= 0 && y < h) b[y * w + x] = c;
};

// Multi-pixel brush stamp
function plotBrush(b: Uint8Array, cx: number, cy: number, size: number, c: number, w: number, h: number) {
  if (size <= 1) {
    plot(b, cx, cy, c, w, h);
    return;
  }
  const half = Math.floor(size / 2);
  const x0 = cx - half;
  const y0 = cy - half;
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      plot(b, x0 + dx, y0 + dy, c, w, h);
    }
  }
}

// Bresenham line with brush stamping
function lineBrush(b: Uint8Array, x0: number, y0: number, x1: number, y1: number, size: number, c: number, w: number, h: number) {
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    plotBrush(b, x0, y0, size, c, w, h);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

function line(b: Uint8Array, x0: number, y0: number, x1: number, y1: number, c: number, w: number, h: number) {
  lineBrush(b, x0, y0, x1, y1, 1, c, w, h);
}

function rect(b: Uint8Array, a: Pt, z: Pt, fill: boolean, c: number, w: number, h: number) {
  const x0 = Math.min(a.x, z.x), x1 = Math.max(a.x, z.x), y0 = Math.min(a.y, z.y), y1 = Math.max(a.y, z.y);
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      if (fill || x === x0 || x === x1 || y === y0 || y === y1) plot(b, x, y, c, w, h);
}

function ellipse(b: Uint8Array, a: Pt, z: Pt, fill: boolean, c: number, w: number, h: number) {
  const x0 = Math.min(a.x, z.x), x1 = Math.max(a.x, z.x), y0 = Math.min(a.y, z.y), y1 = Math.max(a.y, z.y);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2 + 0.5, ry = (y1 - y0) / 2 + 0.5;
  const inside = (x: number, y: number) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      if (inside(x, y) && (fill || !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1))) plot(b, x, y, c, w, h);
}

function flood(b: Uint8Array, sx: number, sy: number, c: number, w: number, h: number) {
  const n = w * h;
  const target = b[sy * w + sx];
  if (target === c) return;
  const stack = [sy * w + sx];
  while (stack.length) {
    const i = stack.pop()!;
    if (b[i] !== target) continue;
    b[i] = c;
    const x = i % w;
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (i >= w) stack.push(i - w);
    if (i < n - w) stack.push(i + w);
  }
}

function stampText(b: Uint8Array, x: number, y: number, str: string, size: number, c: number, w: number, h: number) {
  let cx = x;
  for (const ch of str.toUpperCase()) {
    const glyph = FONT[ch] ?? FONT["?"];
    for (let col = 0; col < 5; col++)
      for (let row = 0; row < 7; row++)
        if (glyph[col] & (1 << row))
          for (let sy = 0; sy < size; sy++) for (let sx = 0; sx < size; sx++) plot(b, cx + col * size + sx, y + row * size + sy, c, w, h);
    cx += 6 * size;
    if (cx >= w) break;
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

// OLED page layout: ceil(H/8) pages x W columns, bit0 = top pixel of page.
function toHex(g: Uint8Array, w = DEFAULT_W, h = DEFAULT_H) {
  const pages = Math.ceil(h / 8);
  let hex = "";
  for (let page = 0; page < pages; page++) {
    for (let x = 0; x < w; x++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) {
        const y = page * 8 + bit;
        if (y < h && g[y * w + x]) byte |= 1 << bit;
      }
      hex += byte.toString(16).padStart(2, "0");
    }
  }
  return hex;
}

function fromHex(hex: string, w = DEFAULT_W, h = DEFAULT_H) {
  const pages = Math.ceil(h / 8);
  const totalBytes = pages * w;
  const g = new Uint8Array(w * h);
  if (hex.length < totalBytes * 2) return g;
  let i = 0;
  for (let page = 0; page < pages; page++) {
    for (let x = 0; x < w; x++) {
      const byte = parseInt(hex.slice(i, i + 2), 16) || 0;
      i += 2;
      for (let bit = 0; bit < 8; bit++) {
        const y = page * 8 + bit;
        if (y < h) g[y * w + x] = (byte >> bit) & 1;
      }
    }
  }
  return g;
}

const thumbCache = new Map<string, string>();
function thumbnail(hex: string, w = DEFAULT_W, h = DEFAULT_H) {
  if (hex.length === 1024 && w === DEFAULT_W && h === DEFAULT_H) { w = 128; h = 32; }
  else if (hex.length === 720 && w === DEFAULT_W && h === DEFAULT_H) { w = 72; h = 40; }
  else if (hex.length === 768 && w === DEFAULT_W && h === DEFAULT_H) { w = 64; h = 48; }
  else if (hex.length === 4096 && w === DEFAULT_W && h === DEFAULT_H) { w = 128; h = 128; }
  else if (hex.length === 2048) { w = 128; h = 64; }

  const key = `${w}x${h}_${hex}`;
  const cached = thumbCache.get(key);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(w, h);
  const g = fromHex(hex, w, h);
  const total = w * h;
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    img.data[o] = g[i] ? 0x5e : 3;
    img.data[o + 1] = g[i] ? 0xf2 : 6;
    img.data[o + 2] = g[i] ? 0xff : 10;
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL();
  thumbCache.set(key, url);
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

function downloadCHeader(pixels: Uint8Array, w: number, h: number, title: string, code?: string | null) {
  const pages = Math.ceil(h / 8);
  const totalBytes = pages * w;
  const totalPixels = w * h;
  const safeName = (title || (code ? `eye_${code}` : `oled_${w}x${h}_bitmap`))
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/^_+|_+$/g, "") || `oled_${w}x${h}_bitmap`;
  const hex = toHex(pixels, w, h);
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

// ${w}x${h} OLED monochrome bitmap (Page format: ${pages} pages x ${w} bytes = ${totalBytes} bytes)
// Generated by ElephantMaker Pixel Art Maker${code ? ` [Code: ${code}]` : ""}
// Title: ${title || "Untitled"}
// Resolution: ${w} x ${h} pixels
// Lit pixels: ${litCount} / ${totalPixels}
static const uint8_t ${safeName}[${totalBytes}] = {
${lines.join("\n")}
};
`;
  saveBlob(new Blob([content], { type: "text/x-c;charset=utf-8" }), `${safeName}.h`);
}

function downloadPng(pixels: Uint8Array, w: number, h: number, title: string, code?: string | null) {
  const safeName = (title || (code ? `eye_${code}` : `pixel_art_${w}x${h}`))
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/^_+|_+$/g, "") || `pixel_art_${w}x${h}`;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(w, h);
  const total = w * h;
  for (let i = 0; i < total; i++) {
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

function downloadBin(pixels: Uint8Array, w: number, h: number, title: string, code?: string | null) {
  const pages = Math.ceil(h / 8);
  const totalBytes = pages * w;
  const safeName = (title || (code ? `eye_${code}` : `oled_${w}x${h}`))
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/^_+|_+$/g, "") || `oled_${w}x${h}`;
  const hex = toHex(pixels, w, h);
  const u8 = new Uint8Array(totalBytes);
  for (let i = 0; i < totalBytes; i++) {
    u8[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  saveBlob(new Blob([u8], { type: "application/octet-stream" }), `${safeName}.bin`);
}

// ---------- Main Component ----------
export function PixelArtMaker() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const miniRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const dropRef = useRef<HTMLDivElement>(null);
  const screenMenuRef = useRef<HTMLDivElement>(null);
  const bezelRef = useRef<HTMLDivElement>(null);
  const touches = useRef(new Map<number, Pt>());
  const gesture = useRef<{ distance: number; center: Pt; scale: number; pan: Pt } | null>(null);
  const touchSession = useRef(false);
  const touchSelection = useRef<Box | null>(null);
  const pendingTouchAction = useRef<(() => void) | null>(null);
  const [compact, setCompact] = useState(false);
  const [bezelSize, setBezelSize] = useState({ w: 0, h: 0 });
  const [touchScale, setTouchScale] = useState(1);
  const [pan, setPan] = useState<Pt>({ x: 0, y: 0 });
  const [savePanelOpen, setSavePanelOpen] = useState(false);

  useEffect(() => {
    const bezel = bezelRef.current;
    if (!bezel) return;
    const media = window.matchMedia("(max-width: 900px)");
    const measure = () => {
      setCompact(media.matches);
      setBezelSize({ w: bezel.clientWidth - 16, h: bezel.clientHeight - 16 });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(bezel);
    media.addEventListener("change", measure);
    measure();
    return () => { observer.disconnect(); media.removeEventListener("change", measure); };
  }, []);

  // Screen resolution state
  const [screenW, setScreenW] = useState(DEFAULT_W);
  const [screenH, setScreenH] = useState(DEFAULT_H);
  const [screenMenuOpen, setScreenMenuOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [customW, setCustomW] = useState(128);
  const [customH, setCustomH] = useState(64);

  const [pixels, setPixels] = useState<Uint8Array>(() => new Uint8Array(DEFAULT_W * DEFAULT_H));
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
  const [canDelete, setCanDelete] = useState(false);
  const [deletingCode, setDeletingCode] = useState<string | null>(null);
  const [galleryError, setGalleryError] = useState<string | null>(null);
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
        for (let x = selection.x; x < selection.x + selection.w; x++) if (x < screenW && y < screenH) next[y * screenW + x] ^= 1;
    } else for (let i = 0; i < screenW * screenH; i++) next[i] ^= 1;
    commit(next);
  }, [pixels, selection, screenW, screenH, commit]);

  const clear = useCallback(() => {
    const next = new Uint8Array(pixels);
    if (selection) {
      for (let y = selection.y; y < selection.y + selection.h; y++)
        for (let x = selection.x; x < selection.x + selection.w; x++) if (x < screenW && y < screenH) next[y * screenW + x] = 0;
    } else next.fill(0);
    commit(next);
  }, [pixels, selection, screenW, screenH, commit]);

  const applyResolution = useCallback((newW: number, newH: number) => {
    setScreenW(newW);
    setScreenH(newH);
    setTouchScale(1);
    setPan({ x: 0, y: 0 });
    setPixels(new Uint8Array(newW * newH));
    setPreview(null);
    setPast([]);
    setFuture([]);
    setSelection(null);

    // Auto set appropriate zoom level for viewport
    let bestZoom = 7;
    if (newH <= 32) bestZoom = 9;
    else if (newH <= 40) bestZoom = 9;
    else if (newH <= 48) bestZoom = 8;
    else if (newH <= 64) bestZoom = 7;
    else if (newH <= 96) bestZoom = 5;
    else bestZoom = 4;
    setZoom(bestZoom);
  }, []);

  const changeResolution = useCallback((newW: number, newH: number) => {
    if (newW === screenW && newH === screenH) return;
    if (litCount > 0) {
      const ok = window.confirm(`การเปลี่ยนขนาดหน้าจอเป็น ${newW} × ${newH} จะล้างภาพวาดปัจจุบัน ยืนยันหรือไม่?`);
      if (!ok) return;
    }
    applyResolution(newW, newH);
  }, [screenW, screenH, litCount, applyResolution]);

  const applyArtwork = useCallback((art: Artwork) => {
    let w = DEFAULT_W;
    let h = DEFAULT_H;
    const len = art.bitmap_hex.length;
    if (len === 1024) { w = 128; h = 32; }
    else if (len === 720) { w = 72; h = 40; }
    else if (len === 768) { w = 64; h = 48; }
    else if (len === 4096) { w = 128; h = 128; }
    else if (len === 2048) { w = 128; h = 64; }

    setScreenW(w);
    setScreenH(h);
    setTouchScale(1);
    setPan({ x: 0, y: 0 });
    setPixels(fromHex(art.bitmap_hex, w, h));
    setPast([]);
    setFuture([]);
    setSelection(null);
    setPreview(null);
    setLoadedCode(art.code);
    setTitle(art.title ? `${art.title} (fork)` : "");
    setMessage({ tone: "info", text: `เปิดผลงาน ${art.code} (${w}×${h}) สำเร็จ` });
  }, []);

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
      if (res.ok && data.ok && Array.isArray(data.items)) {
        setRecent(data.items);
        setCanDelete(data.canDelete === true);
      }
    } catch { /* silent */ }
  }, []);

  const deleteArtwork = async (art: Artwork) => {
    if (!canDelete || deletingCode) return;
    if (!window.confirm(`ลบผลงาน ${art.code} "${art.title}" ถาวรหรือไม่?`)) return;
    setDeletingCode(art.code);
    setGalleryError(null);
    try {
      const res = await fetch(`/api/pixel-art?code=${encodeURIComponent(art.code)}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (res.status === 401 || res.status === 403) setCanDelete(false);
        throw new Error(data.error || "ลบผลงานไม่สำเร็จ");
      }
      setRecent((items) => items.filter((item) => item.code !== art.code));
      if (loadedCode === art.code) setLoadedCode(null);
      if (saved?.code === art.code) setSaved(null);
    } catch (error) {
      setGalleryError(error instanceof Error ? error.message : "ลบผลงานไม่สำเร็จ");
    } finally {
      setDeletingCode(null);
    }
  };

  const save = async () => {
    if (saving) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setMessage({ tone: "error", text: "กรุณาตั้งชื่อผลงานก่อนบันทึก" });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const hex = toHex(pixels, screenW, screenH);
      const res = await fetch("/api/pixel-art", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bitmap_hex: hex, title: cleanTitle }),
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

  // Click outside to close dropdowns
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (dropRef.current && !dropRef.current.contains(e.target as Node)) setDropOpen(false);
      if (screenMenuRef.current && !screenMenuRef.current.contains(e.target as Node)) setScreenMenuOpen(false);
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
        if (!unmounted && res.ok && data.ok && Array.isArray(data.items)) {
          setRecent(data.items);
          setCanDelete(data.canDelete === true);
        }
      } catch { /* silent */ }
    })();
    return () => { unmounted = true; };
  }, []);

  const fitScale = compact && bezelSize.w > 0 && bezelSize.h > 0
    ? Math.min(bezelSize.w / (screenW * zoom), bezelSize.h / (screenH * zoom), 1)
    : 1;
  const displayScale = compact ? fitScale * touchScale : 1;
  const resetView = () => { setTouchScale(1); setPan({ x: 0, y: 0 }); };
  const limitPan = (p: Pt, scale: number): Pt => ({
    x: Math.max(-Math.max(0, (screenW * zoom * scale - bezelSize.w) / 2), Math.min(Math.max(0, (screenW * zoom * scale - bezelSize.w) / 2), p.x)),
    y: Math.max(-Math.max(0, (screenH * zoom * scale - bezelSize.h) / 2), Math.min(Math.max(0, (screenH * zoom * scale - bezelSize.h) / 2), p.y)),
  });

  // Track on the bezel so a second finger can start outside the image.
  const onTouchDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "touch" || !compact) return;
    if (touches.current.size === 0) touchSelection.current = selection;
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
    if (touches.current.size >= 2) {
      e.preventDefault();
      e.stopPropagation();
      touchSession.current = true;
      dragRef.current = null;
      pendingTouchAction.current = null;
      setPreview(null);
      setSelection(touchSelection.current);
      setHover(null);
      const [a, b] = [...touches.current.values()];
      gesture.current = { distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)), center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, scale: touchScale, pan };
    }
  };
  const onTouchMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!touches.current.has(e.pointerId)) return;
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!touchSession.current) return;
    e.preventDefault();
    e.stopPropagation();
    if (!g || touches.current.size < 2) return;
    const [a, b] = [...touches.current.values()];
    const nextScale = Math.max(1, Math.min(8, g.scale * Math.hypot(b.x - a.x, b.y - a.y) / g.distance));
    const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const bounds = e.currentTarget.getBoundingClientRect();
    const anchor = { x: g.center.x - bounds.left - bounds.width / 2, y: g.center.y - bounds.top - bounds.height / 2 };
    const ratio = nextScale / g.scale;
    setTouchScale(nextScale);
    setPan(limitPan({ x: center.x - g.center.x + anchor.x - (anchor.x - g.pan.x) * ratio, y: center.y - g.center.y + anchor.y - (anchor.y - g.pan.y) * ratio }, fitScale * nextScale));
  };
  const onTouchEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!touches.current.delete(e.pointerId)) return;
    if (touchSession.current || e.type === "pointercancel" || e.type === "lostpointercapture") {
      e.stopPropagation();
      dragRef.current = null;
      pendingTouchAction.current = null;
      setPreview(null);
      setHover(null);
    } else {
      pendingTouchAction.current?.();
      pendingTouchAction.current = null;
      onPointerUp();
    }
    if (touches.current.size === 0) {
      gesture.current = null;
      touchSession.current = false;
    }
  };

  // Pointer drawing handlers
  const canvasCoord = (e: React.PointerEvent<HTMLCanvasElement>): Pt => {
    const rectCanvas = canvasRef.current!.getBoundingClientRect();
    const x = Math.floor((e.clientX - rectCanvas.left) * screenW / rectCanvas.width);
    const y = Math.floor((e.clientY - rectCanvas.top) * screenH / rectCanvas.height);
    return { x: Math.max(0, Math.min(screenW - 1, x)), y: Math.max(0, Math.min(screenH - 1, y)) };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (e.pointerType !== "touch" || !compact) e.currentTarget.setPointerCapture(e.pointerId);
    if (touchSession.current) return;
    const p = canvasCoord(e);
    const rightClick = e.button === 2;
    const color = rightClick ? 0 : 1;

    if (tool === "text") {
      const next = new Uint8Array(pixels);
      stampText(next, p.x, p.y, text, textSize, color, screenW, screenH);
      if (e.pointerType === "touch" && compact) pendingTouchAction.current = () => commit(next);
      else commit(next);
      return;
    }
    if (tool === "fill") {
      const next = new Uint8Array(pixels);
      flood(next, p.x, p.y, color, screenW, screenH);
      if (e.pointerType === "touch" && compact) pendingTouchAction.current = () => commit(next);
      else commit(next);
      return;
    }
    if (tool === "pencil" || tool === "eraser") {
      const drawColor = tool === "eraser" ? 0 : color;
      const buf = new Uint8Array(pixels);
      plotBrush(buf, p.x, p.y, brushSize, drawColor, screenW, screenH);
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
            lifted[y * selection.w + x] = base[by * screenW + bx];
            base[by * screenW + bx] = 0;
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
      lineBrush(d.buf, d.last.x, d.last.y, p.x, p.y, d.brush, d.color, screenW, screenH);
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
          if (bit) plot(buf, nextBox.x + x, nextBox.y + y, 1, screenW, screenH);
        }
      d.buf = buf;
      setSelection(nextBox);
      setPreview(buf);
    } else if (d.kind === "shape") {
      const buf = new Uint8Array(pixels);
      const end = e.shiftKey && (tool.startsWith("rect") || tool.startsWith("circle")) ? constrain(d.start, p) : p;
      if (tool === "line") line(buf, d.start.x, d.start.y, end.x, end.y, d.color, screenW, screenH);
      else if (tool === "rect") rect(buf, d.start, end, false, d.color, screenW, screenH);
      else if (tool === "rectFill") rect(buf, d.start, end, true, d.color, screenW, screenH);
      else if (tool === "circle") ellipse(buf, d.start, end, false, d.color, screenW, screenH);
      else if (tool === "circleFill") ellipse(buf, d.start, end, true, d.color, screenW, screenH);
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
      for (let y = 0; y < screenH; y++) for (let x = 0; x < screenW; x++) if (!view[y * screenW + x]) ctx.fillRect(x * zoom, y * zoom, s, s);
    }
    ctx.fillStyle = ON_COLOR;
    for (let y = 0; y < screenH; y++) for (let x = 0; x < screenW; x++) if (view[y * screenW + x]) ctx.fillRect(x * zoom, y * zoom, s, s);

    if (hover && !dragRef.current) {
      if (tool === "text") {
        const ghost = new Uint8Array(screenW * screenH);
        stampText(ghost, hover.x, hover.y, text, textSize, 1, screenW, screenH);
        ctx.fillStyle = "rgba(255, 204, 51, 0.75)";
        for (let i = 0; i < screenW * screenH; i++) if (ghost[i]) ctx.fillRect((i % screenW) * zoom, Math.floor(i / screenW) * zoom, s, s);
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
  }, [view, hover, zoom, dots, tool, text, textSize, brushSize, screenW, screenH]);

  // Mini preview render
  useEffect(() => {
    const ctx = miniRef.current?.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(screenW, screenH);
    const total = screenW * screenH;
    for (let i = 0; i < total; i++) {
      const o = i * 4, on = view[i];
      img.data[o] = on ? 0x5e : 3;
      img.data[o + 1] = on ? 0xf2 : 6;
      img.data[o + 2] = on ? 0xff : 10;
      img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [view, screenW, screenH]);

  const copyCode = async () => {
    if (!saved) return;
    try { await navigator.clipboard.writeText(saved.code); setCopied(true); } catch { /* blocked */ }
  };

  const loaded = recent.find((r) => r.code === loadedCode);

  const zoomOptions = useMemo(() => {
    if (screenH <= 32) return [6, 8, 9, 10, 12];
    if (screenH <= 40) return [6, 8, 9, 10, 11];
    if (screenH <= 48) return [5, 6, 7, 8, 10];
    if (screenH <= 64) return [4, 5, 6, 7, 8];
    if (screenH <= 96) return [3, 4, 5, 6, 7];
    return [2, 3, 4, 5, 6];
  }, [screenH]);

  const selectPreset = (p: ScreenPreset) => {
    setScreenMenuOpen(false);
    changeResolution(p.w, p.h);
  };

  const pagesCount = Math.ceil(screenH / 8);
  const totalBytes = pagesCount * screenW;
  const totalPixels = screenW * screenH;

  return (
    <div className="pxm">
      {/* ---------- compact header ---------- */}
      <header className="pxm-head">
        <div className="pxm-head-left">
          <span className="pxm-logo"><PixelIcon name="heart" size={18} /></span>
          <h1 className="pxm-title-text">PIXEL ART MAKER</h1>
          <span className="pxm-chip">{screenW}×{screenH} OLED</span>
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
              {/* Interactive Screen Resolution Picker */}
              <div className="pxm-screen-picker" ref={screenMenuRef}>
                <button
                  type="button"
                  className="pxm-screen-btn"
                  onClick={() => setScreenMenuOpen((v) => !v)}
                  title="เปลี่ยนขนาดหน้าจอ OLED หรือกำหนดเอง"
                  aria-expanded={screenMenuOpen}
                >
                  <span className="pxm-screen-btn-tag">จอ</span>
                  <span className="pxm-screen-btn-val">{screenW} × {screenH}</span>
                  <PixelIcon name="chevron" size={11} />
                </button>
                {screenMenuOpen && (
                  <div className="pxm-screen-menu" role="menu">
                    <div className="pxm-screen-menu-header">ขนาดจอ OLED</div>
                    {SCREEN_PRESETS.map((p) => {
                      const active = screenW === p.w && screenH === p.h;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={`pxm-screen-item${active ? " active" : ""}`}
                          onClick={() => selectPreset(p)}
                        >
                          <div className="pxm-screen-item-top">
                            <span className="pxm-screen-item-name">{p.name}</span>
                            {active && <span className="pxm-screen-item-badge">ใช้งาน</span>}
                          </div>
                          <span className="pxm-screen-item-desc">{p.desc}</span>
                        </button>
                      );
                    })}
                    <div className="pxm-screen-menu-divider" />
                    <button
                      type="button"
                      className="pxm-screen-item pxm-screen-item-custom"
                      onClick={() => {
                        setScreenMenuOpen(false);
                        setCustomW(screenW);
                        setCustomH(screenH);
                        setCustomOpen(true);
                      }}
                    >
                      <span className="pxm-screen-item-name">⚙️ กำหนดขนาดเอง (Custom)...</span>
                      <span className="pxm-screen-item-desc">ระบุพิกเซล กว้าง × สูง ตามต้องการ</span>
                    </button>
                  </div>
                )}
              </div>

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
                {zoomOptions.map((z) => (
                  <button
                    key={z}
                    type="button"
                    className={`pxm-zoom-btn${zoom === z ? " on" : ""}`}
                    onClick={() => { setZoom(z); resetView(); }}
                  >
                    {z}×
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* OLED screen canvas bezel */}
          <div className="pxm-bezel" ref={bezelRef}
            onPointerDownCapture={onTouchDown}
            onPointerMoveCapture={onTouchMove}
            onPointerUpCapture={onTouchEnd}
            onPointerCancelCapture={onTouchEnd}
            onLostPointerCapture={onTouchEnd}
            onPointerMove={(e) => { if (e.target === e.currentTarget && e.pointerType === "touch" && compact && !touchSession.current) onPointerMove(e as unknown as React.PointerEvent<HTMLCanvasElement>); }}
          >
            <div className="pxm-screen" style={{ width: screenW * zoom, height: screenH * zoom, flexShrink: 0, transform: compact ? `translate(${limitPan(pan, displayScale).x}px, ${limitPan(pan, displayScale).y}px) scale(${displayScale})` : undefined }}>
              <canvas
                ref={canvasRef}
                width={screenW * zoom}
                height={screenH * zoom}
                className={`pxm-canvas tool-${tool}`}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={() => { dragRef.current = null; setPreview(null); }}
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

          <div className="pxm-touch-help">
            <span>1 นิ้ววาด · 2 นิ้วเลื่อน / ซูม</span>
            <button type="button" className="pxm-mini-btn" onClick={resetView}>พอดีจอ</button>
          </div>
          {/* Stage status */}
          <div className="pxm-status">
            <span>X {hover ? pad3(hover.x) : "---"}</span>
            <span>Y {hover ? pad3(hover.y) : "---"}</span>
            <span className="grow" />
            <span>ON {String(litCount).padStart(4, "0")} / {totalPixels} ({totalPixels ? ((litCount / totalPixels) * 100).toFixed(1) : 0}%)</span>
            <span>{totalBytes} B ({pagesCount} Pages)</span>
          </div>
        </section>

        {/* Right side: Hardware preview, Save, and Open */}
        <aside className="pxm-side">
          {/* 1. Real 1:1 hardware preview */}
          <div className="pxm-card">
            <div className="pxm-card-title">HARDWARE PREVIEW</div>
            <div className="pxm-card-body">
              <div className="pxm-mini-screen">
                <canvas
                  ref={miniRef}
                  width={screenW}
                  height={screenH}
                  style={{
                    aspectRatio: `${screenW} / ${screenH}`,
                    maxHeight: 70,
                    width: "auto",
                    maxWidth: "100%",
                    margin: "0 auto",
                  }}
                />
              </div>
              <p className="pxm-card-note">หน้าตาบนจอจริง</p>
            </div>
          </div>

          {/* 2. Save Section */}
          <div className="pxm-card pxm-save-panel">
            <button type="button" className="pxm-card-title pxm-panel-toggle" aria-expanded={!compact || savePanelOpen} aria-controls="pxm-save-content" onClick={() => setSavePanelOpen((v) => !v)}>SAVE & DOWNLOAD <span>{savePanelOpen ? "−" : "+"}</span></button>
            <div id="pxm-save-content" className="pxm-card-body" hidden={compact && !savePanelOpen}>
              <input
                className="pxm-input"
                value={title}
                maxLength={80}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="ตั้งชื่อผลงานก่อนบันทึก"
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
                    onClick={() => downloadCHeader(pixels, screenW, screenH, title, loadedCode)}
                    title={`ดาวน์โหลด C Header (.h) สำหรับ ${screenW}x${screenH}`}
                  >
                    <PixelIcon name="download" size={12} />
                    <span>.H (C)</span>
                  </button>
                  <button
                    type="button"
                    className="pxm-side-btn pxm-btn-dl"
                    onClick={() => downloadPng(pixels, screenW, screenH, title, loadedCode)}
                    title={`ดาวน์โหลดภาพ PNG (${screenW}x${screenH})`}
                  >
                    <PixelIcon name="download" size={12} />
                    <span>.PNG</span>
                  </button>
                  <button
                    type="button"
                    className="pxm-side-btn pxm-btn-dl"
                    onClick={() => downloadBin(pixels, screenW, screenH, title, loadedCode)}
                    title={`ดาวน์โหลดไฟล์ไบนารีดิบ ${totalBytes} Bytes (.bin)`}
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

      {/* ---------- custom size modal ---------- */}
      {customOpen && (
        <div className="pxm-modal" onClick={() => setCustomOpen(false)}>
          <div className="pxm-modal-card pxm-custom-modal" role="dialog" aria-modal="true" aria-label="กำหนดขนาดหน้าจอเอง" onClick={(e) => e.stopPropagation()}>
            <div className="pxm-modal-head">
              <span>⚙️ กำหนดขนาดพิกเซลหน้าจอ (CUSTOM SIZE)</span>
              <button type="button" className="pxm-modal-close" onClick={() => setCustomOpen(false)} aria-label="ปิด"><PixelIcon name="close" size={14} /></button>
            </div>
            <div className="pxm-custom-body">
              <p className="pxm-custom-desc">
                ระบุจำนวนพิกเซลแนวนอน (กว้าง) และแนวตั้ง (สูง)
                <br />
                <span className="pxm-custom-subdesc">* จอ OLED ตระกูล SSD1306/SH1106 จัดแรมแบบ Page ละ 8 พิกเซล แนะนำให้ความสูงเป็นผลคูณของ 8</span>
              </p>

              <div className="pxm-custom-inputs">
                <label className="pxm-custom-field">
                  <span className="pxm-custom-label">ความกว้าง (Width):</span>
                  <div className="pxm-custom-field-row">
                    <input
                      type="number"
                      className="pxm-input pxm-num-input"
                      min={16}
                      max={256}
                      step={8}
                      value={customW}
                      onChange={(e) => setCustomW(Math.max(8, Math.min(256, parseInt(e.target.value) || 8)))}
                    />
                    <span className="pxm-unit">PX</span>
                  </div>
                </label>

                <span className="pxm-custom-x">×</span>

                <label className="pxm-custom-field">
                  <span className="pxm-custom-label">ความสูง (Height):</span>
                  <div className="pxm-custom-field-row">
                    <input
                      type="number"
                      className="pxm-input pxm-num-input"
                      min={8}
                      max={256}
                      step={8}
                      value={customH}
                      onChange={(e) => setCustomH(Math.max(8, Math.min(256, parseInt(e.target.value) || 8)))}
                    />
                    <span className="pxm-unit">PX</span>
                  </div>
                </label>
              </div>

              <div className="pxm-custom-quick">
                <span className="pxm-custom-quick-label">ขนาดยอดนิยม:</span>
                <div className="pxm-custom-quick-btns">
                  {[
                    { w: 128, h: 64, label: "128×64 (0.96″/1.3″)" },
                    { w: 128, h: 32, label: "128×32 (0.91″)" },
                    { w: 72,  h: 40, label: "72×40 (0.42″)" },
                    { w: 64,  h: 48, label: "64×48 (0.66″)" },
                    { w: 96,  h: 64, label: "96×64" },
                    { w: 84,  h: 48, label: "84×48 (Nokia)" },
                    { w: 128, h: 128, label: "128×128 (1.5″)" },
                  ].map((q) => (
                    <button
                      key={`${q.w}x${q.h}`}
                      type="button"
                      className={`pxm-quick-btn${customW === q.w && customH === q.h ? " on" : ""}`}
                      onClick={() => { setCustomW(q.w); setCustomH(q.h); }}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pxm-custom-actions">
                <button
                  type="button"
                  className="pxm-side-btn pxm-save-btn"
                  onClick={() => {
                    changeResolution(customW, customH);
                    setCustomOpen(false);
                  }}
                >
                  ใช้ขนาดนี้ ({customW} × {customH})
                </button>
                <button
                  type="button"
                  className="pxm-side-btn"
                  onClick={() => setCustomOpen(false)}
                >
                  ยกเลิก
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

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
              <img className="pxm-modal-art" src={thumbnail(saved.hex, screenW, screenH)} alt="ผลงานที่บันทึก" width={192} height={Math.round(192 * (screenH / screenW))} />
              <p style={{ margin: 0, fontSize: 13, color: "var(--dim)" }}>รหัสผลงานสำหรับสั่งทำหรือแฟลชลงชิป ({screenW}×{screenH})</p>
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
                  onClick={() => downloadCHeader(pixels, screenW, screenH, title, saved.code)}
                  title="ดาวน์โหลดไฟล์ C Header (.h)"
                >
                  <PixelIcon name="download" size={14} /> DOWNLOAD .H
                </button>
                <button
                  type="button"
                  className="pxm-side-btn"
                  onClick={() => downloadPng(pixels, screenW, screenH, title, saved.code)}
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
              {galleryError && <p role="alert">{galleryError}</p>}
              <div className="pxm-gallery-grid">
                {filteredGallery.length === 0 && (
                  <div className="pxm-gallery-empty">ไม่พบผลงานที่ตรงกับคำค้นหา</div>
                )}
                {filteredGallery.map((art) => (
                  <div key={art.code}>
                  <button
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
                  {canDelete && (
                    <button
                      type="button"
                      className="pxm-side-btn"
                      disabled={deletingCode !== null}
                      onClick={() => void deleteArtwork(art)}
                      aria-label={`ลบผลงาน ${art.code} ${art.title}`}
                    >
                      {deletingCode === art.code ? "กำลังลบ..." : "ลบผลงาน"}
                    </button>
                  )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
