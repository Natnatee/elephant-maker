type SearchableProject = { title: string; summary: string; ownerName: string; tags: string[]; publishedAt?: string | null };

export function filterProjects<T extends SearchableProject>(projects: T[], selectedTags: string[], search: string, sort: string): T[] {
  const term = search.trim().toLocaleLowerCase("th-TH");
  return projects.filter(project =>
    (!selectedTags.length || selectedTags.some(tag => project.tags.includes(tag))) &&
    (!term || [project.title, project.summary, project.ownerName, ...project.tags].join(" ").toLocaleLowerCase("th-TH").includes(term))
  ).sort((a, b) => sort === "title" ? a.title.localeCompare(b.title, "th") : (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
}
