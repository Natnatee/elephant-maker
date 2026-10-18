import { cookies } from "next/headers";
import { randomUUID } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { engagementCommand, isUuid, visitorCookie } from "@/lib/project-engagement";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
type Context = { params: Promise<{ id: string }> };

async function handle(request: Request, context: Context, write: boolean) {
  try {
    const { id } = await context.params;
    if (!isUuid(id)) return reply({ error: "ไม่พบผลงาน" }, 404);
    if (write && request.headers.get("origin") !== new URL(request.url).origin) return reply({ error: "ไม่อนุญาตคำขอนี้" }, 403);
    let command: ReturnType<typeof engagementCommand> = null;
    if (write) {
      if (!request.headers.get("content-type")?.startsWith("application/json")) return reply({ error: "รูปแบบคำขอไม่ถูกต้อง" }, 415);
      const text = await request.text();
      if (text.length > 256) return reply({ error: "คำขอใหญ่เกินไป" }, 413);
      try { command = engagementCommand(JSON.parse(text)); } catch { /* Invalid JSON is a client error. */ }
      if (!command) return reply({ error: "คำขอไม่ถูกต้อง" }, 400);
    }
    const client = await createClient();
    let visitor: string | undefined;
    if (command?.action === "view") {
      const store = await cookies();
      const existing = store.get(visitorCookie)?.value;
      visitor = existing && isUuid(existing) ? existing : randomUUID();
      if (visitor !== existing) store.set(visitorCookie, visitor, { httpOnly: true, sameSite: "lax", secure: new URL(request.url).protocol === "https:", path: "/", maxAge: 60 * 60 * 24 * 365 });
    }
    const { data, error } = await client.rpc("project_engagement", {
      p_project_id: id,
      p_action: command?.action ?? "get",
      ...(command?.active !== undefined ? { p_active: command.active } : {}),
      ...(visitor ? { p_visitor: visitor } : {}),
    });
    if (error) {
      if (error.code === "42501") return reply({ error: "กรุณาเข้าสู่ระบบก่อน" }, 401);
      if (error.code === "P0002") return reply({ error: "ไม่พบผลงาน" }, 404);
      return reply({ error: "โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" }, 503);
    }
    return reply(data);
  } catch {
    return reply({ error: "เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่" }, 503);
  }
}
export function GET(request: Request, context: Context) { return handle(request, context, false); }
export function POST(request: Request, context: Context) { return handle(request, context, true); }
