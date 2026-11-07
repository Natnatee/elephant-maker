"use client";

import { T, useLanguage } from "@/components/language-provider";
import Image from "next/image";
import { useRef, useState } from "react";

export type ProjectGalleryProps = {
  cover: string;
  title: string;
  contain?: boolean;
  unoptimized?: boolean;
  images?: { src: string; alt: string; kind?: "image" | "model" }[];
};

export function ProjectGallery({ cover, title, contain = false, unoptimized = true, images = [] }: ProjectGalleryProps) {
  const { t } = useLanguage();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [readySrcs, setReadySrcs] = useState<Record<string, boolean>>({});
  const preloadedRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const items = [{ src: cover, alt: title, kind: "image" as const }, ...images];
  const activeIndex = selectedIndex < items.length ? selectedIndex : 0;
  const active = items[activeIndex];
  const isActiveReady = Boolean(readySrcs[active.src]);

  function markReady(src: string) {
    setReadySrcs((current) => (current[src] ? current : { ...current, [src]: true }));
  }

  function decodeAndMarkReady(src: string, element?: HTMLImageElement | null) {
    if (!src || readySrcs[src]) return;
    if (typeof window !== "undefined" && !preloadedRef.current.has(src)) {
      const preloader = new window.Image();
      preloader.decoding = "async";
      preloader.src = src;
      preloadedRef.current.set(src, preloader);
      if (typeof preloader.decode === "function") {
        preloader.decode().catch(() => {}).finally(() => markReady(src));
        return;
      }
    }
    if (element && typeof element.decode === "function") {
      element.decode().catch(() => {}).finally(() => markReady(src));
      return;
    }
    markReady(src);
  }

  function bindImageRef(src: string) {
    return (img: HTMLImageElement | null) => {
      if (img?.complete && img.naturalWidth > 0) {
        decodeAndMarkReady(src, img);
      }
    };
  }

  return (
    <div className="project-gallery">
      <div className={`project-gallery-main${isActiveReady ? " is-loaded" : " image-skeleton"}`}>
        <Image
          ref={bindImageRef(active.src)}
          src={active.src}
          alt={active.alt}
          fill
          unoptimized={unoptimized}
          quality={70}
          loading="eager"
          fetchPriority="high"
          sizes="(max-width: 767px) 100vw, (max-width: 1200px) 55vw, 720px"
          onLoad={(event) => decodeAndMarkReady(active.src, event.currentTarget)}
          onError={() => markReady(active.src)}
          className={`${contain || active.kind === "model" ? "project-gallery-contain" : "project-gallery-cover"} project-gallery-image${isActiveReady ? " is-loaded" : ""}`}
        />
        {active.kind === "model" && <span className="project-gallery-label"><T text="ชิ้นส่วน 3D" /></span>}
      </div>
      {images.length > 0 && (
        <div className="project-gallery-thumbnails" aria-label={t("รูปภาพ {title}", { title })}>
          {items.map((item, index) => {
            const isItemReady = Boolean(readySrcs[item.src]);
            return (
              <button
                key={`${index}-${item.src}`}
                type="button"
                disabled={!isItemReady}
                aria-busy={!isItemReady}
                className={`project-gallery-thumbnail${index === activeIndex ? " selected" : ""}${isItemReady ? " is-loaded" : " image-skeleton"}`}
                aria-pressed={index === activeIndex}
                aria-label={`${item.alt || title}${item.kind === "model" ? t(" — ชิ้นส่วน 3D") : ""} (${index + 1})`}
                onClick={() => {
                  if (isItemReady) setSelectedIndex(index);
                }}
              >
                <Image
                  ref={bindImageRef(item.src)}
                  src={item.src}
                  alt=""
                  fill
                  unoptimized={unoptimized}
                  quality={60}
                  loading="eager"
                  sizes="96px"
                  onLoad={(event) => decodeAndMarkReady(item.src, event.currentTarget)}
                  onError={() => markReady(item.src)}
                  className={`project-gallery-cover project-gallery-image${isItemReady ? " is-loaded" : ""}`}
                />
                {item.kind === "model" && <span className="project-gallery-label"><T text="ชิ้นส่วน 3D" /></span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
