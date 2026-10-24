import { T } from "@/components/language-provider";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import SubmitForm from "@/components/submit-form";
import { createClient } from "@/lib/supabase/server";
import { loadSubmissionForEditor } from "@/lib/submission-server";
import { emptySubmission, type SubmissionRecord } from "@/lib/submission-types";

type Props = { searchParams: Promise<{ id?: string | string[] }> };

async function SubmissionEditor({ searchParams }: Props) {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  const { id } = await searchParams;
  const validId = typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  if (error || !user) {
    const next = validId ? `/submit?id=${id}` : "/submit";
    redirect(`/login?next=${encodeURIComponent(next)}`);
  }
  let initial: SubmissionRecord;
  if (id !== undefined) {
    if (!validId) notFound();
    const record = await loadSubmissionForEditor(id);
    if (!record) notFound();
    initial = record;
  } else {
    initial = { document: emptySubmission(crypto.randomUUID()), status: "draft", updatedAt: null };
  }
  return <SubmitForm key={initial.document.id} initial={initial} />;
}

export default function SubmitPage(props: Props) {
  return <main className="submit-page"><Suspense fallback={<p role="status"><T text="กำลังโหลดโปรเจกต์…" /></p>}><SubmissionEditor {...props} /></Suspense></main>;
}
