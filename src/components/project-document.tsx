import { T, LocalizedIframe } from "@/components/language-provider";
import { parseVideoUrl } from "@/lib/video";
import { ProjectMarkdown } from "./project-markdown";
import { projectAssetUrl, type SubmissionDocument } from "@/lib/submission-types";

export function ProjectDocument({ projectId, document, resolveAsset }: { projectId: string; document: SubmissionDocument; resolveAsset?: (id: string) => { name: string; kind: string; url: string } | undefined }) {
  return <>{document.blocks.map((block) => {
    if (block.type === "text") return <ProjectMarkdown key={block.id} content={block.text} />;
    if (block.type === "video") {
      const video = parseVideoUrl(block.url);
      if (!video) return <p key={block.id} className="muted"><T text="ไม่สามารถแสดงวิดีโอ: รองรับเฉพาะ YouTube และ Google Drive" /></p>;
      const provider = video.provider === "drive" ? "Google Drive" : "YouTube";
      return <figure key={block.id} className="project-video">
        <LocalizedIframe src={video.embedUrl} title={`วิดีโอ ${provider}`} loading="lazy" referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation" allow="encrypted-media; fullscreen; picture-in-picture" allowFullScreen />

      </figure>;
    }
    const asset = resolveAsset ? resolveAsset(block.assetId) : document.assets.find((asset) => asset.id === block.assetId);
    if (!asset) return null;
    const url = "url" in asset ? asset.url : projectAssetUrl(projectId, asset.id);
    if (asset.kind === "image") return <figure key={block.id}>
      {/* The asset endpoint redirects to a private, short-lived signed URL. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={asset.name} loading="lazy" className="h-auto w-full rounded-lg" />
      <figcaption className="muted text-sm">{asset.name}</figcaption>
    </figure>;
    return <div key={block.id} className="my-4">

      <a className="project-material-link" href={"url" in asset ? asset.url : projectAssetUrl(projectId, asset.id, true)} download>{asset.name} ↓</a>
    </div>;
  })}</>;
}
