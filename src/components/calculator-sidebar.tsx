import { Suspense } from "react";
import Link from "next/link";
import Image from "next/image";
import { T } from "./language-provider";
import { getProjectBySlug, getProfileById } from "@/lib/data";
import { isSalePrice } from "@/lib/project-sale";

const featuredProjectId = "b6d2cf53-f206-4cad-a1d7-12d74d6acbf7";

async function FeaturedProject() {
  const project = await getProjectBySlug(featuredProjectId);
  if (!project) return null;
  const owner = await getProfileById(project.ownerId);
  const hasFlash = Boolean(project.content?.firmwareId && project.content.boardId);
  const has3d = Boolean(project.content?.modelIds.length);
  const forSale = isSalePrice(project.content?.salePrice);
  return <article className="project-card calculator-featured-project">
    <Link href={`/projects/${project.slug}`} className="project-card-link"><div className="card-image">
      {project.cover ? <Image src={project.cover} alt={project.title} fill sizes="(max-width: 599px) 100vw, 280px" crossOrigin="anonymous" unoptimized className="object-cover" /> : <span className="muted"><T text="ยังไม่มีภาพปก" /></span>}
      {(hasFlash || has3d || forSale) && <div className="card-capabilities">{hasFlash && <span>Flash</span>}{has3d && <span>3D</span>}{forSale && <span className="card-sale-badge"><span className="sr-only"><T text="มีจำหน่าย" /></span><T text="$" /></span>}</div>}
    </div><div className="card-body"><h3>{project.title}</h3></div></Link>
    {owner && <div className="card-footer"><p className="card-author">{owner.name}</p></div>}
  </article>;
}

export default function CalculatorSidebar() {
  return <aside className="calculator-sidebar" aria-label="Advertisement and featured project">
    <div className="calculator-ad-slot"><span><T text="พื้นที่โฆษณา" /></span></div>
    <Suspense fallback={<p className="calculator-hint"><T text="กำลังโหลดโปรเจกต์…" /></p>}><FeaturedProject /></Suspense>
  </aside>;
}
