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
    const { data: project, error: projectError } = await supabase.from("projects").select("status").eq("id", id).maybeSingle();
    if (projectError) throw new SubmissionError("โหลดไฟล์ไม่สำเร็จ", 503);
    const isPublicProject = project?.status === "published";
    const query = new URL(request.url).searchParams;
    const download = query.get("download") === "1" || file.kind !== "image";
    const thumbnail = query.get("thumbnail") === "1" && file.kind === "image" && !download;
    // Keep images same-origin: redirects to Storage are blocked by the slicer's
    // COEP policy, which persists across client-side navigation to projects.
    if (file.kind === "image") {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.mime_type)) throw new SubmissionError("ไม่พบภาพ", 404);
      const storage = supabase.storage.from(ASSET_BUCKET);
      let image;
      let contentType = file.mime_type;
      if (thumbnail) {
        const { data: transformed, error: thumbnailError } = await storage.download(`${file.storage_path}.thumb.webp`);
        if (!thumbnailError && transformed) { image = transformed; contentType = "image/webp"; }
      }
      if (!image) {
        const { data: original, error: imageError } = await storage.download(file.storage_path);
        if (imageError || !original) throw new SubmissionError("โหลดภาพไม่สำเร็จ", 503);
        image = original;
      }
      return new Response(image, { headers: {
        ...privateHeaders,
        "Content-Type": contentType,
        "Content-Length": String(image.size),
        "Cross-Origin-Resource-Policy": "same-origin",
        ...(isPublicProject && !download
          ? { "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=60" }
          : { "Cache-Control": download ? "private, no-store" : "private, max-age=86400", Vary: "Cookie" }),
        ...(download ? { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}` } : {}),
      } });
    }
    const { data, error: signedError } = await supabase.storage.from(ASSET_BUCKET).createSignedUrl(file.storage_path, 300, download ? { download: file.name } : undefined);
    if (signedError || !data?.signedUrl) throw new SubmissionError("ไม่พบไฟล์", 404);
    return new Response(null, { status: 303, headers: { ...privateHeaders, Location: data.signedUrl } });
  } catch (error) { return submissionFailure(error); }
}
