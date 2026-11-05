import { createClient } from "@/lib/supabase/server";
import { ASSET_BUCKET } from "@/lib/submission-server";
import { privateHeaders, submissionFailure } from "@/lib/submission-http";
import { isProjectId, SubmissionError } from "@/lib/submission-validation";

export async function GET(request: Request, { params }: { params: Promise<{ id: string; assetId: string }> }) {
  try {
    const { id, assetId } = await params;
    if (!isProjectId(id) || !isProjectId(assetId)) throw new SubmissionError("ไม่พบไฟล์", 404);
    const supabase = await createClient();
    const { data: file, error } = await supabase.from("files").select("storage_path,name,kind,is_demo,mime_type").eq("id", assetId).eq("project_id", id).maybeSingle();
    if (error) throw new SubmissionError("โหลดไฟล์ไม่สำเร็จ", 503);
    if (!file?.storage_path || file.is_demo) throw new SubmissionError("ไม่พบไฟล์", 404);
    const download = new URL(request.url).searchParams.get("download") === "1" || file.kind !== "image";
    // Keep images same-origin: redirects to Storage are blocked by the slicer's
    // COEP policy, which persists across client-side navigation to projects.
    if (file.kind === "image") {
      const { data: image, error: imageError } = await supabase.storage.from(ASSET_BUCKET).download(file.storage_path);
      if (imageError || !image) throw new SubmissionError("โหลดภาพไม่สำเร็จ", 503);
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.mime_type)) throw new SubmissionError("ไม่พบภาพ", 404);
      return new Response(image, { headers: {
        ...privateHeaders,
        "Content-Type": file.mime_type,
        "Content-Length": String(image.size),
        "Cross-Origin-Resource-Policy": "same-origin",
        "Cache-Control": download ? "private, no-store" : "private, max-age=60",
        Vary: "Cookie",
        ...(download ? { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}` } : {}),
      } });
    }
    const { data, error: signedError } = await supabase.storage.from(ASSET_BUCKET).createSignedUrl(file.storage_path, 300, download ? { download: file.name } : undefined);
    if (signedError || !data?.signedUrl) throw new SubmissionError("ไม่พบไฟล์", 404);
    return new Response(null, { status: 303, headers: { ...privateHeaders, Location: data.signedUrl } });
  } catch (error) { return submissionFailure(error); }
}
