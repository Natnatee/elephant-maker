"use client";

import Link from "next/link";
import { useLanguage } from "@/components/language-provider";
import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "./icons";
import { type Engagement } from "@/lib/project-engagement";
import "./project-engagement.css";

const eventName = "elephant-maker:engagement";
// Coalesce concurrent mounts (including Strict Mode) before the visitor cookie exists.
const viewsInFlight = new Map<string, Promise<Engagement>>();
async function requestState(id: string, command?: { action: string; active?: boolean }): Promise<Engagement> {
  const response = await fetch(`/api/projects/${encodeURIComponent(id)}/engagement`, {
    cache: "no-store",
    ...(command ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || "โหลดข้อมูลไม่สำเร็จ"), { status: response.status });
  return data;
}
function recordView(id: string) {
  let pending = viewsInFlight.get(id);
  if (!pending) {
    pending = requestState(id, { action: "view" }).finally(() => { viewsInFlight.delete(id); });
    viewsInFlight.set(id, pending);
  }
  return pending;
}

export function ProjectEngagement({ id, title, compact = false }: { id: string; title: string; compact?: boolean }) {
  const { t, locale } = useLanguage();
  const numberLocale = locale === "en" ? "en-GB" : "th-TH";
  const [state, setState] = useState<Engagement | null>(null);
  const [busy, setBusy] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState("");
  const shareId = useId();
  const shareRoot = useRef<HTMLDivElement>(null);
  const shareToggle = useRef<HTMLButtonElement>(null);
  const shareMenu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!shareOpen) return;
    shareMenu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    function outside(event: PointerEvent) {
      if (!shareRoot.current?.contains(event.target as Node)) setShareOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [shareOpen]);
  function closeShare() {
    setShareOpen(false);
    shareToggle.current?.focus();
  }
  const locked = useRef(false);
  const [message, setMessage] = useState("");
  const [login, setLogin] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let alive = true;
    let updated = false;
    function changed(event: Event) {
      const update = (event as CustomEvent<{ id: string; state: Engagement }>).detail;
      if (update.id === id) { updated = true; setState(update.state); }
    }
    window.addEventListener(eventName, changed);
    (compact ? requestState(id) : recordView(id)).then((data) => {
      if (alive && !updated) { setState(data); setMessage(""); }
    }).catch(() => { if (alive) setMessage("โหลดข้อมูลไม่สำเร็จ"); });
    return () => { alive = false; window.removeEventListener(eventName, changed); };
  }, [id, compact, retry]);

  async function react(action: "like" | "bookmark") {
    if (!state || locked.current) return;
    if (!state.authenticated) { setLogin(true); setMessage("กรุณาเข้าสู่ระบบก่อนถูกใจหรือบันทึก"); return; }
    locked.current = true;
    setBusy(true);
    setMessage("");
    try {
      const data = await requestState(id, { action, active: !(action === "like" ? state.liked : state.bookmarked) });
      setState(data);
      window.dispatchEvent(new CustomEvent(eventName, { detail: { id, state: data } }));
    } catch (error) {
      if (error instanceof Error) {
        setMessage(error.message);
        if ("status" in error && error.status === 401) setLogin(true);
      }
    } finally { locked.current = false; setBusy(false); }
  }
  async function copyLink() {
    try {
      try {
        await navigator.clipboard.writeText(shareUrl);
      } catch {
        const input = document.createElement("textarea");
        input.value = shareUrl;
        input.style.position = "fixed";
        input.style.opacity = "0";
        document.body.appendChild(input);
        try {
          input.select();
          if (!document.execCommand("copy")) throw new Error("Copy failed");
        } finally { input.remove(); }
      }
      setMessage("คัดลอกลิงก์แล้ว");
    } catch { setMessage("คัดลอกไม่สำเร็จ กรุณาลองอีกครั้ง"); }
    closeShare();
  }
  return <div className={compact ? "engagement compact-engagement" : "engagement"}>
    <div className={compact ? "card-actions" : "engagement-row"} aria-label={t("การมีส่วนร่วม")}>
      <button type="button" className="card-action card-like" aria-label={t("ถูกใจ {title}", { title })} aria-pressed={state?.liked ?? false} disabled={!state || busy} onClick={() => react("like")}><Icon name="like" size={20} /><span aria-live="polite" aria-atomic="true">{!compact && <>{t("ถูกใจ")} </>}{state?.likes.toLocaleString(numberLocale) ?? "—"}</span></button>
      {!compact && <span className="engagement-views" title={t("นับซ้ำได้หลัง 24 ชั่วโมงต่อเบราว์เซอร์")}><Icon name="eye" size={20} /><span>{t("ดู")} {state?.views.toLocaleString(numberLocale) ?? "—"}</span></span>}
      <button type="button" className="card-action card-bookmark" aria-label={t(state?.bookmarked ? "ยกเลิกบันทึก {title}" : "บันทึก {title}", { title })} aria-pressed={state?.bookmarked ?? false} disabled={!state || busy} onClick={() => react("bookmark")}><Icon name="bookmark" size={20} style={{ fill: state?.bookmarked ? "currentColor" : "none" }} />{!compact && <span>{state?.bookmarked ? t("บันทึกแล้ว") : t("บันทึก")}</span>}</button>
      {!compact && <div className="engagement-share" ref={shareRoot} onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setShareOpen(false);
      }} onKeyDown={(event) => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeShare(); }
      }}>
        <button ref={shareToggle} type="button" className="card-action share-toggle" aria-label={t("แชร์ {title}", { title })} aria-haspopup="menu" aria-expanded={shareOpen} aria-controls={shareOpen ? shareId : undefined} onClick={() => {
          setShareUrl(new URL(`/projects/${encodeURIComponent(id)}`, window.location.origin).href);
          setShareOpen((open) => !open);
        }}><Icon name="share" size={20} /></button>
        {shareOpen && <div ref={shareMenu} id={shareId} className="share-menu" role="menu" aria-label={t("แชร์ผลงาน")} onKeyDown={(event) => {
          const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
          const index = items.indexOf(document.activeElement as HTMLElement);
          let next: number;
          if (event.key === "ArrowDown") next = (index + 1) % items.length;
          else if (event.key === "ArrowUp") next = (index - 1 + items.length) % items.length;
          else if (event.key === "Home") next = 0;
          else if (event.key === "End") next = items.length - 1;
          else return;
          event.preventDefault();
          items[next]?.focus();
        }}>
          <a role="menuitem" href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`} target="_blank" rel="noopener noreferrer" onClick={closeShare}><span className="share-brand share-facebook" aria-hidden="true">f</span>Facebook</a>
          <a role="menuitem" href={`https://twitter.com/intent/tweet?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(title)}`} target="_blank" rel="noopener noreferrer" onClick={closeShare}><span className="share-brand" aria-hidden="true">𝕏</span>X</a>
          <a role="menuitem" href={`https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(shareUrl)}`} target="_blank" rel="noopener noreferrer" onClick={closeShare}><span className="share-brand share-line" aria-hidden="true">LINE</span>LINE</a>
          <button type="button" role="menuitem" onClick={copyLink}><Icon name="link" size={20} />{t("คัดลอกลิงก์")}</button>
        </div>}
      </div>}
    </div>
    <div role="status" className="engagement-status">{t(message)}{login && <> · <Link href={`/login?next=${encodeURIComponent(typeof window === "undefined" ? "/" : window.location.pathname)}`}>{t("เข้าสู่ระบบ")}</Link></>}{!state && message && <> · <button type="button" onClick={() => setRetry((value) => value + 1)}>{t("ลองใหม่")}</button></>}</div>
  </div>;
}
