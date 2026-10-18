# Supabase: schema, submissions และ security

แอปใช้ Supabase จริงสำหรับ Auth, gallery/public details, private drafts และ Storage ไม่ใช้ mock JSON หรือ localStorage form ดูขั้นตอน Dashboard ใน [SETUP.md](SETUP.md) และการรันแอปใน [README หลัก](../README.md)

## Remote deployment

Migrations `20261017133142_project_submissions.sql`, `20261017140338_project_asset_hardening.sql` และล่าสุด `20261017233536_project_asset_cleanup_queue.sql` **APPLIED REMOTE** บนโปรเจกต์ `cjrzxvpdayjxopwjbjer` ตรงกับแอปปัจจุบัน รวมประวัติ migration ลบ username `20261017090152_remove_member_usernames.sql` แล้ว ไม่มี fake posts/users ถูก insert บน cloud อย่ารัน migration ซ้ำหรือแก้ migration เก่าเพื่อเปลี่ยน schema

โปรเจกต์ใหม่ต้อง apply ทุกไฟล์ใน `supabase/migrations/` ตามลำดับชื่อ แต่ละ migration ใช้ transaction ห้ามลบตารางเดิมเพื่อหลบ error และ **ห้ามรัน fixtures ใน `supabase/tests/rls.sql` หรือ `supabase/tests/submissions.sql` บน production**

## Multi-tags compatibility

- Migration `20261018100000_submission_multi_tags.sql` **APPLIED REMOTE** (remote version `20261018023127`) เพิ่ม `smart-gauge` และ backfill หมวดเดิมเป็น `project_tags` แบบเพิ่มอย่างเดียว ไม่ลบแท็กเก่า ไม่แก้ `projects`/draft/published snapshots ตรวจ hash ก่อน–หลังตรงกัน (3 projects, 1 draft) ไม่มี test data บน remote
- `SubmissionDocument.tags` เป็นรายการไม่ซ้ำ สูงสุด 100 แท็ก แท็กละ 1–100 ตัวอักษร ไม่มีช่องว่างหัวท้าย/control characters ฟอร์มเสนอ 5 แท็กหลักและคงแท็กเก่าที่เคยมีไว้ให้เลือก/เอาออกได้ ไม่จำกัด validation ไว้แค่ 5 ชื่อเพื่อไม่ทิ้ง taxonomy เก่า
- เอกสาร version 1 ที่ **ไม่มี** `tags` อ่าน category เป็นแท็ก ส่วน `tags: []` เป็นการล้างจริง (Save ได้ แต่ Deploy ต้องมีอย่างน้อยหนึ่งแท็ก) ไม่มีการเดาแท็กจากชื่อโปรเจกต์
- คอลัมน์/ฟิลด์ `category` คงอยู่เพื่อ compatibility ภายใน ไม่แสดงเป็นตัวเลือก UI กรณีมีแค่ `smart-gauge` ใช้ category เดิมหรือ fallback `อิเล็กทรอนิกส์` โดยไม่เพิ่ม fallback นั้นเข้าแท็ก
- RPC `save_project_submission(uuid,jsonb,boolean)` signature เดิม; client เก่าที่ไม่ส่ง tags จะ merge หมวดกับ relational tags เดิมก่อนบันทึก ส่วน client ใหม่ส่ง tags เพื่อแทนชุดเดิมโดยตั้งใจ Save ไม่แก้ public links; Deploy ซิงก์ links ใน transaction เดียวผ่าน trigger-only function ไม่เปิด mutation grant ของ taxonomy ให้ member
- Preview ใช้แท็กของ draft ไม่รวมแท็กจากฉบับเผยแพร่; gallery/related/details ใช้แท็ก ไม่ใช้ category เป็นเงื่อนไขกรองใหม่
- Local schema regression (ไม่มี network/remote fixtures): `pnpm --package=@electric-sql/pglite --shell-mode dlx "node tests/schema-smoke.mjs --tags-only"` ครอบคลุม backfill ไม่เสียข้อมูล, multi-tag Save/Deploy, legacy RPC, invalid tags, isolation และ permissions
- Full schema smoke เดิมยังติด fixture ใน `rls.sql` ที่ไม่มี Highlight ตาม migration ก่อนหน้า (`Deploy requires highlight`); targeted multi-tags suite ผ่าน ไม่ได้ลด validation เพื่อให้ fixture เก่าผ่าน

Security advisor หลัง migration ไม่พบ finding ของ tag functions ใหม่ มีคำเตือนเดิมที่ไม่ได้แก้ในงานนี้: [engagement/feedback SECURITY DEFINER RPC](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable), [anonymous engagement RPC](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable), [view counter tables ไม่มี RLS policy](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy) และ [Leaked Password Protection ปิดอยู่](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection) สิทธิ์ engagement/feedback คงเดิม ไม่เปลี่ยนตามงานแท็ก

## Auth deployment contract

- สมัครด้วย **Name / Email / Password** ชื่อไทยและชื่อซ้ำได้ ไม่มี username Google ใช้ชื่อ provider โดยตรง ไม่ต้อง claim/setup ชื่อ Public profile ใช้ `/u/UUID` (`profiles.id`) ไม่ใช่อีเมล
- Profile trigger อ่าน `name`, `display_name`, `full_name` ตามลำดับ fallback `Maker` ไม่ใช้ Auth email ล้าง control characters จำกัดชื่อ 100 ตัวอักษร avatar เป็น bounded HTTPS ไม่เชื่อ role metadata จากผู้สมัคร อย่า server-fetch avatar URL โดยไม่มี SSRF defenses
- **ต้องคง email confirmation** ใช้ production custom SMTP เพราะ default mailer จำกัดผู้รับ/ปริมาณ เก็บ SMTP credentials เฉพาะ Dashboard/secret manager แนะนำ password minimum 8 ให้ตรง UI ซึ่งจำกัดสูงสุด 128 ตัวอักษร ไม่ใช่การยืนยันค่า Dashboard ปัจจุบัน
- Google OAuth ตั้งค่าโดยผู้ใช้แล้ว แต่เอกสารนี้ไม่ได้ตรวจ live settings ซ้ำ ใช้ Web OAuth client พร้อม consent screen/test users และ origins `http://localhost:3000`, `https://elephant-maker.vercel.app`
- Google authorized redirect URI ต้องเป็น `https://cjrzxvpdayjxopwjbjer.supabase.co/auth/v1/callback` ใส่ Client ID/Secret เฉพาะ Supabase Dashboard ไม่ใช่ browser env/Git ไม่มี Facebook login; Facebook contact ไม่เกี่ยวกับ OAuth
- Production Site URL คือ `https://elephant-maker.vercel.app` allowlist app `/auth/callback**` ของ origin ที่ใช้จริง และ `/auth/confirm**` หากใช้ token-hash templates ไม่ใช้ wildcard production ทั้ง domain โดยไม่จำเป็น
- Default signup template ใช้ `{{ .ConfirmationURL }}` กับ PKCE เปิดเมลใน browser/profile เดียวกับที่สมัครเพื่อให้มี verifier Google callback ของ Supabase ต่างจาก app `/auth/callback`
- ทางเลือก signup template: `href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email"` Recovery ใช้ `type=recovery` แล้ว route ส่งไป `/account/password` โดยไม่ต้องมี `next` Allowlist `verifyOtp` คือ `email`, `signup`, `recovery` ห้าม log tokens `.SiteURL` ตาม Dashboard; ทดสอบ local template ด้วยโปรเจกต์ทดสอบแยก
- Password reset ใช้ app origin + `/auth/callback?next=/account/password` callback ตรวจ `next` เป็น internal path ที่อนุญาต signout รับ POST ตรวจ Origin `/account` ตรวจผู้ใช้จริงและสิทธิ์เจ้าของ

Next.js ใช้ publishable key และ session-bound clients ไม่ใช้ service-role key ส่วน trusted Edge Function ใช้ built-in `SUPABASE_SERVICE_ROLE_KEY` เฉพาะภายใน Edge เท่านั้น Service role bypass RLS ห้ามใส่ใน Next.js env/browser/repository ไม่ต้องเพิ่ม secrets หรือ user config สำหรับ finalizer Proxy refresh session ไม่ใช่ authorization และไม่ใช้ `getSession()` เป็นหลักฐานยืนยันตัวตนฝั่ง server ใช้ Node.js **22+** เพราะ SDK แจ้ง Node.js 20 deprecation

## Submission และ publication

ฟอร์มต้องล็อกอิน มี 5 ส่วน **Hero / Summary / Materials / Content / Contact** ปุ่มท้ายตรงตาม **Save / Preview / Deploy** ไม่มี wizard/local draft flow

- `project_drafts` เก็บ document ส่วนตัว อ่านได้เฉพาะเจ้าของ แยกจาก `projects.content_data` ซึ่งเป็น published snapshot
- Save ยอมให้ร่างยังไม่ครบ การ Save แก้งาน live ไม่ unpublish และไม่เปลี่ยน public snapshot
- Preview บันทึกแล้วเปิด `/projects/{UUID}?preview=1` เฉพาะเจ้าของ ไม่เปิดร่างให้ anon/บัญชีอื่น
- Deploy validate แล้ว snapshot document และ DB materials แบบ atomic ก่อนเปิด public ข้อมูลร่างที่แก้หลังจากนั้นไม่รั่วไปยัง live project
- Gallery และรายละเอียดสาธารณะอ่าน Supabase ไม่มี `src/data/mock-db.json`, `/login/demo` หรือ `src/lib/drafts.ts` ฐานข้อมูลว่างแสดง empty state ได้ ไม่เติม fake projects

Source of truth ของ document คือ `src/lib/submission-types.ts`; validation อยู่ `submission-validation.ts`; browser flow อยู่ `submission-client.ts`; auth/ownership/Storage/persistence อยู่ `submission-server.ts`; JSON/Origin checks อยู่ `submission-http.ts`

| API | หน้าที่ |
| --- | --- |
| `POST /api/projects` | Save หรือ Deploy document |
| `POST /api/projects/{id}/assets` | `prepare` signed upload และ `complete` ผ่าน trusted Edge finalizer |
| `GET /api/projects/{id}/assets/{assetId}` | อ่าน asset ที่มีสิทธิ์ ผ่าน signed URL |
| `GET /api/projects/{id}/firmware` | firmware package สำหรับ runtime validation/flash |

## Schema และสิทธิ์

Public tables **13 ตาราง** เปิด RLS: `profiles`, `projects`, `project_drafts`, `retired_project_assets`, `project_asset_cleanup_queue`, `steps`, `step_files`, `materials`, `files`, `firmware_releases`, `firmware_parts`, `tags`, `project_tags` ใช้ UUID เป็น identifiers (schema เริ่มแรกมี 10 ตาราง)

- `projects` เก็บเจ้าของ สถานะและ published `content_data`; `project_drafts` เก็บร่างแยก ความหมายของ publication ต้องอ่าน migration ล่าสุด ไม่ใช้ policy/grant หรือ transition validation จาก migration แรกเพียงอย่างเดียว
- `materials` เป็น relational snapshot เมื่อ Deploy; `files` เก็บ metadata และ `storage_path` ไม่เก็บ signed URL ถาวร
- `steps`/`step_files` และ firmware tables ยังคงอยู่ Composite FKs ป้องกัน attachment/firmware ข้ามโปรเจกต์ ไม่ควรตีความ legacy schema ว่า UI ปัจจุบันรับทุกชนิดไฟล์หรือทุกบอร์ด
- Public อ่านงานเผยแพร่และข้อมูลประกอบที่เปิดให้เผยแพร่ เจ้าของเท่านั้นที่อ่านร่าง/บันทึกการแก้ไขได้ การตรวจ ownership ไม่เชื่อ owner ID จาก browser
- Profiles อ่านสาธารณะได้ แก้ได้เฉพาะเจ้าของในช่องที่อนุญาต ไม่มี Auth email/token/admin role เก็บเฉพาะ contacts ที่ตั้งใจเปิดเผย Profile contacts ใช้ `line`/`facebook`/`github`; submission document รองรับ LINE/อีเมล/Facebook/โทรศัพท์/GitHub อย่าเอาสองรูปแบบนี้มาปนกัน
- Tags อ่านได้ทั่วไป ไม่มี member mutation grants; `featured` ไม่ใช่สิทธิ์ที่ client ใช้ตั้งเอง ห้ามเพิ่ม broad grants ที่ทำให้แก้ published snapshot หรือ moderation fields ข้าม workflow ได้

Typed clients ใช้ `src/lib/supabase/database.types.ts` ตรวจ migrations เป็นหลักและ review type diff หลังเปลี่ยน schema

## Private Storage และ firmware

Bucket `project-assets` ต้องเป็น **private** bucket limit 50 MiB ไม่ได้หมายความว่าแต่ละชนิดใช้ได้ถึง 50 MiB:

| Upload ปัจจุบัน | จำกัดต่อไฟล์ |
| --- | --- |
| JPG/PNG/WebP | 8 MiB |
| MCU merged `.bin` | 4 MiB |
| STL/3MF และ PDF | 50 MiB |

Browser ส่ง bytes ตรง Storage ด้วย signed upload URL (`upsert: false`) ไม่ผ่าน Next.js request body จึงหลีกเลี่ยง Next.js/Vercel 4.5 MB body limit Server API รับ JSON ควบคุม workflow เท่านั้น Server mint path immutable `ownerUUID/projectUUID/fileUUID.ext` เปลี่ยนไฟล์ใช้ UUID ใหม่ ไม่ overwrite

Authenticated มีสิทธิ์ Storage INSERT สำหรับ UUID ใหม่เท่านั้น ไม่มี UPDATE/DELETE จึงเปลี่ยน bytes ระหว่างตรวจและลงทะเบียนไม่ได้ และไม่มีสิทธิ์ INSERT/UPDATE/DELETE `files` metadata โดยตรง

Trusted Edge Function `finalize-project-asset` **ACTIVE deployed version 2** ใช้ `verify_jwt: false` แต่ตรวจ Authorization แบบ strict Bearer ผ่าน `auth.getUser(token)` และตรวจ project owner เองก่อน privileged operation ไม่ใช่ anonymous endpoint ใช้ built-in Supabase `SUPABASE_SERVICE_ROLE_KEY` ภายใน Edge เท่านั้น ไม่ใส่ใน Next.js env/browser และไม่ต้องเพิ่ม secrets/user config

Finalizer ตรวจ actual Storage info (size/MIME), bytes และ image magic; firmware ตรวจ package integrity, SHA-256/chip/size ก่อนเรียก service-only `register_project_asset` RPC ซึ่ง serialize/ลงทะเบียนและบังคับ cap **100 files/project แบบ atomic** Metadata identity/path/size/MIME/hash ที่ลงทะเบียนแล้ว immutable Root `tsconfig.json` exclude `supabase/functions` เพราะใช้ Deno runtime แยกจาก Next.js

รองรับเฉพาะ **ESP32-C3 SuperMini merged .bin** ฝั่ง Next.js server ตรวจ MCU ไม่เกิน 4 MiB และ C3/package/hash ซ้ำก่อนส่งให้ Flash แล้ว runtime ตรวจอีกครั้ง ไม่ compile `.ino` ไม่รองรับบอร์ดอื่น ชื่อไฟล์หรือ chip detection อย่างเดียวไม่พิสูจน์ board compatibility

ลิงก์อ่านไฟล์ signed อายุ **300 วินาที** Public authorization ต้องตรง published snapshot ทั้ง **id/path/size/MIME/hash** ไม่ใช่ทุก object ใต้ path ของงานเผยแพร่ Draft-only assets ยังเป็นส่วนตัว Signed URL เป็น bearer capability อาจใช้ได้จนหมดอายุหลังถอนสิทธิ์ จึงไม่ persist/log URL หรือ token

### Durable cleanup retry

1. ก่อนเรียก Save/Deploy RPC Next.js เก็บ explicit removed/previously saved asset candidates ที่ยังมี `files` row ลง `project_asset_cleanup_queue` แบบ ignore duplicates หากอ่านไฟล์หรือเขียนคิวไม่สำเร็จจะหยุดก่อน Save คิวจึงไม่หายแม้ขั้นตอนหลังบันทึกล้มเหลว
2. หลังบันทึกสำเร็จ อ่านคิวของโปรเจกต์เป็นหน้าละ 100 แล้วเรียก Edge cleanup `cleanup_project_assets` RPC ตรวจ references ใน draft/live ภายใต้ project lock ก่อน retire/delete metadata ไม่ลบไฟล์ที่ยังถูกอ้างอิง คิวมี composite FK ไป `files(id,project_id)` แบบ ON DELETE CASCADE จึงหายเมื่อ metadata ถูกลบ
3. `retired_project_assets` tombstones ป้องกัน re-register race และคงอยู่หลังลบ metadata เพิ่ม `storage_removed_at` ซึ่งเป็น null จน physical Storage removal สำเร็จ Edge v2 อ่าน pending tombstones ทีละ 100 ลบ Storage แล้วจึง mark เวลา หากลบหรือ mark ล้มเหลวจะยัง retry ได้
4. Save/Deploy ครั้งถัดไป retry queued candidates และ pending tombstones ของโปรเจกต์ แม้คิวว่างก็ยังเรียก Edge ด้วยรายการว่างเพื่อลอง physical removals ที่ค้าง ไม่มี background worker/scheduler ใน flow นี้ Cleanup เป็น best-effort หลัง Save แต่มี durable state สำหรับ retry ไม่ใช่การรับประกันว่าลบ bytes ทันที

ตารางคิวเปิด RLS ให้ authenticated เจ้าของอ่าน/INSERT ได้เท่านั้น ไม่มี UPDATE/DELETE; service role จัดการคิวได้ Tombstones ไม่ถูกลบทิ้งเมื่อ Storage removal สำเร็จ เพียง mark `storage_removed_at`

นี่ไม่ใช่ total cleanup: **unregistered/failed/orphan uploads ไม่ถูกกวาดล้างอัตโนมัติ** Cleanup อาจล้มเหลวหลัง Save สำเร็จโดยไม่ย้อน Save แต่เก็บคิว/tombstones ไว้ retry และ relational cascade ไม่ได้ลบ Storage objects ทั้งหมด การตรวจ metadata/firmware ไม่ใช่ antivirus หรือการรับรองวงจร ไม่ใส่ Wi-Fi credentials ใน firmware ที่เผยแพร่ Audit policies อื่นด้วยเพราะ permissive policies รวมกันแบบ OR

`/test-flash` ยังคงเป็น real local/private firmware debug utility ไม่ใช่ gallery test project ชุด `.local-firmware` ไม่ขึ้น Git/Vercel; API local เปิดเฉพาะ development loopback/same-origin และ production ปฏิเสธเสมอ ดูการเตรียมชุดใน README หลัก

## Advisor ปัจจุบัน

- Security: **Auth leaked password protection disabled** ต้องตรวจ/เปิดใน Dashboard ตาม [แนวทาง password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection) ไม่แก้ด้วยการปิด email confirmation
- Performance: **unused indexes (info)** เนื่องจาก DB ว่าง ให้คง indexes ไม่ลบเพียงเพราะยังไม่มี workload ดู [database linter](https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index)

## Validation

```bash
pnpm test
pnpm typecheck
pnpm lint
pnpm build
pnpm --package=@electric-sql/pglite --shell-mode dlx "node tests/schema-smoke.mjs"
pnpm --package=esbuild --package=playwright --shell-mode dlx "node tests/browser-submission.mjs"
pnpm --package=esbuild --package=playwright --shell-mode dlx "node tests/browser-project-flash.mjs"
```

`pnpm test` รวม submission validation/routes, `tests/asset-finalizer.test.mjs` และ Auth/Supabase/flash tests ไม่ระบุจำนวน tests ตายตัว PGlite รัน **ทุก migration** แล้วตรวจ final RLS (`supabase/tests/rls.sql`) และ submission SQL (`supabase/tests/submissions.sql`) รวม deployment/draft isolation/assets และอ่านยืนยัน rollback fixtures รวมการรักษา legacy profile ผ่าน username addition/removal

PGlite ใช้ Auth/Storage schema จำลอง ไม่ทดสอบ Supabase Auth/Storage HTTP จริง `browser-submission.mjs` ใช้ **esbuild + Playwright mock harness** ไม่ใช่ real cloud E2E Public browser smoke อาจผ่านด้วย gallery ว่าง ไม่ยึด fixture card count/sample pages การทดสอบจำลองไม่ยืนยัน OAuth/SMTP จริงหรือการแฟลช hardware

`browser-project-flash.mjs` เป็น isolated real-wrapper harness ใช้ esbuild + Playwright ไม่ seed test project ใน gallery ส่วน standalone `/test-flash` เป็น local/private debug utility จริง

ขอบเขตที่ตรวจแล้วตามสถานะงานคือ API tests/fake backend/PGlite และ remote unauthenticated Edge ตอบ **401** พร้อม live gallery empty state **ยังไม่ใช่ actual cloud authenticated end-to-end upload/Save/Deploy test**

### Disposable local Supabase

หากต้องการตรวจด้วย Docker/CLI ใช้ scratch directory แยก เพราะ repo ไม่มี `supabase/config.toml`:

```bash
supabase init
# Copy ทุก migration และ SQL tests ไป scratch supabase/ ก่อนรัน
supabase start
supabase db reset --local
psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -v ON_ERROR_STOP=1 -f supabase/tests/rls.sql
psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -v ON_ERROR_STOP=1 -f supabase/tests/submissions.sql
supabase gen types typescript --local --schema public
```

ใช้ connection/port ของ local instance จริงจาก `supabase status` เท่านั้น ไม่ใช้ remote URL SQL tests ต้องใช้ local admin เพื่อสร้าง fixtures/switch roles แล้ว rollback หากล้มเหลวต้องจบ nonzero และ rollback transaction อย่า commit scratch config หรือแทนที่ type file โดยไม่ review
