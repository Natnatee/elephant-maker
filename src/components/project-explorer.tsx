"use client";

import { useMemo, useState } from "react";
import { useLanguage, T } from "./language-provider";
import { useProjectSearch, updateProjectSearch } from "@/lib/project-search";
import Link from "next/link";
import Image from "next/image";
import type { ProjectCard } from "@/lib/types";
import { PROJECT_TAGS } from "@/lib/submission-types";
import { filterProjects } from "@/lib/project-filter";
import { isSalePrice } from "@/lib/project-sale";
import { Icon } from "./icons";
import { ProjectCardActions } from "./project-card-actions";

export function ProjectExplorer({ projects }: { projects: ProjectCard[] }) {
  const { t } = useLanguage();
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [loadedImages, setLoadedImages] = useState<Record<string, boolean>>({});
  const { search, sort } = useProjectSearch();

  const results = useMemo(() => filterProjects(projects, selectedTags, search, sort), [projects, selectedTags, search, sort]);
  const filtered = Boolean(search || selectedTags.length);
  function reset() { updateProjectSearch("", sort); setSelectedTags([]); }
  function markLoaded(src: string) {
    setLoadedImages(current => (current[src] ? current : { ...current, [src]: true }));
  }
  return <section id="explore" className="gallery-explorer" aria-labelledby="explore-title">

    <div className="category-tabs" role="group" aria-label={t("กรองแท็ก เลือกได้หลายแท็ก")}>
      <button type="button" className={`category-tab${!selectedTags.length ? " selected" : ""}`} aria-pressed={!selectedTags.length} onClick={() => setSelectedTags([])}><T text="ทั้งหมด" /></button>
      {PROJECT_TAGS.map(name => <button type="button" key={name} className={`category-tab${selectedTags.includes(name) ? " selected" : ""}`} aria-pressed={selectedTags.includes(name)} onClick={() => setSelectedTags(current => current.includes(name) ? current.filter(tag => tag !== name) : [...current, name])}>{t(name)}</button>)}
    </div>
    <h1 id="explore-title" className="sr-only"><T text="โปรเจกต์ทั้งหมด" /></h1>
    <div className="results-heading"><p role="status" aria-live="polite">{t("พบ {count} โปรเจกต์", { count: results.length })}</p>{filtered && <button className="text-button" onClick={reset}><T text="ล้างตัวกรองทั้งหมด" /></button>}</div>
    {results.length ? <div className="project-grid">{results.map((project, index) => {
      const coverSrc = project.cover ? (project.coverThumbnail || project.cover) : "";
      const isCoverLoaded = Boolean(coverSrc && loadedImages[coverSrc]);
      return <article className="project-card" key={project.id}>
        <Link href={`/projects/${project.slug}`} className="project-card-link"><div className={`card-image${coverSrc ? (isCoverLoaded ? " is-loaded" : " image-skeleton") : " is-loaded"}`}>{coverSrc ? <Image ref={img => { if (img?.complete && img.naturalWidth > 0) markLoaded(coverSrc); }} src={coverSrc} alt={project.title} fill sizes="(max-width: 599px) 100vw, (max-width: 1023px) 50vw, 25vw" quality={60} unoptimized loading={index === 0 ? "eager" : "lazy"} fetchPriority={index === 0 ? "high" : "auto"} onLoad={() => markLoaded(coverSrc)} onError={() => markLoaded(coverSrc)} className={`object-cover card-cover-image${isCoverLoaded ? " is-loaded" : ""}`} /> : <span className="muted"><T text="ยังไม่มีภาพปก" /></span>}{(project.hasFlash || project.has3d || isSalePrice(project.salePrice)) && <div className="card-capabilities">{project.hasFlash && <span>Flash</span>}{project.has3d && <span>3D</span>}{isSalePrice(project.salePrice) && <span className="card-sale-badge" aria-label={t("มีจำหน่าย")} title={t("มีจำหน่าย")}>{t("$")}</span>}</div>}</div><div className="card-body"><h2 title={project.title}>{project.title}</h2></div></Link>
        <div className="card-footer"><p className="card-author" title={project.ownerName}>{project.ownerName}</p><ProjectCardActions id={project.id} title={project.title} /></div>
      </article>;
    })}</div> : <div className="empty-state"><Icon name="search" size={32} /><h2>{t(projects.length ? "ไม่พบผลงานที่ตรงกับคำค้น" : "ยังไม่มีผลงาน")}</h2>{projects.length ? <button className="button secondary" onClick={reset}><T text="ดูโปรเจกต์ทั้งหมด" /></button> : <Link className="button primary" href="/submit"><T text="ฝากผลงานแรก" /></Link>}</div>}
  </section>;
}
