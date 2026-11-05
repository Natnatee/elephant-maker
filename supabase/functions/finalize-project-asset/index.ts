import { createClient } from "@supabase/supabase-js";
import SparkMD5 from "spark-md5";
import { validateTestFlashPackage, type TestFlashPackage } from "./test-flash-package.ts";

const BUCKET = "project-assets";
const uuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
class Failure extends Error {
  constructor(public status: number, message = "ทำรายการไฟล์ไม่สำเร็จ") { super(message); }
}
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
const sha = async (bytes: Uint8Array) => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer));

async function integrity(bytes: Uint8Array, info: TestFlashPackage) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const offset of [info.chip === "ESP32" ? 0x1000 : 0, info.applicationOffset]) {
    if (bytes[offset + 23] !== 1) continue;
    let cursor = offset + 24;
    for (let i = 0; i < bytes[offset + 1]; i++) cursor += 8 + view.getUint32(cursor + 4, true);
    const end = offset + Math.ceil((cursor - offset + 1) / 16) * 16;
    const actual = await sha(bytes.slice(offset, end));
    if (!actual.every((b, i) => b === bytes[end + i])) throw new Failure(400);
  }
  for (let cursor = 0x8000; cursor < 0x8c00; cursor += 32) {
    const magic = view.getUint16(cursor, true);
    if (magic === 0xffff) break;
    if (magic === 0xebeb) {
      if (SparkMD5.ArrayBuffer.hash(bytes.slice(0x8000, cursor).buffer) !== hex(bytes.slice(cursor + 16, cursor + 32))) throw new Failure(400);
      break;
    }
  }
}

async function readBody(req: Request): Promise<Record<string, unknown>> {
  if (Number(req.headers.get("content-length")) > 16384) throw new Failure(413);
  const reader = req.body?.getReader();
  if (!reader) throw new Failure(400);
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 16384) { await reader.cancel(); throw new Failure(413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try {
    const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body;
  } catch { throw new Failure(400); }
}

function spec(body: Record<string, unknown>) {
  if (!uuid(body.id) || typeof body.name !== "string" || body.name.length > 255) throw new Failure(400);
  const name = body.name.trim();
  if (!name || /[\u0000-\u001f\u007f/\\]/.test(name)) throw new Failure(400);
  const definitions: Record<string, Record<string, string>> = {
    image: { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" },
    firmware: { bin: "application/octet-stream" },
    model: { stl: "model/stl", "3mf": "model/3mf", zip: "application/zip" },
    document: { pdf: "application/pdf", zip: "application/zip" },
  };
  const kind = body.kind;
  const extension = name.split(".").at(-1)!.toLowerCase();
  if (typeof kind !== "string" || !Object.hasOwn(definitions, kind) || !Object.hasOwn(definitions[kind], extension)) throw new Failure(400);
  const limit = kind === "image" ? 8 * 1024 * 1024 : kind === "firmware" ? 16 * 1024 * 1024 : 50 * 1024 * 1024;
  if (typeof body.size !== "number" || !Number.isSafeInteger(body.size) || body.size <= 0 || body.size > limit) throw new Failure(400);
  return { id: body.id, name, kind, extension, size: body.size, mimeType: definitions[kind][extension] };
}

Deno.serve(async req => {
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  try {
    const authorization = req.headers.get("authorization");
    const match = authorization?.match(/^Bearer ([^\s]+)$/i);
    if (!match) throw new Failure(401, "กรุณาเข้าสู่ระบบก่อน");
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: { user }, error: authError } = await admin.auth.getUser(match[1]);
    if (authError || !user) throw new Failure(401, "กรุณาเข้าสู่ระบบก่อน");
    const body = await readBody(req);
    if (!uuid(body.projectId)) throw new Failure(400);
    const projectId = body.projectId;
    const { data: project, error: projectError } = await admin.from("projects").select("owner_id").eq("id", projectId).maybeSingle();
    if (projectError) throw new Failure(503);
    if (!project || project.owner_id !== user.id) throw new Failure(404, "ไม่พบผลงาน");
    if (body.action === "cleanup") {
      if (!Array.isArray(body.assetIds) || body.assetIds.length > 100 || !body.assetIds.every(uuid)) throw new Failure(400);
      const ids = [...new Set(body.assetIds as string[])];
      if (ids.length) {
        const { data, error } = await admin.rpc("cleanup_project_assets", { p_owner_id: user.id, p_project_id: projectId, p_asset_ids: ids });
        if (error || !Array.isArray(data)) throw new Failure(503);
      }
      // Tombstones survive metadata deletion and failed physical removals, including across saves.
      while (true) {
        const { data: pending, error: pendingError } = await admin.from("retired_project_assets").select("id,path").eq("project_id", projectId).is("storage_removed_at", null).order("id").limit(100);
        if (pendingError || !pending) throw new Failure(503);
        if (!pending.length) break;
        for (const row of pending) {
          if (!uuid(row.id) || typeof row.path !== "string" || !new RegExp(`^${user.id}/${projectId}/${row.id}\\.(jpg|jpeg|png|webp|bin|stl|3mf|zip|pdf)$`).test(row.path)) throw new Failure(503);
        }
        const paths = pending.flatMap(row => [row.path, /\.(jpg|jpeg|png|webp)$/.test(row.path) ? `${row.path}.thumb.webp` : null].filter((path): path is string => path !== null));
        const { error: removeError } = await admin.storage.from(BUCKET).remove(paths);
        if (removeError) throw new Failure(503);
        const { error: markError } = await admin.from("retired_project_assets").update({ storage_removed_at: new Date().toISOString() }).eq("project_id", projectId).in("id", pending.map(row => row.id)).is("storage_removed_at", null);
        if (markError) throw new Failure(503);
      }
      return reply({ cleaned: true });
    }
    if (body.action !== "finalize") throw new Failure(400);
    const file = spec(body);
    const path = `${user.id}/${projectId}/${file.id}.${file.extension}`;
    if (body.path !== path) throw new Failure(400);
    const { data: existing, error: existingError } = await admin.from("files").select("id,project_id,name,storage_path,size_bytes,mime_type,kind,sha256").eq("id", file.id).maybeSingle();
    if (existingError) throw new Failure(503);
    if (existing) {
      if (existing.project_id !== projectId || existing.storage_path !== path || existing.name !== file.name || existing.size_bytes !== file.size || existing.mime_type !== file.mimeType || existing.kind !== file.kind) throw new Failure(409);
      return reply({ asset: { id: existing.id, name: existing.name, path: existing.storage_path, size: existing.size_bytes, mimeType: existing.mime_type, kind: existing.kind, sha256: existing.sha256 } });
    }
    const bucket = admin.storage.from(BUCKET);
    const { data: info, error: infoError } = await bucket.info(path);
    if (infoError || !info || info.size !== file.size || info.contentType?.split(";")[0].trim().toLowerCase() !== file.mimeType) throw new Failure(400);
    let sha256: string | null = null;
    if (file.kind === "firmware" || file.kind === "image") {
      const { data: blob, error } = await bucket.download(path);
      if (error || !blob || blob.size !== info.size) throw new Failure(400);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (file.kind === "firmware") {
        try {
          const parsed = validateTestFlashPackage(bytes);
          if (parsed.flashBytes !== (parsed.chip === "ESP32-S3" ? 16777216 : 4194304)) throw new Error();
          await integrity(bytes, parsed);
        } catch { throw new Failure(400, "ไฟล์ MCU ไม่ตรงกับ ESP32/C3 4MB / S3 N16R8 16MB หรือไฟล์เสียหาย"); }
        sha256 = hex(await sha(bytes));
      } else {
        const valid = file.mimeType === "image/jpeg" ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
          : file.mimeType === "image/png" ? [137,80,78,71,13,10,26,10].every((b, i) => bytes[i] === b)
          : bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
        if (!valid) throw new Failure(400, "ไฟล์นี้ไม่ใช่รูปภาพที่รองรับ");
      }
    }
    const asset = { id: file.id, name: file.name, path, size: info.size, mimeType: file.mimeType, kind: file.kind, sha256 };
    const { data, error } = await admin.rpc("register_project_asset", { p_owner_id: user.id, p_project_id: projectId, p_asset: asset });
    if (error || !data) throw new Failure(400, "บันทึกไฟล์ไม่สำเร็จ กรุณาลองใหม่");
    return reply({ asset: data });
  } catch (error) {
    return reply({ error: error instanceof Failure ? error.message : "ทำรายการไฟล์ไม่สำเร็จ" }, error instanceof Failure ? error.status : 503);
  }
});
