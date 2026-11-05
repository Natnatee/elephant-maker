# OrcaWasm comparison experiment

New route: `/test-orcawasm`. Existing `/test-print-estimate` and Three Slicer engine are preserved; do not replace them based on a single benchmark.

## User-facing calculator

`/print-estimate` is linked from the desktop/mobile sidebar with a full document navigation so COOP/COEP isolation becomes active. The two experimental pages are preserved. No reference G-code or benchmark form is exposed on the calculator.

Defaults: Bambu Lab A1, 0.4mm nozzle, PLA, Ironing All top surfaces ON, automatic Tree support ON. Choices come only from the pinned catalog in `src/assets/print-calculator-profiles.json`: 163 verified combinations across 151 model labels (see `PRINT-CALCULATOR-PROFILES.md` for exact revision, audit hashes, exclusions and reproduction). A1 retains 0.2/0.4/0.6/0.8 with PLA/PETG; CC2 retains 0.4/0.6/0.8 with PLA; Snapmaker U1 has 0.2/0.4/0.6/0.8 with PLA. Most additional machines expose one verified 0.4mm/material combination. Search filters models without changing the current selection. P2S/X2D remain excluded because the engine cannot evaluate newer start macros; X2C has no matching upstream profile. Unsupported combinations are not shown or silently substituted. Standard process/layer height changes with the nozzle. The worker validates profiles against the catalog and derives build bounds from the selected machine. Changing any input clears stale results. Source references and AGPL deployment considerations below still apply.

Refresh catalog explicitly with `node scripts/fetch-print-calculator-profiles.mjs` (network needed); runtime/build uses committed flattened profiles. Browser validation: `pnpm --package=playwright --package=esbuild --shell-mode dlx "node tests/browser-print-calculator.mjs"`. Native A1 PLA cube results with Ironing/Tree ON: 0.4 = 387s/0.74g/50 layers; 0.2 = 946s/0.69g/100 layers; 0.8 = 206s/1.05g/25 layers. These are engine checks, not physical accuracy claims.

## Usage

Run `pnpm dev`, then open `/test-orcawasm` directly (full document navigation). Choose STL/3MF and optionally the original ELEGOO `.gcode` as a reference config. Support selector overrides reference support mode; default is tree. Ironing checkbox defaults ON (`All top surfaces`, native `ironing_type=top`); OFF explicitly sets `no ironing`, overriding reference ironing. Speed/spacing/flow retain preset or reference values. Changes invalidate results and exported JSON records `ironing`. The baseline benchmark below was measured before ironing was enabled; enable the same ironing in ELEGOO for comparison. Browser cube check: ironing ON 481 seconds / 0.71g vs OFF 464 seconds / 0.70g. No files are uploaded, no hardware connection is made, and no imported G-code is executed. The reference time starts at the user's 7h17m29s; change it for other jobs.

- Models: at most 20 MiB. Converted geometry: 64 MiB / one million triangles, bounded ZIP expansion, 256mm build bounds.
- Reference G-code: at most 128 MiB (the supplied file is about 33 MB). Only embedded config and active tool selection are read.
- Deadline: 180 seconds; cancel terminates the worker.
- Engine: native OrcaSlicer 2.4.2, OrcaWasm `wasm-v2.4.2-patch29-multithreaded`, API 0.7.0. JS/WASM pinned by size and SHA-256 in `src/assets/orcawasm-release.json`.
- Runtime requires cross-origin isolation/SharedArrayBuffer. COOP/COEP/CORP headers apply only to `/test-orcawasm` and `/orcawasm-test/*`; the old test page is not isolated. Start with desktop Chrome/Edge. External avatars/embeds may be blocked on this isolated experimental page.
- 3MF is imported geometry-only and merged into one mesh/plate; project profiles, painting, modifier semantics and native multi-plate selection are not preserved. Geometry is centered/grounded without rescaling. Do not use the result for multi-plate quotes without further validation.
- Native profile uses Textured PEI Plate and relative extrusion for compatibility with CC2 G92 E0 macros. Output is not exposed as printer-ready G-code.

## Assets and licensing

`pnpm prepare:orcawasm` downloads the immutable release (about 29 MB WASM), verifies hashes, then reuses cached files on subsequent runs. Dev/build call it automatically. `public/orcawasm-test/assets/` is ignored by Git/ESLint. Network access to GitHub release assets is needed on a clean machine/build; a missing or invalid artifact fails rather than fabricating an estimate.

Source/license links and allowlisted integration-source snapshots are exposed through `/orcawasm-test/NOTICE.txt`. OrcaWasm/OrcaSlicer are subject to upstream licenses including AGPL. Review the combined application and provide all required corresponding source/build instructions before public/commercial deployment. Source snapshots are not a legal assurance of complete compliance.

## Actual browser benchmark

Production build + Playwright, native WASM with actual pthread workers, user's `Bärenlagerfeuer+Bambu.3mf`, config extracted from active T3 of the supplied ELEGOO G-code, tree support:

| Result | ELEGOO 1.5.3.5 G-code | OrcaWasm |
| --- | --- | --- |
| Time | 7h17m29s (26249s) | 7h15m39s (26139s) |
| Material | 223.17g | 221.33g |
| Layers | 531 | 531 |

Time deviation **-0.4191%**; weight deviation **-0.8245%**. Browser processing took about 75 seconds on this machine; this is computation time, not print time. This establishes agreement for this model/config only, not general accuracy or physical printing duration. Previous Three Slicer results are kept separately.

Validation:

- `pnpm typecheck`
- targeted ESLint
- `pnpm test` (native smoke is opt-in; see `tests/orcawasm.test.mjs`)
- `NEXT_PUBLIC_SITE_URL=https://elephant-maker.vercel.app pnpm build`
- `pnpm --package=playwright --package=esbuild --shell-mode dlx "node tests/browser-orcawasm.mjs"`: real cube, actual user 3MF + 33MB reference, download JSON, headers/pthread/404 checks, bounded server lifecycle and cleanup.
