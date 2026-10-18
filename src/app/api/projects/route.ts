import { revalidatePath } from "next/cache";
import { saveProjectSubmission } from "@/lib/submission-server";
import { submissionBody, submissionFailure, submissionResponse } from "@/lib/submission-http";
import { SubmissionError } from "@/lib/submission-validation";

export async function POST(request: Request) {
  try {
    const body = await submissionBody(request);
    if (typeof body.deploy !== "boolean") throw new SubmissionError("กรุณาเลือก Save หรือ Deploy");
    const record = await saveProjectSubmission(body.document, body.deploy, body.discardAssetIds ?? []);
    revalidatePath("/account");
    if (body.deploy) { revalidatePath("/"); revalidatePath(`/projects/${record.document.id}`); }
    return submissionResponse(record);
  } catch (error) { return submissionFailure(error); }
}
