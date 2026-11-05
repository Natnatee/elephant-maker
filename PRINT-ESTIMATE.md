# Client-side print estimate experiment

Route: `/test-print-estimate` (noindex, not added to primary navigation). No model uploads, database writes, quotation or printer control.

## Reference

- three-slicer / three-slicer-viewer **0.4.1**, pinned single-thread WASM worker. Do not enable automatic multithread selection: upstream documents different time estimates between kernels.
- OrcaSlicer profile revision `e2acd9ec06f77cf883cf3c51db9ac462a6fb0f2f`.
- ELEGOO Centauri Carbon 2 0.4 nozzle / `0.20mm Standard @Elegoo CC2 0.4 nozzle` / `Generic PETG @Elegoo` (updated to match the user's material selection; Standard process unchanged).
- Profile inheritance is flattened and committed in `src/assets/print-estimate-profile.json`; runtime/build does not fetch profiles from GitHub.
- Current profile: 0.20 mm layer, 15% rectilinear infill, 2 walls, support selectable **off / normal auto / tree auto**. The UI defaults to **normal**; the adapter defaults to off for backwards compatibility. Changing support invalidates previous results and reports record the actual mode. This is not the user's own exported ELEGOO profile. Unsupported/skipped settings are exposed with results.

## Run and compare

`pnpm dev` prepares same-origin worker assets automatically. Open `/test-print-estimate`, select STL or a basic single-material 3MF, then click estimate. Use the identical geometry, orientation, scale, count and settings in ELEGOO Slicer. Enter its hours/minutes/seconds. Signed deviation is `(webSeconds - elegooSeconds) / elegooSeconds * 100`; positive is longer. Download JSON to retain the comparison locally; nothing is saved automatically.

STL coordinates are assumed millimetres. Combined geometry is centered and grounded, not auto-oriented, scaled or automatically arranged. Maximum input 20 MiB / 500,000 triangles, expanded 3MF preflight 64 MiB, processing deadline 120 seconds. Project 3MF imports are geometry-only: source print settings, colors and painting are discarded with an explicit warning. A bounded archive normalizer preserves supported component/build transforms (including external component documents), removes safely identified modifier parts, and rebuilds a basic archive for the loader. Multi-plate projects, ambiguous modifier/plate mappings and unsupported geometry extensions are rejected with an export-to-STL recommendation. Original negative/modifier effects and painted supports are not reproduced; supports are regenerated using the selected mode. The app does not execute any imported G-code.

Slice paths run in a worker. Cancel terminates the slicing worker. The 3MF loader owns a reusable native-module parser/helper pool. No global COOP/COEP changes are required.

## Asset preparation

`pnpm prepare:print-estimate` or dev/build runs `scripts/prepare-print-estimate.mjs` offline. Generated `public/print-estimate/` is ignored in Git and ESLint. It serves the single-thread engine, native 3MF parser, licenses, pinned profile, integration-source text snapshots and a SHA-256 manifest. Package upgrades require reviewing the checked worker/import rewrites; the script fails when expected upstream structures change.

Profile refresh is a separate explicit network operation: `node scripts/fetch-print-estimate-profile.mjs`. Do not make it part of builds.

## Licensing

Engine and upstream Orca profiles are AGPL; viewer is MIT. Notices and exact upstream source links are served at `/print-estimate/NOTICE.txt` and `/print-estimate/manifest.json`, along with local integration/preparation sources. This snapshot is not a legal conclusion that publishing an otherwise private combined application satisfies AGPL. Before public/commercial deployment, review the combined-work boundary and provide all required corresponding source/build instructions; do not remove the source/license links.

## Validation

- `pnpm test`: pure math, mesh transforms, actual profile mapping, strict 3MF gates, modern fflate filtering, worker protocol/cancellation/error handling. The full engine smoke is opt-in (see test file).
- `NEXT_PUBLIC_SITE_URL=https://elephant-maker.vercel.app pnpm build`.
- `pnpm --package=playwright --package=esbuild --shell-mode dlx "node tests/browser-print-estimate.mjs"`: starts/stops a production server, slices real 10mm cube STL and core 3MF, checks baseline percentages and 320/390px layouts, forbids external/network writes.

Historical reference with the previous Elegoo PETG profile (not the current Generic PETG): browser support validation on a T-shaped overhang: off **0.977g / 702.29s**, normal **2.093g / 1139.43s**, tree **1.713g / 1204.52s**. These show generated supports affect actual engine statistics; they do not establish physical accuracy. Project-style 3MF fixture, stale-result invalidation, JSON support field and mobile layouts passed. The user's `wall_fe.3mf` was not available for direct testing.

Browser reference (support off): 10mm cube **618.77 seconds / 0.6400 g / 50 layers**, both STL and basic 3MF. Against an artificial 600-second baseline the comparison is **+3.13%**; this is a formula check, **not** an accuracy measurement against ELEGOO Slicer or a physical print. Heating/calibration/macros and unsupported slicer settings may differ. No claim about real-world accuracy until actual ELEGOO results are supplied.
