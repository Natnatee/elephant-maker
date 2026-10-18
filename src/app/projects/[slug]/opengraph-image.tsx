import { ImageResponse } from "next/og";
import { notFound } from "next/navigation";
import { getProjectBySlug } from "@/lib/data";
import { getSharePalette } from "@/lib/theme";

export const alt = "Elephant Maker — Maker projects";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const project = await getProjectBySlug(slug);
  if (!project) notFound();
  // The bundled OG font has no Thai glyphs; use branding rather than inventing a title.
  const title = /^[\x20-\x7e]+$/.test(project.title) ? project.title : "Elephant Maker";
  const palette = await getSharePalette();
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "100%",
        height: "100%",
        background: palette.background,
        color: palette.foreground,
        padding: "64px",
        borderLeft: `18px solid ${palette.accent}`,
      }}
    >
      <div
        style={{
          display: "flex",
          fontSize: 28,
          color: palette.accent,
          letterSpacing: 4,
        }}
      >
        ELEPHANT MAKER
      </div>
      <div
        style={{
          display: "flex",
          fontSize: 72,
          fontWeight: 700,
          textTransform: "capitalize",
          lineHeight: 1.15,
        }}
      >
        {title}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", fontSize: 28, color: palette.accent }}>
          MAKER PROJECTS
        </div>
        <div style={{ display: "flex", fontSize: 24 }}>
          Build. Share. Make it happen.
        </div>
      </div>
    </div>,
    size,
  );
}
