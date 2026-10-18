export type VideoEmbed = { provider: "youtube" | "drive"; embedUrl: string; sourceUrl: string };

/** Never use the pasted URL directly as an iframe source. */
export function parseVideoUrl(value: string): VideoEmbed | null {
  if (value.length > 2048 || /[\s\\\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    const host = url.hostname;
    let id: string | null = null;
    if (["youtube.com", "www.youtube.com", "m.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"].includes(host)) {
      if (url.pathname === "/watch" && url.searchParams.getAll("v").length === 1) id = url.searchParams.get("v");
      else id = /^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})\/?$/.exec(url.pathname)?.[1] ?? null;
    } else if (host === "youtu.be") id = /^\/([A-Za-z0-9_-]{11})\/?$/.exec(url.pathname)?.[1] ?? null;
    if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) return { provider: "youtube", embedUrl: `https://www.youtube-nocookie.com/embed/${id}`, sourceUrl: `https://www.youtube.com/watch?v=${id}` };
    if (host === "drive.google.com") {
      id = /^\/file\/d\/([A-Za-z0-9_-]{10,200})\/(?:view|preview)\/?$/.exec(url.pathname)?.[1] ?? null;
      if (["/open", "/uc"].includes(url.pathname) && url.searchParams.getAll("id").length === 1) id = url.searchParams.get("id");
      if (id && /^[A-Za-z0-9_-]{10,200}$/.test(id)) return { provider: "drive", embedUrl: `https://drive.google.com/file/d/${id}/preview`, sourceUrl: `https://drive.google.com/file/d/${id}/view` };
    }
    return null;
  } catch { return null; }
}
