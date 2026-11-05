"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useProjectSearch, projectSearchUrl, updateProjectSearch } from "@/lib/project-search";
import { useLanguage } from "./language-provider";
import { Icon } from "./icons";

export function SiteSearch({ pathname }: { pathname: string }) {
  const { t } = useLanguage();
  const router = useRouter();
  const { search, sort } = useProjectSearch();
  const [draft, setDraft] = useState(search);
  const [draftSort, setDraftSort] = useState(sort);
  const selectedSort = pathname === "/" ? sort : draftSort;
  const term = pathname === "/" ? search : draft;
  function changeSearch(value: string) {
    setDraft(value);
    if (pathname === "/") updateProjectSearch(value, sort);
  }
  function searchProjects(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pathname === "/") {
      updateProjectSearch(term, sort);
      document.getElementById("explore")?.scrollIntoView({ block: "start" });
    } else {
      const destination = projectSearchUrl(term, selectedSort);
      if (window.crossOriginIsolated) window.location.assign(destination);
      else router.push(destination);
    }
  }
  return <form className="topbar-search" role="search" action="/" onSubmit={searchProjects}>
    <div className="search-box">
      <button type="submit" className="search-submit" aria-label={t("ค้นหาโปรเจกต์")}><Icon name="search" size={22} /></button>
      <label className="sr-only" htmlFor="project-search">{t("ค้นหาโปรเจกต์")}</label>
      <input id="project-search" name="q" type="search" value={term} onChange={event => changeSearch(event.target.value)} placeholder={t("ค้นหาผลงาน")} />
      {term && <button type="button" className="clear-search" onClick={() => changeSearch("")} aria-label={t("ล้างคำค้น")}><Icon name="close" /></button>}
    </div>
    <label className="sort-select"><span className="sr-only">{t("เรียงโปรเจกต์")}</span>
      <select name="sort" value={selectedSort} onChange={event => {
        if (pathname === "/") updateProjectSearch(term, event.target.value);
        else setDraftSort(event.target.value);
      }}>
        <option value="newest">{t("ใหม่ล่าสุด")}</option>
        <option value="title">{t("ชื่อผลงาน")}</option>
      </select>
    </label>
  </form>;
}
