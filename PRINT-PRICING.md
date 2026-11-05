# Print calculator pricing and shared presets

## Behavior

- `/print-estimate` continues to slice STL/3MF locally; model files and G-code are not included in saved presets or uploaded by this feature.
- Standard price: native estimated seconds / 60 × THB/minute. Default 1.5; a single dropdown offers 0.5–5.0 in steps of 0.1. Legacy/shared saved custom rates still display as an existing selected option; the duplicate numeric input is removed.
- Members can configure prorated first-hour / subsequent-hour rates (THB/hour), with no whole-hour rounding, and optionally add native total filament grams × THB/kg / 1000. Prices display to two decimals. Electricity, tax and guarantees are excluded.
- Print overrides: layer height (nozzle-bounded), infill density/pattern, wall loops, off/normal/tree support, build-plate-only support, brim width and existing ironing. Blank numeric overrides inherit the catalog. At 100% infill, Rectilinear is explicitly selected. The native worker validates every override; arbitrary G-code/native keys are not accepted.
- Print options (including Ironing) and Advanced Pricing start collapsed. Guests may edit Ironing and Support mode; other print overrides and advanced pricing are grey/disabled with hover/focus signup prompts and clickable login overlays. Members can edit them. Guest shared-profile settings still calculate using the saved values.
- A responsive right sidebar displays `/images/download.webp` as an advertising placeholder and the published project `b6d2cf53-f206-4cad-a1d7-12d74d6acbf7`. Its image uses anonymous CORS for the cross-origin-isolated WASM page; no ad tracking or external ad script was added.
- Changing print settings clears stale slice results. Changing pricing recalculates immediately without re-slicing. Switching identity/profile aborts an active estimate.

## Saved presets

- Up to 5 per authenticated, non-anonymous user; one default. First preset becomes default. Promoting another default clears the previous flag; deleting a default promotes the oldest remaining preset.
- Guests opening the normal URL always use system defaults; no anonymous preset persistence/localStorage was added.
- Members opening the normal URL load their own default. `/print-estimate?profile=<uuid>` explicitly overrides it with a shared preset.
- Shared links read the latest **saved** settings, not unsaved changes. Anyone with the UUID can read its name/settings. Neither the owner's ID nor their default preference is returned by public reads. There is no public preset listing API.
- Guests cannot save. Members can copy another user's shared settings to a new owned preset; they cannot update/delete its source. All shared presets are accessible by their UUID, so do not put private information in preset names.
- Presets include version, exact catalog profile ID, ironing/support, bounded print options and pricing. No file/mesh/credentials.

## Project sale prices

- The submission form has an optional THB sale price directly after Highlight. Blank/null/missing means not for sale; 0 means free. Values must be finite, 0–1,000,000,000, at most two decimal places.
- This is `SubmissionDocument.salePrice`, persisted in draft JSON and published `content_data` by the existing RPC. It is separate from materials/budget and does not change older snapshots.
- Explorer, related and promoted cards retain the existing design and add a white/gold `$` capability badge for valid prices (including 0). The project Hero shows a gold-bordered price link to `#project-contacts`; the anchor exists even when the owner has not provided contacts, with an explicit fallback message. Local Preview also includes price/contact navigation without uploads.
- `supabase/migrations/20261105100000_submission_sale_price.sql` applied remotely as `submission_sale_price`. It extends the existing DB validator whitelist and validates numeric type/range/precision. Remote synthetic calls to the validation function passed valid/missing/null/zero cases and rejected invalid cases; no project rows were created or changed by these checks. Full Save/Deploy integration was tested with the isolated browser/mock backend, not against real user records.

## API and database

- `GET/POST /api/print-profiles`: authenticated owner list/create.
- `GET /api/print-profiles/:id`: public UUID lookup.
- `PUT/DELETE /api/print-profiles/:id`: authenticated owner update/delete.
- Writes enforce same-origin JSON, bounded request bodies and schema validation. Responses are `private, no-store`.
- Migration: `supabase/migrations/20261105090000_saved_print_profiles.sql`, applied remotely as `saved_print_profiles` to Elephant Maker (`cjrzxvpdayjxopwjbjer`). Initial syntax-error attempt rolled back; corrected migration applied successfully.
- `print_profiles_api` uses verified `auth.uid()`, rejects anonymous users for mutations/listing, and locks the owner's `profiles` row before counting/mutating. The five-preset limit/default transition therefore applies to direct RPC calls and serializes concurrent owner writes.
- RLS is enabled, direct anon/authenticated table privileges revoked, and defaults have a per-owner unique index. Public reads go only through the narrow RPC UUID branch.
- Advisor notices for RLS without policies and callable SECURITY DEFINER RPC are intentional for this closed-table/RPC design, not a clean-advisor claim. Review/remediation references: https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy and https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable and https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable . Existing unrelated advisories were not changed.

## Validation (2026-11-05)

- `pnpm test`: 349 pass, 165 skip, zero failures (514 tests).
- Focused ESLint and TypeScript checks passed.
- `NEXT_PUBLIC_SITE_URL=https://elephant-maker.vercel.app pnpm build` passed. Plain `pnpm build` initially failed because the local site URL was absent/loopback; no environment file was changed.
- Native audit rerun for the modified worker/harness: all 163 catalog profiles passed; regenerated `scripts/print-calculator-profile-audit.json` from actual native runs, not a manually substituted hash.
- Additional real native A1 0.4 PLA run with 0.12 mm layers, 25% Gyroid, 3 walls, tree/build-plate-only support, 5 mm brim and ironing passed. This is not exhaustive coverage of every possible override combination.
- `tests/browser-print-pricing.mjs`: isolated mocked auth/API/engine verifies collapsed sections, guest Ironing/Support access, disabled advanced inputs, hover signup tooltip/login navigation, a single rate selector, guest resets, live price changes, member hourly tiers/filament, option forwarding, saves/default reload, 5-profile UI cap, guest shared read-only state and mobile layout. No real user records/models were written by this test.
- Existing production `tests/browser-print-calculator.mjs` passed against a bounded test server with real native WASM: nozzle/profile selection, slicing, invalidation, TH/EN, mobile layout, ad background and promoted project image loading under COEP.
- `tests/browser-submission.mjs` passed with synthetic files/mock backend, including non-integer sale price Preview/contact navigation, saved price round-trip and a free-price edit, without real uploads or user-record writes.
- Remote read-only SQL checked valid/invalid settings and grants: anon cannot scan the table, authenticated cannot bypass quota with direct INSERT, public shared RPC is executable. No real-user authenticated CRUD/concurrency load test was performed.
