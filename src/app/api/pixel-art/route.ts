import { createClient } from "@/lib/supabase/server";

const headers = { "Cache-Control": "no-store, max-age=0" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const code = url.searchParams.get("code")?.trim();
    const client = await createClient();

    if (code) {
      const padded = code.padStart(5, "0");
      const { data, error } = await client
        .from("pixel_arts")
        .select("id, code, title, bitmap_hex, created_at")
        .eq("code", padded)
        .maybeSingle();

      if (error) {
        return reply({ error: "ดึงข้อมูลผลงานไม่สำเร็จ" }, 500);
      }
      if (!data) {
        return reply({ error: "ไม่พบผลงานรหัสนี้" }, 404);
      }
      return reply({ ok: true, item: data });
    }

    // Default: Return recent 30 artworks for dropdown/quick picker
    const { data, error } = await client
      .from("pixel_arts")
      .select("id, code, title, bitmap_hex, created_at")
      .order("created_at", { ascending: false })
      .limit(30);

    if (error) {
      return reply({ error: "ดึงรายการผลงานไม่สำเร็จ" }, 500);
    }

    return reply({ ok: true, items: data ?? [] });
  } catch {
    return reply({ error: "เกิดข้อผิดพลาดในการเชื่อมต่อ" }, 500);
  }
}

export async function POST(request: Request) {
  try {
    let body;
    try {
      body = await request.json();
    } catch {
      return reply({ error: "ข้อมูล JSON ไม่ถูกต้อง" }, 400);
    }

    const { bitmap_hex, title } = body ?? {};

    if (typeof bitmap_hex !== "string" || !/^[0-9a-fA-F]{2048}$/.test(bitmap_hex)) {
      return reply({ error: "ข้อมูลบิตแมป 128x64 ต้องเป็น HEX ความยาว 2048 ตัวอักษร" }, 400);
    }

    const cleanTitle = typeof title === "string" ? title.trim().slice(0, 80) : "";
    const client = await createClient();

    const { data, error } = await client
      .from("pixel_arts")
      .insert({
        bitmap_hex: bitmap_hex.toLowerCase(),
        title: cleanTitle,
      })
      .select("id, code, title, created_at")
      .single();

    if (error) {
      return reply({ error: `บันทึกไม่สำเร็จ: ${error.message}` }, 500);
    }

    return reply({ ok: true, code: data.code, id: data.id, title: data.title }, 201);
  } catch {
    return reply({ error: "เกิดข้อผิดพลาดขณะบันทึก" }, 500);
  }
}

