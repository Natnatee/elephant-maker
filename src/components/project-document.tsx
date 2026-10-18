import { parseVideoUrl } from "@/lib/video";
import { ProjectMarkdown } from "./project-markdown";
import { projectAssetUrl, type SubmissionDocument } from "@/lib/submission-types";

export function ProjectDocument({ projectId, document }: { projectId: string; document: SubmissionDocument }) {
  return <>{document.blocks.map((block) => {
    if (block.type === "text") return <ProjectMarkdown key={block.id} content={block.text} />;
    if (block.type === "video") {
      const video = parseVideoUrl(block.url);
      if (!video) return <p key={block.id} className="muted">ไม่สามารถแสดงวิดีโอ: รองรับเฉพาะ YouTube และ Google Drive</p>;
      const provider = video.provider === "drive" ? "Google Drive" : "YouTube";
      return <figure key={block.id} className="project-video">
        <iframe src={video.embedUrl} title={`วิดีโอ ${provider}`} loading="lazy" referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-presentation" allow="encrypted-media; fullscreen; picture-in-picture" allowFullScreen />
        <figcaption><a className="project-material-link" href={video.sourceUrl} target="_blank" rel="noopener noreferrer">ดูวิดีโอบน {provider} ↗</a>
          {video.provider === "drive" && <p className="muted">หากดูไม่ได้ เจ้าของไฟล์ต้องตั้งค่าการแชร์ Google Drive เป็น “ทุกคนที่มีลิงก์” และอนุญาตให้ดูได้</p>}
        </figcaption>
      </figure>;
    }
    const asset = document.assets.find((asset) => asset.id === block.assetId);
    if (!asset) return null;
    const url = projectAssetUrl(projectId, asset.id);
    if (asset.kind === "image") return <figure key={block.id}>
      {/* The asset endpoint redirects to a private, short-lived signed URL. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={asset.name} loading="lazy" className="h-auto w-full rounded-lg" />
      <figcaption className="muted text-sm">{asset.name}</figcaption>
    </figure>;
    return <div key={block.id} className="my-4">

      <a className="project-material-link" href={projectAssetUrl(projectId, asset.id, true)} download>{asset.name} ↓</a>
    </div>;
  })}</>;
}
