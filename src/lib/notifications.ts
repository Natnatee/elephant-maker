export type NotificationItem = {
  id: string;
  kind: "like" | "comment" | "reply";
  actor_name: string;
  project_title: string;
  project_id: string;
  comment_id: string | null;
  created_at: string;
  read_at: string | null;
};
export type NotificationsFeed = { items: NotificationItem[]; unreadCount: number };
export type NotificationCommand = { id: string } | { all: true };

export function notificationCommand(value: unknown): NotificationCommand | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const command = value as Record<string, unknown>;
  if (Object.keys(command).length !== 1) return null;
  if (command.all === true) return { all: true };
  if (typeof command.id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(command.id)) return { id: command.id };
  return null;
}
