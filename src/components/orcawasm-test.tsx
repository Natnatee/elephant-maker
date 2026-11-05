"use client";

import { useEffect, useRef, useState } from "react";
import { useLanguage } from "./language-provider";
import { compareEstimate, formatDuration } from "@/lib/print-estimate";
import type { OrcaWasmEstimate, OrcaWasmSupport } from "@/lib/orcawasm-estimate";
import "./print-estimate-test.css";

export default function OrcaWasmTest() {
  const { t } = useLanguage();
  const [file, setFile] = useState<File | null>(null);
  const [reference, setReference] = useState<File | null>(null);
  const [ironing, setIroning] = useState(true);
  const [support, setSupport] = useState<OrcaWasmSupport>("tree");
  const [result, setResult] = useState<OrcaWasmEstimate | null>(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState("");
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [time, setTime] = useState(["7", "17", "29"]);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);
  const valid = time.every(x => /^\d*$/.test(x)) && Number(time[1]) < 60 && Number(time[2]) < 60;
  const seconds = valid ? Number(time[0]) * 3600 + Number(time[1]) * 60 + Number(time[2]) : 0;
  const delta = result ? compareEstimate(result.estimatedSeconds, seconds) : null;
  const invalidate = () => { setResult(null); setError(""); };
  async function run() {
    if (!file || abortRef.current) return;
    const abort = new AbortController(); abortRef.current = abort;
    setBusy(true); invalidate(); setPercent(null); setStage("loading");
    try {
      const { estimateOrcaWasm } = await import("@/lib/orcawasm-estimate");
      if (abort.signal.aborted) return;
      const output = await estimateOrcaWasm(file, { referenceFile: reference ?? undefined, support, ironing, signal: abort.signal,
        onStage: value => { if (!abort.signal.aborted) setStage(value); },
        onProgress: (value, valueStage) => { if (!abort.signal.aborted) { setPercent(typeof value === "number" ? Math.max(0, Math.min(100, value)) : null); setStage(valueStage); } },
      });
      if (!abort.signal.aborted) setResult(output);
    } catch (cause) { if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : "OrcaWasm failed"); }
    finally { if (abortRef.current === abort) { abortRef.current = null; setBusy(false); } }
  }
  function download() {
    if (!result) return;
    const blob = new Blob([JSON.stringify({ file: file?.name, reference: reference?.name ?? null, ...result, baselineSeconds: seconds || null, differencePercent: delta }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = "orcawasm-comparison.json"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <div className="print-estimate-test">
    <h1 className="text-3xl font-bold">{t("ทดลองประเมินด้วย OrcaWasm")}</h1>
    <p><a href="/test-print-estimate">{t("กลับไปหน้าทดลอง Three Slicer เดิม")}</a></p>
    <p className="estimate-notice">{t("OrcaWasm เป็นการทดลองแยก ไม่แทนที่ engine เดิม ประมวลผลในเครื่อง ไม่อัปโหลดโมเดลหรือ G-code")}</p>
    <section className="estimate-card">
      <h2>OrcaSlicer 2.4.2 · WASM patch29 · CC2 0.4 mm</h2>
      <p>{t("ค่าเริ่มต้น Generic PETG และ Standard 0.20 mm หากเลือก G-code จะอ่านเฉพาะ config ไม่รันคำสั่งพิมพ์")}</p>
      <label className="estimate-file">{t("เลือกไฟล์ STL หรือ 3MF")}<input type="file" accept=".stl,.3mf" disabled={busy} onChange={event => { setFile(event.target.files?.[0] ?? null); invalidate(); }} /></label>
      <p className="estimate-muted">{t("3MF โหลดเฉพาะรูปทรงและรวมเป็น plate เดียว ไม่ใช้สีหรือค่าพิมพ์ต้นฉบับ จำกัดโมเดล 20 MiB")}</p>
      <label className="estimate-file">{t("G-code อ้างอิงสำหรับใช้ค่าพิมพ์เดียวกัน (ไม่บังคับ)")}<input type="file" accept=".gcode" disabled={busy} onChange={event => { setReference(event.target.files?.[0] ?? null); invalidate(); }} /></label>
      {reference && <button type="button" className="button" disabled={busy} onClick={() => { setReference(null); invalidate(); }}>{t("ไม่ใช้ G-code อ้างอิง")}</button>}
      <label className="estimate-file">{t("ซัพพอร์ตสำหรับการประเมิน")}<select value={support} disabled={busy} onChange={event => { setSupport(event.target.value as OrcaWasmSupport); invalidate(); }}>
        <option value="off">{t("ไม่ใช้ซัพพอร์ต")}</option><option value="normal">{t("ซัพพอร์ตปกติอัตโนมัติ")}</option><option value="tree">{t("ซัพพอร์ตต้นไม้อัตโนมัติ")}</option>
      </select></label>
      <p className="estimate-muted">{t("ตัวเลือกซัพพอร์ตนี้มีผลเหนือ config อ้างอิง ใช้ Textured PEI Plate และจัดโมเดลกลางฐานโดยไม่ย่อขยาย")}</p>
      <label style={{ display: "flex", alignItems: "center", gap: 10, margin: "16px 0" }}>
        <input type="checkbox" checked={ironing} disabled={busy} onChange={event => { setIroning(event.target.checked); invalidate(); }} />
        Ironing: All top surfaces
      </label>
      <p className="estimate-muted">{t("รีดทุกผิวด้านบน รวมเวลาและวัสดุในผลประเมิน ตัวเลือกนี้ใช้แทนค่า ironing จาก G-code อ้างอิง")}</p>
      <div className="estimate-buttons"><button type="button" className="button primary" disabled={!file || busy} onClick={() => void run()}>{t("ประเมินด้วย OrcaWasm")}</button>
        {busy && <button type="button" className="button" onClick={() => abortRef.current?.abort()}>{t("ยกเลิก")}</button>}</div>
      {busy && <div role="status"><p>{stage} {percent === null ? "" : `${percent.toFixed(0)}%`}</p><progress max="100" value={percent ?? undefined} /></div>}
      {error && <p className="estimate-error" role="alert">{error}</p>}
      <p className="estimate-muted">{t("ใช้ Chrome หรือ Edge บนคอมพิวเตอร์ โหลด engine ประมาณ 29 MB ครั้งแรก และอาจใช้ RAM สูง")}</p>
    </section>
    {result && <section className="estimate-card" aria-live="polite"><h2>{t("ผลประเมินบนเบราว์เซอร์")}</h2>
      <div className="estimate-metrics"><div><span>{t("เวลาพิมพ์")}</span><strong>{formatDuration(result.estimatedSeconds)}</strong></div><div><span>{t("วัสดุโดยประมาณ")}</span><strong>{result.grams.toFixed(2)} g</strong></div><div><span>{t("จำนวนชั้น")}</span><strong>{result.layers}</strong></div></div>
      <p className="estimate-muted">{result.engineVersion} · {(result.elapsedMs / 1000).toFixed(1)} s · Support: {result.support} · Ironing: {result.ironing ? "All top surfaces" : "OFF"}</p>
      <details><summary>{t("โปรไฟล์และข้อจำกัดของผลนี้")}</summary><p>{result.profile}</p>{result.warnings.map((warning, i) => <p key={i} className="estimate-muted">{warning}</p>)}</details>
    </section>}
    <section className="estimate-card"><h2>{t("เทียบกับ ELEGOO Slicer")}</h2><p>{t("เวลาอ้างอิงเริ่มต้นจากไฟล์ของคุณ 7 ชั่วโมง 17 นาที 29 วินาที เปลี่ยนได้เมื่อทดสอบงานอื่น")}</p>
      <div className="estimate-time-inputs">{[t("ชั่วโมง"),t("นาที"),t("วินาที")].map((label, i) => <label key={label}>{label}<input type="number" min="0" max={i ? 59 : undefined} step="1" value={time[i]} onChange={event => setTime(values => values.map((value, j) => i === j ? event.target.value : value))} /></label>)}</div>
      {!valid && <p role="alert">{t("กรอกเวลาเป็นจำนวนเต็ม นาทีและวินาทีต้องอยู่ระหว่าง 0–59")}</p>}
      {delta !== null && <div className="estimate-comparison"><strong>{delta > 0 ? "+" : ""}{delta.toFixed(2)}%</strong><p>{t("ค่าบวก = เว็บประเมินนานกว่า ELEGOO • ค่าลบ = เว็บประเมินสั้นกว่า")}</p></div>}
      <button type="button" className="button" disabled={!result || delta === null} onClick={download}>{t("ดาวน์โหลดผลเปรียบเทียบ JSON")}</button>
    </section>
    <p className="estimate-muted">OrcaWasm / OrcaSlicer · AGPL · <a href="/orcawasm-test/NOTICE.txt">{t("ซอร์สและใบอนุญาต")}</a></p>
  </div>;
}
