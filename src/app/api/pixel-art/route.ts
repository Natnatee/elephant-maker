import { createClient } from "@/lib/supabase/server";
import { DEFAULT_PIXEL_ARTS, PixelArtItem } from "@/lib/default-pixel-arts";

const headers = { "Cache-Control": "no-store, max-age=0" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });

const DELETE_USER_ID = "51f75622-698e-4158-90f7-dc863f790962";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code")?.trim();
  const padded = code ? code.padStart(5, "0") : null;
  try {
    const client = await createClient();
    let canDelete = false;
    try {
      const { data: { user }, error } = await client.auth.getUser();
      canDelete = !error && !!user && !user.is_anonymous && user.id === DELETE_USER_ID;
    } catch {
      /* Auth failure must not prevent public reads or grant deletion. */
    }

    if (padded) {
      const { data, error } = await client
        .from("pixel_arts")
        .select("id, code, title, bitmap_hex, created_at")
        .eq("code", padded)
        .maybeSingle();
      if (error) throw error;
      if (!data) return reply({ error: "ไม่พบผลงานรหัสนี้", canDelete }, 404);
      return reply({ ok: true, item: data as PixelArtItem, canDelete });
    }

    const { data, error } = await client
      .from("pixel_arts")
      .select("id, code, title, bitmap_hex, created_at")
      .order("created_at", { ascending: false })
      .limit(30);
    if (error || !Array.isArray(data)) throw error ?? new Error("Invalid pixel art response");
    return reply({ ok: true, items: data as PixelArtItem[], canDelete });
  } catch {
    if (padded) {
      const item = DEFAULT_PIXEL_ARTS.find((item) => item.code === padded);
      if (!item) return reply({ error: "ไม่พบผลงานรหัสนี้", canDelete: false }, 404);
      return reply({ ok: true, item, canDelete: false });
    }
    return reply({ ok: true, items: DEFAULT_PIXEL_ARTS, canDelete: false });
  }
}

export async function DELETE(request: Request) {
  try {
    const client = await createClient();
    const { data: { user }, error: authError } = await client.auth.getUser();
    if (authError || !user || user.is_anonymous) {
      return reply({ error: "กรุณาเข้าสู่ระบบก่อน" }, 401);
    }
    if (user.id !== DELETE_USER_ID) {
      return reply({ error: "คุณไม่มีสิทธิ์ลบผลงาน" }, 403);
    }

    const code = new URL(request.url).searchParams.get("code")?.trim();
    if (!code || !/^\d{1,5}$/.test(code) || Number(code) === 0) {
      return reply({ error: "รหัสผลงานไม่ถูกต้อง" }, 400);
    }
    const { data, error } = await client
      .from("pixel_arts")
      .delete()
      .eq("code", code.padStart(5, "0"))
      .select("id, code, title, bitmap_hex, created_at")
      .maybeSingle();
    if (error) return reply({ error: "ลบผลงานไม่สำเร็จ" }, 500);
    if (!data) return reply({ error: "ไม่พบผลงานรหัสนี้" }, 404);
    return reply({ ok: true, item: data });
  } catch {
    return reply({ error: "เกิดข้อผิดพลาดขณะลบ" }, 500);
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

    if (typeof bitmap_hex !== "string" || !/^[0-9a-fA-F]+$/.test(bitmap_hex) || bitmap_hex.length < 64 || bitmap_hex.length % 2 !== 0) {
      return reply({ error: "ข้อมูลบิตแมป HEX ไม่ถูกต้อง" }, 400);
    }

    const cleanTitle = typeof title === "string" ? title.trim().slice(0, 80) : "";
    if (!cleanTitle) {
      return reply({ error: "กรุณาระบุชื่อผลงานก่อนบันทึก" }, 400);
    }

    const client = await createClient();

    // เช็คชื่อซ้ำแบบ case-insensitive และ trim ช่องว่าง
    // 1. เช็คใน DEFAULT_PIXEL_ARTS
    const isDupDefault = DEFAULT_PIXEL_ARTS.some(
      (d) => d.title.trim().toLowerCase() === cleanTitle.toLowerCase()
    );
    if (isDupDefault) {
      return reply({ error: `มีผลงานชื่อ "${cleanTitle}" อยู่แล้ว กรุณาใช้ชื่ออื่น` }, 409);
    }

    // 2. เช็คในฐานข้อมูล Supabase
    const { data: existing, error: checkError } = await client
      .from("pixel_arts")
      .select("id, title")
      .ilike("title", cleanTitle)
      .limit(1);

    if (checkError) {
      return reply({ error: `บันทึกไม่สำเร็จ: ${checkError.message}` }, 500);
    }

    if (existing && existing.length > 0) {
      return reply({ error: `มีผลงานชื่อ "${cleanTitle}" อยู่แล้ว กรุณาใช้ชื่ออื่น` }, 409);
    }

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
