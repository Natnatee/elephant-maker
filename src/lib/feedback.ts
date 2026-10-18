export type FeedbackMessage = {
  id: string; body: string; created_at: string; author_id: string; author_name: string;
  likes: number; liked: boolean;
};
export type FeedbackPage = { messages: FeedbackMessage[]; hasOlder: boolean; authenticated: boolean };
export function validFeedbackId(value: unknown): value is string {
  return typeof value === "string" && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= BigInt("9223372036854775807");
}
export function feedbackBody(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const body = value.trim();
  return body.length > 0 && Array.from(body).length <= 2000 && !body.includes("\0") ? body : null;
}
export function feedbackPage(messages: FeedbackMessage[], authenticated: boolean): FeedbackPage {
  return { messages: messages.slice(-50), hasOlder: messages.length > 50, authenticated };
}
