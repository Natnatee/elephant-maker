import { ProjectMarkdown } from "./project-markdown";
import { projectAssetUrl, type SubmissionDocument } from "@/lib/submission-types";

export function ProjectDocument({ projectId, document }: { projectId: string; document: SubmissionDocument }) {
  return <>{document.blocks.map((block) => {
    if (block.type === "text") return <ProjectMarkdown key={block.id} content={block.text} />;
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
