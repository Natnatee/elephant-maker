"use client";

import { createClient } from "./supabase/client";
import { type AssetKind, type SubmissionDocument, type SubmissionRecord, type SubmissionAsset } from "./submission-types";
import { uploadSpec, validateSubmissionDocument } from "./submission-validation";

async function post<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", cache: "no-store", body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "ทำรายการไม่สำเร็จ กรุณาลองใหม่");
  return result as T;
}

export async function saveSubmission(document: SubmissionDocument, deploy: boolean, baseline?: SubmissionDocument): Promise<SubmissionRecord> {
  const prunedDoc = validateSubmissionDocument(document, deploy);
  const kept = new Set(prunedDoc.assets.map(asset => asset.id));
  const discardAssetIds = document.assets.filter(asset => !kept.has(asset.id)).map(asset => asset.id);
  const patch = Object.fromEntries(Object.entries(prunedDoc).filter(([key, value]) =>
    key !== "id" && (!baseline || JSON.stringify(value) !== JSON.stringify(baseline[key as keyof SubmissionDocument]))
  ));
  return post<SubmissionRecord>("/api/projects", { projectId: prunedDoc.id, patch, deploy, discardAssetIds });
}

type UploadAttempt = { prepared: { id: string; path: string; token: string; mimeType: string }; transferred: boolean; thumbnailTransferred: boolean; asset?: SubmissionAsset };

async function createCoverThumbnail(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { resizeWidth: 640, resizeHeight: 480, resizeQuality: "high" });
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("สร้างภาพย่อไม่สำเร็จ");
    context.drawImage(bitmap, 0, 0);
    const thumbnail = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("สร้างภาพย่อ WebP ไม่สำเร็จ")), "image/webp", 0.68));
    if (thumbnail.type !== "image/webp") throw new Error("เบราว์เซอร์นี้สร้างภาพย่อ WebP ไม่ได้");
    return thumbnail;
  } finally { bitmap.close(); }
}
const attempts = new WeakMap<File, Map<string, UploadAttempt>>();

export async function uploadSubmissionAsset(projectId: string, file: File, kind: AssetKind, firmwareOptions?: import("./firmware-deposit").FirmwareDepositOptions): Promise<SubmissionAsset> {
  const spec = uploadSpec(file.name, kind, file.size);
  if (kind === "firmware") {
    const { prepareFirmwareDeposit } = await import("./firmware-deposit");
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Legacy build uploads infer chip only; full-flash uploads still require explicit consent.
    const boardId = firmwareOptions?.boardId ?? (bytes[0] === 0xe9 ? (bytes[12] === 9 && bytes[13] === 0 ? "esp32-s3-n16r8" : "esp32-c3-supermini") : "esp32-cyd");
    await prepareFirmwareDeposit(bytes, { ...firmwareOptions, boardId });
  }
  let fileAttempts = attempts.get(file);
  if (!fileAttempts) { fileAttempts = new Map(); attempts.set(file, fileAttempts); }
  const key = `${projectId}:${kind}`;
  let attempt = fileAttempts.get(key);
  if (attempt?.asset) return attempt.asset;
  if (!attempt) {
    const prepared = await post<UploadAttempt["prepared"]>(`/api/projects/${projectId}/assets`, { action: "prepare", name: spec.name, size: spec.size, kind });
    attempt = { prepared, transferred: false, thumbnailTransferred: false };
    fileAttempts.set(key, attempt);
  } else if (!attempt.transferred) {
    attempt.prepared = await post<UploadAttempt["prepared"]>(`/api/projects/${projectId}/assets`, { action: "prepare", id: attempt.prepared.id, name: spec.name, size: spec.size, kind });
  }
  const { prepared } = attempt;
  // Storage's multipart upload uses the Blob MIME, not the contentType option.
  const body = file.slice(0, file.size, spec.mimeType);
  if (!attempt.transferred) {
    const { error } = await createClient().storage.from("project-assets").uploadToSignedUrl(prepared.path, prepared.token, body, { contentType: prepared.mimeType, cacheControl: "300", upsert: false });
    // A lost response may mean the object already exists. Finalize that same path first.
    if (error) {
      try {
        attempt.asset = await post<SubmissionAsset>(`/api/projects/${projectId}/assets`, { action: "complete", id: prepared.id, path: prepared.path, name: spec.name, size: spec.size, kind });
        return attempt.asset;
      } catch { throw new Error("อัปโหลดไม่สำเร็จ กรุณาลองใหม่"); }
    }
    attempt.transferred = true;
  }
  if (kind === "image" && !attempt.thumbnailTransferred) {
    const thumbnail = await createCoverThumbnail(file);
    const signed = await post<{ path: string; token: string }>(`/api/projects/${projectId}/assets`, { action: "prepare-thumbnail", id: prepared.id, path: prepared.path });
    const { error: thumbnailError } = await createClient().storage.from("project-assets").uploadToSignedUrl(signed.path, signed.token, thumbnail, { contentType: "image/webp", cacheControl: "31536000", upsert: false });
    if (thumbnailError) throw new Error("อัปโหลดภาพย่อไม่สำเร็จ กรุณาลอง Deploy อีกครั้ง");
    attempt.thumbnailTransferred = true;
  }
  attempt.asset = await post<SubmissionAsset>(`/api/projects/${projectId}/assets`, { action: "complete", id: prepared.id, path: prepared.path, name: spec.name, size: spec.size, kind });
  return attempt.asset;
}
