# เปิดใช้ Supabase จริง (Free plan)

**Schema + RLS + private bucket และ submission workflow ใช้งานบน Supabase cloud แล้ว** โปรเจกต์ `cjrzxvpdayjxopwjbjer` apply `20261017133142_project_submissions.sql`, `20261017140338_project_asset_hardening.sql` และล่าสุด `20261017233536_project_asset_cleanup_queue.sql` บน remote แล้ว (APPLIED REMOTE) รวม migration ลบ username ก่อนหน้า ไม่มี fake posts/users ถูก insert ผู้ใช้ตั้งค่า Google OAuth แล้ว แต่เอกสารนี้ไม่ได้ตรวจ live provider settings ซ้ำ ไม่มี Facebook login หรือ service-role/provider secret ใน repository ใช้ Node.js 22+ เพราะ Supabase SDK แจ้ง Node.js 20 deprecation

## 1. สร้างตารางและสิทธิ์

1. Migration รวม `20261017090152_remove_member_usernames.sql` และ `20261017133142_project_submissions.sql`, `20261017140338_project_asset_hardening.sql` และ `20261017233536_project_asset_cleanup_queue.sql` apply remote แล้ว ไม่ต้องรันซ้ำ
2. หากสร้างโปรเจกต์ใหม่ ใช้ migration ใน `supabase/migrations/` ตามลำดับชื่อไฟล์ ผ่าน CLI หรือ SQL Editor (ครั้งเดียวต่อ migration)
3. ตรวจ Table Editor: public 13 ตาราง (จากเริ่มแรก 10): `profiles`, `projects`, `project_drafts`, `retired_project_assets`, `project_asset_cleanup_queue`, `steps`, `step_files`, `materials`, `files`, `firmware_releases`, `firmware_parts`, `tags`, `project_tags`
4. ตรวจ Storage: bucket `project-assets` ต้องเป็น **Private**

ตรวจบน cloud แล้ว: RLS เปิดทุกตาราง, bucket เป็น private, seed เฉพาะแท็ก ไม่มีผลงานสมมติหรือผู้ใช้ทดสอบบน cloud

ฟอร์มปัจจุบันมี 5 ส่วน **Hero / Summary / Materials / Content / Contact** และปุ่มท้าย **Save / Preview / Deploy** ต้องล็อกอินก่อนใช้งาน Save เก็บ `project_drafts` ส่วนตัวแยกจาก published `projects.content_data` จึงแก้งาน live ได้โดยไม่ถอนเผยแพร่หรือเปิดเผยร่าง Preview ที่ `/projects/{UUID}?preview=1` อ่านได้เฉพาะเจ้าของ Deploy validate แล้ว snapshot document และวัสดุลง DB แบบ atomic ก่อนเปิด public Gallery และรายละเอียดอ่าน Supabase จริง ไม่ใช้ mock JSON, `/login/demo` หรือ localStorage form

Browser upload ตรง private `project-assets` ผ่าน signed upload URL ไม่ส่ง bytes ผ่าน Next.js API จึงหลีกเลี่ยง body limit 4.5 MB ภาพ JPG/PNG/WebP จำกัด 8 MiB, MCU 4 MiB, โมเดล STL/3MF และ PDF 50 MiB รองรับ MCU เฉพาะ **ESP32-C3 SuperMini merged .bin** ตรวจ backend และ runtime ไม่ compile `.ino` และไม่รองรับบอร์ดอื่น

Server mint path immutable `ownerUUID/projectUUID/fileUUID.ext` ไม่ overwrite Authenticated ทำ Storage INSERT ได้เฉพาะ UUID ใหม่ ไม่มี UPDATE/DELETE และไม่มีสิทธิ์ INSERT/UPDATE/DELETE `files` metadata โดยตรง

Trusted Edge Function `finalize-project-asset` **ACTIVE deployed version 2** ใช้ `verify_jwt: false` แต่ตรวจ strict Bearer token ด้วย `auth.getUser()` และตรวจ project owner เอง ใช้ built-in `SUPABASE_SERVICE_ROLE_KEY` เฉพาะภายใน Edge **ห้ามใส่ใน Next.js env/browser และไม่ต้องเพิ่ม secrets หรือ user config** Finalizer ตรวจ actual Storage info (size/MIME), bytes/image magic และ firmware SHA-256/chip/size ก่อน service-only `register_project_asset` RPC ลงทะเบียนแบบ atomic จำกัด 100 files/project Metadata ที่ลงทะเบียนแล้ว immutable

Signed URL อ่านไฟล์อายุ 300 วินาที Public authorization ต้องตรง published snapshot ทั้ง id/path/size/MIME/hash ไม่ใช่ทุกไฟล์ใต้ project path ก่อน Flash ฝั่ง server ตรวจ MCU ไม่เกิน 4 MiB และ C3/package/hash ซ้ำ แล้ว runtime ตรวจอีกครั้ง Root `tsconfig.json` exclude `supabase/functions` เพราะเป็น Deno แยกจาก Next.js

Cleanup มี **durable retry** โดยเก็บ explicit removed/previously saved asset candidates ลง `project_asset_cleanup_queue` ก่อน Save/Deploy หากเตรียมคิวไม่สำเร็จจะหยุดก่อนบันทึก หลังบันทึกสำเร็จจึงเรียก Edge cleanup โดย RPC ตรวจว่า draft/live ไม่อ้างอิงก่อน retire metadata คิวมี FK ไป metadata แบบ cascade จึงถูกลบพร้อม metadata ให้เจ้าของอ่าน/INSERT ได้เท่านั้น ไม่ให้ UPDATE/DELETE

`retired_project_assets` tombstones กัน re-register race และคงอยู่หลังลบ metadata Edge v2 ลบ Storage จาก tombstones ที่ `storage_removed_at` ยังเป็น null ทีละ 100 แล้วจึง mark สำเร็จ ถ้า cleanup ล้มเหลว Save ที่สำเร็จไม่ย้อนกลับ Save/Deploy ครั้งถัดไป retry ทั้งคิวและ pending tombstones แม้ไม่มีรายการลบใหม่ ไม่มี background worker/scheduler ใน flow นี้ ไม่ต้องเพิ่ม secrets/config สำหรับ retry และไม่ใช่ total cleanup: unregistered/failed/orphan uploads ไม่ถูกกวาดล้างอัตโนมัติ

Migration อยู่ใน transaction ถ้ามี error จะไม่ apply บางส่วน อย่ารันซ้ำถ้าสำเร็จแล้ว ถ้ามีตารางชื่อเดียวกันอยู่ก่อน ให้ตรวจ schema ก่อน ไม่ลบทิ้งเพื่อหลบ error

RLS: คนทั่วไปอ่านเฉพาะงานเผยแพร่ สมาชิกดู/แก้เฉพาะร่างตัวเอง Child rows และ Storage ตรวจทั้งเจ้าของเดิมและเจ้าของปลายทาง โปรไฟล์สาธารณะเก็บชื่อ/ประวัติ/ช่องติดต่อที่ตั้งใจเผยแพร่ ไม่เก็บ email/token/admin role

**ห้ามรัน `supabase/tests/rls.sql` หรือ `supabase/tests/submissions.sql` บน cloud/production** ใช้เฉพาะ DB local ที่ทิ้งได้ เพราะทดสอบด้วยผู้ใช้และ role จำลอง

## 2. Name / Email / Password และสถานะ Auth

ผู้ใช้ตั้งค่า Google OAuth แล้ว เอกสารนี้ยังไม่ได้ตรวจยืนยัน live Auth/provider settings ปัจจุบันซ้ำ จึงไม่ใช้ค่าที่เคยตรวจเป็นสถานะปัจจุบัน การสมัครด้วยอีเมลต้องยืนยันอีเมลตามข้อกำหนดการใช้งาน และไม่ควรปิด email confirmation

Migration `20261017090152_remove_member_usernames.sql` apply remote แล้วตามที่ผู้ใช้ยืนยัน โดยลบคอลัมน์ username พร้อม constraints/indexes และ trigger/function ล็อก username คงชื่อ/bio/avatar/contacts และข้อมูลโปรไฟล์เดิม ไม่เปลี่ยน RLS ส่วน `20261017001204_member_usernames.sql` เก็บเป็นประวัติ migration เท่านั้น ห้ามแก้หรือ apply ซ้ำ

- สมัครด้วย **Name + Email + Password** ใช้ชื่อแสดงผลช่องเดียว รองรับภาษาไทยและชื่อซ้ำ ไม่ต้อง claim username
- Trigger อ่านชื่อจาก metadata ตามลำดับ `name`, `display_name`, `full_name` ล้าง control characters/ช่องว่างรอบชื่อ และจำกัด 100 ตัวอักษร หากไม่มีชื่อใช้ `Maker` ไม่ใช้ username หรือ Auth email เป็นชื่อสำรอง
- Google ใช้ชื่อเดิมจาก provider โดยตรงและ avatar HTTPS ที่ปลอดภัย ไม่ต้องผ่านหน้า setup เพื่อจองชื่อ
- หน้าสาธารณะใช้ `/u/UUID` โดย UUID คือ `profiles.id` ของสมาชิกภายใน ไม่ใช่ username หรือ email; ห้ามนำ Auth email ไปแสดงหรือเติมใน public profile อัตโนมัติ
- Dashboard → Authentication → Email/password settings: แนะนำ minimum password length **8** ให้ตรงกับแอป; UI จำกัดสูงสุด **128** ตัวอักษร ค่านี้เป็นข้อกำหนด/คำแนะนำ ไม่ใช่ผลยืนยันว่า Dashboard ตั้งไว้แล้ว

### Production SMTP และการยืนยันอีเมล

ตั้ง custom SMTP ใน Supabase Dashboard → Authentication → Email / SMTP Settings ก่อน production เพราะบริการส่งเมล default จำกัดปริมาณและผู้รับ เหมาะกับการทดลอง ไม่ควรพึ่งเป็น production mailer ตั้ง sender/domain ที่ยืนยันแล้วและ DNS ตามผู้ให้บริการ (SPF/DKIM และ DMARC ตามความเหมาะสม) ทดสอบทั้ง confirmation และ recovery พร้อมตรวจ rate limits เก็บ SMTP credentials เฉพาะ Dashboard/secret manager ไม่ใส่ Git, browser env หรือเอกสาร

**ห้ามปิด email confirmation** เพื่อแก้ปัญหาส่งเมล ให้แก้ SMTP, redirect allowlist หรือ template แทน

ค่าเริ่มต้น signup ใช้ PKCE กับลิงก์ `{{ .ConfirmationURL }}` และ `emailRedirectTo` ชี้ `/auth/callback` ที่ allowlist แล้ว ผู้ใช้ต้องเปิดเมลใน **browser/profile เดียวกับที่สมัคร** เพื่อให้มี PKCE verifier สำหรับแลก code เป็น session

ทางเลือก: แอปรองรับ `/auth/confirm` แล้ว สามารถใช้ token-hash email template เพื่อ verify OTP ฝั่ง server แทน code exchange:

```html
<!-- Confirm signup -->
<a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email">Confirm email</a>
```

Recovery template ใช้รูปแบบเดียวกันแต่ `type=recovery`; เมื่อ verify สำเร็จ route ส่งไป `/account/password` โดยไม่ต้องใส่ `next` ส่วน signup/email ส่งเข้าสู่ account flow ตามแอป Route `verifyOtp` ในแอปใช้ allowlist เฉพาะ `email`, `signup`, `recovery` ไม่ส่งค่าชนิดใดก็ได้จาก query เข้า API และไม่ log token

Password reset flow ฝั่งแอป: `resetPasswordForEmail` กำหนด `redirectTo` เป็น app origin + `/auth/callback?next=/account/password` โดย callback ตรวจ `next` เป็นเส้นทางภายในที่อนุญาต ก่อนส่งไปตั้งรหัสผ่านใหม่

## 3. ตั้ง Google OAuth

ผู้ใช้ตั้งค่าแล้ว ขั้นตอนด้านล่างเก็บไว้สำหรับตรวจสอบหรือตั้งค่าใหม่ ไม่ใช่ผลยืนยัน live settings ปัจจุบัน

1. ใน Google Cloud Console ตั้ง OAuth consent screen เลือกข้อมูลจำเป็นและเพิ่มตัวเองเป็น test user ถ้าแอปยังอยู่ Testing
2. สร้าง OAuth Client ID ชนิด **Web application**
3. Authorized JavaScript origins ใส่ `http://localhost:3000` และ `https://elephant-maker.vercel.app` (origin เท่านั้น ไม่มี path); หากเปลี่ยน production domain ให้แก้ให้ตรง
4. Authorized redirect URI ของ Google ต้องตรง Supabase callback ของโปรเจกต์นี้ทุกตัวอักษร ไม่ใช่ app callback:

```text
https://cjrzxvpdayjxopwjbjer.supabase.co/auth/v1/callback
```

5. Supabase → **Authentication → Providers → Google** เปิดใช้งาน ใส่ Client ID และ Client Secret ที่ Google ออกให้
6. Client Secret ใส่เฉพาะ Supabase Dashboard ห้ามใส่ `NEXT_PUBLIC_*`, Git หรือแชต

## 4. ตั้ง URL กลับมาที่เว็บ

Supabase → **Authentication → URL Configuration**:

- Site URL สำหรับ local: `http://localhost:3000`
- Redirect URLs สำหรับ local: `http://localhost:3000/auth/callback**` เพื่อรองรับ callback และ query เช่น `?next=/account/password`
- หากใช้ token-hash templates เพิ่ม `http://localhost:3000/auth/confirm**`

เว็บจริง (Vercel): https://elephant-maker.vercel.app/

ค่าที่ต้องตั้งสำหรับ production:

- Supabase Site URL: `https://elephant-maker.vercel.app`
- Supabase Redirect URLs: `https://elephant-maker.vercel.app/auth/callback**` เพื่อรองรับ query string ของ `next` รวม recovery
- หากใช้ token-hash templates เพิ่ม `https://elephant-maker.vercel.app/auth/confirm**`
- `.SiteURL` ใน email templates ใช้ Site URL ที่ตั้งใน Dashboard: production ต้องชี้ production; หากทดลอง template `.SiteURL` บน local ให้ใช้โปรเจกต์ทดสอบที่ตั้ง Site URL เป็น local
- Vercel Environment Variable: `NEXT_PUBLIC_SITE_URL=https://elephant-maker.vercel.app` แล้ว redeploy

อย่าใช้ wildcard ทั้ง domain ใน production โดยไม่จำเป็น และลบ local URL เมื่อไม่ใช้ Google ยังใช้ Supabase callback ในหัวข้อ 3 ไม่ใช่ URL ของ Vercel

รายการนี้เป็นค่าที่ต้องตั้งใน Dashboard ยังไม่ได้เปลี่ยนการตั้งค่าบน Supabase หรือ Vercel อัตโนมัติ

**สอง callback คนละหน้าที่:** Google ส่งกลับ Supabase `/auth/v1/callback`; Supabase ส่งกลับเว็บเรา `/auth/callback` ซึ่งแลก PKCE code เป็น session

## 5. ช่องทางที่ไม่รองรับ

ไม่มี Facebook login ช่อง Facebook ใช้ติดต่อสาธารณะเท่านั้น ไม่ใช่ OAuth ฟอร์มโปรเจกต์รองรับ LINE/อีเมล/Facebook/โทรศัพท์/GitHub ส่วน profile contacts ยังคงใช้ `line`/`facebook`/`github`

TikTok: ปุ่มปิดไว้ ยังไม่มี integration และไม่ถือว่ารองรับโดยตรงผ่าน Supabase

## 6. ทดลองใช้งาน

ถ้าเพิ่งแก้ `.env.local` ให้ restart `pnpm dev` แล้ว:

รายการต่อไปนี้ใช้ตรวจสอบ signup/confirmation/recovery และ Google กับบริการ Auth และอีเมลจริง:

1. สมัคร Name/Email/Password → รับเมล → ยืนยันใน browser เดิม → session สำเร็จ; ตรวจชื่อภาษาไทยคงเดิม
2. สมัครด้วยชื่อแสดงผลซ้ำได้ และยังต้องยืนยันอีเมลก่อนใช้งาน
3. ทดสอบ Google ที่ผู้ใช้ตั้งค่าแล้ว: `/login` → Google → `/account` โดยใช้ชื่อเดิม ไม่ต้อง setup/claim; ตรวจ `profiles.id` ตรง Authentication user และ OAuth name/avatar ปลอดภัย
4. แก้ชื่อแสดงผลได้ รวมชื่อซ้ำ; `/u/UUID` ไม่แสดงอีเมล Auth
5. ขอ reset password → เปิด recovery link → `/account/password` → ตั้งรหัสผ่านใหม่; หากใช้ token-hash template ทดสอบทั้ง email/signup และ recovery ตามชนิดที่ route อนุญาต
6. กดออกจากระบบ → กลับ `/login`; เปิด `/account` โดยไม่ล็อกอิน → ต้องถูกส่งกลับ `/login?next=/account`

หาก Google เข้าสู่ระบบไม่สำเร็จ ให้ตรวจ provider settings และ callback/redirect allowlist ปัจจุบันใน Dashboard โดยไม่จำลองว่าเข้าสู่ระบบสำเร็จ

## ตรวจ submission และข้อจำกัดความปลอดภัย

1. ล็อกอิน เปิด `/submit` เพิ่มรูป/วัสดุ/เนื้อหา/ช่องติดต่อ แล้ว Save; ตรวจร่างในบัญชีและ owner-only Preview
2. ใช้บัญชีอื่น/ไม่ล็อกอินตรวจว่าอ่านร่างและ draft-only assets ไม่ได้
3. Deploy แล้วตรวจ gallery/public detail แก้งาน live และ Save อีกครั้ง: หน้าสาธารณะต้องยังเป็น snapshot เดิมจน Deploy ใหม่
4. ทดสอบ upload/Storage และ firmware จริงในสภาพแวดล้อมที่ควบคุมได้ การทดสอบ mock ไม่แทน cloud E2E หรือ hardware validation

- `/test-flash` ยังเป็น real local/private firmware debug utility ไม่ใช่ gallery test project ดูวิธีเตรียมชุดและข้อจำกัด loopback/development ใน [README หลัก](../README.md)
- งานรถต้องมี workflow ตรวจคุณภาพ/ความปลอดภัย การตรวจ firmware ไม่ใช่การรับรองวงจรหรือ antivirus
- Signed URL เป็น bearer capability อาจใช้ได้จนหมดอายุ 300 วินาทีแม้ถอนเผยแพร่ ห้าม log token หรือเก็บ signed URL ถาวร
- Cleanup หลัง Save/Deploy ไม่ลบไฟล์ที่ draft/live ยังอ้างอิง และอาจล้มเหลวหลังบันทึกสำเร็จ ไม่มี automatic cleanup สำหรับ unregistered/failed/orphan uploads; relational cascade ไม่ลบ Storage objects ทั้งหมด
- Security advisor เตือน **Auth leaked password protection disabled**: [วิธีแก้](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection)
- Performance advisor แจ้ง **unused indexes (info)** เพราะ DB ยังว่าง ให้คง indexes ไม่ลบตามคำเตือนนี้: [รายละเอียด](https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index)

## การทดสอบ local ที่ทำได้โดยไม่มี Supabase CLI

```bash
pnpm test
pnpm typecheck
pnpm lint
pnpm build
pnpm --package=@electric-sql/pglite --shell-mode dlx "node tests/schema-smoke.mjs"
pnpm --package=esbuild --package=playwright --shell-mode dlx "node tests/browser-submission.mjs"
pnpm --package=esbuild --package=playwright --shell-mode dlx "node tests/browser-project-flash.mjs"
```

`pnpm test` รวม submission validation/routes และ `tests/asset-finalizer.test.mjs` ไม่ระบุจำนวน tests ตายตัว PGlite รันทุก migration แล้วตรวจ final RLS และ submissions SQL พร้อมตรวจ rollback ของ fixtures ไม่ใช่ Supabase Auth/Storage HTTP API เต็มระบบ `browser-submission.mjs` ใช้ esbuild + Playwright mock harness ไม่ใช่ real cloud E2E Public smoke test อาจได้ gallery ว่างโดยถูกต้อง ไม่ผูกจำนวนการ์ดหรือหน้าตัวอย่าง `browser-project-flash.mjs` เป็น isolated real-wrapper harness ไม่ต้อง seed test project ใน gallery ส่วน standalone `/test-flash` ยังคงเป็น local/private debug utility จริง

ขอบเขตที่ตรวจแล้วตามสถานะงาน: API tests/fake backend/PGlite, remote Edge ที่ไม่มี auth ตอบ 401 และ live gallery ว่าง ไม่ใช่ actual cloud authenticated end-to-end upload/Save/Deploy test OAuth/อีเมลและ Storage แบบ authenticated จริงยังต้องทดสอบกับบริการจริง
