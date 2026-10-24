"use client";

import Link from "next/link";
import { useLanguage } from "@/components/language-provider";
import { useEffect, useRef, useState } from "react";
import { feedbackBody, type FeedbackMessage } from "@/lib/feedback";

type Comment = FeedbackMessage & { parent_id: string | null; parent_body: string | null; parent_author_name: string | null };
type Page = { messages: Comment[]; authenticated: boolean; hasOlder: boolean };
async function request(url: string, command?: unknown): Promise<unknown> {
  const response = await fetch(url, command ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) } : { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "โหลดไม่สำเร็จ กรุณาลองใหม่");
  return data;
}
export default function ProjectComments({ projectId, slug }: { projectId: string; slug: string }) {
  const { t, locale } = useLanguage();
  const numberLocale = locale === "en" ? "en-GB" : "th-TH";
  const endpoint = `/api/projects/${projectId}/comments`;
  const login = `/login?next=${encodeURIComponent(`/projects/${slug}#project-comments`)}`;
  const [feed, setFeed] = useState<Page | null>(null);
  const [body, setBody] = useState("");
  const [parent, setParent] = useState<Comment | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const lock = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    let cancelled = false;
    request(endpoint).then(data => {
      if (!cancelled) { setFeed(data as Page); requestAnimationFrame(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }); }
    }).catch(() => { if (!cancelled) setError("โหลดความคิดเห็นไม่สำเร็จ กรุณาลองใหม่"); });
    return () => { cancelled = true; };
  }, [endpoint]);
  async function run(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(""); setStatus("");
    try { await task(); } catch (error) { setError(error instanceof Error ? error.message : "เชื่อมต่อไม่สำเร็จ"); }
    finally { lock.current = false; setBusy(false); }
  }
  return <section id="project-comments" className="panel project-content-section" aria-labelledby="project-comments-title">
    <h2 id="project-comments-title" className="section-heading">{t("ความคิดเห็นและคำถาม")}</h2>
    <div className="feedback-chat">
      <div className="feedback-messages" ref={list} aria-busy={busy}>
        {(!feed || feed.hasOlder) && <button className="feedback-older" disabled={busy} onClick={() => void run(async () => {
          const height = list.current?.scrollHeight ?? 0;
          const older = await request(`${endpoint}${feed?.messages.length ? `?before=${feed.messages[0].id}` : ""}`) as Page;
          setFeed(current => current ? { ...older, messages: [...older.messages, ...current.messages] } : older);
          requestAnimationFrame(() => { if (list.current) list.current.scrollTop += list.current.scrollHeight - height; });
        })}>{feed ? t("โหลดข้อความเก่า") : error ? t("ลองโหลดใหม่") : t("โหลดความคิดเห็น")}</button>}
        {feed?.messages.length === 0 && <p className="feedback-empty">{t("ยังไม่มีความคิดเห็น เริ่มพูดคุยได้เลย")}</p>}
        <ol>{feed?.messages.map(message => <li key={message.id} className="feedback-message">
          <div className="feedback-meta"><Link href={`/u/${message.author_id}`}>{message.author_name}</Link><time dateTime={message.created_at}>{new Date(message.created_at).toLocaleString(numberLocale, { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" })}</time></div>
          {message.parent_id && <blockquote className="project-comment-reply">{t("ตอบกลับ")} {message.parent_author_name}: {message.parent_body}</blockquote>}
          <p>{message.body}</p>
          {feed.authenticated ? <><button className="feedback-like" aria-pressed={message.liked} disabled={busy} onClick={() => void run(async () => {
            const result = await request(endpoint, { action: "like", id: message.id }) as { liked: boolean; likes: number };
            setFeed(current => current && { ...current, messages: current.messages.map(item => item.id === message.id ? { ...item, ...result } : item) });
          })}>{message.liked ? "♥" : "♡"} {message.likes.toLocaleString(numberLocale)} {t("ถูกใจ")}</button>{!message.parent_id && <button className="feedback-like project-comment-reply-button" disabled={busy} onClick={() => { setParent(message); input.current?.focus(); }}>{t("ตอบกลับ")}</button>}</> : <Link className="feedback-like" href={login}>♡ {message.likes.toLocaleString(numberLocale)} · {t("เข้าสู่ระบบเพื่อถูกใจหรือตอบกลับ")}</Link>}
        </li>)}</ol>
      </div>
      <div className="feedback-composer">
        {feed?.authenticated ? <form onSubmit={event => {
          event.preventDefault(); const text = feedbackBody(body);
          if (!text) { setError("กรุณาระบุข้อความ 1–2,000 ตัวอักษร"); return; }
          void run(async () => {
            await request(endpoint, { action: "post", body: text, parent_id: parent?.id ?? null });
            setBody(""); setParent(null); setStatus("ส่งข้อความแล้ว");
            try {
              setFeed(await request(endpoint) as Page);
              requestAnimationFrame(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; });
            } catch { setError("ส่งข้อความแล้ว แต่โหลดรายการใหม่ไม่สำเร็จ กรุณารีเฟรชหน้า"); }
          });
        }}>
          <label htmlFor="project-comment-body">{t("ฝากข้อความเกี่ยวกับผลงาน")}</label>
          {parent && <p className="project-comment-reply">{t("กำลังตอบ")} {parent.author_name} <button type="button" disabled={busy} onClick={() => setParent(null)}>{t("ยกเลิก")}</button></p>}
          <textarea id="project-comment-body" ref={input} rows={3} maxLength={4000} value={body} onChange={event => setBody(event.target.value)} disabled={busy} placeholder={t("สอบถามหรือแบ่งปันความคิดเห็น…")} aria-describedby="project-comment-limit" />
          <div className="feedback-send"><small id="project-comment-limit">{t("ไม่เกิน 2,000 ตัวอักษร · ข้อความนี้เป็นสาธารณะ")}</small><button disabled={busy || !feedbackBody(body)} type="submit">{busy ? t("กำลังส่ง…") : t("ส่งข้อความ")}</button></div>
        </form> : feed && <p><Link href={login}>{t("เข้าสู่ระบบ")}</Link>{t(" เพื่อแสดงความคิดเห็นและกดถูกใจ")}</p>}
        <p role="alert" className="feedback-error">{t(error)}</p><p role="status" className="feedback-status">{t(status)}</p>
      </div>
    </div>
  </section>;
}
