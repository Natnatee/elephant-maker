"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import type { NotificationItem, NotificationsFeed } from "@/lib/notifications";
import { Icon } from "./icons";
import { useLanguage } from "./language-provider";
import "./notification-bell.css";

export function NotificationBell({ onOpen }: { onOpen: () => void }) {
  const { t, locale } = useLanguage();
  const pathname = usePathname();
  const [openPath, setOpenPath] = useState<string | null>(null);
  const open = openPath === pathname;
  const [feed, setFeed] = useState<NotificationsFeed | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const request = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const writeLock = useRef(false);
  const id = useId();
  const load = useCallback(async () => {
    const current = ++request.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    try {
      const response = await fetch("/api/notifications", { cache: "no-store", signal: abort.signal });
      if (!response.ok) throw new Error();
      const data = await response.json() as NotificationsFeed;
      if (current === request.current) { setFeed(data); setError(false); }
    } catch {
      if (!abort.signal.aborted && current === request.current) setError(true);
    }
  }, []);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void load(); });
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    window.addEventListener("focus", refresh);
    return () => { active = false; window.removeEventListener("focus", refresh); controller.current?.abort(); };
  }, [load]);
  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpenPath(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); setOpenPath(null); toggle.current?.focus(); }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);
  async function markRead(item?: NotificationItem) {
    if (writeLock.current || (item && item.read_at)) return;
    writeLock.current = true;
    setBusy(true);
    try {
      const response = await fetch("/api/notifications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(item ? { id: item.id } : { all: true }) });
      if (!response.ok) throw new Error();
      await load();
    } catch { setError(true); }
    finally { writeLock.current = false; setBusy(false); }
  }
  const count = feed?.unreadCount ?? 0;
  return <div className="notification-control" ref={root}>
    <button ref={toggle} type="button" className="notification-toggle" aria-label={count ? t("การแจ้งเตือน ยังไม่อ่าน {count} รายการ", { count }) : t("การแจ้งเตือน")}
      aria-expanded={open} aria-controls={id} onClick={() => {
        if (open) setOpenPath(null);
        else { onOpen(); setOpenPath(pathname); void load(); }
      }}>
      <Icon name="bell" size={23} />
      {count > 0 && <span className="notification-badge" aria-hidden="true">{count > 99 ? "99+" : count}</span>}
    </button>
    {open && <div id={id} ref={panel} tabIndex={-1} className="notification-panel" role="region" aria-label={t("การแจ้งเตือน")}>
      <div className="notification-heading"><strong>{t("การแจ้งเตือน")}</strong><button type="button" disabled={busy || !count} onClick={() => void markRead()}>{t("อ่านทั้งหมด")}</button>
        <button type="button" aria-label={t("ปิดเมนู")} onClick={() => { setOpenPath(null); toggle.current?.focus(); }}><Icon name="close" size={18} /></button>
      </div>
      {error && <div className="notification-status" role="alert">{t("โหลดการแจ้งเตือนไม่สำเร็จ")} <button type="button" onClick={() => void load()}>{t("ลองโหลดใหม่")}</button></div>}
      {!feed && !error && <p className="notification-status" role="status">{t("กำลังโหลดการแจ้งเตือน…")}</p>}
      {feed?.items.length === 0 && <p className="notification-status">{t("ยังไม่มีการแจ้งเตือน")}</p>}
      <ul>{feed?.items.map(item => <li key={item.id}>
        <Link className={`notification-item${item.read_at ? "" : " unread"}`} href={`/projects/${encodeURIComponent(item.project_id)}${item.kind === "like" ? "" : "#project-comments"}`}
          onClick={() => { void markRead(item); setOpenPath(null); }}>
          <Icon name={item.kind === "like" ? "like" : "chat"} size={20} />
          <span><span>{t(item.kind === "like" ? "{name} ถูกใจโปรเจกต์ของคุณ" : item.kind === "reply" ? "{name} ตอบกลับความคิดเห็นของคุณ" : "{name} แสดงความคิดเห็นในโปรเจกต์ของคุณ", { name: item.actor_name || t("สมาชิก") })}</span>
            <strong>{item.project_title}</strong><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString(locale === "en" ? "en-GB" : "th-TH", { dateStyle: "medium", timeStyle: "short" })}</time>
          </span>
          {!item.read_at && <span className="notification-dot" aria-label={t("ยังไม่อ่าน")} />}
        </Link>
      </li>)}</ul>
      {!!feed?.items.length && <p className="notification-footer">{t("แสดงการแจ้งเตือนล่าสุดสูงสุด 50 รายการ")}</p>}
    </div>}
  </div>;
}
