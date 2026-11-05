import type { Metadata } from "next";
import PrintCalculator from "@/components/print-calculator";
import CalculatorSidebar from "@/components/calculator-sidebar";

export const metadata: Metadata = {
  title: "ประเมินเวลาและราคาพิมพ์ 3D | ElephantMaker",
  description: "ประเมินเวลา น้ำหนักวัสดุ และราคาพิมพ์ 3D จากไฟล์ STL หรือ 3MF ตั้งอัตราค่าพิมพ์ รวมค่าเส้น พร้อมบันทึกและแชร์โปรไฟล์สำหรับสมาชิก ประมวลผลโมเดลในเครื่องคุณ",
};

export default function PrintEstimatePage() {
  return <main className="container"><div className="calculator-layout"><PrintCalculator /><CalculatorSidebar /></div></main>;
}
