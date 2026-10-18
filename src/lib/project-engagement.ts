export type Engagement = { likes: number; views: number; liked: boolean; bookmarked: boolean; authenticated: boolean };
export type EngagementAction = "like" | "bookmark" | "view";
export const visitorCookie = "em-visitor";
export const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function engagementCommand(value: unknown): { action: EngagementAction; active?: boolean } | null {
  if (!value || typeof value !== "object") return null;
  const command = value as Record<string, unknown>;
  if (command.action === "view") return { action: "view" };
  if ((command.action === "like" || command.action === "bookmark") && typeof command.active === "boolean") return { action: command.action, active: command.active };
  return null;
}

export async function shareProject(title: string, url: string, platform: Pick<Navigator, "share" | "clipboard"> = navigator): Promise<string> {
  if (platform.share) {
    try {
      await platform.share({ title, url });
      return "แชร์แล้ว";
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return "";
    }
  }
  await platform.clipboard.writeText(url);
  return "คัดลอกลิงก์แล้ว";
}
