# Elephant Maker

เว็บแบ่งปันโปรเจกต์ DIY ของคนไทย: **ฝากง่าย แชร์สะดวก เปิดแล้วทำตามได้**

เว็บจริง: https://elephant-maker.vercel.app/

## เริ่มใช้งาน

ใช้ **Node.js 22+** และ pnpm; Supabase SDK แจ้ง deprecation สำหรับ Node.js 20

```bash
pnpm install
pnpm dev
```

เปิด http://localhost:3000 ตั้ง `.env.local` (ไม่ commit):

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://cjrzxvpdayjxopwjbjer.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable key>
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

บน Vercel ใช้ `NEXT_PUBLIC_SITE_URL=https://elephant-maker.vercel.app` แล้ว redeploy Next.js ไม่ต้องใช้ DB password หรือ service-role key ห้ามใส่ `SUPABASE_SERVICE_ROLE_KEY` ใน Next.js env หรือ browser; trusted Edge Function ใช้ built-in key ภายใน Edge เท่านั้น ไม่ต้องเพิ่ม secrets หรือ config จากผู้ใช้

## หน้าเว็บและข้อมูลจริง

- `/` — gallery อ่านงานเผยแพร่จาก Supabase ค้นหาและเลือกหลายแท็กแบบ OR (ตรงอย่างน้อยหนึ่งแท็ก); แถวแท็กเลื่อนแนวนอนได้ กด “ทั้งหมด” เพื่อล้างการเลือกแท็ก ส่วน “ล้างตัวกรองทั้งหมด” ล้างคำค้นด้วย ฐานข้อมูลว่างแสดง empty state ไม่เติมการ์ดตัวอย่าง
- `/projects/{UUID}` — รายละเอียดงานเผยแพร่จาก Supabase
- `/projects/{UUID}?preview=1` — ดูร่างที่บันทึกแล้ว เฉพาะเจ้าของที่ล็อกอิน
- `/submit` — ฟอร์มฝากโปรเจกต์ ต้องล็อกอิน
- `/submit/firmware-guide` — คู่มือเตรียม firmware
- `/login` — Name/Email/Password หรือ Google ผ่าน Supabase Auth
- `/account` — โปรไฟล์และงานของบัญชี
- `/test-flash` — เครื่องมือ debug firmware local/private จริง ไม่ใช่โปรเจกต์ทดสอบใน gallery

ไม่มี `src/data/mock-db.json`, `/login/demo` หรือ `src/lib/drafts.ts` และไม่เก็บฟอร์มเป็น localStorage draft

## อ่าน firmware จากบอร์ด USB

ใน `/submit` มีปุ่ม **อ่านเฟิร์มแวร์** / **เตรียมเฟิร์มแวร์** ใช้ Chrome/Edge บนคอมผ่าน HTTPS หรือ localhost ปิด Serial Monitor ก่อน และอ่านคำเตือนข้อมูลลับก่อนเลือกพอร์ต ไม่มี checkbox ยินยอมเพิ่ม หากต่อไม่ได้ให้กด BOOT ค้างแล้วกด RESET

- ใช้ `esptool-js` อ่านชนิดชิปและขนาด flash จริง รองรับโปรไฟล์ ESP32-C3 SuperMini / ESP32 CYD ขนาด **4 MB** ไม่เดาขนาดจากชื่อบอร์ดหรือ USB ID
- โหลด stub เข้า RAM แล้วอ่าน flash ทั้งหมดจาก address 0 ตรวจจำนวน bytes และ MD5 กับอุปกรณ์ก่อนเปิดให้ดาวน์โหลด ไม่มีคำสั่งเขียนหรือลบ flash
- อ่านเต็ม Flash แล้วเตรียม publish export ใน browser อัตโนมัติ ไม่ upload จนกด **Deploy** ไม่มีปุ่มดาวน์โหลด raw backup แยกในฟอร์มปัจจุบัน ไฟล์ยังอาจฝัง Wi-Fi password/token และข้อมูลส่วนตัว การอ่านอาจใช้หลายนาที ห้ามถอดสายระหว่างทำงาน อาจต้องกด RESET หลังอ่านเพื่อกลับเข้าโปรแกรมเดิม
- ตรวจได้เฉพาะชิป ไม่ยืนยันรุ่น PCB เช่น CYD และไม่ยืนยันว่า backup เหมาะแก่การเผยแพร่หรือ clone ไปอีกเครื่อง
- อัปโหลด/ติดตั้งรองรับ merged binary ของ C3 SuperMini และ CYD 4MB ตามโปรไฟล์ที่เลือก; full backup ผ่าน OTA export แบบ fail-closed คง layout/offsets และไม่คัดลอก NVS/filesystem การ export ไม่รับรองว่าปลอด secrets หรือทำงานเหมือนต้นฉบับ ดู `FIRMWARE-CONTRACT.md`
- ไฟล์ทดสอบอุปกรณ์จริงเก็บเฉพาะ `.local-firmware/` ซึ่งถูก gitignore และห้าม deploy

### หลังติดตั้งผ่าน Web Serial

- หลังเขียนและตรวจ MD5 ครบทุกช่วงแล้ว จะปล่อย DTR (GPIO0) → assert RTS (EN) → `loader.after("hard_reset")` ซึ่งใน esptool-js 0.7.0 รออย่างน้อย 100 ms แล้วปล่อย RTS จากนั้นจึง disconnect ไม่ใช้ soft reset ขณะอยู่ใน stub
- CYD: เสียบ USB ตามปกติ ปิด Serial Monitor แล้วกด Flash ระบบเข้า download mode อัตโนมัติ ใช้ปุ่มเข้าโหมดดาวน์โหลดเฉพาะเมื่อเชื่อมต่อไม่ได้และตรวจชื่อปุ่มกับคู่มือบอร์ดจริงแล้ว ขั้นตอน BOOT/RESET ใช้ได้กับหลายบอร์ด ไม่ได้จำกัดเฉพาะ C3
- C3 native USB อาจส่ง reset ไม่สำเร็จ หากเป็นเช่นนั้นจะแจ้งว่า firmware ผ่าน MD5 แล้ว แต่ต้องรีเซ็ตเอง ไม่ต้องแฟลชซ้ำ หากส่ง reset สำเร็จจะไม่บังคับรีเซ็ตเอง
- “ส่งสัญญาณรีเซ็ตแล้ว” ไม่ใช่การยืนยันว่าแอปบูตหรือจอแสดงภาพแล้ว ไม่มีการอ่าน boot log/ตรวจหน้าจอ
- สำเร็จเท่านั้นจะแสดง **Finish**: ปิด modal และคืน focus; หน้า `/test-flash` กลับสู่สถานะพร้อมโดยไม่แฟลชเอง หากเขียนล้มเหลวยังมี Flash ให้ลองใหม่และไม่ปิดอัตโนมัติ

## ฟอร์ม 5 ส่วน

1. **Hero** — ชื่อ Highlight แท็กหลายตัว ภาพปก/ภาพประกอบ MCU firmware และไฟล์โมเดล
2. **Summary** — สรุปแบบ plain text
3. **Materials** — ชื่อวัสดุ จำนวน ราคา และลิงก์
4. **Content** — บล็อกข้อความ Markdown ภาพ และ PDF จัดลำดับได้
5. **Contact** — LINE, อีเมล, Facebook, โทรศัพท์, GitHub

ปุ่มท้ายฟอร์มมีเพียง **Preview / Deploy** ไม่มีปุ่มบันทึกหรือ auto-save:

- การเลือกภาพ/3D/PDF และการอ่านหรือเตรียม firmware เก็บ `File` และ object URL ในหน่วยความจำเครื่อง ไม่มี upload หรือสร้าง draft จนกด Deploy ไม่เก็บ binary หรือ secrets ใน localStorage
- **Preview** เปิด dialog ในหน้าเดิม ใช้ renderer บล็อกเดียวกับหน้ารายละเอียด รองรับข้อมูลที่ยังไม่ครบ ไม่ upload/create/save และไม่เปลี่ยนงาน live (ไฟล์เดิมอาจอ่านผ่าน authorized asset URL และวิดีโออาจโหลดจากผู้ให้บริการ)
- **Deploy** ตรวจข้อมูลก่อนเริ่ม upload ผ่าน signed URL และ trusted Edge finalizer ทุกไฟล์ แล้วเรียก save RPC เพื่อ snapshot `projects.content_data` พร้อมวัสดุและ `project_tags` แบบ atomic เพียงครั้งเดียว สร้าง skeleton draft ตอนเริ่ม upload เท่านั้น
- ระหว่าง Deploy ล็อกฟอร์มเพื่อป้องกัน snapshot เปลี่ยนกลางทาง แจ้งความคืบหน้าเป็นจำนวนไฟล์ หากล้มเหลวยังคงข้อมูลในหน้าและ retry ใช้ไฟล์ที่ finalize แล้วซ้ำ ไม่เผยแพร่บางส่วน ไฟล์เดิมไม่ reupload และไฟล์ที่ลบส่งเข้าคิว cleanup ตอน final save
- รีโหลด/ปิดหน้าจะสูญเสียไฟล์และการแก้ไขที่ยังไม่ Deploy มี beforeunload warning แต่ไม่ใช่การสำรองข้อมูล Background upload ไม่มี; API draft เดิมคงไว้เพื่อ compatibility

แท็กหลัก: `ยานยนต์`, `บ้านและสวน`, `งานพิมพ์ 3D`, `อิเล็กทรอนิกส์`, `smart-gauge` ไม่มีตัวเลือกหมวดหมู่/โหมดหรือ tag preview แล้ว เอกสารเก่าที่ไม่มี `tags` ยังอ่านหมวดเดิมเป็นแท็กได้ รายละเอียด compatibility และ migration อยู่ใน [Supabase README](supabase/README.md#multi-tags-compatibility)

### Upload และ firmware

เมื่อกด Deploy เท่านั้น Browser อัปโหลด bytes ตรงไป private bucket `project-assets` ผ่าน signed upload URL ไม่ส่งไฟล์ผ่าน Next.js API จึงหลีกเลี่ยงเพดาน request body 4.5 MB ของ Next.js/Vercel API เส้นทาง API รับเฉพาะ JSON สำหรับเตรียม/ลงทะเบียนไฟล์และบันทึกงาน

| ไฟล์ | ขนาดสูงสุดต่อไฟล์ |
| --- | --- |
| ภาพ JPG/PNG/WebP | 8 MiB (8,388,608 bytes) |
| MCU `.bin` | 4 MiB (4,194,304 bytes) |
| โมเดล STL/3MF หรือ PDF | 50 MiB (52,428,800 bytes) |

MCU รองรับ **ESP32-C3 SuperMini / ESP32 CYD ขนาด 4MB** และ merged `.bin` ที่ผ่าน validation ฝั่ง backend และ runtime ก่อนแฟลช ไม่ compile `.ino` การมีนามสกุล `.bin` หรือ chip ตรงไม่ได้ยืนยันรุ่น PCB หรือความเข้ากันได้ของอุปกรณ์ต่อพ่วง

Server mint path แบบ immutable `ownerUUID/projectUUID/fileUUID.ext` ไม่ upsert ทับไฟล์เดิม Authenticated อัปโหลด Storage แบบ INSERT สำหรับ UUID ใหม่เท่านั้น ไม่มี UPDATE/DELETE และไม่มีสิทธิ์ INSERT/UPDATE/DELETE metadata ใน `files`

Trusted Edge Function `finalize-project-asset` **ตามบันทึก rollout 2026-10-23 deployed version 4 (ไม่ได้ตรวจ remote ซ้ำในรอบสำรวจ 2026-10-24)** ตรวจ actual Storage info (size/MIME), bytes, image magic และ firmware SHA-256/chip/size ก่อนเรียก service-only `register_project_asset` RPC ลงทะเบียนแบบ atomic จำกัด 100 ไฟล์ต่อโปรเจกต์ Metadata ที่ลงทะเบียนแล้ว immutable ก่อนส่ง firmware ไป Flash ฝั่ง server ตรวจ MCU ขนาดไม่เกิน 4 MiB และ chip/profile C3 หรือ ESP32 ซ้ำ แล้ว runtime ตรวจอีกครั้ง

Function ใช้ `verify_jwt: false` แต่ไม่ได้เปิด anonymous: ตรวจ strict Bearer token ด้วย `auth.getUser()` และตรวจเจ้าของเอง ใช้ built-in `SUPABASE_SERVICE_ROLE_KEY` เฉพาะใน Edge ไม่ต้องตั้ง secret เพิ่ม ลิงก์อ่านไฟล์ signed อายุ **300 วินาที**; public authorization ต้องตรง published snapshot ทั้ง id/path/size/MIME/hash ไม่ใช่ทุกไฟล์ใต้ project path

Cleanup มี **durable retry**: ก่อน Save/Deploy เก็บรายการไฟล์ที่ระบุว่าลบหรือเคยบันทึกไว้ก่อนหน้าลง `project_asset_cleanup_queue` หากเตรียมคิวไม่สำเร็จจะไม่บันทึก จากนั้นหลังบันทึกสำเร็จจึงขอ Edge ล้าง โดย RPC ตรวจว่าไม่มี draft/live อ้างอิงก่อน retire metadata

`retired_project_assets` tombstones กัน re-register race และเก็บ `storage_removed_at` ไว้เป็น null จนลบ Storage สำเร็จ Edge v2 ลองลบรายการค้างเป็น batch ละ 100 แล้วจึง mark สำเร็จ Save/Deploy ครั้งถัดไป retry ทั้งคิวและ tombstones แม้ไม่มีไฟล์ใหม่ให้ลบ Cleanup หลังบันทึกยังอาจล้มเหลวได้โดยไม่ทำให้ Save ที่สำเร็จย้อนกลับ ไม่มี background worker/scheduler ใน flow นี้ และไม่ใช่ total cleanup: unregistered/failed/orphan uploads ไม่ถูกกวาดล้างอัตโนมัติ

Signed URL เป็น bearer capability และอาจยังใช้ได้จนหมดอายุหลังเปลี่ยนสิทธิ์ ห้ามอัปโหลด credentials; การตรวจไฟล์ไม่ใช่ antivirus หรือการรับรองความปลอดภัยของฮาร์ดแวร์

## โครงสร้างที่เกี่ยวข้อง

```text
src/components/submit-form.tsx       ฟอร์ม 5 ส่วน
src/lib/submission-types.ts          document/asset/material/contact types
src/lib/submission-validation.ts     validation และ upload limits
src/lib/submission-staging.ts        local File queue, validation, Deploy snapshot/remap
src/lib/submission-client.ts         save compatibility และ retryable direct signed upload
src/lib/submission-server.ts         auth/ownership, Storage checks, persistence
src/lib/submission-http.ts           JSON/Origin checks และ private responses
src/lib/data.ts                      Supabase gallery/public detail queries
src/app/api/projects/route.ts        POST Save/Deploy
src/app/api/projects/[id]/assets/route.ts            POST prepare/complete upload
src/app/api/projects/[id]/assets/[assetId]/route.ts  GET authorized asset
src/app/api/projects/[id]/firmware/route.ts          GET firmware package
supabase/functions/finalize-project-asset/  trusted Deno finalizer/cleanup
supabase/migrations/                 schema/RLS/publication workflow
```

## Auth และ Supabase

Migrations `20261017133142_project_submissions.sql`, `20261017140338_project_asset_hardening.sql` และล่าสุด `20261017233536_project_asset_cleanup_queue.sql` **APPLIED REMOTE** ตรงกับโปรเจกต์ `cjrzxvpdayjxopwjbjer` ไม่มีการ insert fake posts/users; อย่ารัน migration ซ้ำหรือรัน SQL fixtures บน production

Public schema ปัจจุบันมี **13 ตาราง** รวม `project_drafts`, `retired_project_assets` และ `project_asset_cleanup_queue` ดูรายการและสิทธิ์ในเอกสาร Supabase

สมัครด้วย **Name + Email + Password** ชื่อไทยและชื่อซ้ำได้ ไม่มี username Google ใช้ชื่อ provider โดยตรง public profile ใช้ `/u/UUID` ไม่เปิดเผย Auth email อัตโนมัติ ต้องคง email confirmation; ตรวจ SMTP, Google OAuth, callback/redirect allowlist และ recovery ตาม [supabase/SETUP.md](supabase/SETUP.md)

Browser/server ใช้ helpers ใน `src/lib/supabase/` และ typed `database.types.ts` ส่วน `src/proxy.ts` refresh session ด้วย `getClaims()` พร้อม cookies/cache headers Proxy ไม่ใช่ authorization: server ตรวจผู้ใช้/เจ้าของและ RLS เสมอ ไม่ใช้ `getSession()` เป็นหลักฐานฝั่ง server เมื่อใช้ server client กับ cache components ให้ทำงานใต้ `<Suspense>` และไม่ cache session ข้ามผู้ใช้

Security advisor ปัจจุบันเตือน **Auth leaked password protection disabled**: [แนวทางเปิด password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection) ส่วน performance advisor แจ้ง unused indexes ระดับ info เนื่องจาก DB ยังว่าง: [รายละเอียด](https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index) ให้คง indexes ไม่ลบทิ้งเพราะยังไม่มี workload

รายละเอียด schema/RLS และข้อจำกัด: [supabase/README.md](supabase/README.md)

## ทดลองแฟลช ESP32-C3 แบบ local/private

`/test-flash` ใช้ Chrome/Edge desktop ผ่าน HTTPS หรือ localhost เป็น debug utility ที่ยังต้องทดสอบฮาร์ดแวร์จริง ไม่ใช่งานเผยแพร่ใน gallery

หลัง build ในโปรเจกต์ `ESP32_C3_CHECK` สร้าง metadata ของ offset จริง:

```bash
pio project metadata --json-output-path .pio/build/esp32c3/project-metadata.json
```

แล้วรันใน `elephant-maker`:

```bash
pnpm prepare:test-flash "C:\MCU\ESP32\ESP32_C3_CHECK\.pio\build\esp32c3"
pnpm dev --hostname 127.0.0.1
```

ชุดเก็บใน `.local-firmware/esp32-c3-check/` กันออกจาก Git/Vercel ไม่ใช่ `public/` API `/api/test-flash/esp32-c3-check` เปิดเฉพาะ development loopback พร้อม same-origin header ตรวจ SHA-256 ทุกครั้ง **production/Vercel ปฏิเสธเสมอ** ไม่อัปโหลดชุด private นี้ ไม่อ่าน `secrets.h` หรือ build firmware อัตโนมัติ Binary อาจฝัง Wi-Fi credentials ต้องเปลี่ยนเป็นข้อมูลทดสอบก่อนแจก

ตัวเตรียมอ่าน offset bootloader/table จาก PlatformIO metadata และ app จาก partition table ตรวจ checksums/hashes ก่อน merge เว้น otadata เป็น FF ไม่มี boot_app0 ไม่รับ app-only, encrypted partitions หรือ app สำรองอื่น

1. เปิด Flash เสียบ USB กด BOOT ค้าง → กดแล้วปล่อย RESET → ปล่อย BOOT แล้วกด Flash ครั้งแรกเลือกพอร์ต; พอร์ตที่เคยอนุญาตและตรงบอร์ดเพียงตัวเดียวใช้ซ้ำได้
2. ตรวจ chip/revision/flash capacity/security และไฟล์ แล้วนับถอยหลัง 3 วินาที ยกเลิกได้ก่อนเขียน
3. ใช้ `eraseAll: false` เขียนช่วง bootloader/partition/app จริง ไม่เขียน FF ข้ามช่องว่างทับ NVS รีเซ็ตเฉพาะ otadata เมื่อมี ตรวจ MD5 หลังเขียน ไม่แก้ eFuse
4. ลองรีเซ็ตหลังเสร็จ หากไม่ได้ให้กด RESET โปรแกรมในช่วงเป้าหมายถูกแทนที่แต่ไม่ล้างทั้งชิป กล่องสถานะไม่ใช่ Serial Monitor ของแอปหลังบูต

ปัญหาเปิดพอร์ตให้ปิด Serial Monitor; ปัญหาระหว่างเขียนอาจเขียนไปแล้วบางส่วน คำแนะนำตามบอร์ดอยู่ใน `src/lib/flash-boards.ts` ก่อนใช้งานจริงต้องตรวจไดรเวอร์, firmware trust และความปลอดภัยของวงจร งานรถต้องมีการตรวจคุณภาพเพิ่มเติม

## ทดสอบ

```bash
pnpm test
pnpm typecheck
pnpm lint
pnpm build
pnpm --package=@electric-sql/pglite --shell-mode dlx "node tests/schema-smoke.mjs"
pnpm --package=esbuild --package=playwright --shell-mode dlx "node tests/browser-submission.mjs"
```

- `pnpm test` รวม submission validation/routes และ `tests/asset-finalizer.test.mjs` พร้อม Auth/Supabase/flash tests ไม่ระบุจำนวน tests ตายตัว
- Root `tsconfig.json` exclude `supabase/functions` เพราะเป็น Deno runtime แยกจาก Next.js typecheck
- PGlite รัน **ทุก migration** แล้วทดสอบ final RLS และ `supabase/tests/submissions.sql` รวม draft isolation/deployment/assets และตรวจ rollback ของ fixtures ไม่ใช่ Supabase Auth/Storage HTTP integration
- `browser-submission.mjs` ใช้ esbuild + Playwright **mock harness** ตรวจฟอร์มและ flow ไม่ใช่ real cloud E2E

ขณะเปิด `pnpm dev` ใช้ public smoke test ได้ ผลที่ถูกต้องอาจเป็น gallery ว่าง ไม่มีจำนวนการ์ดหรือ sample page ตายตัว:

```bash
pnpm --package=playwright --shell-mode dlx "node tests/browser-smoke.mjs"
pnpm --package=playwright --shell-mode dlx "node tests/browser-project-detail.mjs"
pnpm --package=esbuild --package=playwright --shell-mode dlx "node tests/browser-project-flash.mjs"
pnpm --package=esbuild --package=playwright --shell-mode dlx "node tests/browser-test-flash.mjs"
# ใช้ test server แยกหลัง pnpm build
pnpm --package=esbuild --package=playwright --shell-mode dlx "node tests/with-test-server.mjs"
```

`browser-project-flash.mjs` เป็น isolated harness ของ real project-flash wrapper ไม่ต้อง seed test project ใน gallery ส่วน standalone `/test-flash` ยังคงเป็น local/private debug utility จริง

ขอบเขตที่ตรวจแล้วตามสถานะงาน: API tests/fake backend/PGlite, remote Edge ที่ไม่ส่ง auth ตอบ 401 และ live gallery ว่าง ไม่ใช่ authenticated cloud end-to-end upload/Save/Deploy test

Browser tests ใช้ Microsoft Edge บน Windows เป็นค่าเริ่มต้น เปลี่ยนได้ด้วย `PLAYWRIGHT_CHANNEL`/`TEST_BASE_URL`; dlx ดาวน์โหลด dependencies ลง cache การจำลอง API/picker/device ไม่ได้ยืนยันการแฟลชบอร์ดจริง

## Navbar กลางทุกหน้า

- แถบบนร่วมใน root layout มีค้นหา เรียงลำดับ ฝากผลงาน ภาษา และโปรไฟล์; หน้าแรกเหลือแท็กกับผลลัพธ์ ไม่มี toolbar ซ้ำ
- หน้าแรกค้นหา/เรียงลำดับทันทีแบบ local โดยใช้ `q` / `sort` ใน URL ไม่โหลดข้อมูลใหม่และไม่ล้างแท็กที่เลือก รีเฟรชหรือแชร์ URL แล้วได้คำค้น/ลำดับเดิม
- หน้าอื่นพิมพ์คำค้นและเลือกการเรียงได้โดยยังไม่ออกจากหน้า กด Enter หรือไอคอนค้นหาเพื่อไป `/?q=...&sort=title#explore` การออกจากฟอร์มยังอาจเสียข้อมูลที่ไม่ Deploy เหมือน navigation ปกติ
- มือถือจัด navbar เป็นสองแถว พร้อมเมนู sidebar แบบเดิม แยก class `site-topbar` จาก `mobile-header` เก่าเพื่อไม่ให้ถูกซ่อนบน desktop
- โค้ด: `src/components/site-search.tsx`, `src/lib/project-search.ts`, `src/components/site-header.tsx`

## ภาษาไทย / English

- ปุ่มธงไทย/อังกฤษอยู่มุมขวาบนข้างปุ่มโปรไฟล์ ทั้งคอมและมือถือ ใช้ธง SVG ไม่มีข้อความ TH/EN มีกรอบมนสีฟ้าและพื้นฟ้าสำหรับภาษาที่เลือก
- กดรูปโปรไฟล์เพื่อเปิดเมนู **บัญชีของฉัน / ออกจากระบบ**; หากไม่มีรูปใช้ตัวอักษรจากชื่อแทน ผู้ที่ยังไม่ล็อกอินเห็นปุ่มเข้าสู่ระบบ เมนูรองรับ Escape, คลิกข้างนอกและ focus ไม่เหลือบัญชี/ภาษาใน sidebar
- ไทยเป็นค่าเริ่มต้น จำภาษาด้วย localStorage key `elephant-maker:language`; หาก browser ปิด Storage ยังสลับได้ในหน้าเดิม แต่จำข้าม reload ไม่ได้
- แปลเฉพาะข้อความระบบ: เมนู ฟอร์ม บัญชี คู่มือ สถานะ/ข้อผิดพลาดที่รองรับ ความคิดเห็น/feedback UI และคำเตือน firmware ไม่แปลชื่อผลงาน บทความ ชื่อสมาชิก ความคิดเห็น หรือชื่อไฟล์ของผู้ใช้
- สลับโดยไม่ reload/remount ฟอร์มหรือ serial workflow จึงไม่ล้างไฟล์และข้อมูลที่เตรียมไว้ ไม่ upload/save/flash จากการเปลี่ยนภาษา
- `src/components/language-provider.tsx` ใช้ `useSyncExternalStore` ต่อ consumer เพื่อให้ streamed Suspense hydrate ด้วย snapshot ไทยก่อนอ่านค่าที่ browser จำไว้; `<html lang>` เปลี่ยนตามภาษาหลัง hydration ไม่มี locale route ใหม่
- คำแปลแยกตามกลุ่มใน `src/lib/i18n/`; เพิ่มข้อความระบบใหม่ต้องเพิ่ม dictionary และใช้ `t()` / `<T>` อย่าส่ง user content เข้า translator ตัวเลข/วันที่ UI เปลี่ยนรูปแบบตาม locale; สกุลเงินคง THB, diagnostics/รหัสเทคนิคคงเดิม
- การเลือกภาษาเป็น browser UI preference ไม่ใช่ SEO locale: server HTML/metadata และ OG เดิมยังเป็นภาษาเริ่มต้น ลิงก์แชร์และ API contracts ไม่เปลี่ยน ไม่มีบริการแปลภายนอก

ทดสอบเพิ่มเติม:

```bash
pnpm --package=esbuild --package=playwright --shell-mode dlx "node tests/browser-i18n.mjs"
# หลัง pnpm build: เปิด production test server ชั่วคราวและปิดเมื่อทดสอบเสร็จ
pnpm --package=playwright --shell-mode dlx "node tests/browser-i18n-production.mjs"
```

## ธีมและการแชร์

แก้ palette ใน `:root` ของ `src/app/globals.css`; OG renderer ใช้ `src/lib/theme.ts` หน้าโปรเจกต์มีเครื่องมือแชร์และ OG metadata ตั้ง `NEXT_PUBLIC_SITE_URL` เป็น HTTPS production ก่อน build ลิงก์ localhost แชร์สาธารณะไม่ได้และแพลตฟอร์มอาจแคช preview
