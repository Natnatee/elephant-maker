# Calculator profile catalog

## Snapshot and scope

- Upstream: https://github.com/SoftFever/OrcaSlicer/tree/8cdc68a6a042448622edac88199dece40246c647/resources/profiles
- Revision: `8cdc68a6a042448622edac88199dece40246c647` (replaces `e2acd9ec06f77cf883cf3c51db9ac462a6fb0f2f`).
- **163 exposed combinations / 151 model labels**, 2,353,223 bytes compact JSON.
- **197 candidate combinations sliced again with the bed-aware worker; 163 passed, 34 excluded.** Every exposed combination has a positive real native 10 mm cube slice, including positive time, grams, and layer count, using the existing worker, tree support and ironing. This is an estimation smoke test, not certification of printer-ready G-code or hardware testing.
- Exact profile SHA-256, worker/test-harness/engine-JS/engine-WASM SHA-256, revision, engine `patch29`, selected bed, pass/failure and native error text are committed in `scripts/print-calculator-profile-audit.json`.
- Brands include Bambu, Elegoo, Creality, Prusa, Anycubic, Qidi, Sovol, Artillery, Comgrow, RatRig, Tiertime, Z-Bolt and others. Full model names: run the audit command below (the JSON report lists all names).
- A1 and CC2 keep all existing genuine nozzle/material combinations and legacy IDs. New model IDs are string slugs. `listPrinters()` preserves `{ id, label, choices: [{ nozzle, material, profileId }] }`; getters still return detached profiles and reject unsupported combinations. Default remains A1 / 0.4 / PLA.
- Except for U1 (all four uniform nozzles with PLA), new models intentionally expose only 0.4 mm and one compatible generic material (PLA preferred, PETG if PLA unavailable), rather than importing the entire upstream catalog into the client. Nozzle choices remain 0.2/0.4/0.6/0.8 and materials remain PLA/PETG; availability is per printer.

## Requested models and exclusions

| Model | Result |
| --- | --- |
| Bambu P1S | Exposed; native smoke passed |
| Creality SPARKX i7 Color Combo | Exposed under actual upstream model name **Creality SPARKX i7**; no invented separate Combo preset; native smoke passed |
| Snapmaker U1 | Exposed: uniform **0.2 / 0.4 / 0.6 / 0.8 mm + PLA**, all native tree+ironing passed using **High Temp Plate** |
| Bambu P2S | Real profile, excluded: native macro parser lacks `initial_no_support_filament_id` |
| Bambu X2D | Real profile, excluded: current bed-aware run first fails at `initial_no_support_filament_id` in `machine_start_gcode`, line 75. Earlier forced-Textured run reached `nozzle_diameter_at_nozzle_id`; neither variable is synthesized |
| Bambu X2C | No actual machine profile found; not aliased to X1C/X2D |
| Flashforge | Candidate machines found but selected native combinations failed; excluded, not silently replaced |
| Voron | No combination passes the conservative explicit-list policy; no evaluated condition or generic fallback |

Other failures include newer Bambu machines, some Creality/Anycubic/Qidi/Anker/Dremel/Flsun machines and belt/bed placement constraints. See committed audit for all 34 exact failures. Worker bed selection now prefers the machine's `default_bed_type` only when both filament bed temperatures are enabled (>0), otherwise enabled Textured, then enabled High Temp/Cool/Engineering in deterministic order. It does not modify temperature fields. Unknown/disabled beds fail clearly. A1/CC2 retain Textured. Dremel 3D20 is newly excluded because it has no enabled supported bed temperatures; its former native success did not prove a valid bed choice. Unsupported upstream macro variables still require an engine fix. Do not strip macros, synthesize temperatures or substitute another printer to make smoke tests green.

U1's upstream `Generic PETG @U1` presets inherit `filament_type: ["PET"]` from `Generic PETG @System` at this revision. They therefore fail the exact PETG type contract and are **not** exposed or renamed. Mixed 0.4+0.6 U1 presets are not representable by a single-nozzle choice and are excluded. All four PLA nozzles have a genuine half-nozzle Standard process. This is a single-material estimate, not multi-tool switching certification.

## Selection and compatibility

All manufacturer indexes are discovered locally, not a hardcoded two-brand list. Indexed inheritance, template `include`, and the indexed OrcaFilamentLibrary fallback are flattened with cycle and path checks. Only instantiated FFF machines with supported nozzle diameters qualify. Processes require explicit machine compatibility, a Standard name and actual layer height of half the nozzle; the machine's default process wins when eligible. Filaments must be instantiated Generic PLA/PETG with matching filament type and explicit machine compatibility; any process compatibility list must also match. Nonempty machine/process compatibility conditions are conservatively rejected, never run through `eval` or interpreted permissively. Unsupported expression-based profiles are deliberately omitted.

The generator produces a detailed exclusion report in ignored `.local-firmware/print-profile-exclusions.json`. Exclusions also include missing indexed parents and profiles with no qualifying standard half-nozzle process. This is broad, verified coverage, **not all Orca-supported printers**.

## Reproduce

Requires Node, pnpm dependencies, Git and prepared OrcaWasm assets. Git downloads upstream profiles once (no serial HTTP loop, no secrets, no credentials copied). Worktree files must match the pinned commit.

```sh
git clone --depth 1 --filter=blob:none --sparse https://github.com/SoftFever/OrcaSlicer.git .local-firmware/orca-profiles
git -C .local-firmware/orca-profiles fetch --depth 1 origin 8cdc68a6a042448622edac88199dece40246c647
git -C .local-firmware/orca-profiles checkout --detach 8cdc68a6a042448622edac88199dece40246c647
git -C .local-firmware/orca-profiles sparse-checkout set resources/profiles
node scripts/fetch-print-calculator-profiles.mjs
node scripts/audit-print-calculator-profiles.mjs
node --test tests/print-calculator-profiles.test.mjs tests/orcawasm.test.mjs
pnpm typecheck
```

The normal generator exposes only exact hash-matched passing records from the committed audit. To evaluate changed upstream profiles:

```sh
node scripts/prepare-orcawasm.mjs
node scripts/fetch-print-calculator-profiles.mjs .local-firmware/orca-profiles --candidates
node scripts/audit-print-calculator-profiles.mjs --smoke
```

`--candidates` temporarily writes unverified candidate data: do not ship it. Smoke runs at most **50 pending profiles per invocation**, with at most **two concurrent child processes**, a **30-second child timeout per profile** and a fresh native process each time to avoid accumulated WASM memory exhaustion. Repeat the smoke command until every candidate hash has a result, or use `--smoke --all` for the entire pending set. `--smoke --retry=PROFILE_ID` retries one profile in isolation; useful when a parallel native child fails from resource pressure (K2 Plus passed the isolated retry). Results persist incrementally in `.local-firmware/print-profile-audit.json`; matching hashes resume without rerunning only if revision, worker, test harness, engine binaries and audit schema also match. Results are persisted via atomic rename, so an interrupted write cannot truncate the resumable report. Failures/incomplete coverage return exit code 1. The most recent batch log is `.local-firmware/print-profile-smoke.log`; persisted results retain failures across batches.

```sh
node scripts/audit-print-calculator-profiles.mjs --record
node scripts/fetch-print-calculator-profiles.mjs
node --test tests/print-calculator-profiles.test.mjs
```

Recording requires coverage of every exact candidate hash, including failures. The final generation excludes all failed/untested hashes. Changing the worker, test harness or engine binaries automatically invalidates cached evidence and requires a native re-audit even when profile data is unchanged. Generation also rejects a worker hash mismatch against the committed audit. All exposed profiles were re-audited after this worker change. No production-browser test was run.
