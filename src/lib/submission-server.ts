import { getFlashBoard, getFlashBoardForChip } from "./flash-boards";
import { cookies } from "next/headers";
import { revalidateTag } from "next/cache";
import { createClient } from "./supabase/server";
import { emptySubmission, type SubmissionDocument, type SubmissionRecord, type SubmissionAsset } from "./submission-types";
import { isProjectId, SubmissionError, validateSubmissionDocument, uploadSpec } from "./submission-validation";
import { validateTestFlashPackage } from "./test-flash-package";
import { verifyPackageIntegrity } from "./test-flash-device";

export const ASSET_BUCKET = "project-assets";
export type SubmissionClient = Awaited<ReturnType<typeof createClient>>;
export async function memberContext() {
  const supabase = await createClient(await cookies());
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) throw new SubmissionError("กรุณาเข้าสู่ระบบก่อน", 401);
  return { supabase, user };
}

export async function ensureOwnedProject(supabase: SubmissionClient, ownerId: string, projectId: string) {
  if (!isProjectId(projectId)) throw new SubmissionError("ไม่พบผลงาน", 404);
  const { data, error } = await supabase.from("projects").select("id,owner_id,status").eq("id", projectId).maybeSingle();
  if (error) throw new SubmissionError("อ่านข้อมูลผลงานไม่สำเร็จ", 503);
  if (data) {
    if (data.owner_id !== ownerId) throw new SubmissionError("ไม่พบผลงาน", 404);
    return data;
  }
  const { data: created, error: insertError } = await supabase.from("projects").insert({ id: projectId, slug: projectId, owner_id: ownerId, title: "", category: "อิเล็กทรอนิกส์", status: "draft" }).select("id,owner_id,status").single();
  if (!insertError && created) return created;
  // Another upload from this editor may have created the same skeleton concurrently.
  if (insertError?.code === "23505") {
    const { data: existing } = await supabase.from("projects").select("id,owner_id,status").eq("id", projectId).eq("owner_id", ownerId).maybeSingle();
    if (existing) return existing;
  }
  throw new SubmissionError("สร้างร่างไม่สำเร็จ กรุณาลองใหม่", 409);
}

export async function loadSubmissionForEditor(projectId: string): Promise<SubmissionRecord | null> {
  if (!isProjectId(projectId)) return null;
  const { supabase, user } = await memberContext();
  const { data: project, error } = await supabase.from("projects").select("id,status,content_data,title,summary,category").eq("id", projectId).eq("owner_id", user.id).maybeSingle();
  if (error) throw new SubmissionError("โหลดร่างไม่สำเร็จ", 503);
  if (!project) return null;
  const { data: draft, error: draftError } = await supabase.from("project_drafts").select("document,updated_at").eq("project_id", projectId).maybeSingle();
  if (draftError) throw new SubmissionError("โหลดร่างไม่สำเร็จ", 503);
  const hasContent = project.content_data && typeof project.content_data === "object" && "version" in project.content_data;
  const source = draft?.document ?? (hasContent ? project.content_data : { ...emptySubmission(projectId), title: project.title ?? "", summary: project.summary ?? "", category: project.category ?? "", tags: project.category ? [project.category] : [] });
  const document = validateSubmissionDocument(source);
  if ((!draft && !hasContent) || (source && typeof source === "object" && !("tags" in source))) {
    const { data: links, error: tagsError } = await supabase.from("project_tags").select("tags(name)").eq("project_id", projectId);
    if (tagsError) throw new SubmissionError("โหลดแท็กไม่สำเร็จ", 503);
    document.tags = [...new Set([...document.tags, ...links.flatMap(link => link.tags ? [link.tags.name] : [])])];
  }
  return { document, status: project.status, updatedAt: draft?.updated_at ?? null };
}

export async function validateStoredFirmware(supabase: SubmissionClient, path: string, boardId?: SubmissionDocument["boardId"]) {
  const { data: info, error: infoError } = await supabase.storage.from(ASSET_BUCKET).info(path);
  if (infoError || !info?.size || info.size > 16777216) throw new SubmissionError("อ่านไฟล์ MCU ไม่สำเร็จ", 400);
  const { data: blob, error } = await supabase.storage.from(ASSET_BUCKET).download(path);
  if (error || !blob || blob.size !== info.size) throw new SubmissionError("อ่านไฟล์ MCU ไม่สำเร็จ", 400);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  try {
    const packageInfo = validateTestFlashPackage(bytes);
    const board = boardId === undefined ? getFlashBoardForChip(packageInfo.chip) : getFlashBoard(boardId);
    if (!board || board.chip !== packageInfo.chip || board.flashBytes !== packageInfo.flashBytes) throw new Error("board chip/capacity mismatch");
    await verifyPackageIntegrity(bytes, packageInfo);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const sha256 = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
    return { bytes, info: packageInfo, sha256 };
  } catch {
    throw new SubmissionError("ไฟล์ MCU ไม่ตรงกับโปรไฟล์บอร์ดที่เลือก หรือไฟล์เสียหาย ต้องใช้ merged binary หรือ backup ที่รองรับ", 400);
  }
}

export async function saveProjectSubmission(input: unknown, deploy: boolean, discardAssetIds: unknown = []): Promise<SubmissionRecord> {
  if (!Array.isArray(discardAssetIds) || discardAssetIds.length > 100 || !discardAssetIds.every(isProjectId)) throw new SubmissionError("ข้อมูลไฟล์ที่ลบไม่ถูกต้อง");
  const document = validateSubmissionDocument(input, deploy);
  const { supabase, user } = await memberContext();
  await ensureOwnedProject(supabase, user.id, document.id);
  if (input && typeof input === "object" && !("tags" in input)) {
    const { data: links, error: tagsError } = await supabase.from("project_tags").select("tags(name)").eq("project_id", document.id);
    if (tagsError) throw new SubmissionError("โหลดแท็กไม่สำเร็จ", 503);
    document.tags = [...new Set([...document.tags, ...links.flatMap(link => link.tags ? [link.tags.name] : [])])];
  }
  const { data: previousDraft, error: draftError } = await supabase.from("project_drafts").select("document").eq("project_id", document.id).maybeSingle();
  const { data: previousProject, error: projectError } = await supabase.from("projects").select("content_data").eq("id", document.id).eq("owner_id", user.id).single();
  if (draftError || projectError) throw new SubmissionError("อ่านข้อมูลไฟล์ก่อนบันทึกไม่สำเร็จ", 503);
  const assetIds = (value: unknown): string[] => {
    if (!value || typeof value !== "object" || !("assets" in value) || !Array.isArray(value.assets)) return [];
    return value.assets.flatMap(asset => asset && typeof asset === "object" && isProjectId(asset.id) ? [asset.id] : []);
  };
  const previousLiveIds = assetIds(previousProject.content_data);
  const protectedIds = new Set([...document.assets.map(asset => asset.id), ...(!deploy ? previousLiveIds : [])]);
  const cleanupIds = [...new Set([...assetIds(previousDraft?.document), ...discardAssetIds, ...(deploy ? previousLiveIds : [])])].filter(id => !protectedIds.has(id));
  if (document.firmwareId) {
    const asset = document.assets.find(asset => asset.id === document.firmwareId)!;
    const { data, error } = await supabase.from("files").select("storage_path,sha256").eq("project_id", document.id).eq("id", asset.id).maybeSingle();
    if (error || !data?.storage_path || data.storage_path !== asset.path) throw new SubmissionError("ไม่พบไฟล์ MCU กรุณาอัปโหลดใหม่");
    const checked = await validateStoredFirmware(supabase, data.storage_path, document.boardId);
    if (checked.sha256 !== data.sha256 || checked.sha256 !== asset.sha256) throw new SubmissionError("ไฟล์ MCU เปลี่ยนแปลง กรุณาอัปโหลดใหม่");
  }
  for (let offset = 0; offset < cleanupIds.length; offset += 100) {
    const { data: files, error: filesError } = await supabase.from("files").select("id").eq("project_id", document.id).in("id", cleanupIds.slice(offset, offset + 100));
    if (filesError) throw new SubmissionError("เตรียมล้างไฟล์ก่อนบันทึกไม่สำเร็จ", 503);
    if (files?.length) {
      const { error: queueError } = await supabase.from("project_asset_cleanup_queue").upsert(files.map(file => ({ project_id: document.id, file_id: file.id })), { ignoreDuplicates: true, onConflict: "project_id,file_id" });
      if (queueError) throw new SubmissionError("เตรียมล้างไฟล์ก่อนบันทึกไม่สำเร็จ", 503);
    }
  }
  const { error } = await supabase.rpc("save_project_submission", { p_project_id: document.id, p_document: JSON.parse(JSON.stringify(document)), p_deploy: deploy });
  if (error) throw new SubmissionError(error.code === "42501" ? "ไม่มีสิทธิ์แก้ไขผลงานนี้" : "บันทึกไม่สำเร็จ กรุณาตรวจข้อมูลและไฟล์แนบแล้วลองใหม่", error.code === "42501" ? 403 : 400);
  revalidateTag(`project:${document.id}`, { expire: 0 });
  revalidateTag("project-cards", { expire: 0 });
  revalidateTag("projects", { expire: 0 });
  try {
    const queuedIds: string[] = [];
    for (let offset = 0; ; offset += 100) {
      const { data: queued, error: queueError } = await supabase.from("project_asset_cleanup_queue").select("file_id").eq("project_id", document.id).order("file_id").range(offset, offset + 99);
      if (queueError) throw new Error("Cleanup queue unavailable");
      queuedIds.push(...(queued ?? []).map(row => row.file_id));
      if (!queued || queued.length < 100) break;
    }
    // Even an empty queue must retry physical removals recorded in retirement tombstones.
    for (let offset = 0; offset < Math.max(queuedIds.length, 1); offset += 100) {
      const { error: cleanupError } = await supabase.functions.invoke("finalize-project-asset", { body: { action: "cleanup", projectId: document.id, assetIds: queuedIds.slice(offset, offset + 100) } });
      if (cleanupError) console.warn("Project asset cleanup failed after successful save");
    }
  } catch { console.warn("Project asset cleanup failed after successful save"); }
  const record = await loadSubmissionForEditor(document.id);
  if (!record) throw new SubmissionError("อ่านร่างหลังบันทึกไม่สำเร็จ", 503);
  return record;
}


export async function prepareAssetUpload(projectId: string, input: Record<string, unknown>) {
  const spec = uploadSpec(input.name, input.kind, input.size);
  const { supabase, user } = await memberContext();
  await ensureOwnedProject(supabase, user.id, projectId);
  const { count, error: countError } = await supabase.from("files").select("id", { count: "exact", head: true }).eq("project_id", projectId);
  if (countError || (count ?? 0) >= 100) throw new SubmissionError("จำนวนไฟล์ถึงขีดจำกัดของผลงานนี้", 400);
  if (input.id !== undefined && !isProjectId(input.id)) throw new SubmissionError("ข้อมูลไฟล์ไม่ถูกต้อง");
  // Retry may renew a capability for the same immutable, owner-scoped object only.
  const id = input.id === undefined ? crypto.randomUUID() : input.id as string;
  const path = `${user.id}/${projectId}/${id}.${spec.extension}`;
  const { data, error } = await supabase.storage.from(ASSET_BUCKET).createSignedUploadUrl(path, { upsert: false });
  if (error || !data) throw new SubmissionError("เตรียมอัปโหลดไม่สำเร็จ", 503);
  return { id, path, token: data.token, mimeType: spec.mimeType };
}

export async function prepareAssetThumbnail(projectId: string, input: Record<string, unknown>) {
  if (!isProjectId(projectId) || !isProjectId(input.id) || typeof input.path !== "string" || !new RegExp(`^[0-9a-f-]{36}/${projectId}/${input.id}\\.(jpg|jpeg|png|webp)$`).test(input.path)) throw new SubmissionError("ข้อมูลภาพย่อไม่ถูกต้อง");
  const { supabase, user } = await memberContext();
  await ensureOwnedProject(supabase, user.id, projectId);
  if (!input.path.startsWith(`${user.id}/${projectId}/`)) throw new SubmissionError("ไม่พบผลงาน", 404);
  const path = `${input.path}.thumb.webp`;
  if (typeof supabase.storage.from(ASSET_BUCKET).remove === "function") {
    await supabase.storage.from(ASSET_BUCKET).remove([path]);
  }
  const { data, error } = await supabase.storage.from(ASSET_BUCKET).createSignedUploadUrl(path, { upsert: false });
  if (error || !data) throw new SubmissionError("เตรียมอัปโหลดภาพย่อไม่สำเร็จ", 503);
  return { path, token: data.token };
}

export async function completeAssetUpload(projectId: string, input: Record<string, unknown>) {
  const spec = uploadSpec(input.name, input.kind, input.size);
  if (!isProjectId(input.id)) throw new SubmissionError("ข้อมูลไฟล์ไม่ถูกต้อง");
  const { supabase, user } = await memberContext();
  await ensureOwnedProject(supabase, user.id, projectId);
  const path = `${user.id}/${projectId}/${input.id}.${spec.extension}`;
  if (input.path !== path) throw new SubmissionError("ข้อมูลไฟล์ไม่ถูกต้อง");
  const { data, error } = await supabase.functions.invoke("finalize-project-asset", { body: { action: "finalize", projectId, id: input.id, path, name: spec.name, size: spec.size, kind: spec.kind } });
  if (error || !data?.asset) {
    const response = error && "context" in error ? error.context : null;
    if (response instanceof Response) {
      const failure = await response.clone().json().catch(() => null);
      if (typeof failure?.error === "string" && failure.error.length <= 250 && /[\u0e00-\u0e7f]/.test(failure.error)) throw new SubmissionError(failure.error, 400);
    }
    throw new SubmissionError("ตรวจสอบและบันทึกไฟล์ไม่สำเร็จ กรุณาลองใหม่", 400);
  }
  return data.asset as SubmissionAsset;
}

export async function readableProjectDocument(supabase: SubmissionClient, projectId: string, preview: boolean): Promise<SubmissionDocument | null> {
  if (!isProjectId(projectId)) return null;
  const { data: project, error } = await supabase.from("projects").select("id,owner_id,status,content_data").eq("id", projectId).maybeSingle();
  if (error) throw new SubmissionError("โหลดข้อมูลไม่สำเร็จ", 503);
  if (!project) return null;
  if (preview) {
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user || user.id !== project.owner_id) return null;
    const { data, error: draftError } = await supabase.from("project_drafts").select("document").eq("project_id", projectId).maybeSingle();
    if (draftError) throw new SubmissionError("โหลดร่างไม่สำเร็จ", 503);
    return data ? validateSubmissionDocument(data.document) : null;
  }
  // Existing published documents may predate required deployment fields.
    return project.status === "published" ? validateSubmissionDocument(project.content_data) : null;
}
