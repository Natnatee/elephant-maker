"use client";

import Link from "next/link";
import { useLanguage } from "@/components/language-provider";
import { useEffect, useRef, useState } from "react";
import { feedbackBody, type FeedbackPage } from "@/lib/feedback";

async function request(url: string, command?: unknown) {
  const response = await fetch(url, command ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) } : { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "โหลดไม่สำเร็จ กรุณาลองใหม่");
  return data;
}
const login = "/login?next=/feedback";
export default function FeedbackChat({ initial }: { initial: FeedbackPage | null }) {
  const { t, locale } = useLanguage();
  const numberLocale = locale === "en" ? "en-GB" : "th-TH";
  const [feed, setFeed] = useState(initial);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState(initial ? "" : "โหลดข้อความไม่สำเร็จ กรุณาลองใหม่");
  const [status, setStatus] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const scrollBottom = useRef(true);
  const lock = useRef(false);
  useEffect(() => {
    if (scrollBottom.current && feed) {
      bottom.current?.scrollIntoView({ block: "nearest" });
      scrollBottom.current = false;
    }
  }, [feed]);
  async function run(key: string, task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(key); setError(""); setStatus("");
    try { await task(); } catch (error) { setError(error instanceof Error ? error.message : "เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่"); }
    finally { lock.current = false; setBusy(null); }
  }
  function loadOlder() {
    void run("older", async () => {
      const height = list.current?.scrollHeight ?? 0;
      const older: FeedbackPage = await request(`/api/feedback${feed?.messages.length ? `?before=${feed.messages[0].id}` : ""}`);
      setFeed(current => current ? { ...older, messages: [...older.messages, ...current.messages] } : older);
      requestAnimationFrame(() => { if (list.current) list.current.scrollTop += list.current.scrollHeight - height; });
    });
  }
  return <section className="feedback-chat" aria-label={t("ข้อความถึงผู้พัฒนา")}>
    <div className="feedback-messages" ref={list} aria-busy={busy === "older"}>
      {(!feed || feed.hasOlder) && <button className="feedback-older" disabled={!!busy} onClick={loadOlder}>{busy === "older" ? t("กำลังโหลด…") : feed ? t("โหลดข้อความเก่า") : t("ลองโหลดใหม่")}</button>}
      {feed?.messages.length === 0 && <p className="feedback-empty">{t("ยังไม่มีข้อความ เริ่มฝากข้อความถึงเราได้เลย")}</p>}
      <ol>{feed?.messages.map(message => <li key={message.id} className="feedback-message">
        <div className="feedback-meta"><Link href={`/u/${message.author_id}`}>{message.author_name}</Link><time dateTime={message.created_at}>{new Date(message.created_at).toLocaleString(numberLocale, { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" })}</time></div>
        <p>{message.body}</p>
        {feed.authenticated ? <button className="feedback-like" aria-pressed={message.liked} aria-label={t(message.liked ? "เลิกถูกใจข้อความของ {name} ({count})" : "ถูกใจข้อความของ {name} ({count})", { name: message.author_name, count: message.likes.toLocaleString(numberLocale) })} disabled={!!busy} onClick={() => void run(message.id, async () => {
          const result: { liked: boolean; likes: number } = await request("/api/feedback", { action: "like", id: message.id });
          setFeed(current => current && { ...current, messages: current.messages.map(item => item.id === message.id ? { ...item, ...result } : item) });
        })}>{message.liked ? "♥" : "♡"} {message.likes.toLocaleString(numberLocale)}<span className="feedback-like-label"> {t("ถูกใจ")}</span></button> : <Link className="feedback-like" href={login} aria-label={t("เข้าสู่ระบบเพื่อถูกใจ")}>♡ {message.likes.toLocaleString(numberLocale)} {t("ถูกใจ")}</Link>}
      </li>)}</ol><div ref={bottom} />
    </div>
    <div className="feedback-composer">
      {feed?.authenticated ? <form onSubmit={event => { event.preventDefault(); const text = feedbackBody(body); if (!text) { setError("กรุณาระบุข้อความ 1–2,000 ตัวอักษร"); return; } void run("post", async () => {
        await request("/api/feedback", { action: "post", body: text });
        setBody(""); setStatus("ส่งข้อความแล้ว");
        // Refresh only after a confirmed insert. A failed refresh must not encourage duplicate posts.
        try { const latest: FeedbackPage = await request("/api/feedback"); scrollBottom.current = true; setFeed(latest); }
        catch { setError("ส่งข้อความแล้ว แต่โหลดรายการใหม่ไม่สำเร็จ กรุณารีเฟรชหน้า"); }
      }); }}>
        <label htmlFor="feedback-body">{t("ข้อความถึงผู้พัฒนา")}</label>
        <textarea id="feedback-body" value={body} onChange={event => setBody(event.target.value)} rows={3} maxLength={4000} disabled={busy === "post"} placeholder={t("อยากให้เราปรับปรุงอะไรบ้าง…")} aria-describedby="feedback-limit" />
        <div className="feedback-send"><small id="feedback-limit">{t("ไม่เกิน 2,000 ตัวอักษร · ข้อความนี้เป็นสาธารณะ")}</small><button type="submit" disabled={!!busy || !feedbackBody(body)}>{busy === "post" ? t("กำลังส่ง…") : t("ส่งข้อความ")}</button></div>
      </form> : <p><Link href={login}>{t("เข้าสู่ระบบ")}</Link>{t(" เพื่อฝากข้อความและกดถูกใจ")}</p>}
      <p role="alert" className="feedback-error">{t(error)}</p><p role="status" className="feedback-status">{t(status)}</p>
    </div>
  </section>;
}
