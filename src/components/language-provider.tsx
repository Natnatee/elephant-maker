"use client";

import { useCallback, useEffect, useSyncExternalStore, type IframeHTMLAttributes, type ReactNode } from "react";
import { isLocale, LANGUAGE_STORAGE_KEY, translate, type Locale, type TranslationValues } from "@/lib/i18n";

type LanguageContextValue = {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (text: string, values?: TranslationValues) => string;
};


const LANGUAGE_EVENT = "elephant-maker:language-changed";
let memoryLocale: Locale = "th";
function languageSnapshot(): Locale {
  try {
    if (typeof window !== "undefined") {
      const param = new URLSearchParams(window.location.search).get("lang");
      if (isLocale(param)) {
        memoryLocale = param;
        try { localStorage.setItem(LANGUAGE_STORAGE_KEY, param); } catch { /* Ignore storage errors */ }
        return param;
      }
    }
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return isLocale(stored) ? stored : memoryLocale;
  } catch { return memoryLocale; }
}
function subscribeLanguage(notify: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === LANGUAGE_STORAGE_KEY || event.key === null) {
      memoryLocale = isLocale(event.newValue) ? event.newValue : "th";
      notify();
    }
  };
  window.addEventListener("storage", storage);
  window.addEventListener(LANGUAGE_EVENT, notify);
  return () => {
    window.removeEventListener("storage", storage);
    window.removeEventListener(LANGUAGE_EVENT, notify);
  };
}

function setLocale(next: Locale) {
  if (!isLocale(next)) return;
  memoryLocale = next;
  try { localStorage.setItem(LANGUAGE_STORAGE_KEY, next); } catch { /* Keep an in-memory preference when storage is disabled. */ }
  if (typeof window !== "undefined") {
    try {
      const url = new URL(window.location.href);
      if (next === "en") {
        url.searchParams.set("lang", "en");
      } else {
        url.searchParams.delete("lang");
      }
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    } catch { /* Ignore URL update errors in non-standard environments */ }
  }
  window.dispatchEvent(new Event(LANGUAGE_EVENT));
}

export function useLanguage(): LanguageContextValue {
  // Each consumer needs its own server snapshot: streamed Suspense boundaries can hydrate
  // after the root has already loaded the browser preference. A locale context alone mismatches.
  const locale = useSyncExternalStore(subscribeLanguage, languageSnapshot, () => "th" as const);
  const t = useCallback((text: string, values?: TranslationValues) => translate(locale, text, values), [locale]);
  return { locale, setLocale, t };
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const { locale, setLocale } = useLanguage();
  useEffect(() => {
    document.documentElement.lang = locale;
    const param = new URLSearchParams(window.location.search).get("lang");
    if (isLocale(param) && param !== locale) {
      setLocale(param);
    } else if (locale === "en" && param !== "en") {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("lang", "en");
        window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      } catch { /* Ignore history state error */ }
    }
  }, [locale, setLocale]);
  return <>{children}</>;
}

export function appendLocaleParam(url: string, locale: Locale): string {
  if (locale !== "en") return url;
  try {
    const dummyBase = "https://elephant-maker.internal";
    const parsed = new URL(url, dummyBase);
    parsed.searchParams.set("lang", locale);
    return url.startsWith("http://") || url.startsWith("https://")
      ? parsed.href
      : `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    const separator = url.includes("?") ? "&" : "?";
    return `${url}${separator}lang=${locale}`;
  }
}
export function T({ text, values }: { text: string; values?: TranslationValues }) {
  const { t } = useLanguage();
  return <>{t(text, values)}</>;
}

function LanguageFlag({ locale }: { locale: Locale }) {
  // SVG keeps flags visible on Windows, where regional-indicator emoji may render as letters.
  return <svg aria-hidden="true" width="22" height="16" viewBox="0 0 60 40" focusable="false">
    {locale === "th" ? <>
      <path fill="#a51931" d="M0 0h60v40H0z" />
      <path fill="#f4f5f8" d="M0 7h60v26H0z" />
      <path fill="#2d2a4a" d="M0 13h60v14H0z" />
    </> : <>
      <path fill="#012169" d="M0 0h60v40H0z" />
      <path stroke="#fff" strokeWidth="8" d="m0 0 60 40M60 0 0 40" />
      <path stroke="#c8102e" strokeWidth="3" d="m0 0 60 40M60 0 0 40" />
      <path stroke="#fff" strokeWidth="13" d="M30 0v40M0 20h60" />
      <path stroke="#c8102e" strokeWidth="7" d="M30 0v40M0 20h60" />
    </>}
  </svg>;
}

export function LanguageSwitcher() {
  const { locale, setLocale } = useLanguage();
  return <div className="language-switcher" role="group" aria-label="Language / ภาษา">
    <button type="button" lang="th" aria-label="ภาษาไทย" aria-pressed={locale === "th"} onClick={() => setLocale("th")}><LanguageFlag locale="th" /></button>
    <button type="button" lang="en" aria-label="English" aria-pressed={locale === "en"} onClick={() => setLocale("en")}><LanguageFlag locale="en" /></button>
  </div>;
}

export function LocalizedIframe({ title, ...props }: IframeHTMLAttributes<HTMLIFrameElement> & { title: string }) {
  const { t } = useLanguage();
  return <iframe {...props} title={t(title)} />;
}

export function LocalizedPrice({ value }: { value: number }) {
  const { locale } = useLanguage();
  return <>{new Intl.NumberFormat(locale === "en" ? "en-GB" : "th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 0 }).format(value)}</>;
}
