import { getCalculatorProfileById } from "./print-calculator-profiles";
import { isPrintOptions, isPrintPricing, type PrintOptions, type PrintPricingSettings } from "./print-calculator-settings";

export const PRINT_PROFILE_LIMIT = 5;
export interface PrintProfileSettings {
  version: 1;
  profileId: string;
  ironing: boolean;
  support: boolean;
  printOptions?: PrintOptions;
  pricing?: PrintPricingSettings;
}
export interface PrintProfileInput { name: string; settings: PrintProfileSettings; isDefault?: boolean }
export interface SavedPrintProfile extends PrintProfileInput { id: string; isDefault: boolean; createdAt: string; updatedAt: string }
export type SharedPrintProfile = Pick<SavedPrintProfile, "id" | "name" | "settings">;
export const validPrintProfileId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export function parsePrintProfile(value: unknown): PrintProfileInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some(k => !["name", "settings", "isDefault"].includes(k))) return null;
  if (typeof v.name !== "string" || !v.name.trim() || [...v.name.trim()].length > 80 || v.name.includes("\0")) return null;
  if (v.isDefault !== undefined && typeof v.isDefault !== "boolean") return null;
  if (!v.settings || typeof v.settings !== "object" || Array.isArray(v.settings)) return null;
  const s = v.settings as Record<string, unknown>;
  if (Object.keys(s).some(k => !["version", "profileId", "ironing", "support", "printOptions", "pricing"].includes(k)) || s.version !== 1 || typeof s.profileId !== "string" || typeof s.ironing !== "boolean" || typeof s.support !== "boolean") return null;
  if (s.printOptions !== undefined && !isPrintOptions(s.printOptions) || s.pricing !== undefined && !isPrintPricing(s.pricing)) return null;
  try {
    const profile = getCalculatorProfileById(s.profileId);
    if (isPrintOptions(s.printOptions) && s.printOptions.layerHeight !== null && s.printOptions.layerHeight > profile.nozzle * 0.8) return null;
  } catch { return null; }
  return { name: v.name.trim(), settings: { version: 1, profileId: s.profileId, ironing: s.ironing, support: s.support, ...(isPrintOptions(s.printOptions) ? { printOptions: s.printOptions } : {}), ...(isPrintPricing(s.pricing) ? { pricing: s.pricing } : {}) }, ...(v.isDefault === undefined ? {} : { isDefault: v.isDefault }) };
}
