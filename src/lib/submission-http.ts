import { SubmissionError } from "./submission-validation";

export const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
export function submissionResponse(data: unknown, status = 200) { return Response.json(data, { status, headers: privateHeaders }); }
export function submissionFailure(error: unknown) {
  return submissionResponse({ error: error instanceof SubmissionError ? error.message : "ระบบยังไม่พร้อม กรุณาลองใหม่ภายหลัง" }, error instanceof SubmissionError ? error.status : 503);
}
export async function submissionBody(request: Request): Promise<Record<string, unknown>> {
  if (request.headers.get("origin") !== new URL(request.url).origin) throw new SubmissionError("คำขอไม่ถูกต้อง", 403);
  if (!request.headers.get("content-type")?.startsWith("application/json") || !request.body) throw new SubmissionError("ข้อมูลไม่ถูกต้อง");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1100000) { await reader.cancel(); throw new SubmissionError("ข้อมูลใหญ่เกินไป", 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch { throw new SubmissionError("ข้อมูลไม่ถูกต้อง"); }
}
