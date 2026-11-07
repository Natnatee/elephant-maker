import { T, LocalizedPrice } from "@/components/language-provider";
import type { Metadata } from "next";
import { projectMetadata } from "@/lib/project-metadata";
import "./project-detail.css";
import "../../feedback/feedback.css";
import ProjectComments from "@/components/project-comments";
import { Suspense } from "react";
import { cacheLife, cacheTag } from "next/cache";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getProjectBySlug, getProjectDetails, getProjectCards, getPublishedProjectSlugs } from "@/lib/data";
import ProjectOwnerEditLink from "@/components/project-owner-edit-link";
import { safeContentUrl } from "@/lib/project-content";
import { isSalePrice, formatSalePrice } from "@/lib/project-sale";
import { ProjectDocument } from "@/components/project-document";
import ProjectFlash from "@/components/project-flash";
import { ProjectGallery } from "@/components/project-gallery";
import { ProjectCardActions } from "@/components/project-card-actions";
import { ProjectEngagement } from "@/components/project-engagement";
import { ContactIcon } from "@/components/contact-icon";
import type { SubmissionContact } from "@/lib/submission-types";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ preview?: string }> };

export async function generateStaticParams() {
  return (await getPublishedProjectSlugs()).map(slug => ({ slug }));
}

async function isPreview(searchParams: Props["searchParams"]) {
  return (await searchParams).preview !== undefined;
}
export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const preview = await isPreview(searchParams);
  const project = await getProjectBySlug((await params).slug, preview);
  if (!project) notFound();
  return projectMetadata(project, preview);
}

export default function ProjectPage(props: Props) {
  return <main className="project-detail-page"><div className="container project-detail-container"><Link href="/" className="project-back-link"><T text="← กลับไปสำรวจผลงาน" /></Link><Suspense fallback={<div className="project-loading" role="status" aria-live="polite"><span className="project-loading-spinner" aria-hidden="true" /><span><T text="กำลังโหลดรายละเอียดผลงาน…" /></span></div>}><ProjectContent {...props} /></Suspense></div></main>;
}

function Contact({ contact }: { contact: SubmissionContact }) {
  const labels = { line: "LINE", email: "อีเมล", phone: "โทรศัพท์", facebook: "Facebook", github: "GitHub" };

  let url: string | undefined;
  if (contact.channel === "facebook" || contact.channel === "github") {
    const safe = safeContentUrl(contact.value);
    if (safe && /^https?:\/\//i.test(safe)) url = safe;
  }
  return <li className="flex items-center gap-2"><ContactIcon channel={contact.channel} /><strong>{<T text={labels[contact.channel]} />}: </strong>{url ? <a href={url} target="_blank" rel="noopener noreferrer">{contact.value}</a> : <span>{contact.value}</span>}</li>;
}

async function ProjectContent({ params, searchParams }: Props) {
  const slug = (await params).slug;
  const preview = await isPreview(searchParams);
  const [details, cards] = await Promise.all([getProjectDetails(slug, preview), getProjectCards()]);
  if (!details) notFound();
  return preview
    ? <ProjectView details={details} cards={cards} preview />
    : await CachedProjectView({ slug, details, cards });
}

async function CachedProjectView({ slug, details, cards }: {
  slug: string;
  details: NonNullable<Awaited<ReturnType<typeof getProjectDetails>>>;
  cards: Awaited<ReturnType<typeof getProjectCards>>;
}) {
  "use cache";
  cacheLife("days");
  cacheTag(`project:${slug}`, "project-cards");
  return <ProjectView details={details} cards={cards} preview={false} />;
}

function ProjectView({ details, cards, preview }: {
  details: NonNullable<Awaited<ReturnType<typeof getProjectDetails>>>;
  cards: Awaited<ReturnType<typeof getProjectCards>>;
  preview: boolean;
}) {
  const { project, owner, materials, files, tags } = details;
  const document = project.content;
  const selling = isSalePrice(document?.salePrice);
  const hasFlash = Boolean(document?.firmwareId && document.boardId);
  const models = files.filter((file) => file.kind === "model" && file.url && document?.modelIds.includes(file.id));
  const related = cards.filter((item) => item.id !== project.id).map((item) => ({ item, score: item.tags.filter((name) => tags.some((tag) => tag.name === name)).length })).sort((a, b) => b.score - a.score).slice(0, 3);

  return <>
    {preview && <p role="status" className="muted"><T text="ตัวอย่างฉบับที่บันทึกไว้ · เฉพาะเจ้าของผลงาน" /></p>}
    <ProjectOwnerEditLink projectId={project.id} ownerId={project.ownerId} />
    <section className="panel project-detail-hero" aria-labelledby="project-title">
      {project.cover ? <ProjectGallery cover={project.cover} title={project.title} images={project.images} /> : <div className="empty-state"><T text="ยังไม่มีภาพผลงาน" /></div>}
      <div className="project-hero-info"><p className="project-hero-category">{tags.map(tag => tag.name).join(" · ")}</p><h1 id="project-title">{project.title || <T text="ผลงานที่ยังไม่ได้ตั้งชื่อ" />}</h1>{project.highlight && <p className="project-highlight">{project.highlight}</p>}<div className="project-hero-meta"><span>{owner?.name || "Maker"}</span></div>
        {(hasFlash || models.length > 0 || selling) && <div className="project-hero-buttons">
          {selling && <a className="button project-sale-button" href="#project-contacts">{document!.salePrice === 0 ? <T text="ฟรี" /> : <T text="ราคาขาย {price} บาท" values={{ price: formatSalePrice(document!.salePrice!) }} />}</a>}
                    {hasFlash && <ProjectFlash title={project.title} projectId={project.id} preview={preview} />}
          {models.length === 1 ? <a className="button primary" href={models[0].url!} download><T text="ดาวน์โหลด 3D" /></a> : models.length > 1 ? <details className="project-model-downloads"><summary className="button primary"><T text="ดาวน์โหลด 3D" /></summary><ul>{models.map((file) => <li key={file.id}><a href={file.url!} download>{file.name}</a></li>)}</ul></details> : null}
        </div>}
        {!preview && project.status === "published" && <ProjectEngagement id={project.id} title={project.title} />}
      </div>
    </section>
    <div className="project-detail-columns"><div className="project-detail-content">
      <section className="panel project-content-section" aria-labelledby="summary-title"><h2 id="summary-title" className="section-heading"><T text="สรุปผลงาน" /></h2><p className="muted whitespace-pre-wrap leading-relaxed">{project.summary || <T text="ยังไม่มีสรุปผลงาน" />}</p></section>
      {materials.length > 0 && <section className="panel project-content-section" aria-labelledby="materials-title"><h2 id="materials-title" className="section-heading"><T text="อุปกรณ์ที่ต้องใช้" /></h2><div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only"><T text="รายการอุปกรณ์ จำนวน และราคาประมาณต่อรายการ" /></caption><thead><tr><th scope="col"><T text="รายการ" /></th><th scope="col"><T text="จำนวน" /></th><th scope="col"><T text="ราคาประมาณ" /></th></tr></thead><tbody>{materials.map((item) => <tr key={item.id}><td className="py-3">{safeContentUrl(item.url) ? <a className="project-material-link" href={safeContentUrl(item.url)} target="_blank" rel="noopener noreferrer">{item.name} ↗</a> : item.name}</td><td>{item.quantity} {item.unit}</td><td><LocalizedPrice value={item.estimatedCost} /></td></tr>)}</tbody></table></div></section>}
      {!!document?.blocks.length && <section className="panel project-content-section" aria-labelledby="content-title"><h2 id="content-title" className="section-heading"><T text="รายละเอียดและวิธีทำ" /></h2><ProjectDocument projectId={project.id} document={document} optimizeImages={!preview} /></section>}
      {(!!document?.contacts.length || selling) && <section id="project-contacts" tabIndex={-1} className="panel project-content-section" aria-labelledby="contact-title"><h2 id="contact-title" className="section-heading"><T text="ติดต่อเจ้าของผลงาน" /></h2>{document?.contacts.length ? <ul className="space-y-3">{document.contacts.map((contact) => <Contact key={contact.id} contact={contact} />)}</ul> : <p className="muted"><T text="เจ้าของผลงานยังไม่ได้ระบุช่องทางติดต่อ" /></p>}</section>}
      {!preview && project.status === "published" && <ProjectComments key={project.id} projectId={project.id} slug={project.slug} />}
    </div><aside className="project-related" aria-labelledby="related-title"><h2 id="related-title" className="project-related-title"><T text="โปรเจกต์ที่เกี่ยวข้อง" /></h2>{related.map(({ item }) => <article className="project-card" key={item.id}><Link href={`/projects/${item.slug}`} className="project-card-link"><div className="card-image">{item.cover ? <Image src={item.coverThumbnail || item.cover} alt={item.title} fill sizes="300px" quality={60} unoptimized loading="lazy" className="object-cover" /> : <span className="muted"><T text="ยังไม่มีภาพปก" /></span>}{(item.hasFlash || item.has3d || isSalePrice(item.salePrice)) && <div className="card-capabilities">{item.hasFlash && <span>Flash</span>}{item.has3d && <span>3D</span>}{isSalePrice(item.salePrice) && <span className="card-sale-badge"><span className="sr-only"><T text="มีจำหน่าย" /></span><T text="$" /></span>}</div>}</div><div className="card-body"><h3>{item.title}</h3></div></Link><div className="card-footer"><p className="card-author">{item.ownerName}</p><ProjectCardActions id={item.id} title={item.title} /></div></article>)}{!related.length && <p className="muted"><T text="ยังไม่มีโปรเจกต์ที่เกี่ยวข้อง" /></p>}</aside></div>
  </>;
}
