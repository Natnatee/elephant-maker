# Calculator profile catalog

## Snapshot and scope

- Upstream: https://github.com/SoftFever/OrcaSlicer/tree/8cdc68a6a042448622edac88199dece40246c647/resources/profiles
- Revision: `8cdc68a6a042448622edac88199dece40246c647` (replaces `e2acd9ec06f77cf883cf3c51db9ac462a6fb0f2f`).
- **106 exposed combinations / 20 selected model labels**, 3,066,091 bytes compact JSON (below the 3 MiB catalog limit).
- The full supported upstream candidate set of 905 combinations was smoke-tested: 719 passed and 186 failed. The selected 106 combinations all have exact matching positive native 10 mm cube slice evidence, including positive time, grams, and layer count, using the existing worker, tree support and ironing. This is an estimation smoke test, not certification of printer-ready G-code or hardware testing.
- Exact profile SHA-256, worker/test-harness/engine-JS/engine-WASM SHA-256, revision, engine `patch29`, selected bed, pass/failure and native error text are committed in `scripts/print-calculator-profile-audit.json`.
- Selected models: seven audited Bambu Lab models; Elegoo Centauri (CC1) and Centauri Carbon 2 (CC2); Creality K1C, K2 Plus, K2 Pro and SPARKX i7; Anycubic Kobra, Kobra 2, Kobra 3, Kobra 3 Max, Kobra S1 Max and Kobra X; Snapmaker U1.
- `listPrinters()` preserves `{ id, label, choices: [{ nozzle, material, profileId }] }`; getters return detached profiles and reject unsupported combinations. Default remains A1 / 0.4 / PLA. Only 0.2/0.4 mm nozzles and exact PLA/PETG/ABS/TPU/ASA material types are eligible; availability is per printer and only native-audited combinations appear.

## Requested models and exclusions

| Model | Result |
| --- | --- |
| Bambu Lab | Seven selected models exposed; every listed combination passed the exact native audit |
| Elegoo CC1 / CC2 | Exposed as **Elegoo Centauri** / **Elegoo Centauri Carbon 2**; only audited combinations |
| Creality | K1C, K2 Plus, K2 Pro and **SPARKX i7** exposed; no invented Combo alias |
| Anycubic Kobra | Kobra, Kobra 2, Kobra 3, Kobra 3 Max, Kobra S1 Max and Kobra X exposed; S1 Max and X currently have PETG only |
| Snapmaker U1 | Exposed with audited 0.2/0.4 PLA and 0.4 TPU combinations; upstream PETG is typed as PET and is not renamed |
| Bambu P2S | Real profile, excluded: native macro parser lacks `initial_no_support_filament_id` |
| Bambu X2D | Real profile, excluded: current bed-aware run first fails at `initial_no_support_filament_id` in `machine_start_gcode`, line 75. Earlier forced-Textured run reached `nozzle_diameter_at_nozzle_id`; neither variable is synthesized |
| Bambu X2C | No actual machine profile found; not aliased to X1C/X2D |
| Flashforge | Candidate machines found but selected native combinations failed; excluded, not silently replaced |
| Voron | No combination passes the conservative explicit-list policy; no evaluated condition or generic fallback |

Other failures include newer Bambu machines, some Creality/Anycubic/Qidi/Anker/Dremel/Flsun machines and belt/bed placement constraints. See committed audit for all 186 exact failures in the full candidate set. Worker bed selection now prefers the machine's `default_bed_type` only when both filament bed temperatures are enabled (>0), otherwise enabled Textured, then enabled High Temp/Cool/Engineering in deterministic order. It does not modify temperature fields. Unknown/disabled beds fail clearly. A1/CC2 retain Textured. Dremel 3D20 is newly excluded because it has no enabled supported bed temperatures; its former native success did not prove a valid bed choice. Unsupported upstream macro variables still require an engine fix. Do not strip macros, synthesize temperatures or substitute another printer to make smoke tests green.

U1's upstream `Generic PETG @U1` presets inherit `filament_type: ["PET"]` from `Generic PETG @System` at this revision. They therefore fail the exact PETG type contract and are **not** exposed or renamed. Mixed-nozzle presets are excluded. This is a single-material estimate, not multi-tool switching certification.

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
