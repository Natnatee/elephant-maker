import { T } from "@/components/language-provider";
import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { feedbackPage, type FeedbackMessage } from "@/lib/feedback";
import FeedbackChat from "@/components/feedback-chat";
import "./feedback.css";

export const metadata: Metadata = { title: "ฝากถึงผู้พัฒนา" };
async function Feed() {
  await connection();
  let initial = null;
  try {
    const client = await createClient();
    const { data: { user } } = await client.auth.getUser();
    const { data, error } = await client.rpc("feedback_feed", {});
    if (error) throw error;
    initial = feedbackPage(data as unknown as FeedbackMessage[], !!user);
  } catch {
    // The client offers a retry without exposing database details.
  }
  return <FeedbackChat initial={initial} />;
}
export default function Feedback() {
  return <main className="feedback-page"><header><h1><T text="ฝากถึงผู้พัฒนา" /></h1><p><T text="บอกปัญหา แนะนำ หรือฝากข้อความถึงเรา ทุกคนอ่านได้" /></p></header><Suspense fallback={<p role="status"><T text="กำลังโหลดข้อความ…" /></p>}><Feed /></Suspense></main>;
}
