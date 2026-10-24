import { Suspense } from "react";
import { T } from "@/components/language-provider";
import { ProjectExplorer } from "@/components/project-explorer";
import { getProjectCards } from "@/lib/data";

export default function Home() {
  return <main><Suspense fallback={<p className="container" role="status"><T text="กำลังโหลดผลงาน…" /></p>}><Gallery /></Suspense></main>;
}

async function Gallery() {
  const projects = await getProjectCards();
  return <ProjectExplorer projects={projects} />;
}
