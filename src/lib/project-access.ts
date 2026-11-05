import { createHmac, randomInt } from "node:crypto";

export const ACCESS_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function generateAccessCode() {
  return Array.from({ length: 6 }, () => ACCESS_ALPHABET[randomInt(ACCESS_ALPHABET.length)]).join("");
}
export function accessDigest(projectId: string, kind: string, code: string, pepper: string) {
  if (pepper.length < 32) throw new Error("Access pepper unavailable");
  return createHmac("sha256", pepper).update(JSON.stringify(["project-access-v1", projectId, kind, code])).digest("hex");
}
export function accessRequired(document: unknown, kind: string) {
  if (!document || typeof document !== "object") return false;
  const flags = document as Record<string, unknown>;
  return flags[kind === "firmware" ? "flashCodeRequired" : "modelCodeRequired"] === true;
}
