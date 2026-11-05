import { prepareAssetUpload, prepareAssetThumbnail, completeAssetUpload } from "@/lib/submission-server";
import { submissionBody, submissionFailure, submissionResponse } from "@/lib/submission-http";
import { SubmissionError, isProjectId } from "@/lib/submission-validation";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await submissionBody(request);
    const { id } = await params;
    if (!isProjectId(id)) throw new SubmissionError("ไม่พบผลงาน", 404);
    if (body.action === "prepare") return submissionResponse(await prepareAssetUpload(id, body));
    if (body.action === "prepare-thumbnail") return submissionResponse(await prepareAssetThumbnail(id, body));
    if (body.action === "complete") return submissionResponse(await completeAssetUpload(id, body));
    throw new SubmissionError("คำขอไม่ถูกต้อง");
  } catch (error) { return submissionFailure(error); }
}
