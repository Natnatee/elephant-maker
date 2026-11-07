import { T } from "@/components/language-provider";

export default function ProjectLoading() {
  return (
    <main className="project-detail-page">
      <div className="container project-detail-container">
        <div className="project-loading" role="status" aria-live="polite">
          <span className="project-loading-spinner" aria-hidden="true" />
          <span><T text="กำลังโหลดรายละเอียดผลงาน…" /></span>
        </div>
      </div>
    </main>
  );
}

