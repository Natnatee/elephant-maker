# Firmware backend / UI integration contract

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
