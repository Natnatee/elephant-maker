import { createClient } from "@/lib/supabase/server";
import { feedbackBody, feedbackPage, validFeedbackId, type FeedbackMessage } from "@/lib/feedback";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
const unavailable = () => reply({ error: "เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่" }, 503);
export async function GET(request: Request) {
  const before = new URL(request.url).searchParams.get("before");
  if (before !== null && !validFeedbackId(before)) return reply({ error: "ลำดับข้อความไม่ถูกต้อง" }, 400);
  try {
    const client = await createClient();
    const { data: { user } } = await client.auth.getUser();
    const { data, error } = await client.rpc("feedback_feed", before ? { p_before: before } : {});
    if (error) return unavailable();
    return reply(feedbackPage(data as unknown as FeedbackMessage[], !!user));
  } catch { return unavailable(); }
}
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply({ error: "ไม่อนุญาตคำขอนี้" }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply({ error: "ต้องใช้ JSON" }, 415);
  try {
    // Bound the stream, not just Content-Length (which the caller controls).
    const reader = request.body?.getReader();
    if (!reader) return reply({ error: "คำขอไม่ถูกต้อง" }, 400);
    let text = "", size = 0;
    const decoder = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16384) { await reader.cancel(); return reply({ error: "คำขอใหญ่เกินไป" }, 413); }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    let command;
    try { command = JSON.parse(text); } catch { return reply({ error: "คำขอไม่ถูกต้อง" }, 400); }
    if (!command || typeof command !== "object") return reply({ error: "คำขอไม่ถูกต้อง" }, 400);
    const body = command.action === "post" ? feedbackBody(command.body) : null;
    if (!(command.action === "post" && body) && !(command.action === "like" && validFeedbackId(command.id))) return reply({ error: "กรุณาระบุข้อความ 1–2,000 ตัวอักษร หรือคำขอที่ถูกต้อง" }, 400);
    const client = await createClient();
    const { data: { user }, error: authError } = await client.auth.getUser();
    if (authError || !user) return reply({ error: "กรุณาเข้าสู่ระบบก่อน" }, 401);
    const result = command.action === "post"
      ? await client.from("feedback_messages").insert({ body: body! })
      : await client.rpc("feedback_toggle_like", { p_message_id: command.id });
    if (result.error) {
      if (result.error.code === "P0002") return reply({ error: "ไม่พบข้อความ" }, 404);
      if (result.error.code === "42501") return reply({ error: "กรุณาเข้าสู่ระบบก่อน" }, 401);
      return unavailable();
    }
    return reply(command.action === "post" ? { ok: true } : result.data, command.action === "post" ? 201 : 200);
  } catch { return unavailable(); }
}
