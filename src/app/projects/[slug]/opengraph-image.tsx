import { ImageResponse } from "next/og";
import { notFound } from "next/navigation";

import { getProjectBySlug } from "@/lib/data";
import { publicSiteUrl } from "@/lib/project-metadata";


export const alt = "Elephant Maker — ผลงานและไอเดียของ Maker";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

async function coverImage(cover: string): Promise<string | undefined> {
  if (!cover) return undefined;
  try {
    // Fetch anonymously: draft assets must never be sent to social crawlers.
    const response = await fetch(new URL(cover, publicSiteUrl()), { signal: AbortSignal.timeout(5000), cache: "no-store" });
    const type = response.headers.get("content-type")?.split(";")[0];
    if (!response.ok || !type || !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(type)) return undefined;
    const data = await response.arrayBuffer();
    return `data:${type};base64,${Buffer.from(data).toString("base64")}`;
  } catch { return undefined; }
}

export default async function OpenGraphImage({ params }: { params: Promise<{ slug: string }> }) {
  // Intentionally ignore preview parameters and never load project_drafts.
  const project = await getProjectBySlug((await params).slug);
  if (!project) notFound();
  const cover = await coverImage(project.cover);
  const options = { ...size, headers: { "Cache-Control": "private, no-store" } };
  const render = (src?: string) => new ImageResponse(
    <div style={{ display: "flex", width: "100%", height: "100%", overflow: "hidden", background: "#e5e7eb" }}>
      {src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" width={size.width} height={size.height} style={{ objectFit: "cover", objectPosition: "center" }} />
      )}
    </div>,
    options,
  );
  if (!cover) return render();
  try {
    // Consume the lazy render here so corrupt images also get a neutral fallback.
    const response = render(cover);
    return new Response(await response.arrayBuffer(), { headers: response.headers });
  } catch {
    return render();
  }
}
