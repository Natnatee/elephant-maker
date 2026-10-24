import type { Metadata } from "next";
import { Suspense } from "react";
import { LanguageProvider, T } from "@/components/language-provider";
import { SiteHeader } from "@/components/site-header";
import { publicSiteUrl } from "@/lib/project-metadata";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: publicSiteUrl(),
  title: {
    default: "Elephant Maker — ไอเดียทำเอง ใช้แก้ปัญหาได้จริง",
    template: "%s | Elephant Maker",
  },
  description:
    "พื้นที่แบ่งปันโปรเจกต์ DIY ของคนไทย รวมคู่มือ อุปกรณ์ และไฟล์ในที่เดียว ฝากง่าย แชร์สะดวก ทำตามเป็นขั้นตอน",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="th">
      <body>
        <LanguageProvider>
        <a className="skip-link" href="#main-content">
          <T text="ข้ามไปเนื้อหา" />
        </a>
        <Suspense fallback={null}>
          <SiteHeader />
        </Suspense>
        <div className="app-body">
          <div id="main-content" tabIndex={-1} className="site-content">
            {children}
          </div>
        </div>
        </LanguageProvider>
      </body>
    </html>
  );
}
