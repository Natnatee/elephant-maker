import { createClient } from "./supabase/server";
import { parsePrintProfile, validPrintProfileId } from "./print-profile";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
export async function handlePrintProfiles(request: Request, action: "list" | "get" | "create" | "update" | "delete", id?: string) {
  const write = ["create", "update", "delete"].includes(action);
  if (id !== undefined && !validPrintProfileId(id)) return reply({ error: "Invalid profile ID" }, 400);
  if (write && request.headers.get("origin") !== new URL(request.url).origin) return reply({ error: "Forbidden origin" }, 403);
  try {
    let payload = null;
    if (action === "create" || action === "update") {
      if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return reply({ error: "JSON required" }, 415);
      const reader = request.body?.getReader();
      if (!reader) return reply({ error: "Invalid body" }, 400);
      let size = 0, text = "";
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 8192) { await reader.cancel(); return reply({ error: "Body too large" }, 413); }
        text += decoder.decode(value, { stream: true });
      }
      try { payload = parsePrintProfile(JSON.parse(text + decoder.decode())); } catch { /* Return a client error for malformed JSON. */ }
      if (!payload) return reply({ error: "Invalid profile" }, 400);
    }
    const client = await createClient();
    if (action !== "get") {
      const { data: { user }, error } = await client.auth.getUser();
      if (error && error.name !== "AuthSessionMissingError") return reply({ error: "Service unavailable" }, 503);
      if (!user || user.is_anonymous) return reply({ error: "Login required" }, 401);
    }
    // Local RPC typing keeps this feature independent of generated database types until migration is applied.
    const rpc = client.rpc.bind(client) as unknown as (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { code: string } | null }>;
    const { data, error } = await rpc("print_profiles_api", { p_action: action, p_id: id ?? null, p_payload: payload });
    if (error) {
      const status = ({ "42501": 401, P0002: 404, "22023": 400, P0003: 409 } as Record<string, number>)[error.code] ?? 503;
      return reply({ error: status === 409 ? "Maximum 5 profiles" : status === 404 ? "Profile not found" : status === 400 ? "Invalid profile" : status === 401 ? "Login required" : "Service unavailable" }, status);
    }
    return reply(data, action === "create" ? 201 : 200);
  } catch { return reply({ error: "Service unavailable" }, 503); }
}
