import type { Metadata } from "next";
import PrintEstimateTest from "@/components/print-estimate-test";
import { T } from "@/components/language-provider";

export const metadata: Metadata = {
  title: "ทดลองประเมินเวลาพิมพ์ 3D | ElephantMaker",
  robots: { index: false, follow: false },
};

export default function TestPrintEstimatePage() {
  return <main className="container py-8">
    <h1 className="text-3xl font-bold"><T text="ทดลองประเมินเวลาพิมพ์ 3D" /></h1>
    <PrintEstimateTest />
  </main>;
}
