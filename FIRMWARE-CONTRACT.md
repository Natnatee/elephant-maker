# Firmware backend / UI integration contract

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

## USB read -> deposit -> document

1. `readFirmwareBackup(loader, md5, progress)` reads only supported chips and
   detected 4MB flash, checks exact read length and device MD5. It returns
   `{ bytes, chip, flashBytes, boardId, boardIdentityVerified: false }`.
   `boardId` is a suggested profile based on chip, **not board identification**.
   Read consent is separate from consent to upload/share sensitive data.
2. UI retains bytes locally, offers download, displays
   `FIRMWARE_BACKUP_PRIVACY_WARNING` from `src/lib/firmware-deposit.ts`, and obtains
   explicit upload consent. Do not automatically upload after read.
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
and client safety gate, not a secret scanner or an authenticated proof of consent.

## Validation and installation semantics

- Full-capacity raw backups and shorter merged build binaries use the same
  structural validator; 4MB is required by deposit/server/finalizer contracts.
  The legacy low-level test parser still supports its existing capacity codes.
- Validate boot/app image chip IDs, segments, XOR checksums, boundaries, partition
  structure/alignment/overlap, encrypted flags, optional image SHA256 and optional
  partition MD5. Reject malformed/encrypted image headers and declared encrypted
  partitions. This does not prove provenance or verify secure-boot signatures.
- Accept one populated factory or ota_0 application only. Other app partitions
  must be erased; populated ota_1/multiple apps are rejected rather than guessing
  the running image. A full backup may contain populated OTA metadata because the
  installer explicitly resets it. Short merged packages still require erased OTA
  metadata (legacy C3 behavior).
- Installation is **sparse provisioning, not full-backup restoration**: write only
  bootloader, partition table and selected application; reset declared OTA metadata.
  `eraseAll: false`; NVS, filesystem and other data partitions are not copied from
  the backup. Existing target non-written sectors remain unchanged, but changing
  the partition table can change how they are interpreted. Firmware needing source
  device NVS/filesystem assets may not operate identically on another board.
- The stored/downloadable upload remains the original file, including all data in
  a full backup. Sparse installation does **not** sanitize the deposited file.
  Passwords, tokens or encrypted/custom data can remain in arbitrary bytes; neither
  integrity validation nor consent establishes that a backup is safe to publish.
- Before writing, match device chip, capacity and image revision constraints.
  Classic ESP32 ROM does not implement GET_SECURITY_INFO, so use read-only BLOCK0
  eFuse checks for flash encryption, Secure Boot and download restrictions. C3
  retains its ROM security checks and C3-only volatile watchdog preparation.
  Never use C3 register addresses on classic ESP32.

## Backend rollout and verification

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
