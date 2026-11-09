# Firmware backend / UI integration contract

## Current contract — DevKit / S3  update (2026-11-04)

This section supersedes the older 4MB-only descriptions below. Historical rollout notes are not evidence of deployment of this update.

| boardId | chip | image chip ID | flashBytes | bootloader offset | partition table |
| --- | --- | --- | --- | --- | --- |
| `esp32-c3-supermini` | ESP32-C3 | 5 | 4194304 | 0 | 0x8000 |
| `esp32-cyd` | ESP32 | 0 | 4194304 | 0x1000 | 0x8000 |
| `esp32-devkit` | ESP32 | 0 | 4194304 | 0x1000 | 0x8000 |
| `esp32-s3-n16r8` | ESP32-S3 | 9 | 16777216 | 0 | 0x8000 |

- Arduino UNO is intentionally excluded (not the agreed plug-and-play ESP workflow). No AVR flashing support was added.
- A chip/header/USB identity cannot distinguish CYD from DevKit or confirm an S3 PCB, PSRAM size, PSRAM mode, pinout, display or peripherals. `getFlashBoardForChip("ESP32")` retains the legacy CYD suggestion for compatibility; it is **not** board detection. Explicit `boardId` overrides win and are checked against chip **and** capacity. Existing IDs/documents remain unchanged. S3 N16R8 means the user confirms the physical 16MB-flash/8MB-PSRAM board; the browser detects 16MB flash, not PSRAM. Builds must already have the correct PSRAM configuration.
- Submit UI requires a board selection. Flash UI uses the project's manifest board ID, never re-guesses CYD from ESP32, and requires physical-board confirmation before connection/write. DevKit has a generic icon (no fabricated image); S3 uses the supplied `public/board/esp32s3.jpg` (ensure this currently untracked asset is included in the eventual release).
- USB readback connects to ROM, checks security before starting the RAM stub, runs only chip-appropriate SDK `postConnect`, and runs C3 watchdog preparation **only on C3**. It reads the detected entire 4MB or 16MB flash in bounded 64KiB chunks with per-transfer and full-range MD5. Retry starts at zero; failed attempts are never spliced. Raw bytes stay in browser memory; diagnostics never contain firmware bytes, packet hex, credentials or arbitrary SDK messages.
- BIN input accepts at most **16 MiB = 16777216 bytes**, inclusive. Structural validation runs on the **original** bytes before classifying a full dump by its validated header capacity. A full 4MB/16MB input is integrity-checked and exported locally before attachment/upload. Sparse export preserves boot/table/app offsets and deterministic OTA selection, FF-fills omitted private partitions, trims the tail, and validates the resulting package. Unknown/mismatched chips, capacities, app headers, checksums/hashes, encryption or ambiguous OTA selection fail closed. A sparse merged build still passes normal validation; arbitrary short/multi-app packages are not exempted.
- Export is not guaranteed sanitization. Bootloader/app may embed credentials. Omitted NVS/filesystem/assets may be required to boot or operate. No full raw dump is uploaded automatically by the UI, no cloud firmware fixtures are used, and originals are never modified. The low-level API still permits a structurally valid full-capacity package with explicit client privacy consent, as before; backend validation is not a secret scanner or proof of consent.
- Attachment/Preview is local; only Deploy uploads/finalizes/saves/publishes. Request validation, document asset validation, Storage info/download checks, Edge finalizer and manifest download bounds accept 16MiB firmware. Finalizer permits only ESP32/C3 4MB or S3 16MB profiles; Save/Deploy/API bind stored bytes and trusted SHA256 to the explicitly selected board. Finalizer's structural parser is byte-identical to the Next copy. Images/models/documents retain their existing limits.
- Installation is sparse provisioning, **not full-backup restoration**: bootloader, table, selected app and validated/reset OTA metadata only, `eraseAll: false`, per-range device MD5 before reset. Existing NVS/filesystem sectors are not copied or globally erased. Chip, exact capacity and boot/app revision compatibility are checked before the first write.
- Classic ESP32 uses read-only BLOCK0 eFuse inspection (no unsupported ROM security fallback). C3/S3 use installed esptool-js **0.7.0** `getSecurityInfo()` / `parsedFlags`: `SECURE_BOOT_EN` bit 0, `SECURE_DOWNLOAD_ENABLE` bit 2, `DIS_DOWNLOAD_DCACHE` bit 9, `DIS_DOWNLOAD_ICACHE` bit 10 must explicitly be false; `flashCryptCnt` must be zero; `chipId` must be 5/9 respectively. SDK bit 8 is `DIS_USB`, not secure download. JTAG disable flags do not mean flash encryption. Missing flags/security command errors fail closed. Security is checked in ROM before the stub and the SDK's cached ROM result is checked again before writing. No eFuse programming, protection bypass, C3 addresses on S3, or security-mode downgrade is performed.

### Backend rollout completed — 2026-11-04

- Verified connected project URL: `https://cjrzxvpdayjxopwjbjer.supabase.co`.
- Applied `devkit_s3_firmware_profiles` through the Supabase migration API, omitting only the local outer `begin;` / `commit;` wrapper. Remote-generated version: **20261104002843**. Renamed the local file to `supabase/migrations/20261104002843_devkit_s3_firmware_profiles.sql` and updated its test reference. Do not reapply this already-recorded migration.
- Inspected the live `validate_submission` and `register_project_asset` definitions and `files` constraints before applying. Both guarded old allowlist clauses matched; the migration changed only these clauses and asserted bucket capacity. No project/content/firmware data was changed.
- Read-only post-apply inspection confirms both board allowlists contain `esp32-c3-supermini`, `esp32-cyd`, `esp32-devkit`, `esp32-s3-n16r8` (the general board field also permits empty string). Tags normalization, highlight validation, asset metadata/object checks and video validation remain present. Function `search_path` is empty; EXECUTE ACL remains `postgres`, `authenticated`, `service_role` (no anon/PUBLIC grant).
- Existing `files.size_bytes` CHECK and `register_project_asset` allow **16777216-byte** firmware; `project-assets` remains **private**, with **52428800-byte** limit. No widening of these existing limits was needed. Binary upload is direct signed Storage upload; metadata JSON body bounds remain unchanged.
- Deployed `supabase/functions/finalize-project-asset` with `index.ts`, the S3-aware `test-flash-package.ts` and explicit `import_map_path: deno.json`. Live status **ACTIVE**, version **5** (previously 4), `verify_jwt: false`, import map enabled. Internal Bearer parsing, `auth.getUser`, owner check, cleanup and idempotency behavior are retained. Bundle SHA256 reported by Supabase: `2098b74cd47a32bc2e4cb682fd74edb63b4425ede043c6bebeb0fa2efce633be`.
- Credential-free `POST {}` to `https://cjrzxvpdayjxopwjbjer.supabase.co/functions/v1/finalize-project-asset` returned **HTTP 401 Unauthorized**, body `{"error":"กรุณาเข้าสู่ระบบก่อน"}`, `Cache-Control: no-store`, `x-served-by: supabase-edge-runtime`. Response Date: **Wed, 04 Nov 2026 00:31:14 GMT**; `sb-request-id: 01a1a3f7-89a0-77cb-a6e2-52948118cd03`; `x-deno-execution-id: 93e184da-8dcf-4829-bc62-95dcd8ff309b`. No Authorization/apikey headers, authenticated requests, fixture uploads or readback uploads were used.
- Next application/UI release and supplied S3 board image remain a separate parent-owned rollout; backend deployment alone does not establish frontend production release or real-hardware compatibility.

### Security advisors after rollout

Observed at `2026-11-04T00:31:10.861Z` (Auth finding had no observation timestamp). No ERROR-level finding was returned. These findings concern objects outside the firmware allowlist migration; they were reported, not changed:

- INFO, 3 tables with RLS enabled and no policies: `project_comment_likes`, `project_view_totals`, `project_view_visitors`. [Remediation: 0008](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy).
- WARN, 2 anon-executable SECURITY DEFINER RPCs: `project_comments_feed`, `project_engagement`. Review whether public access is intentional. [Remediation: 0028](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable).
- WARN, 6 authenticated-executable SECURITY DEFINER RPCs: `feedback_toggle_like`, `notifications_feed`, `notifications_mark_read`, `project_comments_feed`, `project_comments_write`, `project_engagement`. Review intended exposure and internal authorization. [Remediation: 0029](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable).
- WARN, leaked password protection disabled. [Remediation](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).

### Validation run for this update

- `pnpm test`: 341 tests, 328 pass, 13 skipped, zero failures.
- `pnpm typecheck`, focused ESLint for changed application modules, and `git diff --check`: pass.
- Isolated `tests/browser-firmware-deposit.mjs`: C3 plus S3 16MB USB/BIN -> local export/attachment, no uploads, no C3 register writes on S3: pass. Large synthetic browser inputs use base64 transport to avoid array-serialization timeouts.
- Isolated `tests/browser-project-flash.mjs`: modal lifecycle, explicit board confirmation, DevKit/S3 project manifest -> flash UI with fake hardware: pass.
- The larger combined browser command timed out during `browser-test-flash.mjs --isolated`; that broader suite was not completed. This does not count as a hardware verification.
- New firmware-specific Thai copy is not yet added to `src/lib/i18n/**` (owned separately); parent localization follow-up is needed. Existing dictionary files are untouched by this work.

### Verification limits

Tests use generated in-memory images, synthetic loaders, mocked Storage/RPC and browser harnesses only. No user `.local-firmware` files, cloud fixtures or real hardware are read/uploaded/flashed. The additive SQL migration has now been applied remotely and its resulting definitions inspected read-only as recorded above; no local Postgres execution or authenticated remote end-to-end firmware upload/publish test was performed. Real DevKit/S3 USB-UART/native-USB reset behavior, throughput, boot, PSRAM configuration and peripherals still require hardware testing. Custom bootloader semantics, anti-rollback policy and secret absence cannot be established by this validator.

## Current UI lifecycle (verified from source 2026-10-24)

The current submit UI supersedes the immediate-upload flow described in the historical sections below. USB reads/verifies and prepares the file locally; BIN selection stages a file and the prepare button validates/exports locally. `onAttached(file, boardId, options)` stages a browser `File`, not a returned uploaded `SubmissionAsset`. Only **Deploy** invokes the upload/finalizer/save flow. Preview does not upload or save. There is no Save button, background upload, or raw-backup download action in the current form. Full readback currently requires 4MB, not 1–16MB. Closing/reloading loses un-deployed files. The lower-level upload/consent and validation contracts remain applicable when Deploy uploads.

## Supported board profiles

`src/lib/flash-boards.ts` exports `FLASH_BOARDS`, `SUPERMINI_BOARD`, `CYD_BOARD`,
`getFlashBoard(id)`, `getFlashBoardForChip(chip)`, `firmwareBootloaderOffset(chip)`
and `FlashBoardId` / `FirmwareChip` types.

| boardId | chip | image chip ID | flashBytes | bootloader | partitions |
| --- | --- | --- | --- | --- | --- |
| `esp32-c3-supermini` | `ESP32-C3` | 5 | 4194304 | 0x0 | 0x8000 |
| `esp32-cyd` | `ESP32` | 0 | 4194304 | 0x1000 | 0x8000 |

USB IDs and chip detection do **not** identify an actual SuperMini/CYD PCB,
LCD, pinout or peripherals. Users must select/confirm the physical board.
Application offsets come from the partition table, not a fixed 0x10000 assumption.
Classic ESP32 files are address-zero merged binaries with FF before 0x1000;
bootloader-only, app-only and binaries based at 0x1000 rather than zero are rejected.

## USB read -> deposit -> document (historical immediate-upload integration)

1. `readFirmwareBackup(loader, md5, progress)` reads only supported chips and
   detected 4MB flash in 64KiB chunks, checks each exact read length and full-range device MD5. Browser uses the esptool RAM stub at 921600, then 460800, then 115200 baud; failed attempts reconnect/reset and restart from offset zero, never combine partial attempts. It returns
   `{ bytes, chip, flashBytes, boardId, boardIdentityVerified: false }`.
   `boardId` is a suggested profile based on chip, **not board identification**.
2. UI offers supported board images, USB/BIN selection and one upload button.
   Before that action show “ไฟล์อาจมีรหัสผ่านหรือข้อมูลส่วนตัว ตรวจสอบก่อนเผยแพร่”.
   USB requests a port immediately in the user gesture, reads/verifies, prepares
   and uploads automatically. BIN selection only stages a local file; the upload
   button starts validation/preparation/network access. Full 4MB input uses the
   existing fail-closed OTA export; shorter merged input remains unchanged.
3. Call `uploadSubmissionAsset(projectId, file, "firmware", {
   boardId, sensitiveDataConsent: true
   })`. This validates size, structure, chip/profile and integrity locally
   before requesting an upload URL. A full-capacity file without explicit consent
   fails before network access. Alternatively call `prepareFirmwareDeposit(bytes,
   options)` for a local preflight and `fullFlashBackup` classification.
4. Add the returned `SubmissionAsset` to document assets and set `firmwareId`
   and `boardId`, then use existing Save/Deploy. Save and the firmware API recheck
   the actual stored firmware chip against `boardId` and trusted SHA256.

Existing 3-argument uploads of build binaries remain supported and infer only the
chip/profile; full 4MB files require the fourth consent argument. Consent is a UI
and client safety contract, not a secret scanner or authenticated proof of consent.
The UI passes `sensitiveDataConsent: true` after the explicit upload-button action
with the visible notice; no read/share checkbox is required. This authorizes the
upload, not a claim that the file was sanitized.

## Validation and installation semantics

- Full-capacity raw backups and shorter merged build binaries use the same
  structural validator; 4MB is required by deposit/server/finalizer contracts.
  The legacy low-level test parser still supports its existing capacity codes.
- Validate boot/app image chip IDs, segments, XOR checksums, boundaries, partition
  structure/alignment/overlap, encrypted flags, optional image SHA256 and optional
  partition MD5. Reject malformed/encrypted image headers and declared encrypted
  partitions. This does not prove provenance or verify secure-boot signatures.
- Deposited packages still contain only one populated selected app. Local-only `exportFirmwareForDeposit` can inspect multi-app backups, selecting by Espressif OTA sequence CRC (`esp_rom_crc32_le(UINT32_MAX, seq, 4)`), INVALID/ABORTED exclusion, numeric MAX (first record on ties), and `(seq - 1) % contiguous OTA slot count`. Invalid metadata falls back to declared factory; erased metadata defaults factory/ota_0. Without a deterministic selection, fail closed. NEW/PENDING_VERIFY/unknown valid states are rejected because bootloader rollback configuration cannot be inferred safely. This identifies the standard bootloader candidate, not proof of the currently running app/custom bootloader behavior.
- Export preserves partition layout and app offsets, copies only validated bootloader/table/selected image, fills other bytes with FF and trims the tail. It resets OTA metadata for default factory/ota_0, otherwise generates a minimal CRC-valid VALID record for the selected slot. Installer preserves that metadata for non-default OTA selection; it must not reset it to factory/ota_0. No application relocation or acceptance of arbitrary extra apps.
- Installation is **sparse provisioning, not full-backup restoration**: write only
  bootloader, partition table and selected application; reset/default or validated non-default OTA metadata.
  `eraseAll: false`; NVS, filesystem and other data partitions are not copied from
  the backup. Existing target non-written sectors remain unchanged, but changing
  the partition table can change how they are interpreted. Firmware needing source
  device NVS/filesystem assets may not operate identically on another board.
- The previous minimal UI automatically exported full backups before Storage upload, with
  no separate read/convert/attach/download actions. Existing lower-level upload
  helpers retain the explicit consent parameter and rejection tests. Ambiguous
  OTA selection still fails closed; no guessing or relaxed validation.
  Exported app/bootloader may still embed secrets, and missing filesystem/NVS
  assets may prevent normal operation. Export is **not** guaranteed sanitization.
  Success invokes `onAttached` once, shows the uploaded name and allows continuing
  to 3D. Storage upload is real but does not automatically save/deploy the project;
  existing Save/Deploy persists the document reference.
  Passwords, tokens or encrypted/custom data can remain in arbitrary bytes; neither
  integrity validation nor consent establishes that a backup is safe to publish.
- Before writing, match device chip, capacity and image revision constraints.
  Classic ESP32 ROM does not implement GET_SECURITY_INFO, so use read-only BLOCK0
  eFuse checks for flash encryption, Secure Boot and download restrictions. C3
  retains its ROM security checks and C3-only volatile watchdog preparation.
  Never use C3 register addresses on classic ESP32.

## Readback / OTA export update (2026-10-23)

- Actual local CYD backup: 4,194,304 bytes; CRC-valid OTA sequences 1 and 0 select ota_0 at 0x10000. ota_1 at 0x150000 contains non-FF bytes but does not begin with an ESP image header. The old error meant populated alternate partition, not proof of two valid applications.
- Local-only export `.local-firmware/cyd-publish.bin`: 1,252,528 bytes, selected app 1,186,992 bytes. Existing XOR/image SHA/partition MD5 checks pass. Original backup unchanged; neither file uploaded. `scripts/inspect-local-firmware.mjs INPUT BOARD_ID [NEW_OUTPUT]` reproduces metadata-only inspection and optional exclusive-create export.
- `pnpm test`: 218/218 pass; typecheck and focused ESLint pass. Synthetic browser test passes progress/ETA/MD5/fallback/consent flow. No real hardware throughput measurement: COM4 enumerated, Python esptool unavailable, installation timed out after 60 seconds and was not retried. No hardware flash writes/erase or port forcing.
- `finalize-project-asset` deployed as version 4, validator source only (no firmware/data upload/schema migration). Existing internal Bearer auth and gateway setting retained; unauthenticated POST returns 401. First deploy failed due stale import-map path; retry with explicit `deno.json` succeeded.
- Full-read semantics intentionally retained: a smaller boot/table/OTA/app-only read needs separately validated image-boundary discovery and per-range MD5 and must be labeled publish export, never a full backup. That separate acquisition mode is not implemented here.
- Bootloader custom logic / anti-rollback eFuse policy cannot be established from offline dump metadata; selection reflects standard ESP-IDF rules only. Unsupported ambiguous rollback state is a visible error, not an automatic guess or manual override. Removing filesystem/NVS can remove assets needed by the application. Firmware code may itself embed secrets.

## Previous backend rollout and verification

- Applied `cyd_firmware_profile`: widens only the two board allowlists in the
  existing SQL validator; no stored document/fixture/content changes.
- `finalize-project-asset` deployed as version 3. Gateway `verify_jwt: false` is
  unchanged: the function itself requires Bearer auth, validates via `auth.getUser`
  and checks project ownership before any asset work. Cleanup/idempotency semantics
  remain unchanged. Unauthenticated POST verified to return 401.
- Local Next and Deno structural validator copies are identical and covered by a
  parity test. Edge SHA validation now uses classic boot offset 0x1000.
- `pnpm test`: 209 passed; `pnpm typecheck`: passed; focused ESLint: passed.
  Fixtures are synthetic in-memory binaries and mocked loaders/storage. No flash
  writes/erase to real hardware, no remote firmware fixtures, and no access/upload
  of the user's `.local-firmware/cyd-backup.bin` during this work.
- UI wiring is intentionally owned by the separate UI agent; this change does not
  edit submit-form, firmware-readback component or project-flash component.
