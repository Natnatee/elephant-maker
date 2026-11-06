import { revalidatePath } from "next/cache";
import { loadSubmissionForEditor, saveProjectSubmission } from "@/lib/submission-server";
import { submissionBody, submissionFailure, submissionResponse } from "@/lib/submission-http";
import { SubmissionError } from "@/lib/submission-validation";

export async function POST(request: Request) {
  try {
    const body = await submissionBody(request);
    if (typeof body.deploy !== "boolean") throw new SubmissionError("กรุณาเลือก Save หรือ Deploy");
    let document = body.document;
    if (body.patch !== undefined) {
      const patchFields = new Set(["title", "category", "tags", "summary", "highlight", "salePrice", "flashCodeRequired", "modelCodeRequired", "coverId", "galleryIds", "firmwareId", "boardId", "modelIds", "assets", "materials", "blocks", "contacts"]);
      if (typeof body.projectId !== "string" || !body.patch || typeof body.patch !== "object" || Array.isArray(body.patch) || Object.keys(body.patch).some(key => !patchFields.has(key))) {
        throw new SubmissionError("ข้อมูลที่แก้ไขไม่ถูกต้อง");
      }
      const current = await loadSubmissionForEditor(body.projectId);
      if (!current) throw new SubmissionError("ไม่พบผลงาน", 404);
      document = { ...current.document, ...body.patch };
    }
    const record = await saveProjectSubmission(document, body.deploy, body.discardAssetIds ?? []);
    revalidatePath("/account");
    if (body.deploy) { revalidatePath("/"); revalidatePath(`/projects/${record.document.id}`); }
    return submissionResponse(record);
  } catch (error) { return submissionFailure(error); }
}
