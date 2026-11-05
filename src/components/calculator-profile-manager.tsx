"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { parsePrintProfile, validPrintProfileId, PRINT_PROFILE_LIMIT, type PrintProfileSettings, type SavedPrintProfile, type SharedPrintProfile } from "@/lib/print-profile";
import { useLanguage } from "./language-provider";

export default function CalculatorProfileManager({ settings, disabled, onApply, onMemberChange, onLoadingChange }: { settings: PrintProfileSettings; disabled: boolean; onApply: (settings: PrintProfileSettings | null) => void; onMemberChange: (member: boolean) => void; onLoadingChange: (loading: boolean) => void }) {
  const { t } = useLanguage();
  const [member, setMember] = useState(false);
  const [profiles, setProfiles] = useState<SavedPrintProfile[]>([]);
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [shared, setShared] = useState<SharedPrintProfile | null>(null);
  const lock = useRef(false);
  const generation = useRef(0);
  const owned = profiles.find(p => p.id === selected);
  function setQuery(id: string | null) {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("profile", id); else url.searchParams.delete("profile");
    window.history.replaceState(null, "", url);
  }
  useEffect(() => {
    let alive = true;
    const requests = generation;
    let identity: string | null | undefined;
    async function load(userId: string | null) {
      if (!alive || identity === userId) return;
      identity = userId;
      const version = ++generation.current;
      const current = () => alive && generation.current === version;
      setLoading(true); onLoadingChange(true);
      setMember(!!userId); onMemberChange(!!userId);
      setProfiles([]); setShared(null); setSelected(""); setName(""); setIsDefault(false); setMessage(""); onApply(null);
      try {
        let mine: SavedPrintProfile[] = [];
        if (userId) {
          const response = await fetch("/api/print-profiles", { cache: "no-store" });
          if (!current()) return;
          if (response.ok) { mine = await response.json(); if (!Array.isArray(mine)) throw new Error(); setProfiles(mine); }
          else setMessage("โหลดโปรไฟล์ไม่ได้ กรุณาลองใหม่ภายหลัง");
        }
        const id = new URL(window.location.href).searchParams.get("profile");
        if (id) {
          if (!validPrintProfileId(id)) throw new Error();
          const response = await fetch(`/api/print-profiles/${encodeURIComponent(id)}`, { cache: "no-store" });
          if (!response.ok) throw new Error();
          const value: SharedPrintProfile = await response.json();
          const parsed = parsePrintProfile({ name: value.name, settings: value.settings });
          if (!parsed) throw new Error();
          if (!current()) return;
          const own = mine.find(p => p.id === id);
          setShared(own ? null : value); setSelected(own?.id ?? ""); setName(value.name); setIsDefault(own?.isDefault ?? false); onApply(parsed.settings);
        } else {
          const preferred = mine.find(p => p.isDefault);
          if (preferred && current()) { setSelected(preferred.id); setName(preferred.name); setIsDefault(true); onApply(preferred.settings); }
        }
      } catch { if (current()) setMessage("ไม่พบโปรไฟล์หรือโหลดไม่ได้ ใช้ค่าเริ่มต้นของระบบแทน"); }
      finally { if (current()) { setLoading(false); onLoadingChange(false); } }
    }
    let subscription: { unsubscribe(): void } | undefined;
    try {
      const client = createClient();
      subscription = client.auth.onAuthStateChange((_event, session) => { queueMicrotask(() => void load(session?.user && !session.user.is_anonymous ? session.user.id : null)); }).data.subscription;
      void client.auth.getUser().then(({ data }) => load(data.user && !data.user.is_anonymous ? data.user.id : null)).catch(() => load(null));
    } catch { void load(null); }
    return () => { alive = false; requests.current++; subscription?.unsubscribe(); };
  }, [onApply, onMemberChange, onLoadingChange]);

  async function save(asNew: boolean) {
    if (lock.current || !member || disabled) return;
    const payload = parsePrintProfile({ name, settings, isDefault });
    if (!payload) { setMessage("กรุณาตั้งชื่อและตรวจค่าของโปรไฟล์"); return; }
    lock.current = true; setSaving(true); setMessage("");
    const version = generation.current;
    try {
      const response = await fetch(asNew ? "/api/print-profiles" : `/api/print-profiles/${selected}`, { method: asNew ? "POST" : "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (generation.current !== version) return;
      if (!response.ok) { setMessage(response.status === 409 ? "บันทึกได้สูงสุด 5 โปรไฟล์ กรุณาลบรายการเดิมก่อน" : "บันทึกโปรไฟล์ไม่สำเร็จ กรุณาลองใหม่"); return; }
      const saved: SavedPrintProfile = await response.json();
      if (generation.current !== version) return;
      setProfiles(previous => [...previous.filter(p => p.id !== saved.id).map(p => saved.isDefault ? { ...p, isDefault: false } : p), saved]);
      setSelected(saved.id); setShared(null); setName(saved.name); setIsDefault(saved.isDefault); setQuery(saved.id); setMessage("บันทึกโปรไฟล์แล้ว");
    } catch { if (generation.current === version) setMessage("บันทึกโปรไฟล์ไม่สำเร็จ กรุณาลองใหม่"); }
    finally { lock.current = false; setSaving(false); }
  }
  async function remove() {
    if (!owned || lock.current || !window.confirm(t("ลบโปรไฟล์นี้หรือไม่?"))) return;
    lock.current = true; setSaving(true); const version = generation.current;
    try {
      const response = await fetch(`/api/print-profiles/${owned.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error();
      const list = await fetch("/api/print-profiles", { cache: "no-store" });
      if (!list.ok) throw new Error();
      const mine: SavedPrintProfile[] = await list.json();
      if (generation.current !== version) return;
      setProfiles(mine); setSelected(""); setName(""); setIsDefault(false); setShared(null); setQuery(null); onApply(null); setMessage("ลบโปรไฟล์แล้ว");
    } catch { if (generation.current === version) setMessage("ลบโปรไฟล์ไม่สำเร็จ กรุณาลองใหม่"); }
    finally { lock.current = false; setSaving(false); }
  }
  async function share() {
    if (!owned) return;
    const url = new URL(window.location.href); url.search = ""; url.hash = ""; url.searchParams.set("profile", owned.id);
    try { await navigator.clipboard.writeText(url.href); setMessage("คัดลอกลิงก์โปรไฟล์ที่บันทึกไว้แล้ว"); }
    catch { setMessage(url.href); }
  }
  return <section className="calculator-card calculator-profiles" aria-labelledby="saved-profiles">
    <h2 id="saved-profiles">{t("โปรไฟล์ของฉัน")} <small>{profiles.length}/{PRINT_PROFILE_LIMIT}</small></h2>
    {loading ? <p role="status">{t("กำลังโหลดโปรไฟล์…")}</p> : <>
      {shared && <p className="calculator-hint">{t("กำลังใช้โปรไฟล์ที่แชร์")}: <strong>{shared.name}</strong> · {t("การแก้ไขไม่เปลี่ยนต้นฉบับ")}</p>}
      {member ? <fieldset disabled={disabled || saving} className="calculator-fields"><div className="calculator-selects">
        <label>{t("เลือกโปรไฟล์")}<select aria-label={t("เลือกโปรไฟล์")} value={selected} onChange={event => { const value = profiles.find(p => p.id === event.target.value); setSelected(value?.id ?? ""); setShared(null); setName(value?.name ?? ""); setIsDefault(value?.isDefault ?? false); onApply(value?.settings ?? null); setQuery(value?.id ?? null); setMessage(""); }}><option value="">{t("ค่าเริ่มต้นของระบบ / โปรไฟล์ใหม่")}</option>{profiles.map(p => <option key={p.id} value={p.id}>{p.name}{p.isDefault ? ` · ${t("ค่าเริ่มต้น")}` : ""}</option>)}</select></label>
        <label>{t("ชื่อโปรไฟล์")}<input maxLength={80} value={name} onChange={event => setName(event.target.value)} /></label>
      </div><label className="calculator-check"><input type="checkbox" checked={isDefault} onChange={event => setIsDefault(event.target.checked)} />{t("ใช้เป็นค่าเริ่มต้นของฉัน")}</label>
      <div className="calculator-actions"><button type="button" className="button primary" disabled={!name.trim() || (!owned && profiles.length >= PRINT_PROFILE_LIMIT)} onClick={() => void save(!owned)}>{t("บันทึกโปรไฟล์")}</button>{owned && <><button type="button" className="button" disabled={profiles.length >= PRINT_PROFILE_LIMIT || !name.trim()} onClick={() => void save(true)}>{t("บันทึกเป็นโปรไฟล์ใหม่")}</button><button type="button" className="button" onClick={() => void share()}>{t("แชร์โปรไฟล์")}</button><button type="button" className="button" onClick={() => void remove()}>{t("ลบโปรไฟล์")}</button></>}</div>
      <p className="calculator-hint">{t("ลิงก์แชร์ใช้ค่าที่บันทึกล่าสุด กรุณาบันทึกก่อนแชร์ · ไม่บันทึกไฟล์โมเดล")}</p></fieldset> : <p className="calculator-hint">{t("ผู้เยี่ยมชมใช้ค่าเริ่มต้นของระบบ ยกเว้นเมื่อเปิดลิงก์โปรไฟล์ที่แชร์")}</p>}
    </>}
    {message && <p role="status" className="calculator-hint">{t(message)}</p>}
    <aside className="calculator-membership"><strong>Advanced Features</strong><p>{t("สมัครสมาชิกเพื่อแยกราคาชั่วโมงแรกและชั่วโมงถัดไป รวมต้นทุนเส้น บันทึกได้สูงสุด 5 โปรไฟล์ ตั้งเป็นค่าเริ่มต้น และแชร์ให้ผู้อื่นใช้ได้")}</p>{!member && <a className="button primary" href="/login?next=%2Fprint-estimate">{t("สมัครสมาชิก / เข้าสู่ระบบ")}</a>}</aside>
  </section>;
}
