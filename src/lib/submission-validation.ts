import { PROJECT_CATEGORIES, type AssetKind, type SubmissionDocument, type SubmissionAsset, type ContentBlock } from "./submission-types";

import { parseVideoUrl } from "./video";

export class SubmissionError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export const isProjectId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
function fail(message = "ข้อมูลผลงานไม่ถูกต้อง"): never { throw new SubmissionError(message); }
function text(value: unknown, max: number): string {
  if (typeof value !== "string" || value.length > max || /[\u0000\u000b\u000c]/.test(value)) fail();
  return value;
}
function list(value: unknown): unknown[] { if (!Array.isArray(value) || value.length > 100) fail(); return value; }
function id(value: unknown): string { if (!isProjectId(value)) fail(); return value; }
function keys(value: Record<string, unknown>, allowed: string[]) { if (Object.keys(value).some(key => !allowed.includes(key))) fail(); }
export function validExternalUrl(value: string): boolean {
  try { const url = new URL(value); return /^https?:$/.test(url.protocol) && !url.username && !url.password && !/[\s\\]/.test(value); } catch { return false; }
}
export function uploadSpec(name: unknown, kind: unknown, size: unknown) {
  const filename = text(name, 255).trim();
  if (!filename || /[\u0000-\u001f\u007f/\\]/.test(filename) || !["image", "firmware", "model", "document"].includes(String(kind))) fail("ไฟล์ชนิดนี้ยังไม่รองรับ");
  const extension = filename.split(".").at(-1)?.toLowerCase();
  const definitions: Record<AssetKind, Record<string, string>> = {
    image: { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" },
    firmware: { bin: "application/octet-stream" },
    model: { stl: "model/stl", "3mf": "model/3mf", zip: "application/zip" },
    document: { pdf: "application/pdf", zip: "application/zip" },
  };
  const assetKind = kind as AssetKind;
  const mimeType = Object.hasOwn(definitions[assetKind], extension ?? "") ? definitions[assetKind][extension!] : undefined;
  if (!mimeType) fail("ไฟล์ชนิดนี้ยังไม่รองรับ");
  const limit = assetKind === "image" ? 8 * 1024 * 1024 : assetKind === "firmware" ? 16 * 1024 * 1024 : 50 * 1024 * 1024;
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0 || size > limit) fail(`ไฟล์ต้องมีขนาดไม่เกิน ${limit / 1024 / 1024} MB`);
  return { name: filename, kind: assetKind, size, extension: extension!, mimeType };
}

export function validateSubmissionDocument(input: unknown, deploy = false, localAssets: readonly { id: string; name: string; kind: AssetKind; size: number; mimeType: string }[] = []): SubmissionDocument {
  if (!object(input) || new TextEncoder().encode(JSON.stringify(input)).length > 1048576) fail();
  keys(input, ["version", "id", "title", "category", "tags", "summary", "highlight", "salePrice", "flashCodeRequired", "modelCodeRequired", "coverId", "galleryIds", "firmwareId", "boardId", "modelIds", "assets", "materials", "blocks", "contacts"]);
  if (input.version !== 1) fail();
  const projectId = id(input.id);
  const assets: SubmissionAsset[] = list(input.assets).map(value => {
    if (!object(value)) fail();
    keys(value, ["id", "name", "path", "size", "mimeType", "kind", "sha256"]);
    const spec = uploadSpec(value.name, value.kind, value.size);
    const assetId = id(value.id);
    const path = text(value.path, 1024);
    const parts = path.split("/");
    if (parts.length !== 3 || !isProjectId(parts[0]) || parts[1] !== projectId || parts[2] !== `${assetId}.${spec.extension}` || value.mimeType !== spec.mimeType) fail();
    if (value.sha256 !== null && (typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.sha256))) fail();
    if (spec.kind === "firmware" && value.sha256 === null) fail("ไฟล์ MCU ยังไม่ผ่านการตรวจสอบ");
    return { id: assetId, name: spec.name, path, size: spec.size, mimeType: spec.mimeType, kind: spec.kind, sha256: value.sha256 as string | null };
  });
  if (new Set(assets.map(asset => asset.id)).size !== assets.length) fail();
  const referenceAssets = [...assets, ...localAssets.map(asset => {
    const spec = uploadSpec(asset.name, asset.kind, asset.size);
    if (!isProjectId(asset.id) || spec.mimeType !== asset.mimeType || assets.some(remote => remote.id === asset.id)) fail();
    return asset;
  })];
  if (new Set(referenceAssets.map(asset => asset.id)).size !== referenceAssets.length) fail();
  const used = new Set<string>();
  function reference(value: unknown, kind?: AssetKind) {
    const assetId = id(value);
    const asset = referenceAssets.find(asset => asset.id === assetId);
    if (!asset || (kind && asset.kind !== kind)) fail("ไม่พบไฟล์ที่แนบ กรุณาอัปโหลดใหม่");
    used.add(assetId);
    return assetId;
  }
  function references(value: unknown, kind: AssetKind) {
    const ids = list(value).map(value => reference(value, kind));
    if (new Set(ids).size !== ids.length) fail();
    return ids;
  }
  const coverId = input.coverId === null ? null : reference(input.coverId, "image");
  const galleryIds = references(input.galleryIds, "image");
  const firmwareId = input.firmwareId === null ? null : reference(input.firmwareId, "firmware");
  if (input.boardId !== "" && input.boardId !== "esp32-c3-supermini" && input.boardId !== "esp32-cyd" && input.boardId !== "esp32-devkit" && input.boardId !== "esp32-s3-n16r8") fail("ยังไม่รองรับบอร์ดนี้");
  if (firmwareId && !input.boardId) fail("กรุณาระบุบอร์ดของไฟล์ MCU");
  const modelIds = references(input.modelIds, "model");
  const blocks = list(input.blocks).map<ContentBlock>(value => {
    if (!object(value)) fail();
    const blockId = id(value.id);
    if (value.type === "text") { keys(value, ["id", "type", "text"]); return { id: blockId, type: "text" as const, text: text(value.text, 200000) }; }
    if (value.type === "video") {
      keys(value, ["id", "type", "url"]);
      const url = text(value.url, 2048).trim();
      if (url && !parseVideoUrl(url)) fail("วิดีโอต้องเป็นลิงก์ HTTPS ของ YouTube หรือ Google Drive ที่รองรับ");
      if (deploy && !url) fail("กรุณาใส่ลิงก์วิดีโอหรือลบบล็อกว่างก่อน Deploy");
      return { id: blockId, type: "video", url: url ? parseVideoUrl(url)!.sourceUrl : "" };
    }
    keys(value, ["id", "type", "assetId"]);
    if (value.type !== "image" && value.type !== "file") fail();
    return { id: blockId, type: value.type, assetId: reference(value.assetId, value.type === "image" ? "image" : undefined) };
  });
  const materials = list(input.materials).map(value => {
    if (!object(value)) fail();
    keys(value, ["id", "name", "quantity", "price", "url"]);
    const name = text(value.name, 200).trim();
    const url = text(value.url, 4096).trim();
    if (url && !validExternalUrl(url)) fail("ลิงก์อุปกรณ์ต้องขึ้นต้นด้วย https:// หรือ http://");
    if (typeof value.quantity !== "number" || !Number.isFinite(value.quantity) || value.quantity < 0 || value.quantity > 1000000 || typeof value.price !== "number" || !Number.isFinite(value.price) || value.price < 0 || value.price > 1000000000) fail("จำนวนหรือราคาไม่ถูกต้อง");
    if (!name && (url || value.price > 0)) fail("กรุณาใส่ชื่ออุปกรณ์");
    return { id: id(value.id), name, quantity: value.quantity, price: value.price, url };
  }).filter(item => item.name);
  const contacts = list(input.contacts).map(value => {
    if (!object(value)) fail();
    keys(value, ["id", "channel", "value"]);
    if (!["line", "email", "facebook", "phone", "github"].includes(String(value.channel))) fail();
    return { id: id(value.id), channel: value.channel as SubmissionDocument["contacts"][number]["channel"], value: text(value.value, 2000).trim() };
  }).filter(contact => contact.value);
  if (new Set(contacts.map(contact => contact.channel)).size !== contacts.length || JSON.stringify(contacts).length > 4000) fail("ช่องทางติดต่อซ้ำหรือยาวเกินไป");
  for (const items of [blocks, materials, contacts]) if (new Set(items.map(item => item.id)).size !== items.length) fail();
  const title = text(input.title, 200).trim();
  const summary = text(input.summary, 5000).trim();
  const salePrice = input.salePrice === undefined ? null : input.salePrice;
  // Compare the decimal round-trip, not integer cents: e.g. 0.29 * 100 is not exact.
  if (salePrice !== null && (typeof salePrice !== "number" || !Number.isFinite(salePrice) || salePrice < 0 || salePrice > 1_000_000_000 || Math.round(salePrice * 100) / 100 !== salePrice)) fail("ราคาขายต้องเป็นเงินบาทตั้งแต่ 0 ถึง 1,000,000,000 และมีทศนิยมไม่เกิน 2 ตำแหน่ง");
  const flashCodeRequired = input.flashCodeRequired === undefined ? false : input.flashCodeRequired;
  const modelCodeRequired = input.modelCodeRequired === undefined ? false : input.modelCodeRequired;
  if (typeof flashCodeRequired !== "boolean" || typeof modelCodeRequired !== "boolean") fail();
  const highlight = text(input.highlight === undefined ? "" : input.highlight, 120).trim();
  if (/[\r\n\u2028\u2029]/.test(highlight)) fail("Highlight ต้องเป็นข้อความสั้นบรรทัดเดียว");
  if (deploy && !highlight) fail("กรุณาใส่ Highlight ก่อน Deploy");
  // Match input maxLength / JS UTF-16 units, including the three-character separator.
  if (deploy && (input.title as string).length + ((input.highlight as string).length ? 3 + (input.highlight as string).length : 0) > 100) fail("ชื่อและไฮไลท์รวม “ : ” ต้องไม่เกิน 100 ตัวอักษรก่อน Deploy");
  const legacyCategory = input.category === undefined ? "" : input.category;
  if (legacyCategory !== "" && !PROJECT_CATEGORIES.some(value => value === legacyCategory)) fail();
  // Only absent tags imply a legacy document; an explicit empty list must stay empty.
  const tags = input.tags === undefined ? (legacyCategory ? [legacyCategory as string] : []) : list(input.tags).map(value => {
    const tag = text(value, 100);
    if (!tag.trim() || tag !== tag.trim() || /[\u0000-\u001f\u007f\u2028\u2029]/.test(tag)) fail("แท็กไม่ถูกต้อง");
    return tag;
  });
  if (new Set(tags).size !== tags.length) fail("แท็กซ้ำ");
  const category = PROJECT_CATEGORIES.find(value => tags.includes(value)) ?? (legacyCategory || (tags.length ? "อิเล็กทรอนิกส์" : ""));
  if (deploy && (!title || !summary || !tags.length || !coverId)) fail("กรุณาใส่ชื่อ แท็ก Summary และรูปปกก่อน Deploy");
  return { version: 1, id: projectId, title, category: category as SubmissionDocument["category"], tags, summary, highlight, salePrice, flashCodeRequired, modelCodeRequired, coverId, galleryIds, firmwareId, boardId: firmwareId ? input.boardId as SubmissionDocument["boardId"] : "", modelIds, assets: assets.filter(asset => used.has(asset.id)), materials, blocks, contacts };
}
