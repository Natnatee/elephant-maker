import { getFlashBoard } from "@/lib/flash-boards";
import { createClient } from "@/lib/supabase/server";
import { readableProjectDocument, validateStoredFirmware } from "@/lib/submission-server";
import { privateHeaders, submissionFailure, submissionResponse } from "@/lib/submission-http";
import { isProjectId, SubmissionError } from "@/lib/submission-validation";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!isProjectId(id)) throw new SubmissionError("ไม่พบไฟล์ติดตั้ง", 404);
    const url = new URL(request.url);
    const preview = url.searchParams.get("preview") === "1";
    const supabase = await createClient();
    const document = await readableProjectDocument(supabase, id, preview);
    const firmware = document?.assets.find(asset => asset.id === document.firmwareId && asset.kind === "firmware");
    const board = getFlashBoard(document?.boardId);
        if (!document || !firmware || !board) throw new SubmissionError("ไม่พบไฟล์ติดตั้ง", 404);
    const expectedAsset = url.searchParams.get("assetId");
    if (expectedAsset && expectedAsset !== firmware.id) throw new SubmissionError("ไฟล์ติดตั้งเปลี่ยนแปลง กรุณาเปิดหน้าต่างใหม่", 409);
    const { data: file, error } = await supabase.from("files").select("storage_path,sha256,size_bytes,is_demo").eq("id", firmware.id).eq("project_id", id).maybeSingle();
    if (error || !file?.storage_path || file.is_demo || file.storage_path !== firmware.path) throw new SubmissionError("ไม่พบไฟล์ติดตั้ง", 404);
    const checked = await validateStoredFirmware(supabase, file.storage_path, document.boardId);
    if (checked.sha256 !== firmware.sha256 || checked.sha256 !== file.sha256 || checked.bytes.length !== file.size_bytes || checked.bytes.length !== firmware.size) throw new SubmissionError("ตรวจไฟล์ติดตั้งไม่ผ่าน กรุณาติดต่อเจ้าของผลงาน", 400);
    if (url.searchParams.get("download") === "1") {
      return new Response(checked.bytes.buffer as ArrayBuffer, { headers: { ...privateHeaders, "Content-Type": "application/octet-stream", "Content-Length": String(checked.bytes.length), "Content-Disposition": 'attachment; filename="firmware.bin"' } });
    }
    const downloadUrl = `/api/projects/${id}/firmware?download=1&assetId=${firmware.id}${preview ? "&preview=1" : ""}`;
    return submissionResponse({ id, name: document.title, chip: board.chip, board: board.name, boardId: document.boardId, flashBytes: checked.info.flashBytes, byteLength: checked.bytes.length, sha256: checked.sha256, applicationOffset: checked.info.applicationOffset, scope: "project", fileId: firmware.id, downloadUrl });
  } catch (error) { return submissionFailure(error); }
}
