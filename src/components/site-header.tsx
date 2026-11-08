"use client";

import Link from "next/link";
import { LanguageSwitcher, useLanguage } from "./language-provider";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { ElephantMark, Icon } from "./icons";
import { SiteSearch } from "./site-search";
import { NotificationBell } from "./notification-bell";

const navigation = [
  { href: "/#explore", label: "สำรวจโปรเจกต์", icon: "cube" },
  { href: "/submit", label: "ฝากผลงาน", icon: "plus" },
  { href: "/pixel-art", label: "Pixel Art Maker", icon: "pixel" },
  { href: "/print-estimate", label: "ประเมินเวลาพิมพ์ 3D", icon: "clock" },
  { href: "/feedback", label: "ฝากถึงผู้พัฒนา", icon: "chat" },
  { href: "/submit/firmware-guide", label: "คู่มือเฟิร์มแวร์", icon: "chip" },
] as const;

type HeaderMember = { id: string; name: string; avatar: string | null };
function safeAvatar(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function AccountAvatar({ name, src }: { name: string; src: string | null }) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  return <span className="profile-avatar" aria-hidden="true">
    {src && failedSource !== src ?
      // eslint-disable-next-line @next/next/no-img-element -- OAuth/profile avatars can use arbitrary image hosts.
      <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailedSource(src)} /> :
      <span>{Array.from(name.trim()).slice(0, 2).join("").toLocaleUpperCase()}</span>}
  </span>;
}

export function SiteHeader() {
  const pathname = usePathname();
  useEffect(() => {
    // COEP belongs to the document, not the current Next.js route. Leaving an
    // isolated document must reset it before loading YouTube or other embeds.
    if (typeof window === "undefined" || !window.crossOriginIsolated) return;
    const navigate = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(anchor instanceof HTMLAnchorElement) || anchor.hasAttribute("download") || (anchor.target && anchor.target !== "_self")) return;
      const destination = new URL(anchor.href, window.location.href);
      if (destination.origin !== window.location.origin || destination.pathname === window.location.pathname) return;
      event.preventDefault();
      event.stopPropagation();
      window.location.assign(destination.href);
    };
    document.addEventListener("click", navigate, true);
    return () => document.removeEventListener("click", navigate, true);
  }, [pathname]);
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [toolsPath, setToolsPath] = useState<string | null>(null);
  const toolsOpen = toolsPath === pathname;
  const toolsToggleRef = useRef<HTMLButtonElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const [member, setMember] = useState<HeaderMember | null>(null);
  const [profile, setProfile] = useState<HeaderMember | null>(null);
  const [accountPath, setAccountPath] = useState<string | null>(null);
  const accountOpen = accountPath === pathname;
  const accountId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const firstLinkRef = useRef<HTMLAnchorElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const accountToggleRef = useRef<HTMLButtonElement>(null);
  const accountLinkRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    let active = true;
    const supabase = createClient();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      const user = session?.user && !session.user.is_anonymous ? session.user : null;
      const name = user?.user_metadata?.name ?? user?.user_metadata?.full_name;
      setMember(user ? {
        id: user.id,
        name: typeof name === "string" && name.trim() ? name.trim() : "",
        avatar: safeAvatar(user.user_metadata?.avatar_url ?? user.user_metadata?.picture),
      } : null);
      setAccountPath(null);
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  const memberId = member?.id;
  useEffect(() => {
    if (!memberId) return;
    let active = true;
    let request = 0;
    const supabase = createClient();
    async function loadProfile() {
      const current = ++request;
      try {
        const { data, error } = await supabase.from("profiles").select("name,avatar").eq("id", memberId!).maybeSingle();
        if (active && current === request && !error && data) setProfile({ id: memberId!, name: data.name?.trim() || "", avatar: safeAvatar(data.avatar) });
      } catch {
        // Keep provider details visible if the profile request is temporarily unavailable.
      }
    }
    void loadProfile();
    window.addEventListener("focus", loadProfile);
    window.addEventListener("elephant-maker:profile-updated", loadProfile);
    return () => {
      active = false;
      window.removeEventListener("focus", loadProfile);
      window.removeEventListener("elephant-maker:profile-updated", loadProfile);
    };
  }, [memberId, pathname]);

  useEffect(() => {
    if (!open) return;
    firstLinkRef.current?.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") { event.preventDefault(); setOpen(false); toggleRef.current?.focus(); }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  useEffect(() => {
    if (!toolsOpen) return;
    toolsRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setToolsPath(null);
        toolsToggleRef.current?.focus();
      }
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [toolsOpen]);

  useEffect(() => {
    if (!accountOpen) return;
    accountLinkRef.current?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !accountRef.current?.contains(event.target)) setAccountPath(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); setAccountPath(null); accountToggleRef.current?.focus(); }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [accountOpen]);

  function close() {
    setOpen(false);
    setToolsPath(null);
    setAccountPath(null);
    if (open) toggleRef.current?.focus();
    else if (toolsOpen) toolsToggleRef.current?.focus();
  }
  function isActive(href: string) {
    if (href === "/#explore") return pathname === "/";
    if (href === "/submit") return (pathname === "/submit" || pathname.startsWith("/submit/")) && !pathname.startsWith("/submit/firmware-guide");
    return pathname === href || pathname.startsWith(`${href}/`);
  }
  function navigationLinks(mobile = false) {
    return navigation.map(({ href, label, icon }, index) => {
          // Isolation headers require a new document, not a client-side RSC transition.
          const NavigationLink = href === "/print-estimate" ? "a" : Link;
          return <NavigationLink key={href} href={href}
      ref={mobile && index === 0 ? firstLinkRef : undefined}
      className={`sidebar-link${isActive(href) ? " active" : ""}`} aria-current={isActive(href) ? "page" : undefined} onClick={close}>
      <Icon name={icon} size={22} /><span>{t(label)}</span>
    </NavigationLink>;
    });
  }

  const currentProfile = profile?.id === member?.id ? profile : null;
  const accountName = currentProfile?.name || member?.name || t("สมาชิก");
  const avatar = currentProfile?.avatar || member?.avatar || null;

  return <>
    <aside className="site-sidebar">
      <Link href="/" className="brand sidebar-brand" aria-label={t("ElephantMaker หน้าหลัก")}>
        <ElephantMark size={40} /><span>ElephantMaker</span>
      </Link>
      <nav className="sidebar-nav" aria-label={t("เมนูหลัก")}>{navigationLinks()}</nav>
    </aside>

    <header className="site-topbar">
      <div className="topbar-mobile-brand">
        <button ref={toggleRef} type="button" className="mobile-menu-toggle" aria-label={t(open ? "ปิดเมนู" : "เปิดเมนู")}
          aria-expanded={open} aria-controls="mobile-nav" onClick={() => { setAccountPath(null); setToolsPath(null); if (open) close(); else setOpen(true); }}>
          <Icon name={open ? "close" : "menu"} size={24} />
        </button>
        <Link href="/" className="brand" aria-label={t("ElephantMaker หน้าหลัก")} onClick={close}>
          <ElephantMark size={36} /><span>ElephantMaker</span>
        </Link>
      </div>
      {member && <NotificationBell key={`${member.id}:${pathname}`} onOpen={close} />}
      <button ref={toolsToggleRef} type="button" className="mobile-menu-toggle mobile-tools-toggle"
        aria-label={t(toolsOpen ? "ปิดเมนู" : "ค้นหาและบัญชี")} aria-expanded={toolsOpen} aria-controls="mobile-tools"
        onClick={() => { setOpen(false); setAccountPath(null); if (toolsOpen) close(); else setToolsPath(pathname); }}>
        {toolsOpen ? <Icon name="close" size={24} /> : member ? <AccountAvatar name={accountName} src={avatar} /> : <Icon name="user" size={24} />}
      </button>
      <div id="mobile-tools" ref={toolsRef} className={`topbar-controls${toolsOpen ? " is-open" : ""}`}>
      <div className="mobile-tools-heading">{t("ค้นหาและบัญชี")}</div>
      <SiteSearch key={pathname} pathname={pathname} />
      <div className="topbar-actions">
        <Link href="/submit" className="button primary upload-button topbar-upload" aria-label={t("ฝากผลงาน")} onClick={close}><Icon name="plus" size={20} /><span>{t("ฝากผลงาน")}</span></Link>
        <LanguageSwitcher />
        {member && <div className="mobile-account-summary">
          <AccountAvatar name={accountName} src={avatar} /><strong>{accountName}</strong>
          <Link href="/account" className="profile-dropdown-item" onClick={close}><Icon name="user" size={20} /><span>{t("บัญชีของฉัน")}</span></Link>
          <form method="post" action="/auth/signout"><button type="submit" className="profile-dropdown-item profile-dropdown-logout"><Icon name="logout" size={20} /><span>{t("ออกจากระบบ")}</span></button></form>
        </div>}
        {member ? <div className="profile-control" ref={accountRef} onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setAccountPath(null);
        }}>
          <button ref={accountToggleRef} type="button" className="profile-toggle" title={accountName} aria-label={t("เมนูบัญชี")}
            aria-expanded={accountOpen} aria-controls={accountId} onClick={() => setAccountPath(accountOpen ? null : pathname)}
            onKeyDown={event => { if (event.key === "ArrowDown") { event.preventDefault(); setAccountPath(pathname); } }}>
            <AccountAvatar name={accountName} src={avatar} />
          </button>
          {accountOpen && <div id={accountId} className="profile-dropdown">
            <div className="profile-dropdown-heading"><AccountAvatar name={accountName} src={avatar} /><strong>{accountName}</strong></div>
            <nav aria-label={t("เมนูบัญชี")}>
              <Link href="/account" ref={accountLinkRef} className="profile-dropdown-item" onClick={() => setAccountPath(null)}>
                <Icon name="user" size={20} /><span>{t("บัญชีของฉัน")}</span><Icon name="arrow" size={16} />
              </Link>
              <form method="post" action="/auth/signout">
                <button type="submit" className="profile-dropdown-item profile-dropdown-logout"><Icon name="logout" size={20} /><span>{t("ออกจากระบบ")}</span></button>
              </form>
            </nav>
          </div>}
        </div> : <Link href="/login" className="topbar-login" aria-label={t("เข้าสู่ระบบ")} onClick={close}><Icon name="user" size={20} /><span>{t("เข้าสู่ระบบ")}</span></Link>}
      </div>
      </div>
    </header>

    {(open || toolsOpen) && <>
      <button type="button" className="sidebar-overlay" aria-label={t("ปิดเมนู")} onClick={close} />
      {open && <nav id="mobile-nav" className="mobile-nav" aria-label={t("เมนูมือถือ")}>{navigationLinks(true)}</nav>}
    </>}
  </>;
}
