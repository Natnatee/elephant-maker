export const PROJECT_CATEGORIES = ["ยานยนต์", "บ้านและสวน", "งานพิมพ์ 3D", "อิเล็กทรอนิกส์"] as const;
export const PROJECT_TAGS = [...PROJECT_CATEGORIES, "smart-gauge"] as const;
export type ProjectCategory = typeof PROJECT_CATEGORIES[number];
export type AssetKind = "image" | "firmware" | "model" | "document";
export type ContactChannel = "line" | "email" | "facebook" | "phone" | "github";
export type SubmissionAsset = {
  id: string;
  name: string;
  path: string;
  size: number;
  mimeType: string;
  kind: AssetKind;
  sha256: string | null;
};
export type ContentBlock = { id: string; type: "text"; text: string } | { id: string; type: "video"; url: string } | { id: string; type: "image" | "file"; assetId: string };
export type SubmissionMaterial = { id: string; name: string; quantity: number; price: number; url: string };
export type SubmissionContact = { id: string; channel: ContactChannel; value: string };
export type SubmissionDocument = {
  version: 1;
  id: string;
  title: string;
  category: ProjectCategory | "";
  tags: string[];
  summary: string;
  highlight: string;
  /** THB; null/absent means not for sale, zero means free. */
  salePrice?: number | null;
  flashCodeRequired?: boolean;
  modelCodeRequired?: boolean;
  coverId: string | null;
  galleryIds: string[];
  firmwareId: string | null;
  boardId: import("./flash-boards").FlashBoardId | "";
  modelIds: string[];
  assets: SubmissionAsset[];
  materials: SubmissionMaterial[];
  blocks: ContentBlock[];
  contacts: SubmissionContact[];
};
export type SubmissionRecord = { document: SubmissionDocument; status: "draft" | "published"; updatedAt: string | null };

export function emptySubmission(id: string): SubmissionDocument {
  return { version: 1, id, title: "", category: "", tags: [], summary: "", highlight: "", salePrice: null, flashCodeRequired: false, modelCodeRequired: false, coverId: null, galleryIds: [], firmwareId: null, boardId: "", modelIds: [], assets: [], materials: [], blocks: [], contacts: [] };
}

export function projectAssetUrl(projectId: string, assetId: string, download = false): string {
  return `/api/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}${download ? "?download=1" : ""}`;
}

export function projectThumbnailUrl(projectId: string, assetId: string, revision?: string): string {
  const version = revision ? `&v=${encodeURIComponent(revision)}` : "";
  return `/api/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}?thumbnail=1${version}`;
}
