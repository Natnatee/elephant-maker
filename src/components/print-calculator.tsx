"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CalculatorProfileManager from "./calculator-profile-manager";
import CalculatorMemberGate from "./calculator-member-gate";
import { calculatePrintPrice, defaultPrintOptions, defaultPrintPricing, type PrintOptions, type PrintPricingSettings } from "@/lib/print-calculator-settings";
import { parsePrintProfile, type PrintProfileSettings } from "@/lib/print-profile";
import { useLanguage } from "./language-provider";
import { Icon } from "./icons";
import { calculatorDefaults, getCalculatorProfileById, listPrinters, nozzleChoices, materialChoices } from "@/lib/print-calculator-profiles";
import { formatDuration, formatFileSize, validateModelFile } from "@/lib/print-estimate";
import type { OrcaWasmEstimate } from "@/lib/orcawasm-estimate";
import PrintModelPreview from "./print-model-preview";
import "./print-calculator.css";

const printers = listPrinters();
const defaultChoice = printers.find(p => p.id === calculatorDefaults.printerId)!.choices.find(p => p.nozzle === calculatorDefaults.nozzle && p.material === calculatorDefaults.material)!;
const scales = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5];

export default function PrintCalculator() {
  const { t } = useLanguage();
  const [profileId, setProfileId] = useState(defaultChoice.profileId);
  const profile = useMemo(() => getCalculatorProfileById(profileId), [profileId]);
  const printer = printers.find(p => p.id === profile.printerId)!;
  const [file, setFile] = useState<File | null>(null);
  const [selectedFileInfo, setSelectedFileInfo] = useState<{ name: string; size: number } | null>(null);
  const [scale, setScale] = useState(1);
  const printerDimensions = useMemo(() => {
    const area = profile.machine.printable_area;
    const points = (Array.isArray(area) ? area : String(area).split(",")).map(value => String(value).split("x").map(Number));
    const height = Number(profile.machine.printable_height);
    if (points.length !== 4 || points.some(point => point.length !== 2 || point.some(value => !Number.isFinite(value))) || !Number.isFinite(height)) return undefined;
    return { width: Math.max(...points.map(point => point[0])) - Math.min(...points.map(point => point[0])), depth: Math.max(...points.map(point => point[1])) - Math.min(...points.map(point => point[1])), height };
  }, [profile]);
  const [ironing, setIroning] = useState(true);
  const [printOptions, setPrintOptions] = useState<PrintOptions>({ ...defaultPrintOptions });
  const [pricing, setPricing] = useState<PrintPricingSettings>({ ...defaultPrintPricing });
  const [member, setMember] = useState(false);
  const [profileLoading, setProfileLoading] = useState(true);
  const support = printOptions.supportMode !== "off";
  const savedSettings = useMemo<PrintProfileSettings>(() => ({ version: 1, profileId, ironing, support, printOptions, pricing }), [profileId, ironing, support, printOptions, pricing]);
  const [result, setResult] = useState<OrcaWasmEstimate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const applySettings = useCallback((input: PrintProfileSettings | null) => {
    controller.current?.abort();
    const settings = input ? parsePrintProfile({ name: "profile", settings: input })?.settings : null;
    setProfileId(settings?.profileId ?? defaultChoice.profileId);
    setIroning(settings?.ironing ?? true);
    setPrintOptions(settings?.printOptions ?? { ...defaultPrintOptions, supportMode: settings?.support === false ? "off" : "tree" });
    setPricing(settings?.pricing ?? { ...defaultPrintPricing });
    setResult(null); setError(input && !settings ? "โปรไฟล์นี้ไม่รองรับแล้ว ใช้ค่าเริ่มต้นของระบบแทน" : "");
  }, []);
  const [stage, setStage] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  function reset() { setResult(null); setError(""); }
  function updateOptions(next: Partial<PrintOptions>) { setPrintOptions(previous => { const value = { ...previous, ...next }; return value.infillPercent === 100 ? { ...value, infillPattern: "rectilinear" } : value; }); reset(); }
  function updatePrice(next: Partial<PrintPricingSettings>) { setPricing(previous => ({ ...previous, ...next })); }
  const price = result ? calculatePrintPrice(result.estimatedSeconds, result.grams, pricing) : null;
  const currency = (value: number) => new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB" }).format(value);
  function selectPrinter(id: string) {
    const choices = printers.find(p => p.id === id)!.choices;
    const next = choices.find(p => p.nozzle === profile.nozzle && p.material === profile.material)
      ?? choices.find(p => p.nozzle === 0.4 && p.material === "PLA") ?? choices[0];
    setProfileId(next.profileId); updateOptions({ layerHeight: null });
  }
  function selectNozzle(nozzle: number) {
    const next = printer.choices.find(p => p.nozzle === nozzle && p.material === profile.material)
      ?? printer.choices.find(p => p.nozzle === nozzle)!;
    setProfileId(next.profileId); updateOptions({ layerHeight: null });
  }
  async function estimate() {
    if (!file || controller.current) return;
    const abort = new AbortController(); controller.current = abort;
    reset(); setBusy(true); setStage("loading"); setProgress(null);
    try {
      const { estimateOrcaWasm } = await import("@/lib/orcawasm-estimate");
      if (abort.signal.aborted) return;
      let model = file;
      if (scale !== 1) {
        if (!printerDimensions) throw new Error("Invalid printer build volume.");
        setStage("converting");
        const { loadPrintModelGeometry } = await import("@/lib/print-model-geometry");
        const { modelsToBinaryStl, validateModelFile } = await import("@/lib/print-estimate");
        if (abort.signal.aborted) return;
        const geometry = await loadPrintModelGeometry(file, abort.signal);
        if (abort.signal.aborted) return;
        const stl = modelsToBinaryStl(geometry.positions.map((modelPos, index) => ({ name: String(index), modelPos })), printerDimensions, scale);
        model = new File([stl], "scaled-model.stl", { type: "model/stl" });
        validateModelFile(model);
      }
      if (abort.signal.aborted) return;
      const output = await estimateOrcaWasm(model, { profile, support: printOptions.supportMode, printOptions, ironing, signal: abort.signal,
        onStage: value => { if (!abort.signal.aborted) setStage(value); },
        onProgress: (value, currentStage) => { if (!abort.signal.aborted) { setProgress(value === null ? null : Math.min(100, Math.max(0, value))); setStage(currentStage); } },
      });
      if (!abort.signal.aborted) setResult(output);
    } catch (cause) { if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : t("ประเมินไม่สำเร็จ")); }
    finally { if (controller.current === abort) { controller.current = null; setBusy(false); } }
  }
  const stageLabel = stage === "loading" ? t("กำลังโหลด engine…") : stage === "configuring" ? t("กำลังโหลดโปรไฟล์…") : stage === "converting" || stage === "validating" ? t("กำลังอ่านโมเดล…") : t("กำลังคำนวณเส้นทางพิมพ์…");
  return <div className="print-calculator">
    <header className="calculator-intro"><span className="calculator-eyebrow">3D PRINT ESTIMATOR</span><h1>{t("ประเมินเวลาและราคาพิมพ์ 3D")}</h1><p>{t("เลือกไฟล์และเครื่องพิมพ์ เพื่อประเมินเวลาและน้ำหนักวัสดุก่อนเริ่มงาน")}</p></header>
    <section className="calculator-card" aria-labelledby="calculator-settings">
      <h2 id="calculator-settings">{t("ตั้งค่าการพิมพ์")}</h2>
      <fieldset disabled={busy || profileLoading} className="calculator-fields"><legend className="sr-only">{t("ตั้งค่าการพิมพ์")}</legend>
        <div className="calculator-selects">
          <label>{t("เครื่องพิมพ์")}<select value={profile.printerId} onChange={event => selectPrinter(event.target.value)}>{printers.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
          <label>{t("ขนาดหัวฉีด")}<select value={profile.nozzle} onChange={event => selectNozzle(Number(event.target.value))}>{nozzleChoices.filter(n => printer.choices.some(p => p.nozzle === n)).map(n => <option key={n} value={n}>{n.toFixed(1)} mm</option>)}</select></label>
          <label>{t("วัสดุ")}<select value={profile.material} onChange={event => { setProfileId(printer.choices.find(p => p.nozzle === profile.nozzle && p.material === event.target.value)!.profileId); reset(); }}>{materialChoices.filter(m => printer.choices.some(p => p.nozzle === profile.nozzle && p.material === m)).map(m => <option key={m} value={m}>{m}</option>)}</select></label>
        </div>
        <p className="calculator-profile">{profile.profile.process} · {profile.profile.filament}</p>
        <details className="calculator-print-options calculator-printer-options"><summary>{t("ตัวเลือกการพิมพ์")}</summary>
          <div className="calculator-toggles"><label><input type="checkbox" checked={ironing} onChange={event => { setIroning(event.target.checked); reset(); }} /><span><strong>Ironing</strong><small>All top surfaces</small></span></label></div>
          <div className="calculator-selects">
                  <CalculatorMemberGate locked={!member && !profileLoading}><label>Layer height<select disabled={!member} aria-label="Layer height" value={printOptions.layerHeight ?? ""} onChange={event => updateOptions({ layerHeight: event.target.value === "" ? null : Number(event.target.value) })}><option value="">{t("ตามโปรไฟล์")} ({profile.process.layer_height} mm)</option>{Array.from(new Set([0.25, 0.375, 0.5, 0.625, 0.75].map(r => Number((profile.nozzle * r).toFixed(3))))).map(h => <option key={h} value={h}>{h} mm</option>)}{printOptions.layerHeight !== null && ![0.25, 0.375, 0.5, 0.625, 0.75].some(r => Number((profile.nozzle * r).toFixed(3)) === printOptions.layerHeight) && <option value={printOptions.layerHeight}>{printOptions.layerHeight} mm</option>}</select></label></CalculatorMemberGate>
                  <CalculatorMemberGate locked={!member && !profileLoading}><label>Infill (%)<input disabled={!member} type="number" min={0} max={100} step={1} value={printOptions.infillPercent ?? ""} placeholder={String(profile.process.sparse_infill_density ?? "15%")} onChange={event => updateOptions({ infillPercent: event.target.value === "" ? null : Math.min(100, Math.max(0, Number(event.target.value))) })} /></label></CalculatorMemberGate>
                  <CalculatorMemberGate locked={!member && !profileLoading}><label>Infill pattern<select aria-label="Infill pattern" value={printOptions.infillPattern} disabled={!member || printOptions.infillPercent === 100} onChange={event => updateOptions({ infillPattern: event.target.value as PrintOptions["infillPattern"] })}><option value="default">{t("ตามโปรไฟล์")}</option><option value="grid">Grid</option><option value="gyroid">Gyroid</option><option value="rectilinear">Rectilinear</option></select></label></CalculatorMemberGate>
                  <CalculatorMemberGate locked={!member && !profileLoading}><label>Wall loops<input disabled={!member} type="number" min={1} max={10} step={1} value={printOptions.wallLoops ?? ""} placeholder={String(profile.process.wall_loops ?? "2")} onChange={event => updateOptions({ wallLoops: event.target.value === "" ? null : Math.min(10, Math.max(1, Math.round(Number(event.target.value)))) })} /></label></CalculatorMemberGate>
                  <label>Support<select aria-label="Support" value={printOptions.supportMode} onChange={event => updateOptions({ supportMode: event.target.value as PrintOptions["supportMode"] })}><option value="off">{t("ปิด")}</option><option value="normal">Normal</option><option value="tree">Tree</option></select></label>
                  <CalculatorMemberGate locked={!member && !profileLoading}><label>Brim (mm)<input disabled={!member} type="number" min={0} max={20} step={1} value={printOptions.brimWidth} onChange={event => updateOptions({ brimWidth: Math.min(20, Math.max(0, Number(event.target.value))) })} /></label></CalculatorMemberGate>
                </div><CalculatorMemberGate locked={!member && !profileLoading}><label className="calculator-check"><input type="checkbox" disabled={!member || !support} checked={printOptions.supportOnBuildPlateOnly} onChange={event => updateOptions({ supportOnBuildPlateOnly: event.target.checked })} />{t("สร้าง Support เฉพาะจากฐาน")}</label></CalculatorMemberGate><p className="calculator-hint">{t("ช่องว่างใช้ค่าจากโปรไฟล์เครื่อง · Brim 0 = ปิด · เปลี่ยนค่าพิมพ์ต้องประเมินใหม่")}</p><p className="calculator-hint">{t("Infill 100% ใช้ Rectilinear อัตโนมัติ")}</p></details>
        <label className="calculator-scale">{t("สเกลโมเดล")}<select aria-label={t("สเกลโมเดล")} value={scale} onChange={event => { setScale(Number(event.target.value)); reset(); }}>{scales.map(value => <option key={value} value={value}>×{value}</option>)}</select></label>
        <label className="calculator-file"><Icon name="cube" size={30} /><strong>{t("เลือกไฟล์ STL หรือ 3MF")}</strong><span>{t("สูงสุด 60 MiB · ประมวลผลในเครื่องคุณ ไม่อัปโหลดไฟล์")}</span><input type="file" accept=".stl,.3mf" onChange={event => {
          setFile(null); setSelectedFileInfo(null); reset(); const selected = event.target.files?.[0];
          if (selected) {
            setSelectedFileInfo({ name: selected.name, size: selected.size });
            try { validateModelFile(selected); setFile(selected); } catch (cause) { setError(cause instanceof Error ? cause.message : t("ประเมินไม่สำเร็จ")); }
          }
        }} /></label>
        {selectedFileInfo && <p className="calculator-file-meta" aria-live="polite">{t("ไฟล์ที่เลือก")}: <strong>{selectedFileInfo.name}</strong> ({formatFileSize(selectedFileInfo.size)})</p>}
      </fieldset>
      <p className="calculator-hint">{t("โหลดเฉพาะรูปทรงจาก 3MF ไม่ใช้ค่าพิมพ์หรือสีเดิม จัดกลางฐานโดยไม่หมุน ใช้ได้กับงาน plate เดียว · สเกลมีผลต่อผลประเมิน")}</p>
      {file && <PrintModelPreview file={file} scale={scale} printerDimensions={printerDimensions} />}
      <div className="calculator-actions"><button className="button primary" type="button" disabled={busy || profileLoading || !file} onClick={() => void estimate()}><Icon name="clock" size={20} />{t("ประเมินเวลาพิมพ์")}</button>{busy && <button className="button" type="button" onClick={() => controller.current?.abort()}>{t("ยกเลิก")}</button>}</div>
      {busy && <div className="calculator-progress" role="status"><span>{stageLabel} {progress !== null && `${Math.round(progress)}%`}</span><progress max="100" value={progress ?? undefined} /></div>}
      {error && <div className="calculator-error" role="alert"><strong>{t("ประเมินไม่สำเร็จ")}</strong><p>{t(error)}</p><small>{t("ลองไฟล์ STL หรือโมเดลขนาดเล็กลง และใช้ Chrome หรือ Edge บนคอมพิวเตอร์")}</small></div>}
    </section>
    <section className="calculator-card" aria-labelledby="price-settings"><h2 id="price-settings">{t("ประเมินราคา")}</h2>
      <div className="calculator-selects calculator-rate-select"><label>{t("อัตราค่าพิมพ์ (บาท/นาที)")}<select aria-label={t("อัตราค่าพิมพ์ (บาท/นาที)")} value={pricing.ratePerMinute} disabled={profileLoading} onChange={event => updatePrice({ ratePerMinute: Number(event.target.value) })}>{Array.from({ length: 46 }, (_, i) => (i + 5) / 10).map(rate => <option key={rate} value={rate}>{rate.toFixed(1)}</option>)}{(pricing.ratePerMinute < 0.5 || pricing.ratePerMinute > 5 || Math.round(pricing.ratePerMinute * 10) !== pricing.ratePerMinute * 10) && <option value={pricing.ratePerMinute}>{pricing.ratePerMinute}</option>}</select></label>
      </div>
      <p className="calculator-hint">{t("สูตรมาตรฐาน: เวลาพิมพ์เป็นนาที × อัตราค่าพิมพ์ · เริ่มต้น 1.5 บาท/นาที")}</p>
      <details className="calculator-print-options calculator-advanced-pricing"><summary>Advanced Pricing · {t("สำหรับสมาชิก")}</summary>
        {!member && <p className="calculator-hint">{t("สมัครสมาชิกเพื่อตั้งราคาขั้นสูง · ลิงก์แชร์ยังคำนวณตามค่าของเจ้าของได้")}</p>}
        <CalculatorMemberGate locked={!member && !profileLoading}><fieldset className="calculator-fields" disabled={!member || profileLoading}><label className="calculator-check"><input type="checkbox" checked={pricing.mode === "tiered"} onChange={event => updatePrice({ mode: event.target.checked ? "tiered" : "simple" })} />{t("แยกราคาชั่วโมงแรกและชั่วโมงถัดไป")}</label>
        <div className="calculator-selects"><label>{t("ชั่วโมงแรก (บาท/ชั่วโมง)")}<input type="number" min={0} max={60000} step={1} disabled={pricing.mode !== "tiered"} value={pricing.firstHourRate} onChange={event => updatePrice({ firstHourRate: Math.min(60000, Math.max(0, Number(event.target.value))) })} /></label><label>{t("ชั่วโมงถัดไป (บาท/ชั่วโมง)")}<input type="number" min={0} max={60000} step={1} disabled={pricing.mode !== "tiered"} value={pricing.additionalHourRate} onChange={event => updatePrice({ additionalHourRate: Math.min(60000, Math.max(0, Number(event.target.value))) })} /></label></div>
        <label className="calculator-check"><input type="checkbox" checked={pricing.includeFilament} onChange={event => updatePrice({ includeFilament: event.target.checked })} />{t("รวมต้นทุนเส้น")}</label><div className="calculator-selects"><label>{t("ราคาเส้น (บาท/กิโลกรัม)")}<input type="number" min={0} max={1000000} step={1} disabled={!pricing.includeFilament} value={pricing.filamentPricePerKg} onChange={event => updatePrice({ filamentPricePerKg: Math.min(1000000, Math.max(0, Number(event.target.value))) })} /></label></div></fieldset></CalculatorMemberGate>
        <p className="calculator-hint">{t("คิดตามเวลาที่ใช้จริง ไม่ปัดขึ้นชั่วโมง · ค่าเส้น = น้ำหนักรวมจาก slicer × ราคา/กก. ÷ 1000 · ยังไม่รวมค่าไฟและภาษี")}</p>
      </details>
      {price ? <div className="calculator-price" aria-live="polite"><span>{t("ราคาประเมินรวม")}</span><strong>{currency(price.total)}</strong><p>{t("ค่าพิมพ์")}: {currency(price.time)} · {t("ค่าเส้น")}: {currency(price.filament)}</p><small>{pricing.mode === "tiered" ? t("ใช้ราคาชั่วโมงแรก / ชั่วโมงถัดไป") : `${pricing.ratePerMinute} ${t("บาท/นาที")}`}</small></div> : <p className="calculator-hint">{t("เลือกไฟล์และประเมินเวลาก่อน เพื่อดูราคา")}</p>}
    </section>
    {result && <section className="calculator-card" aria-live="polite"><h2>{t("ผลประเมิน")}</h2><div className="calculator-results"><div><Icon name="clock" size={24} /><span>{t("เวลาพิมพ์โดยประมาณ")}</span><strong>{formatDuration(result.estimatedSeconds)}</strong></div><div><Icon name="cube" size={24} /><span>{t("วัสดุโดยประมาณ")}</span><strong>{result.grams.toFixed(2)} <small>g</small></strong></div></div>
      <p className="calculator-hint">{t("เป็นค่าประมาณ ไม่ใช่เวลาหรือราคาที่รับประกัน ผลจริงขึ้นกับเครื่อง วัสดุ และการตั้งค่า")}</p>
      <details className="calculator-details"><summary>{t("รายละเอียดการประเมิน")}</summary><p>{result.profile}</p><p>{t("จำนวนชั้น")}: {result.layers} · {t("เวลาคำนวณ")}: {(result.elapsedMs / 1000).toFixed(1)} s</p><p>Ironing: {result.ironing ? "All top surfaces" : "OFF"} · Support: {result.support}</p>{result.warnings.map((w, i) => <p key={i}>{w}</p>)}</details>
    </section>}
    <CalculatorProfileManager settings={savedSettings} disabled={busy} onApply={applySettings} onMemberChange={setMember} onLoadingChange={setProfileLoading} />
    <footer className="calculator-footer"><p>{t("ครั้งแรกจะโหลด engine ประมาณ 29 MB อาจใช้เวลาและหน่วยความจำสูงบนมือถือ")}</p><p>OrcaWasm / OrcaSlicer · AGPL · <a href="/orcawasm-test/NOTICE.txt">{t("ซอร์สและใบอนุญาต")}</a></p></footer>
  </div>;
}
