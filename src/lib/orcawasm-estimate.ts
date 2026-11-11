import profile from '@/assets/print-estimate-profile.json';
import { isPrintOptions, type PrintOptions } from './print-calculator-settings';
import release from '@/assets/orcawasm-release.json';
import { validateCalculatorProfile, type CalculatorProfile } from './print-calculator-profiles';

export type OrcaWasmSupport = 'off' | 'normal' | 'tree';
export interface OrcaWasmEstimateOptions {
  referenceFile?: File;
  profile?: CalculatorProfile;
  support?: OrcaWasmSupport;
  ironing?: boolean;
  printOptions?: PrintOptions;
  onProgress?: (percent: number | null, stage: string) => void;
  onStage?: (stage: string) => void;
  signal?: AbortSignal;
}
export interface OrcaWasmEstimate {
  estimatedSeconds: number;
  grams: number;
  layers: number;
  elapsedMs: number;
  profile: string;
  profileNames?: { printer: string; process: string; filament: string };
  configuration?: { nozzle: number; layerHeight: number; bed: { min: number[]; max: number[] } };
  warnings: string[];
  support: OrcaWasmSupport;
  ironing: boolean;
  engineVersion: string;
}
const MAX_BYTES = 60 * 1024 * 1024;
export async function estimateOrcaWasm(file: File, options: OrcaWasmEstimateOptions = {}): Promise<OrcaWasmEstimate> {
  if (options.signal?.aborted) throw new DOMException('OrcaWasm cancelled', 'AbortError');
  if (!/\.(stl|3mf)$/i.test(file.name)) throw new Error('OrcaWasm accepts STL or 3MF geometry only');
  if (!file.size || file.size > MAX_BYTES) throw new Error('Model must be nonempty and at most 60 MiB');
  if (options.referenceFile && (!/\.gcode$/i.test(options.referenceFile.name) || !options.referenceFile.size || options.referenceFile.size > 128 * 1024 * 1024)) throw new Error('Reference must be a nonempty .gcode file at most 128 MiB');
  const selectedProfile = options.profile ? validateCalculatorProfile(options.profile) : profile;
  if (options.profile && options.referenceFile) throw new Error('Catalog profiles cannot be combined with reference G-code overrides');
  if (options.printOptions !== undefined && !isPrintOptions(options.printOptions)) throw new Error('Invalid print options');
  const support = options.printOptions?.supportMode ?? options.support ?? 'off';
  if (!['off', 'normal', 'tree'].includes(support)) throw new Error('Invalid support mode');
  if (typeof Worker === 'undefined' || !globalThis.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') throw new Error('OrcaWasm requires a cross-origin isolated browser: set COOP same-origin and COEP require-corp on /test-orcawasm and /orcawasm-test assets');
  return new Promise((resolve, reject) => {
    const worker = new Worker('/orcawasm-test/worker.js');
    let settled = false;
    const finish = (error?: Error, result?: OrcaWasmEstimate) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      worker.terminate();
      if (error) reject(error); else resolve(result!);
    };
    const abort = () => finish(new DOMException('OrcaWasm cancelled', 'AbortError'));
    const timer = setTimeout(() => finish(new Error('OrcaWasm exceeded 300 seconds; worker terminated')), 300_000);
    options.signal?.addEventListener('abort', abort, { once: true });
    worker.onerror = (event) => finish(new Error(event.message || 'OrcaWasm worker failed; verify prepared assets and COOP/COEP headers'));
    worker.onmessageerror = () => finish(new Error('Invalid OrcaWasm worker message'));
    worker.onmessage = ({ data }) => {
      if (settled) return;
      if (data.type === 'result') finish(undefined, data.result);
      else if (data.type === 'error') finish(new Error(data.message));
      else {
        try {
          if (data.type === 'stage') options.onStage?.(data.stage);
          if (data.type === 'progress') { options.onProgress?.(data.percent, data.stage); options.onStage?.(data.stage); }
        } catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
      }
    };
    if (options.signal?.aborted) { abort(); return; }
    void (async () => {
      try {
        const referenceText = options.referenceFile ? await options.referenceFile.text() : undefined;
        if (!settled) worker.postMessage({ file, referenceText, support, ironing: options.ironing ?? false, printOptions: options.printOptions, profile: selectedProfile, engineVersion: release.tag });
      } catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
    })();
  });
}
