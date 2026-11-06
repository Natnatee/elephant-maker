import { Suspense } from "react";
import { T } from "@/components/language-provider";
import { ProjectExplorer } from "@/components/project-explorer";
import { getProjectCards } from "@/lib/data";
import type { Metadata } from "next";
import { publicSiteUrl } from "@/lib/project-metadata";

export const metadata: Metadata = {
  title: "โปรเจกต์ DIY จากชุมชน Elephant Maker",
  description: "ค้นหาโปรเจกต์ DIY ที่ทำตามได้จริง พร้อมคู่มือ อุปกรณ์ แท็ก และไฟล์จากชุมชนคนทำของไทย",
  alternates: { canonical: publicSiteUrl().href },
};

export default function Home() {
  return <main><Suspense fallback={<div className="project-loading" role="status" aria-live="polite"><span className="project-loading-spinner" aria-hidden="true" /><span><T text="กำลังโหลดผลงาน…" /></span></div>}><Gallery /></Suspense></main>;
}

async function Gallery() {
  const projects = await getProjectCards();
  return <ProjectExplorer projects={projects} />;
}
