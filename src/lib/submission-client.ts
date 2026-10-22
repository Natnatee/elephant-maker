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

export async function saveSubmission(document: SubmissionDocument, deploy: boolean): Promise<SubmissionRecord> {
  const prunedDoc = validateSubmissionDocument(document, deploy);
  const kept = new Set(prunedDoc.assets.map(asset => asset.id));
  const discardAssetIds = document.assets.filter(asset => !kept.has(asset.id)).map(asset => asset.id);
  return post<SubmissionRecord>("/api/projects", { document: prunedDoc, deploy, discardAssetIds });
}

export async function uploadSubmissionAsset(projectId: string, file: File, kind: AssetKind, firmwareOptions?: import("./firmware-deposit").FirmwareDepositOptions): Promise<SubmissionAsset> {
  const spec = uploadSpec(file.name, kind, file.size);
  if (kind === "firmware") {
    const { prepareFirmwareDeposit } = await import("./firmware-deposit");
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Legacy build uploads infer chip only; full-flash uploads still require explicit consent.
    const boardId = firmwareOptions?.boardId ?? (bytes[0] === 0xe9 ? "esp32-c3-supermini" : "esp32-cyd");
    await prepareFirmwareDeposit(bytes, { ...firmwareOptions, boardId });
  }
  const prepared = await post<{ id: string; path: string; token: string; mimeType: string }>(`/api/projects/${projectId}/assets`, { action: "prepare", name: spec.name, size: spec.size, kind });
  // Storage's multipart upload uses the Blob MIME, not the contentType option.
  const body = file.slice(0, file.size, spec.mimeType);
  const { error } = await createClient().storage.from("project-assets").uploadToSignedUrl(prepared.path, prepared.token, body, { contentType: prepared.mimeType, cacheControl: "300", upsert: false });
  if (error) throw new Error("อัปโหลดไม่สำเร็จ กรุณาลองใหม่");
  return post<SubmissionAsset>(`/api/projects/${projectId}/assets`, { action: "complete", id: prepared.id, path: prepared.path, name: spec.name, size: spec.size, kind });
}
