"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import type { Project } from "@/lib/types";
import { PROJECT_CATEGORIES } from "@/lib/submission-types";
import { Icon } from "./icons";
import { ProjectCardActions } from "./project-card-actions";

type CardProject = Project & { ownerName: string; tags: string[]; hasFlash: boolean; has3d: boolean };
export function ProjectExplorer({ projects }: { projects: CardProject[] }) {
  const [category, setCategory] = useState("ทั้งหมด");
  const [search, setSearch] = useState("");
  const [tag, setTag] = useState("");
  const [sort, setSort] = useState("newest");
  const allTags = [...new Set(projects.flatMap((project) => project.tags))];
  const results = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("th-TH");
    return projects.filter((project) => (category === "ทั้งหมด" || project.category === category) && (!tag || project.tags.includes(tag)) && (!term || [project.title, project.summary, project.category, project.ownerName, ...project.tags].join(" ").toLocaleLowerCase("th-TH").includes(term))).sort((a, b) => sort === "title" ? a.title.localeCompare(b.title, "th") : (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
  }, [projects, category, search, tag, sort]);
  const filtered = Boolean(search || tag || category !== "ทั้งหมด");
  function reset() { setSearch(""); setTag(""); setCategory("ทั้งหมด"); }
  return <section id="explore" className="gallery-explorer" aria-labelledby="explore-title">
    <div className="gallery-toolbar">
      <div className="search-box"><Icon name="search" size={23} /><label className="sr-only" htmlFor="project-search">ค้นหาโปรเจกต์</label><input id="project-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ค้นหาผลงาน" />{search && <button className="clear-search" onClick={() => setSearch("")} aria-label="ล้างคำค้น"><Icon name="close" /></button>}</div>
      <Link href="/submit" className="button primary upload-button"><Icon name="plus" />ฝากผลงาน</Link>
    </div>
    <div className="category-tabs" role="group" aria-label="หมวดโปรเจกต์">{["ทั้งหมด", ...PROJECT_CATEGORIES].map((name) => <button key={name} className={`category-tab${category === name ? " selected" : ""}`} aria-pressed={category === name} onClick={() => setCategory(name)}>{name}</button>)}</div>
    <div className="gallery-heading"><h1 id="explore-title">{category === "ทั้งหมด" ? "โปรเจกต์ทั้งหมด" : category}</h1><div className="gallery-controls">
      {!!allTags.length && <label className="sort-select"><span className="sr-only">กรองแท็ก</span><select value={tag} onChange={(event) => setTag(event.target.value)}><option value="">ทุกแท็ก</option>{allTags.map((name) => <option key={name}>{name}</option>)}</select></label>}
      <label className="sort-select"><span className="sr-only">เรียงโปรเจกต์</span><select value={sort} onChange={(event) => setSort(event.target.value)}><option value="newest">ใหม่ล่าสุด</option><option value="title">ชื่อผลงาน</option></select></label>
    </div></div>
    <div className="results-heading"><p role="status" aria-live="polite">พบ {results.length} โปรเจกต์</p>{filtered && <button className="text-button" onClick={reset}>ล้างตัวกรองทั้งหมด</button>}</div>
    {results.length ? <div className="project-grid">{results.map((project, index) => <article className="project-card" key={project.id}>
      <Link href={`/projects/${project.slug}`} className="project-card-link"><div className="card-image">{project.cover ? <Image src={project.cover} alt={project.title} fill sizes="(max-width: 599px) 100vw, (max-width: 1023px) 50vw, 25vw" unoptimized loading={index < 4 ? "eager" : "lazy"} className="object-cover" /> : <span className="muted">ยังไม่มีภาพปก</span>}{(project.hasFlash || project.has3d) && <div className="card-capabilities">{project.hasFlash && <span>Flash</span>}{project.has3d && <span>3D</span>}</div>}</div><div className="card-body"><h2 title={project.title}>{project.title}</h2></div></Link>
      <div className="card-footer"><p className="card-author" title={project.ownerName}>{project.ownerName}</p><ProjectCardActions id={project.id} title={project.title} /></div>
    </article>)}</div> : <div className="empty-state"><Icon name="search" size={32} /><h2>{projects.length ? "ไม่พบผลงานที่ตรงกับคำค้น" : "ยังไม่มีผลงาน"}</h2>{projects.length ? <button className="button secondary" onClick={reset}>ดูโปรเจกต์ทั้งหมด</button> : <Link className="button primary" href="/submit">ฝากผลงานแรก</Link>}</div>}
  </section>;
}
