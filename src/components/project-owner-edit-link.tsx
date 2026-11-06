"use client";

import Link from "next/link";
import { T } from "@/components/language-provider";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function ProjectOwnerEditLink({ projectId, ownerId }: { projectId: string; ownerId: string }) {
  const [isOwner, setIsOwner] = useState(false);
  useEffect(() => {
    let active = true;
    void createClient().auth.getUser().then(({ data }) => {
      if (active) setIsOwner(data.user?.id === ownerId);
    }).catch(() => {});
    return () => { active = false; };
  }, [ownerId]);
  return isOwner ? <Link href={`/submit?id=${encodeURIComponent(projectId)}`} className="button secondary"><T text="แก้ไขผลงาน" /></Link> : null;
}
