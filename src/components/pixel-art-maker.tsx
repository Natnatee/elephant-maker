"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PixelIcon, type PixelIconName } from "./pixel-icons";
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
  | { kind: "draw"; last: Pt; color: number; buf: Uint8Array }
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
      { id: "select", icon: "select", name: "ครอบ / ย้าย", key: "M" },
      { id: "rect", icon: "rect", name: "สี่เหลี่ยม", key: "R" },
      { id: "rectFill", icon: "rectFill", name: "สี่เหลี่ยมทึบ" },
      { id: "circle", icon: "circle", name: "วงรี", key: "O" },
      { id: "circleFill", icon: "circleFill", name: "วงรีทึบ" },
    ],
  },
];
const TOOL_NAME = Object.fromEntries(TOOL_GROUPS.flatMap((g) => g.tools.map((t) => [t.id, t.name]))) as Record<Tool, string>;
const KEYMAP: Record<string, Tool> = { b: "pencil", e: "eraser", g: "fill", t: "text", l: "line", m: "select", r: "rect", o: "circle" };

// ---------- pixel helpers ----------
const plot = (b: Uint8Array, x: number, y: number, c: number) => {
  if (x >= 0 && x < W && y >= 0 && y < H) b[y * W + x] = c;
};
function line(b: Uint8Array, x0: number, y0: number, x1: number, y1: number, c: number) {
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    plot(b, x0, y0, c);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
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

// SSD1306 page layout: 8 pages x 128 columns, bit0 = top pixel of the page.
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
    img.data[o] = g[i] ? 0x5e : 5;
    img.data[o + 1] = g[i] ? 0xf2 : 8;
    img.data[o + 2] = g[i] ? 0xff : 12;
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL();
  thumbCache.set(hex, url);
  return url;
}
const pad3 = (n: number) => String(n).padStart(3, "0");

// ---------- component ----------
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
  const [zoom, setZoom] = useState(6);
  const [dots, setDots] = useState(true);
  const [hover, setHover] = useState<Pt | null>(null);
  const [selection, setSelection] = useState<Box | null>(null);
  const [text, setText] = useState("HELLO");
  const [textSize, setTextSize] = useState(1);

  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ code: string; hex: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [recent, setRecent] = useState<Artwork[]>([]);
  const [dropOpen, setDropOpen] = useState(false);
  const [searchCode, setSearchCode] = useState("");
  const [loadedCode, setLoadedCode] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "info"; text: string } | null>(null);

  const view = preview ?? pixels;
  const litCount = useMemo(() => view.reduce((sum, v) => sum + v, 0), [view]);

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
    if (selection) rect(next, { x: selection.x, y: selection.y }, { x: selection.x + selection.w - 1, y: selection.y + selection.h - 1 }, true, 0);
    else next.fill(0);
    commit(next);
  }, [pixels, selection, commit]);

  // ---------- data ----------
  const loadRecent = useCallback(async () => {
    try {
      const json = await (await fetch("/api/pixel-art")).json();
      if (json.ok && Array.isArray(json.items)) setRecent(json.items);
    } catch { /* list is optional */ }
  }, []);

  const applyArtwork = useCallback((art: Pick<Artwork, "code" | "title" | "bitmap_hex">) => {
    commit(fromHex(art.bitmap_hex));
    setSelection(null);
    setTitle(art.title ?? "");
    setLoadedCode(art.code);
    setMessage({ tone: "info", text: `เปิดผลงาน #${art.code} แล้ว — วาดต่อแล้วบันทึกจะได้รหัสใหม่` });
  }, [commit]);

  const loadByCode = useCallback(async (raw: string) => {
    const digits = raw.replace(/\D/g, "");
    if (!digits) return;
    const code = digits.slice(-5).padStart(5, "0");
    setMessage(null);
    try {
      const json = await (await fetch(`/api/pixel-art?code=${code}`)).json();
      if (json.ok && json.item) applyArtwork(json.item);
      else setMessage({ tone: "error", text: json.error ?? "ไม่พบผลงานรหัสนี้" });
    } catch {
      setMessage({ tone: "error", text: "โหลดผลงานไม่สำเร็จ" });
    }
  }, [applyArtwork]);

  useEffect(() => {
    let unmounted = false;
    async function init() {
      try {
        const json = await (await fetch("/api/pixel-art")).json();
        if (!unmounted && json.ok && Array.isArray(json.items)) setRecent(json.items);
      } catch { /* list is optional */ }
      const code = new URLSearchParams(window.location.search).get("code");
      if (code) {
        const digits = code.replace(/\D/g, "");
        if (digits) {
          const cleanCode = digits.slice(-5).padStart(5, "0");
          try {
            const json = await (await fetch(`/api/pixel-art?code=${cleanCode}`)).json();
            if (!unmounted && json.ok && json.item) {
              applyArtwork(json.item);
            }
          } catch { /* optional */ }
        }
      }
    }
    void init();
    return () => { unmounted = true; };
  }, [applyArtwork]);

  useEffect(() => {
    if (!dropOpen) return;
    const close = (e: PointerEvent) => {
      if (dropRef.current && !dropRef.current.contains(e.target as Node)) setDropOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [dropOpen]);

  const save = async () => {
    if (!litCount) {
      setMessage({ tone: "error", text: "จอยังว่างอยู่ ลองวาดอะไรสักหน่อยก่อนบันทึก" });
      return;
    }
    setSaving(true);
    setMessage(null);
    const hex = toHex(pixels);
    try {
      const res = await fetch("/api/pixel-art", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bitmap_hex: hex, title: title.trim() }),
      });
      const json = await res.json();
      if (json.ok && json.code) {
        setSaved({ code: json.code, hex });
        setCopied(false);
        setLoadedCode(json.code);
        void loadRecent();
      } else setMessage({ tone: "error", text: json.error ?? "บันทึกไม่สำเร็จ" });
    } catch {
      setMessage({ tone: "error", text: "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้" });
    } finally {
      setSaving(false);
    }
  };

  // ---------- keyboard ----------
  const keyActions = useRef({ undo, redo, invert, clear, setTool, selection, setSelection });
  useEffect(() => {
    keyActions.current = { undo, redo, invert, clear, setTool, selection, setSelection };
  }, [undo, redo, invert, clear, setTool, selection, setSelection]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable]")) return;
      const a = keyActions.current;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); if (e.shiftKey) a.redo(); else a.undo(); return; }
      if ((e.ctrlKey || e.metaKey) && k === "y") { e.preventDefault(); a.redo(); return; }
      if ((e.ctrlKey || e.metaKey) && k === "a") { e.preventDefault(); a.setTool("select"); a.setSelection({ x: 0, y: 0, w: W, h: H }); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === "escape") a.setSelection(null);
      else if ((k === "delete" || k === "backspace") && a.selection) { e.preventDefault(); a.clear(); }
      else if (k === "i") a.invert();
      else if (KEYMAP[k]) a.setTool(KEYMAP[k]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---------- pointer ----------
  const toPt = (e: React.PointerEvent<HTMLCanvasElement>): Pt => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(W - 1, Math.floor(((e.clientX - r.left) / r.width) * W))),
      y: Math.max(0, Math.min(H - 1, Math.floor(((e.clientY - r.top) / r.height) * H))),
    };
  };

  const shapeInto = (buf: Uint8Array, a: Pt, z: Pt, c: number) => {
    if (tool === "line") line(buf, a.x, a.y, z.x, z.y, c);
    else if (tool === "rect" || tool === "rectFill") rect(buf, a, z, tool === "rectFill", c);
    else ellipse(buf, a, z, tool === "circleFill", c);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toPt(e);
    const color = e.button === 2 ? 0 : 1; // right click draws "off"

    if (tool === "fill") { const b = new Uint8Array(pixels); flood(b, p.x, p.y, color); commit(b); return; }
    if (tool === "text") { const b = new Uint8Array(pixels); stampText(b, p.x, p.y, text, textSize, color); commit(b); return; }
    if (tool === "select") {
      if (selection && inBox(p, selection)) {
        const base = new Uint8Array(pixels);
        const lifted = new Uint8Array(selection.w * selection.h);
        for (let j = 0; j < selection.h; j++)
          for (let i = 0; i < selection.w; i++) {
            const x = selection.x + i, y = selection.y + j;
            if (x < W && y < H) { lifted[j * selection.w + i] = base[y * W + x]; base[y * W + x] = 0; }
          }
        dragRef.current = { kind: "move", start: p, origin: selection, base, lifted, buf: new Uint8Array(pixels) };
      } else {
        setSelection(null);
        dragRef.current = { kind: "select", start: p };
      }
      return;
    }
    if (tool === "pencil" || tool === "eraser") {
      const c = tool === "eraser" ? 0 : color;
      const buf = new Uint8Array(pixels);
      plot(buf, p.x, p.y, c);
      dragRef.current = { kind: "draw", last: p, color: c, buf };
      setPreview(new Uint8Array(buf));
      return;
    }
    const buf = new Uint8Array(pixels);
    shapeInto(buf, p, p, color);
    dragRef.current = { kind: "shape", start: p, color, buf };
    setPreview(buf);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = toPt(e);
    setHover((h) => (h && h.x === p.x && h.y === p.y ? h : p));
    const d = dragRef.current;
    if (!d) return;
    if (d.kind === "draw") {
      line(d.buf, d.last.x, d.last.y, p.x, p.y, d.color);
      d.last = p;
      setPreview(new Uint8Array(d.buf));
    } else if (d.kind === "shape") {
      const end = e.shiftKey && tool !== "line" ? constrain(d.start, p) : p;
      const buf = new Uint8Array(pixels);
      shapeInto(buf, d.start, end, d.color);
      d.buf = buf;
      setPreview(buf);
    } else if (d.kind === "select") {
      setSelection(normBox(d.start, p));
    } else {
      const box = { ...d.origin, x: d.origin.x + p.x - d.start.x, y: d.origin.y + p.y - d.start.y };
      const buf = new Uint8Array(d.base);
      for (let j = 0; j < box.h; j++)
        for (let i = 0; i < box.w; i++) if (d.lifted[j * box.w + i]) plot(buf, box.x + i, box.y + j, 1);
      d.buf = buf;
      setSelection(box);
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

  // ---------- render ----------
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const gap = dots && zoom >= 4 ? 1 : 0;
    const s = zoom - gap;
    ctx.fillStyle = "#04070b";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (gap) {
      ctx.fillStyle = "#0b1620";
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
      } else if (tool !== "select") {
        ctx.strokeStyle = "#ffcc33";
        ctx.lineWidth = 2;
        ctx.strokeRect(hover.x * zoom + 1, hover.y * zoom + 1, zoom - 2, zoom - 2);
      }
    }
  }, [view, hover, zoom, dots, tool, text, textSize]);

  useEffect(() => {
    const ctx = miniRef.current?.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(W, H);
    for (let i = 0; i < N; i++) {
      const o = i * 4, on = view[i];
      img.data[o] = on ? 0x5e : 4;
      img.data[o + 1] = on ? 0xf2 : 7;
      img.data[o + 2] = on ? 0xff : 11;
      img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [view]);

  const copyCode = async () => {
    if (!saved) return;
    try { await navigator.clipboard.writeText(saved.code); setCopied(true); } catch { /* clipboard blocked */ }
  };

  const loaded = recent.find((r) => r.code === loadedCode);

  return (
    <div className="pxm">
      <header className="pxm-head">
        <div className="pxm-title">
          <span className="pxm-logo"><PixelIcon name="heart" size={28} /></span>
          <h1>PIXEL ART MAKER</h1>
          <span className="pxm-chip">128×64 OLED</span>
        </div>
        <p>วาดหน้าจอให้หุ่นจิ๋วของคุณ บันทึกแล้วรับ <b>รหัส 5 หลัก</b> ไว้สั่งทำหรือแฟลชลงบอร์ดได้ทันที — ไม่ต้องล็อกอิน</p>
      </header>

      <div className="pxm-device">
        {/* ---------- tools ---------- */}
        <aside className="pxm-tools" aria-label="เครื่องมือวาด">
          {TOOL_GROUPS.map((group) => (
            <div key={group.label} className="pxm-group">
              <div className="pxm-label">{group.label}</div>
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
                    <PixelIcon name={t.icon} size={24} />
                  </button>
                ))}
              </div>
            </div>
          ))}
          <div className="pxm-group">
            <div className="pxm-label">EDIT</div>
            <div className="pxm-tool-grid">
              <button type="button" className="pxm-tool" data-tip="ย้อนกลับ · Ctrl+Z" aria-label="ย้อนกลับ" onClick={undo} disabled={!past.length}><PixelIcon name="undo" /></button>
              <button type="button" className="pxm-tool" data-tip="ทำซ้ำ · Ctrl+Y" aria-label="ทำซ้ำ" onClick={redo} disabled={!future.length}><PixelIcon name="redo" /></button>
              <button type="button" className="pxm-tool" data-tip="สลับสี · I" aria-label="สลับสี" onClick={invert}><PixelIcon name="invert" /></button>
              <button type="button" className="pxm-tool danger" data-tip={selection ? "ลบส่วนที่ครอบ · Del" : "ล้างจอ"} aria-label="ล้างจอ" onClick={clear}><PixelIcon name="trash" /></button>
            </div>
          </div>
        </aside>

        {/* ---------- stage ---------- */}
        <section className="pxm-stage">
          <div className="pxm-bar">
            <label className="pxm-template">
              <span className="pxm-label">TEMPLATE</span>
              <select className="pxm-select" defaultValue="oled-128x64" aria-label="แม่แบบหน้าจอ">
                <option value="oled-128x64">OLED 0.96″ · 128 × 64</option>
                <option disabled>OLED 0.91″ · 128 × 32 (เร็วๆ นี้)</option>
              </select>
            </label>
            <div className="pxm-bar-right">
              <div className="pxm-zoom" role="group" aria-label="ซูม">
                <button type="button" className="pxm-mini" onClick={() => setZoom((z) => Math.max(3, z - 1))} aria-label="ซูมออก"><PixelIcon name="minus" size={16} /></button>
                <span className="pxm-zoom-val">{zoom}×</span>
                <button type="button" className="pxm-mini" onClick={() => setZoom((z) => Math.min(9, z + 1))} aria-label="ซูมเข้า"><PixelIcon name="plus" size={16} /></button>
              </div>
              <button type="button" className={`pxm-mini wide${dots ? " on" : ""}`} onClick={() => setDots((v) => !v)} aria-pressed={dots}>
                <PixelIcon name="grid" size={16} /> <span>DOTS</span>
              </button>
            </div>
          </div>

          {tool === "text" && (
            <div className="pxm-options">
              <span className="pxm-label">TEXT</span>
              <input className="pxm-input slim" value={text} maxLength={21} onChange={(e) => setText(e.target.value)} placeholder="พิมพ์ภาษาอังกฤษ / ตัวเลข" aria-label="ข้อความ" />
              <div className="pxm-seg" role="group" aria-label="ขนาดตัวอักษร">
                {[1, 2, 3].map((n) => (
                  <button key={n} type="button" className={textSize === n ? "on" : ""} onClick={() => setTextSize(n)}>{n}×</button>
                ))}
              </div>
              <span className="pxm-hint">คลิกบนจอเพื่อวางข้อความ</span>
            </div>
          )}
          {tool !== "text" && (
            <div className="pxm-options">
              <span className="pxm-label">{TOOL_NAME[tool]}</span>
              <span className="pxm-hint">
                {tool === "select"
                  ? "ลากเพื่อครอบ · ลากในกรอบเพื่อย้าย · Del ลบ · I สลับสี · Esc ยกเลิก"
                  : "คลิกซ้าย = จุดติด · คลิกขวา = จุดดับ" + (tool.startsWith("rect") || tool.startsWith("circle") ? " · กด Shift ให้ได้สัดส่วนเท่ากัน" : "")}
              </span>
            </div>
          )}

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

          <div className="pxm-status">
            <span>X {hover ? pad3(hover.x) : "---"}</span>
            <span>Y {hover ? pad3(hover.y) : "---"}</span>
            <span className="grow" />
            <span>ON {String(litCount).padStart(4, "0")}</span>
            <span>1024 B</span>
          </div>
        </section>

        {/* ---------- side ---------- */}
        <aside className="pxm-side">
          <div className="pxm-panel">
            <div className="pxm-panel-title">PREVIEW</div>
            <div className="pxm-panel-body">
              <div className="pxm-mini-screen">
                <canvas ref={miniRef} width={W} height={H} />
              </div>
              <p className="pxm-note">หน้าตาตอนแสดงบนจอจริง (ไม่มีเส้นตาราง)</p>
            </div>
          </div>

          <div className="pxm-panel">
            <div className="pxm-panel-title">SAVE</div>
            <div className="pxm-panel-body">
              <input className="pxm-input" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="ตั้งชื่อผลงาน (ไม่บังคับ)" aria-label="ชื่อผลงาน" />
              <button type="button" className="pxm-btn" onClick={save} disabled={saving}>
                <PixelIcon name="save" size={18} /> {saving ? "SAVING..." : "SAVE & GET CODE"}
              </button>
              <p className="pxm-note">บันทึกแล้วแก้ไข/ลบไม่ได้ ทุกครั้งที่บันทึกจะได้รหัสใหม่</p>
            </div>
          </div>

          <div className="pxm-panel">
            <div className="pxm-panel-title">OPEN</div>
            <div className="pxm-panel-body">
              <div className="pxm-search">
                <input
                  className="pxm-input code"
                  value={searchCode}
                  inputMode="numeric"
                  maxLength={5}
                  onChange={(e) => setSearchCode(e.target.value.replace(/\D/g, ""))}
                  onKeyDown={(e) => { if (e.key === "Enter") void loadByCode(searchCode); }}
                  placeholder="00001"
                  aria-label="รหัสผลงาน 5 หลัก"
                />
                <button type="button" className="pxm-btn ghost square" onClick={() => loadByCode(searchCode)} aria-label="เปิดผลงาน">
                  <PixelIcon name="search" size={18} />
                </button>
              </div>

              <div className="pxm-drop" ref={dropRef}>
                <button type="button" className="pxm-drop-btn" onClick={() => setDropOpen((v) => !v)} aria-expanded={dropOpen}>
                  <span>{loaded ? `#${loaded.code} ${loaded.title || "ไม่มีชื่อ"}` : "ผลงานล่าสุด"}</span>
                  <PixelIcon name="chevron" size={16} />
                </button>
                {dropOpen && (
                  <ul className="pxm-drop-list" role="listbox">
                    {recent.length === 0 && <li className="pxm-empty">ยังไม่มีผลงาน — เป็นคนแรกเลย!</li>}
                    {recent.map((art) => (
                      <li key={art.code}>
                        <button type="button" onClick={() => { applyArtwork(art); setDropOpen(false); }}>
                          {/* eslint-disable-next-line @next/next/no-img-element -- generated data URL */}
                          <img src={thumbnail(art.bitmap_hex)} alt="" width={W} height={H} />
                          <span className="pxm-drop-meta">
                            <b>#{art.code}</b>
                            <span>{art.title || "ไม่มีชื่อ"}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>

          {message && <div className={`pxm-toast ${message.tone}`}>{message.text}</div>}
        </aside>
      </div>

      {saved && (
        <div className="pxm-modal" onClick={() => setSaved(null)}>
          <div className="pxm-modal-card" role="dialog" aria-modal="true" aria-label="บันทึกสำเร็จ" onClick={(e) => e.stopPropagation()}>
            <div className="pxm-panel-title">
              SAVED!
              <button type="button" className="pxm-x" onClick={() => setSaved(null)} aria-label="ปิด"><PixelIcon name="close" size={14} /></button>
            </div>
            <div className="pxm-modal-body">
              {/* eslint-disable-next-line @next/next/no-img-element -- generated data URL */}
              <img className="pxm-modal-art" src={thumbnail(saved.hex)} alt="ผลงานที่บันทึก" width={W * 2} height={H * 2} />
              <p>รหัสผลงานของคุณ</p>
              <div className="pxm-digits" aria-label={`รหัส ${saved.code}`}>
                {saved.code.split("").map((d, i) => <span key={i} style={{ animationDelay: `${i * 70}ms` }}>{d}</span>)}
              </div>
              <div className="pxm-modal-actions">
                <button type="button" className="pxm-btn" onClick={copyCode}><PixelIcon name="copy" size={18} /> {copied ? "COPIED!" : "COPY CODE"}</button>
                <button type="button" className="pxm-btn ghost" onClick={() => setSaved(null)}>วาดต่อ</button>
              </div>
              <p className="pxm-note">แจ้งรหัสนี้ตอนสั่งซื้อ หรือใช้เปิดดูผลงานได้ทุกเมื่อ</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
