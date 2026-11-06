import type { AssetKind, SubmissionAsset, SubmissionDocument, SubmissionRecord } from "./submission-types";
import type { FirmwareDepositOptions } from "./firmware-deposit";
import { uploadSpec, validateSubmissionDocument } from "./submission-validation";

export type LocalAsset = { id: string; name: string; kind: AssetKind; size: number; mimeType: string; file: File; url: string; firmwareOptions?: FirmwareDepositOptions; uploaded?: SubmissionAsset };
export function referencedAssetIds(document: SubmissionDocument): Set<string> {
  return new Set([document.coverId, ...document.galleryIds, document.firmwareId, ...document.modelIds, ...document.blocks.flatMap(block => "assetId" in block ? [block.assetId] : [])].filter((id): id is string => !!id));
}
export function stageAsset(file: File, kind: AssetKind, firmwareOptions?: FirmwareDepositOptions): LocalAsset {
  const spec = uploadSpec(file.name, kind, file.size);
  return { id: crypto.randomUUID(), name: spec.name, kind, size: spec.size, mimeType: spec.mimeType, file, url: URL.createObjectURL(file), firmwareOptions };
}
// Local metadata participates only in reference validation, never becomes a remote asset.
export function validateLocalSubmission(document: SubmissionDocument, staged: Map<string, LocalAsset>, deploy: boolean) {
  validateSubmissionDocument(document, deploy, [...staged.values()]);
}
export async function deployStagedSubmission(document: SubmissionDocument, staged: Map<string, LocalAsset>, dependencies: {
  upload: (projectId: string, file: File, kind: AssetKind, options?: FirmwareDepositOptions) => Promise<SubmissionAsset>;
  save: (document: SubmissionDocument, deploy: boolean, baseline?: SubmissionDocument) => Promise<SubmissionRecord>;
  progress: (completed: number, total: number, name?: string) => void;
}): Promise<SubmissionRecord> {
  validateLocalSubmission(document, staged, true);
  const used = referencedAssetIds(document);
  const required = [...staged.values()].filter(asset => used.has(asset.id));
  let completed = 0;
  for (const asset of required) {
    dependencies.progress(completed, required.length, asset.name);
    asset.uploaded ??= await dependencies.upload(document.id, asset.file, asset.kind, asset.firmwareOptions);
    dependencies.progress(++completed, required.length);
  }
  const remap = (id: string) => staged.get(id)?.uploaded?.id ?? id;
  // Include removed, finalized files so the existing final-save cleanup queue can reclaim them.
  const assets = [...document.assets, ...[...staged.values()].flatMap(asset => asset.uploaded ? [asset.uploaded] : [])];
  const snapshot: SubmissionDocument = { ...document, assets, coverId: document.coverId ? remap(document.coverId) : null,
    galleryIds: document.galleryIds.map(remap), firmwareId: document.firmwareId ? remap(document.firmwareId) : null,
    modelIds: document.modelIds.map(remap), blocks: document.blocks.map(block => "assetId" in block ? { ...block, assetId: remap(block.assetId) } : block) };
  return dependencies.save(snapshot, true, document);
}
