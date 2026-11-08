import type { Metadata } from "next";
import { Silkscreen } from "next/font/google";
import { PixelArtMaker } from "@/components/pixel-art-maker";

// Pixel display font for English labels/numbers; Thai text keeps the site UI font.
const pixelFont = Silkscreen({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-pixel", display: "swap" });

export const metadata: Metadata = {
  title: "Pixel Art Maker",
  description: "วาดหน้าจอ OLED 128x64 บันทึกรับรหัส 5 หลักสำหรับสั่งทำและแฟลชลงหุ่นยนต์",
};

export default function PixelArtPage() {
  return (
    <main className={`${pixelFont.variable} pxm-page-main`}>
      <PixelArtMaker />
    </main>
  );
}
