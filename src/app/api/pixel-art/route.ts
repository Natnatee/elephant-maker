import { createClient } from "@/lib/supabase/server";
import { DEFAULT_PIXEL_ARTS, PixelArtItem } from "@/lib/default-pixel-arts";

const headers = { "Cache-Control": "no-store, max-age=0" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const code = url.searchParams.get("code")?.trim();

    if (code) {
      const padded = code.padStart(5, "0");
      let item: PixelArtItem | null = null;

      try {
        const client = await createClient();
        const { data, error } = await client
          .from("pixel_arts")
          .select("id, code, title, bitmap_hex, created_at")
          .eq("code", padded)
          .maybeSingle();

        if (!error && data) {
          item = data as PixelArtItem;
        }
      } catch {
        /* database query failed or table not ready */
      }

      if (!item) {
        const fallback = DEFAULT_PIXEL_ARTS.find((d) => d.code === padded);
        if (fallback) item = fallback;
      }

      if (!item) {
        return reply({ error: "ไม่พบผลงานรหัสนี้" }, 404);
      }
      return reply({ ok: true, item });
    }

    // Default: Return recent artworks for dropdown/quick picker
    let dbItems: PixelArtItem[] = [];
    try {
      const client = await createClient();
      const { data, error } = await client
        .from("pixel_arts")
        .select("id, code, title, bitmap_hex, created_at")
        .order("created_at", { ascending: false })
        .limit(30);

      if (!error && Array.isArray(data)) {
        dbItems = data as PixelArtItem[];
      }
    } catch {
      /* database query failed or table not ready */
    }

    // Merge database items with default presets (no duplicates)
    const seen = new Set(dbItems.map((it) => it.code));
    const merged = [...dbItems];
    for (const def of DEFAULT_PIXEL_ARTS) {
      if (!seen.has(def.code)) {
        merged.push(def);
        seen.add(def.code);
      }
    }

    return reply({ ok: true, items: merged });
  } catch {
    return reply({ ok: true, items: DEFAULT_PIXEL_ARTS });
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
