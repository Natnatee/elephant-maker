import { createClient } from "@/lib/supabase/server";
import { notificationCommand } from "@/lib/notifications";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
const unavailable = () => reply({ error: "เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่" }, 503);

async function handle(request: Request, write: boolean) {
  if (write && request.headers.get("origin") !== new URL(request.url).origin) return reply({ error: "ไม่อนุญาตคำขอนี้" }, 403);
  if (write && !request.headers.get("content-type")?.startsWith("application/json")) return reply({ error: "ต้องใช้ JSON" }, 415);
  try {
    let command: ReturnType<typeof notificationCommand> = null;
    if (write) {
      const reader = request.body?.getReader();
      if (!reader) return reply({ error: "คำขอไม่ถูกต้อง" }, 400);
      let size = 0, text = "";
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 1024) { await reader.cancel(); return reply({ error: "คำขอใหญ่เกินไป" }, 413); }
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
      try { command = notificationCommand(JSON.parse(text)); } catch { /* Invalid JSON is a client error. */ }
      if (!command) return reply({ error: "คำขอไม่ถูกต้อง" }, 400);
    }
    const client = await createClient();
    const { data: { user }, error: authError } = await client.auth.getUser();
    if (authError && authError.name !== "AuthSessionMissingError") return unavailable();
    if (!user || user.is_anonymous) return reply({ error: "กรุณาเข้าสู่ระบบก่อน" }, 401);
    const result = command
      ? await client.rpc("notifications_mark_read", "all" in command ? { p_all: true } : { p_id: command.id })
      : await client.rpc("notifications_feed");
    if (result.error) {
      if (result.error.code === "42501") return reply({ error: "กรุณาเข้าสู่ระบบก่อน" }, 401);
      if (result.error.code === "22023") return reply({ error: "คำขอไม่ถูกต้อง" }, 400);
      return unavailable();
    }
    if (result.data === null) return unavailable();
    return reply(result.data);
  } catch { return unavailable(); }
}
export function GET(request: Request) { return handle(request, false); }
export function POST(request: Request) { return handle(request, true); }
