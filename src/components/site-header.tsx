"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { ElephantMark, Icon } from "./icons";

const navigation = [
  { href: "/#explore", label: "สำรวจโปรเจกต์", icon: "cube" },

  { href: "/submit", label: "ฝากผลงาน", icon: "plus" },
  { href: "/feedback", label: "ฝากถึงผู้พัฒนา", icon: "chat" },
  { href: "/submit/firmware-guide", label: "คู่มือเฟิร์มแวร์", icon: "chip" },
] as const;

export function SiteHeader() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [member, setMember] = useState<{ id: string; name: string } | null>(null);
  const [profile, setProfile] = useState<{ id: string; name: string } | null>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const firstLinkRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    let active = true;
    const supabase = createClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      const user = session?.user;
      const name = user?.user_metadata?.name ?? user?.user_metadata?.full_name;
      setMember(user ? { id: user.id, name: typeof name === "string" && name.trim() ? name.trim() : "สมาชิก" } : null);
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const memberId = member?.id;
  useEffect(() => {
    if (!memberId) return;
    let active = true;
    let request = 0;
    const supabase = createClient();
    async function loadName() {
      const current = ++request;
      try {
        const { data, error } = await supabase.from("profiles").select("name").eq("id", memberId!).maybeSingle();
        if (active && current === request && !error && data?.name?.trim()) setProfile({ id: memberId!, name: data.name.trim() });
      } catch {
        // Keep the provider name visible if the profile request is temporarily unavailable.
      }
    }
    void loadName();
    window.addEventListener("focus", loadName);
    window.addEventListener("elephant-maker:profile-updated", loadName);
    return () => {
      active = false;
      window.removeEventListener("focus", loadName);
      window.removeEventListener("elephant-maker:profile-updated", loadName);
    };
  }, [memberId, pathname]);

  useEffect(() => {
    if (!open) return;
    firstLinkRef.current?.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        toggleRef.current?.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  function close() {
    setOpen(false);
    if (open) toggleRef.current?.focus();
  }

  function isActive(href: string) {
    if (href === "/#explore") return pathname === "/";
    if (href === "/submit") {
      return (
        (pathname === "/submit" || pathname.startsWith("/submit/")) &&
        !pathname.startsWith("/submit/firmware-guide")
      );
    }
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  const accountHref = member ? "/account" : "/login";
  const accountLabel = member ? (profile?.id === member.id ? profile.name : member.name) : "เข้าสู่ระบบ";

  function navigationLinks(mobile = false) {
    return navigation.map(({ href, label, icon }, index) => (
      <Link
        key={href}
        href={href}
        ref={mobile && index === 0 ? firstLinkRef : undefined}
        className={`sidebar-link${isActive(href) ? " active" : ""}`}
        aria-current={isActive(href) ? "page" : undefined}
        onClick={close}
      >
        <Icon name={icon} size={22} />
        <span>{label}</span>
      </Link>
    ));
  }

  function accountLink() {
    const link = (
      <Link href={accountHref} className="sidebar-account" onClick={close} title={accountLabel}>
        <span>{accountLabel}</span>
      </Link>
    );
    return member ? (
      <div className="sidebar-account-row">
        {link}
        <form method="post" action="/auth/signout">
          <button type="submit" className="sidebar-logout" aria-label="ออกจากระบบ" title="ออกจากระบบ"><Icon name="logout" size={20} /></button>
        </form>
      </div>
    ) : link;
  }

  return (
    <>
      <aside className="site-sidebar">
        <Link
          href="/"
          className="brand sidebar-brand"
          aria-label="ElephantMaker หน้าหลัก"
        >
          <ElephantMark size={40} />
          <span>ElephantMaker</span>
        </Link>
        <nav className="sidebar-nav" aria-label="เมนูหลัก">
          {navigationLinks()}
        </nav>
        <div className="sidebar-bottom">{accountLink()}</div>
      </aside>

      <header className="mobile-header">
        <Link
          href="/"
          className="brand"
          aria-label="ElephantMaker หน้าหลัก"
          onClick={close}
        >
          <ElephantMark size={40} />
          <span>ElephantMaker</span>
        </Link>
        <button
          ref={toggleRef}
          type="button"
          className="mobile-menu-toggle"
          aria-label={open ? "ปิดเมนู" : "เปิดเมนู"}
          aria-expanded={open}
          aria-controls="mobile-nav"
          onClick={() => (open ? close() : setOpen(true))}
        >
          <Icon name={open ? "close" : "menu"} size={24} />
        </button>
      </header>

      {open && (
        <>
          <button
            type="button"
            className="sidebar-overlay"
            aria-label="ปิดเมนู"
            onClick={close}
          />
          <nav id="mobile-nav" className="mobile-nav" aria-label="เมนูมือถือ">
            {navigationLinks(true)}
            <div className="sidebar-bottom">{accountLink()}</div>
          </nav>
        </>
      )}
    </>
  );
}
