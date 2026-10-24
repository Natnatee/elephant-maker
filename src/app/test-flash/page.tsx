import { T } from "@/components/language-provider";
import type { Metadata } from "next";
import TestFlash from "@/components/test-flash";

export const metadata: Metadata = {
  title: "ทดลองแฟลช ESP32-C3 | Elephant Maker",
  robots: { index: false, follow: false },
};

export default function TestFlashPage() {
  return (
    <main className="container py-8">
      <h1 className="text-3xl font-bold"><T text="ทดลองแฟลช ESP32-C3" /></h1>
      <p className="mt-3 mb-6 text-lg text-[var(--muted)]"><T text="ทำตามขั้นตอน แล้วกด Flash" /></p>
      <TestFlash />
    </main>
  );
}
