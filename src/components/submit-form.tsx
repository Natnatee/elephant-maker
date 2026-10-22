"use client";

/* eslint-disable @next/next/no-img-element -- Private upload URLs redirect to signed images with variable dimensions. */

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { saveSubmission, uploadSubmissionAsset } from "@/lib/submission-client";
import { PROJECT_TAGS, projectAssetUrl, type AssetKind, type ContactChannel, type SubmissionAsset, type SubmissionDocument, type SubmissionRecord } from "@/lib/submission-types";
import { parseVideoUrl } from "@/lib/video";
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
  // Keep local edits when replacing the editor URL after its first save.
  const [document, setDocument] = useState(initial.document);
  const [status, setStatus] = useState(initial.status);
  const [dirty, setDirty] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [reading, setReading] = useState(false);
  const [action, setAction] = useState<"save" | "preview" | "deploy" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const lock = useRef(false);
  const busy = uploading || reading || action !== null;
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
    setMessage("");
    setPreviewUrl(null);
  }
  function update<K extends keyof SubmissionDocument>(key: K, value: SubmissionDocument[K]) {
    edit(current => ({ ...current, [key]: value }));
  }
  function asset(id: string | null) { return document.assets.find(item => item.id === id); }
  function url(id: string) { return projectAssetUrl(document.id, id); }

  async function upload(event: ChangeEvent<HTMLInputElement>, kind: Exclude<AssetKind, "firmware">, target: "gallery" | "models" | "block") {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    if (lock.current || !files.length) { input.value = ""; return; }
    lock.current = true;
    setUploading(true);
    setError("");
    setMessage("กำลังอัปโหลด…");
    try {
      for (const file of files) {
        if ((kind === "image" && !/\.(jpe?g|png|webp)$/i.test(file.name)) ||

          (kind === "model" && !/\.(stl|3mf|zip)$/i.test(file.name)) ||
          (kind === "document" && !/\.pdf$/i.test(file.name))) {
          throw new Error("ชนิดไฟล์ไม่รองรับ");
        }
        const uploaded: SubmissionAsset = await uploadSubmissionAsset(document.id, file, kind);
        edit(current => {
          const next = { ...current, assets: [...current.assets.filter(item => item.id !== uploaded.id), uploaded] };
          if (target === "gallery") return { ...next, coverId: current.coverId ?? uploaded.id, galleryIds: [...new Set([...current.galleryIds, uploaded.id])] };

          if (target === "models") return { ...next, modelIds: [...new Set([...current.modelIds, uploaded.id])] };
          return { ...next, blocks: [...current.blocks, { id: crypto.randomUUID(), type: kind === "image" ? "image" : "file", assetId: uploaded.id }] };
        });
      }
      setMessage("อัปโหลดแล้ว · ยังไม่บันทึก");
    } catch (cause) {
      setMessage("");
      setError(cause instanceof Error ? cause.message : "อัปโหลดไม่สำเร็จ ลองอีกครั้ง");
    } finally {
      input.value = "";
      lock.current = false;
      setUploading(false);
    }
  }

  async function save(mode: "save" | "preview" | "deploy") {
    if (lock.current) return;
    lock.current = true;
    // Open synchronously so a successful async save isn't blocked as a popup.
    const preview = mode === "preview" ? window.open("about:blank", "_blank") : null;
    if (preview) preview.opener = null;
    setAction(mode);
    setError("");
    setMessage("กำลังบันทึก…");
    setPreviewUrl(null);
    try {
      const record: SubmissionRecord = await saveSubmission(document, mode === "deploy");
      setDocument(record.document);
      setStatus(record.status);
      setDirty(false);
      setMessage(mode === "deploy" ? "เผยแพร่แล้ว" : "บันทึกแล้ว");
      if (mode !== "deploy") router.replace(`/submit?id=${encodeURIComponent(record.document.id)}`, { scroll: false });
      if (mode === "preview") {
        const href = `/projects/${encodeURIComponent(record.document.id)}?preview=1`;
        setPreviewUrl(href);
        if (preview) preview.location.href = href;
      }
      if (mode === "deploy") router.push(`/projects/${encodeURIComponent(record.document.id)}`);
    } catch (cause) {
      preview?.close();
      setMessage("");
      setError(cause instanceof Error ? cause.message : "บันทึกไม่สำเร็จ ลองอีกครั้ง");
    } finally {
      lock.current = false;
      setAction(null);
    }
  }

  function filePicker(label: string, kind: Exclude<AssetKind, "firmware">, target: "gallery" | "models" | "block", multiple = false) {
    return <label className="sf-upload">{label}<input aria-label={label} type="file" accept={accepts[kind]} multiple={multiple} disabled={busy} onChange={event => void upload(event, kind, target)} /></label>;
  }
  function fileRow(id: string, remove: () => void) {
    const item = asset(id);
    return <div className="sf-file" key={id}><a href={projectAssetUrl(document.id, id, true)}>{item?.name ?? "ไฟล์แนบ"}</a><button type="button" onClick={remove} aria-label={`ลบ ${item?.name ?? "ไฟล์แนบ"}`}>ลบ</button></div>;
  }
  function videoEditor(id: string, value: string, index: number) {
    const video = parseVideoUrl(value.trim());
    return <div className="sf-video"><label>ลิงก์วิดีโอ {index + 1}<input type="url" maxLength={2048} value={value} placeholder="https://www.youtube.com/watch?v=… หรือ Google Drive" onChange={event => update("blocks", document.blocks.map(block => block.id === id && block.type === "video" ? { ...block, url: event.target.value } : block))} /></label><p className="sf-hint">Google Drive: ตั้งค่าการแชร์เป็น “ทุกคนที่มีลิงก์” และสิทธิ์ผู้ดู · ระบบไม่สามารถตรวจสิทธิ์แทนคุณได้</p>{video ? <><iframe src={video.embedUrl} title={`ตัวอย่างวิดีโอ ${index + 1}`} loading="lazy" referrerPolicy="no-referrer" allow="encrypted-media; fullscreen; picture-in-picture" allowFullScreen /><a href={video.sourceUrl} target="_blank" rel="noopener noreferrer">เปิดวิดีโอต้นฉบับ ↗</a></> : value.trim() && <p className="sf-error" role="alert">รองรับเฉพาะลิงก์ HTTPS ของ YouTube หรือ Google Drive</p>}</div>;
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
  return <form className="submit-form" onSubmit={event => { event.preventDefault(); void save("save"); }}>
    <div className="sf-heading"><div><p className="sf-eyebrow">ELEPHANT MAKER</p><h1>แบ่งปันโปรเจกต์</h1></div><span className="sf-badge">{status === "published" ? "เผยแพร่แล้ว" : "ฉบับร่าง"}{dirty ? " · มีการแก้ไข" : ""}</span></div>
    <fieldset disabled={busy} className="sf-fields">
      <section className="sf-section" aria-labelledby="sf-hero"><header><span>01</span><h2 id="sf-hero">โปรเจกต์ของคุณ</h2></header>
        <div className="sf-hero-grid"><div>
          <div className="sf-cover">{document.coverId ? <img src={url(document.coverId)} alt={asset(document.coverId)?.name ?? "ภาพปกโปรเจกต์"} /> : <div><span className="sf-cover-symbol">＋</span><p>เริ่มด้วยภาพโปรเจกต์</p><small>ภาพปกสัดส่วน 4:3</small></div>}</div>
          <div className="sf-thumbs">{gallery.map(id => <div key={id} className="sf-thumb-wrap"><button type="button" className={`sf-thumb ${id === document.coverId ? "is-cover" : ""}`} onClick={() => update("coverId", id)} aria-label={`ใช้ ${asset(id)?.name ?? "ภาพนี้"} เป็นภาพปก`} aria-pressed={id === document.coverId}><img src={url(id)} alt={asset(id)?.name ?? "ภาพโปรเจกต์"} /></button><button type="button" className="sf-thumb-remove" aria-label={`ลบภาพ ${asset(id)?.name ?? ""}`} onClick={() => edit(current => { const remaining = gallery.filter(value => value !== id); return { ...current, galleryIds: remaining, coverId: current.coverId === id ? remaining[0] ?? null : current.coverId }; })}>×</button></div>)}{filePicker("＋ เพิ่มภาพ", "image", "gallery", true)}</div>
          {document.coverId && <p className="sf-hint">{asset(document.coverId)?.name} · เลือกภาพย่อเพื่อเปลี่ยนปก</p>}
        </div><div className="sf-details">
          <label>ชื่อโปรเจกต์<input maxLength={titleMax} aria-describedby="sf-share-count" value={document.title} onChange={event => update("title", event.target.value)} placeholder="คุณกำลังสร้างอะไร?" /></label>
          <label>Highlight <small>บังคับเฉพาะ Deploy · ชื่อ + “ : ” + ไฮไลท์ รวมไม่เกิน 100</small><input maxLength={highlightMax} value={highlight} onChange={event => update("highlight", event.target.value)} placeholder="จุดเด่นของโปรเจกต์ในหนึ่งประโยค" aria-describedby="sf-share-count" /></label><small id="sf-share-count" aria-live="polite">ชื่อและไฮไลท์ {shareLength}/100</small>{shareLength > 100 && <p className="sf-error">ยัง Save ได้โดยไม่ตัดข้อความ แต่ต้องย่อชื่อและไฮไลท์ก่อน Deploy</p>}
          <fieldset className="sf-tags"><legend>แท็ก <small>เลือกได้หลายแท็ก · อย่างน้อย 1 แท็กก่อน Deploy</small></legend>{[...new Set([...PROJECT_TAGS, ...document.tags])].map(tag => <label key={tag}><input type="checkbox" checked={document.tags.includes(tag)} onChange={() => update("tags", document.tags.includes(tag) ? document.tags.filter(value => value !== tag) : [...document.tags, tag])} />{tag}</label>)}</fieldset>
          {document.firmwareId && fileRow(document.firmwareId, () => edit(current => ({ ...current, firmwareId: null, boardId: "" })))}
          <FirmwareReadback disabled={busy} projectId={document.id} initialBoardId={document.boardId} onBusyChange={readbackBusy} onAttached={(uploaded, boardId) => edit(current => ({ ...current, assets: [...current.assets.filter(item => item.id !== uploaded.id), uploaded], firmwareId: uploaded.id, boardId }))} />
          <div className="sf-asset-group"><h3>ไฟล์ 3D <small>ไม่บังคับ</small></h3><p className="sf-hint">.stl / .3mf / .zip</p>{document.modelIds.map(id => fileRow(id, () => update("modelIds", document.modelIds.filter(value => value !== id))))}{filePicker("＋ เพิ่มไฟล์ 3D", "model", "models", true)}</div>
        </div></div>
      </section>
      <section className="sf-section" aria-labelledby="sf-summary"><header><span>02</span><h2 id="sf-summary">สรุปโปรเจกต์</h2></header><label className="sf-sr-only" htmlFor="sf-summary-text">สรุปโปรเจกต์</label><textarea id="sf-summary-text" rows={4} value={document.summary} onChange={event => update("summary", event.target.value)} placeholder="ทำอะไร ใช้ทำอะไร และเหมาะกับใคร" /></section>
      <section className="sf-section" aria-labelledby="sf-materials"><header><span>03</span><h2 id="sf-materials">วัสดุและอุปกรณ์</h2><small>ไม่บังคับ</small></header><div className="sf-materials">{document.materials.map((item, index) => <div className="sf-material" key={item.id}>
        <label>ชื่อวัสดุ<input value={item.name} onChange={event => update("materials", document.materials.map(row => row.id === item.id ? { ...row, name: event.target.value } : row))} /></label>
        <label>จำนวน<input type="number" min="0" step="any" value={item.quantity} onChange={event => update("materials", document.materials.map(row => row.id === item.id ? { ...row, quantity: Number(event.target.value) } : row))} /></label>
        <label>ราคา (บาท)<input type="number" min="0" step="0.01" value={item.price} onChange={event => update("materials", document.materials.map(row => row.id === item.id ? { ...row, price: Number(event.target.value) } : row))} /></label>
        <label>ลิงก์ <small>ไม่บังคับ</small><input type="url" value={item.url} placeholder="https://" onChange={event => update("materials", document.materials.map(row => row.id === item.id ? { ...row, url: event.target.value } : row))} /></label>
        <button type="button" onClick={() => update("materials", document.materials.filter(row => row.id !== item.id))} aria-label={`ลบวัสดุ ${index + 1}`}>ลบ</button>
      </div>)}</div><button type="button" className="sf-add" onClick={() => update("materials", [...document.materials, { id: crypto.randomUUID(), name: "", quantity: 1, price: 0, url: "" }])}>＋ เพิ่มวัสดุ</button></section>
      <section className="sf-section" aria-labelledby="sf-content"><header><span>04</span><h2 id="sf-content">วิธีทำและรายละเอียด</h2><small>ไม่บังคับ</small></header><p className="sf-hint">เรียงข้อความ ภาพ วิดีโอ และ PDF ได้ตามต้องการ · ข้อความรองรับ Markdown</p>
        <div className="sf-blocks">{document.blocks.map((block, index) => <div className="sf-block" key={block.id}><div className="sf-block-toolbar"><span>{index + 1} · {block.type === "text" ? "ข้อความ" : block.type === "image" ? "ภาพ" : block.type === "video" ? "วิดีโอ" : "PDF"}</span><div><button type="button" disabled={index === 0} onClick={() => moveBlock(index, -1)} aria-label={`เลื่อนบล็อก ${index + 1} ขึ้น`}>↑</button><button type="button" disabled={index === document.blocks.length - 1} onClick={() => moveBlock(index, 1)} aria-label={`เลื่อนบล็อก ${index + 1} ลง`}>↓</button><button type="button" onClick={() => update("blocks", document.blocks.filter(item => item.id !== block.id))}>ลบ</button></div></div>
          {block.type === "text" ? <textarea aria-label={`ข้อความบล็อก ${index + 1}`} rows={6} placeholder="เขียนขั้นตอน… (รองรับ Markdown)" value={block.text} onChange={event => update("blocks", document.blocks.map(item => item.id === block.id ? { ...block, text: event.target.value } : item))} /> : block.type === "video" ? videoEditor(block.id, block.url, index) : <div className="sf-block-attachment">{block.type === "image" && <img src={url(block.assetId)} alt={asset(block.assetId)?.name ?? "ภาพประกอบ"} />}<a href={projectAssetUrl(document.id, block.assetId, true)}>{asset(block.assetId)?.name ?? "ไฟล์แนบ"}</a></div>}
        </div>)}</div><div className="sf-add-controls"><button className="sf-add" type="button" onClick={() => update("blocks", [...document.blocks, { id: crypto.randomUUID(), type: "text", text: "" }])}>＋ ข้อความ</button><button className="sf-add" type="button" onClick={() => update("blocks", [...document.blocks, { id: crypto.randomUUID(), type: "video", url: "" }])}>＋ วิดีโอ</button>{filePicker("＋ ภาพ", "image", "block", true)}{filePicker("＋ PDF", "document", "block", true)}</div>
      </section>
      <section className="sf-section" aria-labelledby="sf-contacts"><header><span>05</span><h2 id="sf-contacts">ช่องทางติดต่อ</h2><small>ไม่บังคับ</small></header><div className="sf-contacts">{document.contacts.map(contact => { const channel = channels.find(item => item.value === contact.channel)!; return <div className="sf-contact" key={contact.id}><span className="sf-contact-icon"><ContactIcon channel={contact.channel} /></span><label>{channel.label}<input type={contact.channel === "email" ? "email" : contact.channel === "phone" ? "tel" : "text"} value={contact.value} placeholder={contact.channel === "phone" ? "เบอร์โทรศัพท์" : "ชื่อผู้ใช้หรือลิงก์"} onChange={event => update("contacts", document.contacts.map(item => item.id === contact.id ? { ...item, value: event.target.value } : item))} /></label><button type="button" aria-label={`ลบ ${channel.label}`} onClick={() => update("contacts", document.contacts.filter(item => item.id !== contact.id))}>ลบ</button></div>; })}</div><div className="sf-add-controls">{channels.filter(channel => !document.contacts.some(item => item.channel === channel.value)).map(channel => <button className="sf-add" key={channel.value} type="button" onClick={() => edit(current => current.contacts.some(item => item.channel === channel.value) ? current : { ...current, contacts: [...current.contacts, { id: crypto.randomUUID(), channel: channel.value, value: "" }] })}><ContactIcon channel={channel.value} /> ＋ {channel.label}</button>)}</div></section>
    </fieldset>
    <footer className="sf-actions"><div className="sf-feedback"><p role="status" aria-live="polite">{message || (dirty ? "ยังไม่ได้บันทึกการแก้ไข" : status === "published" ? "โปรเจกต์เผยแพร่อยู่" : "บันทึกเป็นฉบับร่างได้ทุกเมื่อ")}</p>{error && <p role="alert" className="sf-error">{error}</p>}{previewUrl && <a href={previewUrl} target="_blank" rel="noopener noreferrer">เปิดตัวอย่างที่บันทึกแล้ว ↗</a>}</div><div className="sf-action-buttons"><button type="submit" disabled={busy}>{action === "save" ? "Saving…" : "Save"}</button><button type="button" disabled={busy} onClick={() => void save("preview")}>Preview</button><button className="sf-primary" type="button" disabled={busy} onClick={() => void save("deploy")}>{action === "deploy" ? "Deploying…" : "Deploy"}</button></div></footer>
  </form>;
}
