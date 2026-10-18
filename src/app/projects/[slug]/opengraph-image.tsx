import { ImageResponse } from "next/og";
import { notFound } from "next/navigation";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getProjectBySlug } from "@/lib/data";
import { publicSiteUrl } from "@/lib/project-metadata";
import { getSharePalette } from "@/lib/theme";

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
  const [palette, font, cover] = await Promise.all([
    getSharePalette(),
    readFile(path.join(process.cwd(), "src/assets/fonts/NotoSansThai-Regular.ttf")),
    coverImage(project.cover),
  ]);
  return new ImageResponse(
    <div style={{ display: "flex", position: "relative", width: "100%", height: "100%", overflow: "hidden", background: palette.background, color: cover ? "#fff" : palette.foreground, fontFamily: "Noto Sans Thai", padding: 48 }}>
      {cover && <>
        {/* Crop only the generated social image; leave the original asset untouched. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={cover} alt="" width={size.width} height={size.height} style={{ position: "absolute", top: 0, left: 0, objectFit: "cover", objectPosition: "center" }} />
        <div style={{ display: "flex", position: "absolute", inset: 0, background: "rgba(0, 0, 0, 0.6)" }} />
      </>}
      <div style={{ display: "flex", position: "relative", flexDirection: "column", justifyContent: "space-between", width: 1104 }}>
        <div style={{ display: "flex", fontSize: 26, letterSpacing: 2, color: palette.accent }}>ELEPHANT MAKER</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div style={{ display: "flex", fontSize: project.title.length > 70 ? 38 : 48, lineHeight: 1.35, lineClamp: 4, overflow: "hidden", wordBreak: "break-word" }}>{project.title}</div>
          {project.highlight && <div style={{ display: "flex", fontSize: 26, lineHeight: 1.5, color: palette.muted, lineClamp: 3, overflow: "hidden" }}>{project.highlight}</div>}
        </div>
        <div style={{ display: "flex", width: 80, height: 6, background: palette.accent }} />
      </div>

    </div>,
    { ...size, fonts: [{ name: "Noto Sans Thai", data: font, weight: 400, style: "normal" }], headers: { "Cache-Control": "private, no-store" } },
  );
}
