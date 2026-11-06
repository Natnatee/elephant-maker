import "server-only";
import { createClient } from "@/lib/supabase/server";
import { createPublicClient } from "@/lib/supabase/public";
import { cacheLife, cacheTag } from "next/cache";
import type { Database, Json } from "@/lib/supabase/database.types";
import type { Project, ProjectCard, ProjectDetails, ProjectStatus, Profile, Tag } from "@/lib/types";
import { validateSubmissionDocument } from "@/lib/submission-validation";
import { projectAssetUrl, projectThumbnailUrl, type SubmissionDocument } from "@/lib/submission-types";

type Row = Database["public"]["Tables"]["projects"]["Row"];
type ContentProject = Project & { content?: SubmissionDocument };

function document(value: Json, id: string): SubmissionDocument | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Object.keys(value).length) return undefined;
  const doc = validateSubmissionDocument(value);
  if (doc.id !== id) throw new Error("Invalid project document");
  return doc;
}

function mapProject(row: Row, content = document(row.content_data, row.id)): ContentProject {
  const coverAsset = content?.assets.find((asset) => asset.id === content.coverId && asset.kind === "image");
  const images = content ? [...new Set([content.coverId, ...content.galleryIds])].flatMap((id) => {
    const asset = content.assets.find((asset) => asset.id === id && asset.kind === "image");
    return asset ? [{ src: projectAssetUrl(row.id, asset.id), alt: asset.name }] : [];
  }) : [];
  return {
    id: row.id, slug: row.id, title: content?.title ?? row.title, summary: content?.summary ?? row.summary,
    highlight: content?.highlight ?? "",
        category: content?.category || row.category, cover: images[0]?.src ?? "", coverThumbnail: coverAsset ? projectThumbnailUrl(row.id, coverAsset.id, row.updated_at) : "", images: images.slice(1),
    ownerId: row.owner_id, status: row.status, readiness: row.readiness ?? "showcase",
    budget: row.budget ?? 0, durationMinutes: row.duration_minutes ?? 0, difficulty: row.difficulty ?? "beginner",
    skills: row.skills ?? [], safetyNotes: row.safety_notes ?? [], publishedAt: row.published_at, featured: row.featured ?? false,
    articleMarkdown: content?.blocks.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n\n"), content,
  };
}

export async function getProjects(status: ProjectStatus = "published"): Promise<Project[]> {
  const client = await createClient();
  const { data, error } = await client.from("projects").select("*").eq("status", status).order("published_at", { ascending: false, nullsFirst: false });
  if (error) throw error;
  return data.map((row) => mapProject(row));
}

export async function getPublishedProjectSlugs(): Promise<string[]> {
  const client = createPublicClient();
  const { data, error } = await client.from("projects").select("id").eq("status", "published");
  if (error) throw error;
  return (data ?? []).map(project => project.id);
}

async function getCachedPublishedProject(slug: string): Promise<ContentProject | undefined> {
  "use cache";
  cacheLife("days");
  cacheTag(`project:${slug}`);
  const client = createPublicClient();
  const { data: row, error } = await client.from("projects").select("*").eq("id", slug).eq("status", "published").maybeSingle();
  if (error) throw error;
  return row ? mapProject(row) : undefined;
}

export async function getProjectBySlug(slug: string, preview = false): Promise<ContentProject | undefined> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(slug)) return undefined;
  if (!preview) return getCachedPublishedProject(slug);
  const client = await createClient();
  let query = client.from("projects").select("*").eq("id", slug);
  if (!preview) query = query.eq("status", "published");
  const { data: row, error } = await query.maybeSingle();
  if (error) throw error;
  if (!row) return undefined;
  if (preview) {
    const { data: { user }, error: authError } = await client.auth.getUser();
    if (authError && authError.name !== "AuthSessionMissingError") throw authError;
    if (!user || user.id !== row.owner_id) return undefined;
    const { data: draft, error: draftError } = await client.from("project_drafts").select("document").eq("project_id", row.id).maybeSingle();
    if (draftError) throw draftError;
    if (draft) {
      const saved = document(draft.document, row.id);
      if (!saved) throw new Error(`Invalid saved draft for project ${row.id}`);
      return mapProject(row, saved);
    }
  }
  return mapProject(row);
}

export async function getProfileById(id: string): Promise<Profile | undefined> {
  const client = await createClient();
  const { data, error } = await client.from("profiles").select("id,name,bio,avatar").eq("id", id).maybeSingle();
  if (error) throw error;
  return data ?? undefined;
}

export async function getProjectTags(id: string): Promise<Tag[]> {
  const client = await createClient();
  const { data, error } = await client.from("project_tags").select("tags(id,name,slug)").eq("project_id", id);
  if (error) throw error;
  return data.flatMap((row) => row.tags ? [row.tags] : []);
}

export async function getProjectDetails(id: string, preview = false): Promise<(ProjectDetails & { project: ContentProject }) | undefined> {
  if (!preview) return getCachedPublishedProjectDetails(id);
  const project = await getProjectBySlug(id, true);
  if (!project) return undefined;
  return loadProjectDetails(await createClient(), project);
}

async function getCachedPublishedProjectDetails(id: string): Promise<(ProjectDetails & { project: ContentProject }) | undefined> {
  "use cache";
  cacheLife("days");
  cacheTag(`project:${id}`);
  const client = createPublicClient();
  const { data: row, error } = await client.from("projects").select("*").eq("id", id).eq("status", "published").maybeSingle();
  if (error) throw error;
  if (!row) return undefined;
  return loadProjectDetails(client, mapProject(row));
}

async function loadProjectDetails(client: Awaited<ReturnType<typeof createClient>> | ReturnType<typeof createPublicClient>, project: ContentProject): Promise<(ProjectDetails & { project: ContentProject })> {
  const id = project.id;
  const [profileResult, tagResult, fileResult, materialResult, stepResult, releases, parts] = await Promise.all([
    client.from("profiles").select("id,name,bio,avatar").eq("id", project.ownerId).maybeSingle(),
    client.from("project_tags").select("tags(id,name,slug)").eq("project_id", id),
    client.from("files").select("*").eq("project_id", id),
    client.from("materials").select("*").eq("project_id", id),
    client.from("steps").select("*").eq("project_id", id).order("order"),
    client.from("firmware_releases").select("*").eq("project_id", id),
    client.from("firmware_parts").select("*").eq("project_id", id),
  ]);
  for (const result of [profileResult, tagResult, fileResult, materialResult, stepResult, releases, parts]) if (result.error) throw result.error;
  const owner = profileResult.data ?? undefined;
  const tags = (tagResult.data ?? []).flatMap(row => row.tags ? [row.tags] : []);
  const content = project.content;
  const files: ProjectDetails["files"] = (fileResult.data ?? []).filter((file) => !["image", "video"].includes(file.kind) && (!content || content.assets.some((asset) => asset.id === file.id))).map((file) => ({
    id: file.id, projectId: id, name: file.name, kind: file.kind === "text" ? "document" : file.kind as ProjectDetails["files"][number]["kind"],
    url: file.storage_path ? projectAssetUrl(id, file.id, true) : null, sizeBytes: file.size_bytes, mimeType: file.mime_type,
    license: file.license, sha256: file.sha256, isDemo: false,
  }));
  const displayTags = [...new Set([...(content?.tags ?? [project.category]), ...(!content ? tags.map(tag => tag.name) : [])])].map(name => tags.find(tag => tag.name === name) ?? { id: name, name, slug: name });
  return {
    project, owner, tags: displayTags, files,
    materials: content ? content.materials.map((item) => ({ id: item.id, projectId: id, name: item.name, quantity: item.quantity, unit: "", estimatedCost: item.price, url: item.url })) : (materialResult.data ?? []).map((item) => ({ id: item.id, projectId: id, name: item.name, quantity: item.quantity, unit: item.unit, estimatedCost: item.estimated_cost, url: item.url ?? undefined, note: item.note ?? undefined })),
    steps: (stepResult.data ?? []).map((step) => ({ id: step.id, projectId: id, order: step.order, title: step.title, description: step.description, safetyNote: step.safety_note ?? undefined })),
    firmwareReleases: (releases.data ?? []).map((release) => ({ id: release.id, projectId: id, version: release.version, chip: release.chip, board: release.board, license: release.license, notes: release.notes, isDemo: false, parts: (parts.data ?? []).filter((part) => part.release_id === release.id).map((part) => ({ id: part.id, releaseId: release.id, fileId: part.file_id, offset: part.offset, file: files.find((file) => file.id === part.file_id) })) })),
  };
}

export async function getProjectCards(): Promise<ProjectCard[]> {
  "use cache";
  cacheLife("days");
  cacheTag("project-cards", "projects");
  const client = createPublicClient();
  const { data: rows, error: projectsError } = await client.from("projects").select("*").eq("status", "published").order("published_at", { ascending: false, nullsFirst: false });
  if (projectsError) throw projectsError;
  const projects = (rows ?? []).map(row => mapProject(row));
  if (!projects.length) return [];
  const [profiles, tags] = await Promise.all([
    client.from("profiles").select("id,name").in("id", [...new Set(projects.map((project) => project.ownerId))]),
    client.from("project_tags").select("project_id,tags(name)").in("project_id", projects.map((project) => project.id)),
  ]);
  if (profiles.error) throw profiles.error;
  if (tags.error) throw tags.error;
  const owners = new Map(profiles.data.map((profile) => [profile.id, profile.name]));
  return projects.map((project) => {
    const content = (project as ContentProject).content;
    return {
      id: project.id, slug: project.slug, title: project.title, summary: project.summary, category: project.category,
      cover: project.cover, coverThumbnail: project.coverThumbnail, publishedAt: project.publishedAt, featured: project.featured,
      ownerName: owners.get(project.ownerId) || "Maker",
      tags: [...new Set([...(content?.tags ?? [project.category]), ...tags.data.flatMap((row) => row.project_id === project.id && row.tags ? [row.tags.name] : [])])],
      salePrice: content?.salePrice,
      hasFlash: Boolean(content?.firmwareId && content.boardId),
      has3d: Boolean(content?.modelIds.some((id) => content.assets.some((asset) => asset.id === id && asset.kind === "model"))),
    };
  });
}
