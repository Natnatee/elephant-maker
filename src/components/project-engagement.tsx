"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { shareProject, type Engagement } from "@/lib/project-engagement";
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
  const [state, setState] = useState<Engagement | null>(null);
  const [busy, setBusy] = useState(false);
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
  async function share() {
    try {
      const url = new URL(window.location.href);
      url.search = "";
      url.hash = "";
      setMessage(await shareProject(title, url.href));
    } catch { setMessage("แชร์ไม่สำเร็จ กรุณาคัดลอกลิงก์จากแถบที่อยู่"); }
  }
  return <div className={compact ? "engagement compact-engagement" : "engagement"}>
    <div className={compact ? "card-actions" : "engagement-row"} aria-label="การมีส่วนร่วม">
      <button type="button" className="card-action card-like" aria-label={`ถูกใจ ${title}`} aria-pressed={state?.liked ?? false} disabled={!state || busy} onClick={() => react("like")}><Icon name="like" size={20} />{!compact && <span>ถูกใจ {state?.likes.toLocaleString("th-TH") ?? "—"}</span>}</button>
      {!compact && <span className="engagement-views" title="นับซ้ำได้หลัง 24 ชั่วโมงต่อเบราว์เซอร์"><Icon name="eye" size={20} /><span>ดู {state?.views.toLocaleString("th-TH") ?? "—"}</span></span>}
      <button type="button" className="card-action card-bookmark" aria-label={`${state?.bookmarked ? "ยกเลิกบันทึก" : "บันทึก"} ${title}`} aria-pressed={state?.bookmarked ?? false} disabled={!state || busy} onClick={() => react("bookmark")}><Icon name="bookmark" size={20} style={{ fill: state?.bookmarked ? "currentColor" : "none" }} />{!compact && <span>{state?.bookmarked ? "บันทึกแล้ว" : "บันทึก"}</span>}</button>
      {!compact && <button type="button" className="card-action" onClick={share}><Icon name="link" size={20} /><span>แชร์</span></button>}
    </div>
    <div role="status" className="engagement-status">{message}{login && <> · <Link href={`/login?next=${encodeURIComponent(typeof window === "undefined" ? "/" : window.location.pathname)}`}>เข้าสู่ระบบ</Link></>}{!state && message && <> · <button type="button" onClick={() => setRetry((value) => value + 1)}>ลองใหม่</button></>}</div>
  </div>;
}
