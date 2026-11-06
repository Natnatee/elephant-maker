"use client";

/* eslint-disable @next/next/no-img-element -- Private upload URLs redirect to signed images with variable dimensions. */

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { useLanguage, T } from "@/components/language-provider";
import { ProjectDocument } from "./project-document";
import { deployStagedSubmission, referencedAssetIds, stageAsset, type LocalAsset } from "@/lib/submission-staging";
import type { FirmwareDepositOptions } from "@/lib/firmware-deposit";
import { saveSubmission, uploadSubmissionAsset } from "@/lib/submission-client";
import { PROJECT_TAGS, projectAssetUrl, type AssetKind, type ContactChannel, type SubmissionDocument, type SubmissionRecord } from "@/lib/submission-types";
import { parseVideoUrl } from "@/lib/video";
import { isSalePrice, formatSalePrice } from "@/lib/project-sale";
import { ContactIcon } from "./contact-icon";
import FirmwareReadback from "./firmware-readback";
import "./submit-form.css";

const channels: { value: ContactChannel; label: string }[] = [
  { value: "line", label: "LINE" },
  { value: "email", label: "อีเมล" },
  { value: "facebook", label: "Facebook" },
  { value: "phone", label: "โทรศัพท์" },
  { value: "github", label: "GitHub" },
];
const accepts: Record<AssetKind, string> = { image: ".jpg,.jpeg,.png,.webp", firmware: ".bin", model: ".stl,.3mf,.zip", document: ".pdf,application/pdf" };

export default function SubmitForm({ initial }: { initial: SubmissionRecord }) {
  const router = useRouter();
  const { t, locale } = useLanguage();
  const tagLabel = (tag: string) => PROJECT_TAGS.some(value => value === tag) ? t(tag) : tag;
  // Unsaved edits and File references live only for this editor session.
  const [document, setDocument] = useState(initial.document);
    const [salePriceInput, setSalePriceInput] = useState(String(initial.document.salePrice ?? ""));
  const [status, setStatus] = useState(initial.status);
  const [dirty, setDirty] = useState(false);
  const [staging, setStaging] = useState(false);
  const [reading, setReading] = useState(false);
  const [firmwareGeneration, setFirmwareGeneration] = useState(0);
  const [action, setAction] = useState<"deploy" | null>(null);
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState<{ completed: number; total: number; name?: string } | null>(null);
  const [error, setError] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [staged] = useState(() => new Map<string, LocalAsset>());
  const previewDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const files = staged; return () => { for (const item of files.values()) URL.revokeObjectURL(item.url); }; }, [staged]);
  useEffect(() => { if (previewOpen) previewDialog.current?.showModal(); }, [previewOpen]);
  useEffect(() => {
    const used = referencedAssetIds(document);
    for (const [id, item] of staged) {
      if (!used.has(id) && !item.uploaded) { URL.revokeObjectURL(item.url); staged.delete(id); }
    }
  }, [document, staged]);
  const lock = useRef(false);
  const busy = staging || reading || action !== null;
  function readbackBusy(value: boolean) { lock.current = value; setReading(value); }

  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  function edit(change: (current: SubmissionDocument) => SubmissionDocument) {
    setDocument(change);
    setDirty(true);
    setMessage(""); setProgress(null);
    setPreviewOpen(false);
  }
  function update<K extends keyof SubmissionDocument>(key: K, value: SubmissionDocument[K]) {
    edit(current => ({ ...current, [key]: value }));
  }
  function asset(id: string | null) { return (id ? staged.get(id) : undefined) ?? document.assets.find(item => item.id === id); }
  function stage(file: File, kind: AssetKind, options?: FirmwareDepositOptions) {
    const local = stageAsset(file, kind, options);
    staged.set(local.id, local);
    return local;
  }
  function url(id: string) { return staged.get(id)?.url ?? projectAssetUrl(document.id, id); }

  function selectFiles(event: ChangeEvent<HTMLInputElement>, kind: Exclude<AssetKind, "firmware">, target: "gallery" | "models" | "block") {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    if (lock.current || !files.length) { input.value = ""; return; }
    lock.current = true;
    setStaging(true);
    setError("");
    setMessage("กำลังเตรียมไฟล์ในเครื่อง…");
    try {
      for (const file of files) {
        if ((kind === "image" && !/\.(jpe?g|png|webp)$/i.test(file.name)) ||

          (kind === "model" && !/\.(stl|3mf|zip)$/i.test(file.name)) ||
          (kind === "document" && !/\.pdf$/i.test(file.name))) {
          throw new Error("ชนิดไฟล์ไม่รองรับ");
        }
        const local = stage(file, kind);
        edit(current => {
          const next = { ...current };
          if (target === "gallery") return { ...next, coverId: current.coverId ?? local.id, galleryIds: [...new Set([...current.galleryIds, local.id])] };

          if (target === "models") return { ...next, modelIds: [...new Set([...current.modelIds, local.id])] };
          return { ...next, blocks: [...current.blocks, { id: crypto.randomUUID(), type: kind === "image" ? "image" : "file", assetId: local.id }] };
        });
      }
      setMessage("พร้อมอัปโหลดตอน Deploy");
    } catch (cause) {
      setMessage("");
      setError(cause instanceof Error ? cause.message : "เตรียมไฟล์ไม่สำเร็จ ลองอีกครั้ง");
    } finally {
      input.value = "";
      lock.current = false;
      setStaging(false);
    }
  }

  async function deploy() {
    if (lock.current) return;
    lock.current = true;
    setAction("deploy"); setError(""); setPreviewOpen(false);
    try {
      const record = await deployStagedSubmission(document, staged, {
        upload: uploadSubmissionAsset, save: (snapshot, deploy) => saveSubmission(snapshot, deploy, initial.document),
        progress: (completed, total, name) => { setProgress({ completed, total, name }); setMessage(""); },
      });
      setDocument(record.document); setStatus(record.status); setDirty(false);
      for (const item of staged.values()) URL.revokeObjectURL(item.url);
      staged.clear();
      setProgress(null); setMessage("เผยแพร่แล้ว");
      router.push(`/projects/${encodeURIComponent(record.document.id)}`);
    } catch (cause) {
      setProgress(null); setMessage("ยังไม่ยืนยันการเผยแพร่ · ข้อมูลยังอยู่ในหน้านี้ กด Deploy เพื่อลองใหม่ได้");
      setError(cause instanceof Error ? cause.message : "Deploy ไม่สำเร็จ กรุณาลองใหม่");
    } finally { lock.current = false; setAction(null); }
  }

  function filePicker(label: string, kind: Exclude<AssetKind, "firmware">, target: "gallery" | "models" | "block", multiple = false) {
    return <label className="sf-upload">{t(label)}<input aria-label={t(label)} type="file" accept={accepts[kind]} multiple={multiple} disabled={busy} onChange={event => selectFiles(event, kind, target)} /></label>;
  }
  function fileRow(id: string, remove: () => void) {
    const item = asset(id);
    return <div className="sf-file" key={id}><a href={url(id)}>{item?.name ?? t("ไฟล์แนบ")}</a><button type="button" onClick={remove} aria-label={t("ลบ {name}", { name: item?.name ?? t("ไฟล์แนบ") })}><T text="ลบ"/></button></div>;
  }
  function videoEditor(id: string, value: string, index: number) {
    const video = parseVideoUrl(value.trim());
    return <div className="sf-video"><label>{t("ลิงก์วิดีโอ {index}", { index: index + 1 })}<input type="url" maxLength={2048} value={value} placeholder={t("https://www.youtube.com/watch?v=… หรือ Google Drive")} onChange={event => update("blocks", document.blocks.map(block => block.id === id && block.type === "video" ? { ...block, url: event.target.value } : block))} /></label><p className="sf-hint"><T text="Google Drive: ตั้งค่าการแชร์เป็น “ทุกคนที่มีลิงก์” และสิทธิ์ผู้ดู · ระบบไม่สามารถตรวจสิทธิ์แทนคุณได้"/></p>{video ? <><iframe src={video.embedUrl} title={t("ตัวอย่างวิดีโอ {index}", { index: index + 1 })} loading="lazy" referrerPolicy="strict-origin-when-cross-origin" allow="encrypted-media; fullscreen; picture-in-picture" allowFullScreen /><a href={video.sourceUrl} target="_blank" rel="noopener noreferrer"><T text="เปิดวิดีโอต้นฉบับ ↗"/></a></> : value.trim() && <p className="sf-error" role="alert"><T text="รองรับเฉพาะลิงก์ HTTPS ของ YouTube หรือ Google Drive"/></p>}</div>;
  }
  function moveBlock(index: number, direction: number) {
    edit(current => {
      const blocks = [...current.blocks];
      const destination = index + direction;
      if (destination < 0 || destination >= blocks.length) return current;
      [blocks[index], blocks[destination]] = [blocks[destination], blocks[index]];
      return { ...current, blocks };
    });
  }

  const highlight = document.highlight ?? "";
  const shareLength = document.title.length + (highlight.length ? 3 + highlight.length : 0);
  const titleMax = Math.max(0, 100 - (highlight.length ? 3 + highlight.length : 0));
  const highlightMax = Math.max(0, 100 - document.title.length - 3);
  const gallery = [...new Set([...(document.coverId ? [document.coverId] : []), ...document.galleryIds])];
  return <form lang={locale} className="submit-form" onSubmit={event => { event.preventDefault(); void deploy(); }}>
    <div className="sf-heading"><div><p className="sf-eyebrow">ELEPHANT MAKER</p><h1><T text="แบ่งปันโปรเจกต์"/></h1></div><span className="sf-badge">{status === "published" ? t("เผยแพร่แล้ว") : t("ฉบับร่าง")}{dirty ? t(" · มีการแก้ไข") : ""}</span></div>
    <fieldset disabled={busy} className="sf-fields">
      <section className="sf-section" aria-labelledby="sf-hero"><header><span>01</span><h2 id="sf-hero"><T text="โปรเจกต์ของคุณ"/></h2></header>
        <div className="sf-hero-grid"><div>
          <div className="sf-cover">{document.coverId ? <img src={url(document.coverId)} alt={asset(document.coverId)?.name ?? t("ภาพปกโปรเจกต์")} /> : <div><span className="sf-cover-symbol">＋</span><p><T text="เริ่มด้วยภาพโปรเจกต์"/></p><small><T text="ภาพปกสัดส่วน 4:3"/></small></div>}</div>
          <div className="sf-thumbs">{gallery.map(id => <div key={id} className="sf-thumb-wrap"><button type="button" className={`sf-thumb ${id === document.coverId ? "is-cover" : ""}`} onClick={() => update("coverId", id)} aria-label={t("ใช้ {name} เป็นภาพปก", { name: asset(id)?.name ?? t("ภาพนี้") })} aria-pressed={id === document.coverId}><img src={url(id)} alt={asset(id)?.name ?? t("ภาพโปรเจกต์")} /></button><button type="button" className="sf-thumb-remove" aria-label={t("ลบภาพ {name}", { name: asset(id)?.name ?? "" })} onClick={() => edit(current => { const remaining = gallery.filter(value => value !== id); return { ...current, galleryIds: remaining, coverId: current.coverId === id ? remaining[0] ?? null : current.coverId }; })}>×</button></div>)}{filePicker(t("＋ เพิ่มภาพ"), "image", "gallery", true)}</div>
          {document.coverId && <p className="sf-hint">{asset(document.coverId)?.name} <T text="· เลือกภาพย่อเพื่อเปลี่ยนปก"/></p>}
        </div><div className="sf-details">
          <label><T text="ชื่อโปรเจกต์"/><input maxLength={titleMax} aria-describedby="sf-share-count" value={document.title} onChange={event => update("title", event.target.value)} placeholder={t("คุณกำลังสร้างอะไร?")} /></label>
          <label>Highlight <small><T text="บังคับเฉพาะ Deploy · ชื่อ + “ : ” + ไฮไลท์ รวมไม่เกิน 100"/></small><input maxLength={highlightMax} value={highlight} onChange={event => update("highlight", event.target.value)} placeholder={t("จุดเด่นของโปรเจกต์ในหนึ่งประโยค")} aria-describedby="sf-share-count" /></label><small id="sf-share-count" aria-live="polite">{t("ชื่อและไฮไลท์ {count}/100", { count: shareLength })}</small>{shareLength > 100 && <p className="sf-error"><T text="ต้องย่อชื่อและไฮไลท์ก่อน Deploy"/></p>}
          <label><T text="ราคาขาย (บาท)"/> <small><T text="ไม่บังคับ"/></small><input type="number" min="0" max="1000000000" step="0.01" inputMode="decimal" value={salePriceInput} aria-describedby="sf-sale-hint" onFocus={event => { if (event.currentTarget.value === "0") event.currentTarget.select(); }} onChange={event => { setSalePriceInput(event.target.value); update("salePrice", event.target.value === "" ? null : event.target.valueAsNumber); }} /></label><small id="sf-sale-hint"><T text="เว้นว่างหากไม่ขาย · 0 คือฟรี · สูงสุด 1,000,000,000 บาท ทศนิยมไม่เกิน 2 ตำแหน่ง"/></small>
          <fieldset className="sf-tags"><legend><T text="แท็ก"/> <small><T text="เลือกได้หลายแท็ก · อย่างน้อย 1 แท็กก่อน Deploy"/></small></legend>{[...new Set([...PROJECT_TAGS, ...document.tags])].map(tag => <label key={tag}><input type="checkbox" checked={document.tags.includes(tag)} onChange={() => update("tags", document.tags.includes(tag) ? document.tags.filter(value => value !== tag) : [...document.tags, tag])} />{tagLabel(tag)}</label>)}</fieldset>
          {document.firmwareId && fileRow(document.firmwareId, () => { edit(current => ({ ...current, firmwareId: null, boardId: "" })); setFirmwareGeneration(value => value + 1); })}
          {document.firmwareId && <label><input type="checkbox" checked={document.flashCodeRequired ?? false} onChange={event => update("flashCodeRequired", event.target.checked)} /> ต้องใช้โค้ดจากเจ้าของก่อน Flash</label>}
          <FirmwareReadback key={firmwareGeneration} onPendingChange={() => setDirty(true)} disabled={busy} initialBoardId={document.boardId} onBusyChange={readbackBusy} onAttached={(file, boardId, options) => { const local = stage(file, "firmware", options); edit(current => ({ ...current, firmwareId: local.id, boardId })); }} />
          <div className="sf-asset-group"><h3><T text="ไฟล์ 3D"/> <small><T text="ไม่บังคับ"/></small></h3><p className="sf-hint">.stl / .3mf / .zip</p>{document.modelIds.length > 0 && <label><input type="checkbox" checked={document.modelCodeRequired ?? false} onChange={event => update("modelCodeRequired", event.target.checked)} /> ต้องใช้โค้ดจากเจ้าของก่อนดาวน์โหลด</label>}{document.modelIds.map(id => fileRow(id, () => update("modelIds", document.modelIds.filter(value => value !== id))))}{filePicker(t("＋ เพิ่มไฟล์ 3D"), "model", "models", true)}</div>
        </div></div>
      </section>
      <section className="sf-section" aria-labelledby="sf-summary"><header><span>02</span><h2 id="sf-summary"><T text="สรุปโปรเจกต์"/></h2></header><label className="sf-sr-only" htmlFor="sf-summary-text"><T text="สรุปโปรเจกต์"/></label><textarea id="sf-summary-text" rows={4} value={document.summary} onChange={event => update("summary", event.target.value)} placeholder={t("ทำอะไร ใช้ทำอะไร และเหมาะกับใคร")} /></section>
      <section className="sf-section" aria-labelledby="sf-materials"><header><span>03</span><h2 id="sf-materials"><T text="วัสดุและอุปกรณ์"/></h2><small><T text="ไม่บังคับ"/></small></header><div className="sf-materials">{document.materials.map((item, index) => <div className="sf-material" key={item.id}>
        <label><T text="ชื่อวัสดุ"/><input value={item.name} onChange={event => update("materials", document.materials.map(row => row.id === item.id ? { ...row, name: event.target.value } : row))} /></label>
        <label><T text="จำนวน"/><input type="number" min="0" step="any" value={item.quantity} onChange={event => update("materials", document.materials.map(row => row.id === item.id ? { ...row, quantity: Number(event.target.value) } : row))} /></label>
        <label><T text="ราคา (บาท)"/><input type="number" min="0" step="0.01" value={item.price} onFocus={event => { if (event.currentTarget.value === "0") event.currentTarget.select(); }} onChange={event => update("materials", document.materials.map(row => row.id === item.id ? { ...row, price: Number(event.target.value) } : row))} /></label>
        <label><T text="ลิงก์"/> <small><T text="ไม่บังคับ"/></small><input type="url" value={item.url} placeholder="https://" onChange={event => update("materials", document.materials.map(row => row.id === item.id ? { ...row, url: event.target.value } : row))} /></label>
        <button type="button" onClick={() => update("materials", document.materials.filter(row => row.id !== item.id))} aria-label={t("ลบวัสดุ {index}", { index: index + 1 })}><T text="ลบ"/></button>
      </div>)}</div><button type="button" className="sf-add" onClick={() => update("materials", [...document.materials, { id: crypto.randomUUID(), name: "", quantity: 1, price: 0, url: "" }])}><T text="＋ เพิ่มวัสดุ"/></button></section>
      <section className="sf-section" aria-labelledby="sf-content"><header><span>04</span><h2 id="sf-content"><T text="วิธีทำและรายละเอียด"/></h2><small><T text="ไม่บังคับ"/></small></header><p className="sf-hint"><T text="เรียงข้อความ ภาพ วิดีโอ และ PDF ได้ตามต้องการ · ข้อความรองรับ Markdown"/></p>
        <div className="sf-blocks">{document.blocks.map((block, index) => <div className="sf-block" key={block.id}><div className="sf-block-toolbar"><span>{index + 1} · {block.type === "text" ? t("ข้อความ") : block.type === "image" ? t("ภาพ") : block.type === "video" ? t("วิดีโอ") : "PDF"}</span><div><button type="button" disabled={index === 0} onClick={() => moveBlock(index, -1)} aria-label={t("เลื่อนบล็อก {index} ขึ้น", { index: index + 1 })}>↑</button><button type="button" disabled={index === document.blocks.length - 1} onClick={() => moveBlock(index, 1)} aria-label={t("เลื่อนบล็อก {index} ลง", { index: index + 1 })}>↓</button><button type="button" onClick={() => update("blocks", document.blocks.filter(item => item.id !== block.id))}><T text="ลบ"/></button></div></div>
          {block.type === "text" ? <textarea aria-label={t("ข้อความบล็อก {index}", { index: index + 1 })} rows={6} placeholder={t("เขียนขั้นตอน… (รองรับ Markdown)")} value={block.text} onChange={event => update("blocks", document.blocks.map(item => item.id === block.id ? { ...block, text: event.target.value } : item))} /> : block.type === "video" ? videoEditor(block.id, block.url, index) : <div className="sf-block-attachment">{block.type === "image" && <img src={url(block.assetId)} alt={asset(block.assetId)?.name ?? t("ภาพประกอบ")} />}<a href={url(block.assetId)}>{asset(block.assetId)?.name ?? t("ไฟล์แนบ")}</a></div>}
        </div>)}</div><div className="sf-add-controls"><button className="sf-add" type="button" onClick={() => update("blocks", [...document.blocks, { id: crypto.randomUUID(), type: "text", text: "" }])}><T text="＋ ข้อความ"/></button><button className="sf-add" type="button" onClick={() => update("blocks", [...document.blocks, { id: crypto.randomUUID(), type: "video", url: "" }])}><T text="＋ วิดีโอ"/></button>{filePicker(t("＋ ภาพ"), "image", "block", true)}{filePicker("＋ PDF", "document", "block", true)}</div>
      </section>
      <section className="sf-section" aria-labelledby="sf-contacts"><header><span>05</span><h2 id="sf-contacts"><T text="ช่องทางติดต่อ"/></h2><small><T text="ไม่บังคับ"/></small></header><div className="sf-contacts">{document.contacts.map(contact => { const channel = channels.find(item => item.value === contact.channel)!; return <div className="sf-contact" key={contact.id}><span className="sf-contact-icon"><ContactIcon channel={contact.channel} /></span><label>{t(channel.label)}<input type={contact.channel === "email" ? "email" : contact.channel === "phone" ? "tel" : "text"} value={contact.value} placeholder={contact.channel === "phone" ? t("เบอร์โทรศัพท์") : t("ชื่อผู้ใช้หรือลิงก์")} onChange={event => update("contacts", document.contacts.map(item => item.id === contact.id ? { ...item, value: event.target.value } : item))} /></label><button type="button" aria-label={t("ลบ {name}", { name: t(channel.label) })} onClick={() => update("contacts", document.contacts.filter(item => item.id !== contact.id))}><T text="ลบ"/></button></div>; })}</div><div className="sf-add-controls">{channels.filter(channel => !document.contacts.some(item => item.channel === channel.value)).map(channel => <button className="sf-add" key={channel.value} type="button" onClick={() => edit(current => current.contacts.some(item => item.channel === channel.value) ? current : { ...current, contacts: [...current.contacts, { id: crypto.randomUUID(), channel: channel.value, value: "" }] })}><ContactIcon channel={channel.value} /> ＋ {t(channel.label)}</button>)}</div></section>
    </fieldset>
    <p className="sf-hint"><T text="ไฟล์ใหม่อยู่ในหน่วยความจำเครื่องเท่านั้น พร้อมอัปโหลดตอน Deploy · ปิดหรือรีโหลดหน้าจะสูญเสียไฟล์และการแก้ไขที่ยังไม่ Deploy"/></p>
    <footer className="sf-actions"><div className="sf-feedback"><p role="status" aria-live="polite">{(progress ? (progress.name ? t("กำลังอัปโหลด {completed}/{total}: {name}", { completed: progress.completed + 1, total: progress.total, name: progress.name }) : t("อัปโหลดแล้ว {completed}/{total} · กำลังเตรียมเผยแพร่…", { completed: progress.completed, total: progress.total })) : t(message)) || (dirty ? t("พร้อมอัปโหลดตอน Deploy") : status === "published" ? t("โปรเจกต์เผยแพร่อยู่") : t("ยังไม่ได้ Deploy"))}</p>{error && <p role="alert" className="sf-error">{t(error)}</p>}</div><div className="sf-action-buttons"><button type="button" disabled={busy} onClick={event => { if (event.currentTarget.form?.reportValidity()) setPreviewOpen(true); }}>Preview</button><button className="sf-primary" type="submit" disabled={busy}>{action === "deploy" ? "Deploying…" : "Deploy"}</button></div></footer>
    {previewOpen && <dialog ref={previewDialog} className="sf-preview" aria-label={t("ตัวอย่างโปรเจกต์ที่ยังไม่ Deploy")} onClose={() => setPreviewOpen(false)}><button type="button" autoFocus onClick={() => { previewDialog.current?.close(); setPreviewOpen(false); }}><T text="ปิด Preview"/></button><p className="sf-hint"><T text="ตัวอย่างในเครื่อง · ไม่บันทึกหรืออัปโหลด · ยังไม่ได้เผยแพร่การแก้ไขนี้"/></p><article><h1>{document.title || t("โปรเจกต์ยังไม่มีชื่อ")}</h1><p>{document.highlight}</p>{isSalePrice(document.salePrice) && <a className="button project-sale-button" href="#sf-preview-contacts" onClick={event => { event.preventDefault(); previewDialog.current?.querySelector("#sf-preview-contacts")?.scrollIntoView({ block: "start" }); }}>{document.salePrice === 0 ? t("ฟรี") : t("ราคาขาย {price} บาท", { price: formatSalePrice(document.salePrice) })}</a>}<p>{document.tags.map(tagLabel).join(" · ")}</p>{gallery.map(id => <img key={id} src={url(id)} alt={asset(id)?.name ?? t("ภาพโปรเจกต์")} />)}<p style={{ whiteSpace: "pre-wrap" }}>{document.summary}</p><h2><T text="วัสดุและอุปกรณ์"/></h2><ul>{document.materials.map(item => <li key={item.id}>{item.name} · {item.quantity} · {item.price} <T text="บาท"/> {item.url && <a href={item.url} target="_blank" rel="noopener noreferrer"><T text="ลิงก์"/></a>}</li>)}</ul><ProjectDocument projectId={document.id} document={document} resolveAsset={id => { const item = asset(id); return item ? { name: item.name, kind: item.kind, url: url(id) } : undefined; }} /><h2><T text="ไฟล์แนบ"/></h2>{[document.firmwareId, ...document.modelIds].filter((id): id is string => !!id).map(id => <p key={id}><a href={url(id)} download={asset(id)?.name}>{asset(id)?.name}</a></p>)}<section id="sf-preview-contacts" tabIndex={-1}><h2><T text="ช่องทางติดต่อ"/></h2>{document.contacts.length ? document.contacts.map(item => <p key={item.id}>{item.channel}: {item.value}</p>) : isSalePrice(document.salePrice) && <p><T text="เจ้าของผลงานยังไม่ได้ระบุช่องทางติดต่อ"/></p>}</section></article></dialog>}
  </form>;
}
