"use client";

import { ProjectEngagement } from "./project-engagement";

export function ProjectCardActions({ id, title }: { id: string; title: string }) {
  return <ProjectEngagement id={id} title={title} compact />;
}
