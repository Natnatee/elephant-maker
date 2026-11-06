import catalog from '@/assets/print-calculator-profiles.json';

export type CalculatorNozzle = 0.2 | 0.4;
export type CalculatorMaterial = 'PLA' | 'PETG' | 'ABS' | 'TPU' | 'ASA';
export type CalculatorPrinterId = string;
export type NativeCalculatorProfile = Record<string, string | string[]>;
export interface CalculatorProfile {
  id: string;
  printerId: CalculatorPrinterId;
  label: string;
  nozzle: CalculatorNozzle;
  material: CalculatorMaterial;
  profile: { printer: string; process: string; filament: string };
  machine: NativeCalculatorProfile;
  process: NativeCalculatorProfile;
  filament: NativeCalculatorProfile;
}
export const nozzleChoices = [0.2, 0.4] as const;
export const materialChoices = ['PLA', 'PETG', 'ABS', 'TPU', 'ASA'] as const;
export const calculatorDefaults = { printerId: 'bambu-a1', nozzle: 0.4, material: 'PLA' } as const;
const profiles = catalog.profiles as unknown as CalculatorProfile[];
export const printers = Array.from(new Set(profiles.map(p => p.printerId))).map(id => ({
  id,
  label: profiles.find(p => p.printerId === id)!.label,
  choices: profiles.filter(p => p.printerId === id).map(({ nozzle, material, id }) => ({ nozzle, material, profileId: id })),
}));
export function listPrinters() { return structuredClone(printers); }
export function getCalculatorProfile(printerId: string, nozzle: number, material: string): CalculatorProfile {
  const selected = profiles.find(p => p.printerId === printerId && p.nozzle === nozzle && p.material === material);
  if (!selected) throw new Error('Unsupported printer/nozzle/material combination');
  return structuredClone(selected);
}
export function getCalculatorProfileById(id: string): CalculatorProfile {
  const selected = profiles.find(p => p.id === id);
  if (!selected) throw new Error('Unknown calculator profile ID');
  return structuredClone(selected);
}
// Accept only exact catalog data, never arbitrary native settings or G-code macros.
export function validateCalculatorProfile(value: CalculatorProfile): CalculatorProfile {
  if (!value || typeof value.id !== 'string') throw new Error('Invalid calculator profile');
  const selected = getCalculatorProfileById(value.id);
  const equal = (a: unknown, b: unknown): boolean => {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
    return Object.keys(left).length === Object.keys(right).length && Object.keys(right).every(key => Object.hasOwn(left, key) && equal(left[key], right[key]));
  };
  if (!equal(value, selected)) throw new Error('Calculator profile must match the committed catalog');
  return selected;
}
