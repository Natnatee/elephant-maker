import type { Metadata } from "next";
import type { Project } from "./types";

/** Never derive public canonicals from the incoming host or a preview deployment. */
export function publicSiteUrl(): URL {
  const configured = process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined);
  if (!configured && process.env.NODE_ENV === "production") throw new Error("Set NEXT_PUBLIC_SITE_URL to the public production URL");
  const url = new URL(configured || "http://localhost:3000");
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error("Invalid public site URL");
  return new URL(url.origin);
}

export function projectMetadata(project: Pick<Project, "slug" | "title" | "highlight">, preview = false): Metadata {
  if (preview) return {
    title: "ตัวอย่างผลงาน",
    description: "ตัวอย่างส่วนตัวสำหรับเจ้าของผลงาน",
    robots: { index: false, follow: false, noarchive: true, nosnippet: true, noimageindex: true },
    openGraph: { title: "Elephant Maker", description: "ตัวอย่างส่วนตัวสำหรับเจ้าของผลงาน", images: [] },
    twitter: { card: "summary", title: "Elephant Maker", description: "ตัวอย่างส่วนตัวสำหรับเจ้าของผลงาน", images: [] },
  };
  const url = new URL(`/projects/${encodeURIComponent(project.slug)}`, publicSiteUrl()).href;
  const image = { url: `${url}/opengraph-image`, width: 1200, height: 630, type: "image/png", alt: `${project.title} | Elephant Maker` };
  const description = project.highlight ?? "";
  return {
    metadataBase: publicSiteUrl(),
    title: project.title,
    description,
    alternates: { canonical: url },
    openGraph: { title: project.title, description, type: "article", locale: "th_TH", siteName: "Elephant Maker", url, images: [image] },
    twitter: { card: "summary_large_image", title: project.title, description, images: [image] },
  };
}
