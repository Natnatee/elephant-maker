"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import type { Project } from "@/lib/types";
import { PROJECT_TAGS } from "@/lib/submission-types";
import { filterProjects } from "@/lib/project-filter";
import { Icon } from "./icons";
import { ProjectCardActions } from "./project-card-actions";

type CardProject = Project & { ownerName: string; tags: string[]; hasFlash: boolean; has3d: boolean };
export function ProjectExplorer({ projects }: { projects: CardProject[] }) {
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [search, setSearch] = useState("");

  const [sort, setSort] = useState("newest");

  const results = useMemo(() => filterProjects(projects, selectedTags, search, sort), [projects, selectedTags, search, sort]);
  const filtered = Boolean(search || selectedTags.length);
  function reset() { setSearch(""); setSelectedTags([]); }
  return <section id="explore" className="gallery-explorer" aria-labelledby="explore-title">
    <div className="gallery-toolbar">
      <div className="search-box"><Icon name="search" size={23} /><label className="sr-only" htmlFor="project-search">ค้นหาโปรเจกต์</label><input id="project-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ค้นหาผลงาน" />{search && <button className="clear-search" onClick={() => setSearch("")} aria-label="ล้างคำค้น"><Icon name="close" /></button>}</div>
      <label className="sort-select"><span className="sr-only">เรียงโปรเจกต์</span><select value={sort} onChange={(event) => setSort(event.target.value)}><option value="newest">ใหม่ล่าสุด</option><option value="title">ชื่อผลงาน</option></select></label>
      <Link href="/submit" className="button primary upload-button"><Icon name="plus" />ฝากผลงาน</Link>
    </div>
    <div className="category-tabs" role="group" aria-label="กรองแท็ก เลือกได้หลายแท็ก">
      <button type="button" className={`category-tab${!selectedTags.length ? " selected" : ""}`} aria-pressed={!selectedTags.length} onClick={() => setSelectedTags([])}>ทั้งหมด</button>
      {PROJECT_TAGS.map(name => <button type="button" key={name} className={`category-tab${selectedTags.includes(name) ? " selected" : ""}`} aria-pressed={selectedTags.includes(name)} onClick={() => setSelectedTags(current => current.includes(name) ? current.filter(tag => tag !== name) : [...current, name])}>{name}</button>)}
    </div>
    <h1 id="explore-title" className="sr-only">โปรเจกต์ทั้งหมด</h1>
    <div className="results-heading"><p role="status" aria-live="polite">พบ {results.length} โปรเจกต์</p>{filtered && <button className="text-button" onClick={reset}>ล้างตัวกรองทั้งหมด</button>}</div>
    {results.length ? <div className="project-grid">{results.map((project, index) => <article className="project-card" key={project.id}>
      <Link href={`/projects/${project.slug}`} className="project-card-link"><div className="card-image">{project.cover ? <Image src={project.cover} alt={project.title} fill sizes="(max-width: 599px) 100vw, (max-width: 1023px) 50vw, 25vw" unoptimized loading={index < 4 ? "eager" : "lazy"} className="object-cover" /> : <span className="muted">ยังไม่มีภาพปก</span>}{(project.hasFlash || project.has3d) && <div className="card-capabilities">{project.hasFlash && <span>Flash</span>}{project.has3d && <span>3D</span>}</div>}</div><div className="card-body"><h2 title={project.title}>{project.title}</h2></div></Link>
      <div className="card-footer"><p className="card-author" title={project.ownerName}>{project.ownerName}</p><ProjectCardActions id={project.id} title={project.title} /></div>
    </article>)}</div> : <div className="empty-state"><Icon name="search" size={32} /><h2>{projects.length ? "ไม่พบผลงานที่ตรงกับคำค้น" : "ยังไม่มีผลงาน"}</h2>{projects.length ? <button className="button secondary" onClick={reset}>ดูโปรเจกต์ทั้งหมด</button> : <Link className="button primary" href="/submit">ฝากผลงานแรก</Link>}</div>}
  </section>;
}
