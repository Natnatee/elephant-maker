export type PrintSupportMode = "off" | "normal" | "tree";
export interface PrintOptions {
  layerHeight: number | null;
  infillPercent: number | null;
  infillPattern: "default" | "grid" | "gyroid" | "rectilinear";
  wallLoops: number | null;
  supportMode: PrintSupportMode;
  supportOnBuildPlateOnly: boolean;
  brimWidth: number;
}
export interface PrintPricingSettings {
  mode: "simple" | "tiered";
  ratePerMinute: number;
  firstHourRate: number;
  additionalHourRate: number;
  includeFilament: boolean;
  filamentPricePerKg: number;
}
export const defaultPrintOptions: PrintOptions = { layerHeight: null, infillPercent: null, infillPattern: "default", wallLoops: null, supportMode: "tree", supportOnBuildPlateOnly: false, brimWidth: 0 };
export const defaultPrintPricing: PrintPricingSettings = { mode: "simple", ratePerMinute: 1.5, firstHourRate: 90, additionalHourRate: 90, includeFilament: false, filamentPricePerKg: 500 };
const bounded = (value: unknown, min: number, max: number): value is number => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
export function isPrintOptions(value: unknown): value is PrintOptions {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).length === 7 && (v.layerHeight === null || bounded(v.layerHeight, 0.04, 0.64)) && (v.infillPercent === null || bounded(v.infillPercent, 0, 100)) && ["default", "grid", "gyroid", "rectilinear"].includes(v.infillPattern as string) && (v.wallLoops === null || bounded(v.wallLoops, 1, 10) && Number.isInteger(v.wallLoops)) && ["off", "normal", "tree"].includes(v.supportMode as string) && typeof v.supportOnBuildPlateOnly === "boolean" && bounded(v.brimWidth, 0, 20);
}
export function isPrintPricing(value: unknown): value is PrintPricingSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).length === 6 && ["simple", "tiered"].includes(v.mode as string) && bounded(v.ratePerMinute, 0, 1000) && bounded(v.firstHourRate, 0, 60000) && bounded(v.additionalHourRate, 0, 60000) && typeof v.includeFilament === "boolean" && bounded(v.filamentPricePerKg, 0, 1000000);
}
export function calculatePrintPrice(seconds: number, grams: number, settings: PrintPricingSettings) {
  if (!bounded(seconds, 0, Number.MAX_SAFE_INTEGER) || !bounded(grams, 0, Number.MAX_SAFE_INTEGER) || !isPrintPricing(settings)) throw new Error("Invalid price inputs");
  const hours = seconds / 3600;
  const time = settings.mode === "simple" ? seconds / 60 * settings.ratePerMinute : Math.min(hours, 1) * settings.firstHourRate + Math.max(hours - 1, 0) * settings.additionalHourRate;
  const filament = settings.includeFilament ? grams * settings.filamentPricePerKg / 1000 : 0;
  const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  return { time: round(time), filament: round(filament), total: round(time + filament) };
}
