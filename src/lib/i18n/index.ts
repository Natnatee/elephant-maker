import { authMessages } from "./auth";
import { calculatorMessages } from "./calculator";
import { coreMessages } from "./core";
import { firmwareMessages } from "./firmware";
import { pageMessages } from "./pages";
import { socialMessages } from "./social";
import { submissionMessages } from "./submission";

export type Locale = "th" | "en";
export type TranslationValues = Record<string, string | number>;
export const LANGUAGE_STORAGE_KEY = "elephant-maker:language";
export function isLocale(value: unknown): value is Locale { return value === "th" || value === "en"; }
export const messages: Readonly<Record<string, string>> = {
  ...authMessages, ...firmwareMessages, ...pageMessages, ...socialMessages, ...submissionMessages, ...coreMessages, ...calculatorMessages,
};
const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
const normalized = new Map(Object.entries(messages).map(([key, value]) => [normalize(key), value]));
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const templates = Object.entries(messages).filter(([key]) => /\{\w+\}/.test(key)).map(([key, value]) => {
  const names: string[] = [];
  const parts = normalize(key).split(/(\{\w+\})/g);
  const pattern = parts.map(part => {
    if (/^\{\w+\}$/.test(part)) { names.push(part.slice(1, -1)); return "(.+?)"; }
    return escapeRegex(part);
  }).join("");
  return { pattern: new RegExp(`^${pattern}$`), names, value, specificity: normalize(key).replace(/\{\w+\}/g, "").length };
}).sort((a, b) => b.specificity - a.specificity);

function interpolate(text: string, values: TranslationValues) {
  return text.replace(/\{(\w+)\}/g, (placeholder, key: string) => Object.hasOwn(values, key) ? String(values[key]) : placeholder);
}

// Only explicitly marked system copy is passed here, never arbitrary user content.
export function translate(locale: Locale, text: string, values: TranslationValues = {}): string {
  if (locale === "th") return interpolate(text, values);
  const direct = Object.hasOwn(messages, text) ? messages[text] : undefined;
  if (direct !== undefined) return interpolate(direct, values);
  const clean = normalize(text);
  const translated = normalized.get(clean);
  if (translated !== undefined) {
    // Preserve spacing around labels rendered next to a filename or another node.
    return interpolate((/^\s/.test(text) ? " " : "") + translated + (/\s$/.test(text) ? " " : ""), values);
  }
  // Legacy API/validation messages may already contain values. Match only declared templates.
  for (const template of templates) {
    const match = template.pattern.exec(clean);
    if (match) {
      const captured = Object.fromEntries(template.names.map((name, index) => [name, match[index + 1]]));
      return interpolate(template.value, { ...captured, ...values });
    }
  }
  return interpolate(text, values);
}
