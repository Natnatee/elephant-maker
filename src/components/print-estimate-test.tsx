"use client";

import { useEffect, useRef, useState } from "react";
import { compareEstimate, formatDuration, validateModelFile } from "@/lib/print-estimate";
import referenceProfile from "@/assets/print-estimate-profile.json";
import type { PrintEstimate, EstimateSupport as SupportMode } from "@/lib/print-estimate-engine";
import { useLanguage } from "./language-provider";
import "./print-estimate-test.css";

export default function PrintEstimateTest() {
  const { t } = useLanguage();
  const [file, setFile] = useState<File | null>(null);
  const [support, setSupport] = useState<SupportMode>("normal");
  const [result, setResult] = useState<PrintEstimate | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const [baseline, setBaseline] = useState(["", "", ""]);
  const [slicerVersion, setSlicerVersion] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const validBaseline = baseline.every(value => value === "" || /^\d+$/.test(value)) && Number(baseline[1]) < 60 && Number(baseline[2]) < 60;
  const baselineSeconds = validBaseline ? Number(baseline[0]) * 3600 + Number(baseline[1]) * 60 + Number(baseline[2]) : 0;
  const difference = result ? compareEstimate(result.estimatedSeconds, baselineSeconds) : null;
  async function estimate() {
    if (!file || controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true); setError(""); setResult(null); setProgress(0); setStage(t("กำลังโหลด engine…"));
    try {
      const { estimatePrint } = await import("@/lib/print-estimate-engine");
      if (abort.signal.aborted) return;
      const output = await estimatePrint(file, { signal: abort.signal, support,
        onProgress: (done, total) => { if (!abort.signal.aborted) setProgress(total > 0 ? Math.min(100, Math.max(0, done / total * 100)) : 0); },
        onStage: value => { if (!abort.signal.aborted) setStage(value === "slicing" ? t("กำลังคำนวณเส้นทางพิมพ์…") : value === "loading" ? t("กำลังอ่านโมเดล…") : t("กำลังโหลดโปรไฟล์…")); },
      });
      if (!abort.signal.aborted) { setResult(output); setProgress(100); }
    } catch (cause) {
      if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : "Unable to estimate this model.");
    } finally {
      if (controller.current === abort) { controller.current = null; setBusy(false); }
    }
  }
  function downloadReport() {
    if (!result || !file) return;
    const report = { file: file.name, fileBytes: file.size, engine: "three-slicer@0.4.1 (single-thread)", ...result, baselineSeconds: baselineSeconds || null, differencePercent: difference, slicerVersion, comparedAt: new Date().toISOString() };
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = "print-estimate-comparison.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <div className="print-estimate-test">
    <p className="estimate-notice">{t("ทดลองเท่านั้น ไม่ใช่ราคาหรือเวลารับประกัน ไฟล์โมเดลประมวลผลในเครื่องคุณ ไม่อัปโหลดไปเซิร์ฟเวอร์")}</p>
    <section className="estimate-card">
      <h2>{t("โปรไฟล์ทดสอบ")}</h2>
      <p><strong>{referenceProfile.profile.printer} · {referenceProfile.profile.filament}</strong></p>
      <p>Standard 0.20 mm · Infill 15% rectilinear · 2 walls</p>
      <p className="estimate-muted">{t("ใช้โปรไฟล์อ้างอิงจาก OrcaSlicer ไม่ใช่โปรไฟล์ที่ export จากเครื่องคุณ จัดโมเดลลงฐานโดยไม่หมุนหรือย่อขยาย")}</p>
      <label className="estimate-file">{t("ซัพพอร์ตสำหรับการประเมิน")}
        <select value={support} disabled={busy} onChange={event => { setSupport(event.target.value as SupportMode); setResult(null); setError(""); }}>
          <option value="off">{t("ไม่ใช้ซัพพอร์ต")}</option>
          <option value="normal">{t("ซัพพอร์ตปกติอัตโนมัติ")}</option>
          <option value="tree">{t("ซัพพอร์ตต้นไม้อัตโนมัติ")}</option>
        </select>
      </label>
      <p className="estimate-muted">{t("สร้างซัพพอร์ตใหม่ด้วย engine นี้ ไม่ใช้ support painting จากไฟล์เดิม เวลาและวัสดุจะรวมซัพพอร์ตที่สร้างได้")}</p>
      <label className="estimate-file">{t("เลือกไฟล์ STL หรือ 3MF")}
        <input type="file" accept=".stl,.3mf" disabled={busy} onChange={event => {
          const selected = event.target.files?.[0] ?? null;
          setResult(null); setError(""); setFile(null);
          if (selected) { try { validateModelFile(selected); setFile(selected); } catch (cause) { setError(cause instanceof Error ? cause.message : "Invalid file."); } }
        }} />
      </label>
      <p className="estimate-muted">{t("สูงสุด 60 MiB / 1,500,000 สามเหลี่ยม • STL ใช้หน่วย mm • 3MF project อ่านเฉพาะรูปทรง ใช้โปรไฟล์ CC2 ของเว็บ ไม่ใช้ค่าพิมพ์หรือสีเดิม")}</p>
      <div className="estimate-buttons">
        <button type="button" className="button primary" disabled={!file || busy} onClick={() => void estimate()}>{t("ประเมินเวลาพิมพ์")}</button>
        {busy && <button type="button" className="button" onClick={() => { controller.current?.abort(); }}>{t("ยกเลิก")}</button>}
      </div>
      {busy && <div role="status"><p>{stage} {Math.round(progress)}%</p><progress max="100" value={progress} /></div>}
      {error && <p className="estimate-error" role="alert">{t("ประเมินไม่สำเร็จ")}: {error}</p>}
    </section>
    {result && <section className="estimate-card" aria-live="polite">
      <h2>{t("ผลประเมินบนเบราว์เซอร์")}</h2>
      <div className="estimate-metrics"><div><span>{t("เวลาพิมพ์")}</span><strong>{formatDuration(result.estimatedSeconds)}</strong></div><div><span>{t("วัสดุโดยประมาณ")}</span><strong>{result.grams.toFixed(2)} g</strong></div><div><span>{t("จำนวนชั้น")}</span><strong>{result.layers}</strong></div></div>
      <p className="estimate-muted">three-slicer 0.4.1 · single-thread · {t("เวลาคำนวณ")}: {(result.elapsedMs / 1000).toFixed(1)} s</p>
      <details><summary>{t("โปรไฟล์และข้อจำกัดของผลนี้")}</summary>
        <p>Support: {result.support}</p>
        <ul><li>{result.profile.printer}</li><li>{result.profile.process}</li><li>{result.profile.filament}</li></ul>
        <p>{t("engine ยังใช้ค่าจากโปรไฟล์ได้ไม่ครบ และอาจไม่รวมเวลาอุ่นเครื่องหรือ calibration เหมือนโปรแกรมต้นฉบับ")}</p>
        {result.warnings.map((warning, index) => <p key={index} className="estimate-muted">{warning}</p>)}
        <p className="estimate-muted">Ignored: {result.ignoredSettings.join(", ") || "—"}</p>
        <p className="estimate-muted">Skipped: {result.skippedSettings.join(", ") || "—"}</p>
      </details>
    </section>}
    <section className="estimate-card">
      <h2>{t("เทียบกับ ELEGOO Slicer")}</h2>
      <p>{t("ใช้ไฟล์ ขนาด ทิศทาง จำนวนชิ้น และค่าพิมพ์เดียวกัน แล้วกรอกเวลาจาก ELEGOO Slicer")}</p>
      <div className="estimate-time-inputs">{[t("ชั่วโมง"), t("นาที"), t("วินาที")].map((label, index) => <label key={index}>{label}<input type="number" min="0" max={index ? 59 : undefined} step="1" value={baseline[index]} onChange={event => setBaseline(values => values.map((value, i) => i === index ? event.target.value : value))} /></label>)}</div>
      <label className="estimate-version">{t("เวอร์ชัน ELEGOO Slicer / หมายเหตุ")}<input value={slicerVersion} maxLength={200} onChange={event => setSlicerVersion(event.target.value)} /></label>
      {!validBaseline && <p role="alert">{t("กรอกเวลาเป็นจำนวนเต็ม นาทีและวินาทีต้องอยู่ระหว่าง 0–59")}</p>}
      {difference !== null && <div className="estimate-comparison" role="status"><strong>{difference > 0 ? "+" : ""}{difference.toFixed(2)}%</strong><p>{t("ค่าบวก = เว็บประเมินนานกว่า ELEGOO • ค่าลบ = เว็บประเมินสั้นกว่า")}</p><small>(Web − ELEGOO) / ELEGOO × 100</small></div>}
      <button type="button" className="button" disabled={!result || difference === null} onClick={downloadReport}>{t("ดาวน์โหลดผลเปรียบเทียบ JSON")}</button>
    </section>
    <p className="estimate-muted">{t("ใช้ Three Slicer ภายใต้ AGPL-3.0-or-later")}: <a href="/print-estimate/manifest.json" target="_blank" rel="noreferrer">{t("ซอร์สและใบอนุญาต")}</a> · <a href="https://github.com/kimgh06/Three_Slicer" target="_blank" rel="noreferrer">Upstream</a></p>
  </div>;
}
