import type { Metadata } from "next";
import OrcaWasmTest from "@/components/orcawasm-test";

export const metadata: Metadata = { title: "OrcaWasm print estimate | ElephantMaker", robots: { index: false, follow: false } };

export default function TestOrcaWasmPage() {
  return <main className="container py-8"><OrcaWasmTest /></main>;
}
