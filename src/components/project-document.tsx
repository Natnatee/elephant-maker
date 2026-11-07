"use client";

import { useState } from "react";
import Image from "next/image";
import { T, LocalizedIframe } from "@/components/language-provider";
import { parseVideoUrl } from "@/lib/video";
import { ProjectMarkdown } from "./project-markdown";
import { projectAssetUrl, type SubmissionDocument } from "@/lib/submission-types";

export function ProjectDocument({ projectId, document, resolveAsset, optimizeImages = false }: { projectId: string; document: SubmissionDocument; optimizeImages?: boolean; resolveAsset?: (id: string) => { name: string; kind: string; url: string } | undefined }) {
  const [loadedBlocks, setLoadedBlocks] = useState<Record<string, boolean>>({});
  function markLoaded(id: string) {
    setLoadedBlocks(current => (current[id] ? current : { ...current, [id]: true }));
  }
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
    if (asset.kind === "image") {
      const isLoaded = Boolean(loadedBlocks[block.id]);
      return <figure key={block.id}>
        <div className={`project-document-image rounded-lg${isLoaded ? " is-loaded" : " image-skeleton"}`}>
          {optimizeImages && !resolveAsset ? <Image ref={img => { if (img?.complete && img.naturalWidth > 0) markLoaded(block.id); }} src={url} alt={asset.name} width={1200} height={900} sizes="(max-width: 767px) 100vw, 800px" quality={70} unoptimized loading="lazy" onLoad={() => markLoaded(block.id)} onError={() => markLoaded(block.id)} className={`h-auto w-full rounded-lg card-cover-image${isLoaded ? " is-loaded" : ""}`} /> :
            // Draft and local blob images must retain the browser's authentication.
            // eslint-disable-next-line @next/next/no-img-element
            <img ref={img => { if (img?.complete && img.naturalWidth > 0) markLoaded(block.id); }} src={url} alt={asset.name} loading="lazy" decoding="async" onLoad={() => markLoaded(block.id)} onError={() => markLoaded(block.id)} className={`h-auto w-full rounded-lg card-cover-image${isLoaded ? " is-loaded" : ""}`} />}
        </div>
        <figcaption className="muted text-sm">{asset.name}</figcaption>
      </figure>;
    }
    return <div key={block.id} className="my-4">

      <a className="project-material-link" href={"url" in asset ? asset.url : projectAssetUrl(projectId, asset.id, true)} download>{asset.name} ↓</a>
    </div>;
  })}</>;
}
