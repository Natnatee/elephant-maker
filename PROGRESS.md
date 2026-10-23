# ความคืบหน้า Elephant Maker

อัปเดต: 2026-10-24

เว็บจริง: https://elephant-maker.vercel.app/

สำรวจโค้ดใน workspace ที่ commit `cd3c14b` (main; ตอนเริ่มงานตรง origin/main และไม่มี local changes) ไม่ได้ยืนยัน deployment ปัจจุบันหรือทดสอบ cloud/hardware จริงในรอบนี้ ไม่มีการ commit/deploy/แก้ฐานข้อมูล

## ภาพรวมที่ทำแล้ว

- Next.js 16.4.3 / React 19.3.1 / TypeScript / pnpm / Supabase Auth, PostgreSQL และ private Storage
- Gallery และหน้ารายละเอียดอ่าน Supabase จริง ใช้ UUID; ฐานข้อมูลว่างแสดง empty state ไม่เติม mock projects ไม่มี localStorage draft เดิม
- ค้นหาและเลือกหลายแท็กแบบ OR; ฟอร์มมีชื่อ/Highlight, ภาพ, firmware, โมเดล, Summary, Materials, Content และ Contact
- ชื่อ + ตัวคั่น + Highlight มีงบรวม 100 ตัวอักษรสำหรับ Deploy; รองรับ Markdown, ภาพ, PDF, YouTube/Google Drive และไฟล์ STL/3MF/ZIP
- Auth มี Name/Email/Password และ Google พร้อม callback/confirm/recovery, account, public profile `/u/UUID` และ session refresh; ไม่ใช่หน้า Google/Facebook อย่างเอกสารเก่า
- มี like/bookmark/share/views ของผลงาน, ความคิดเห็น/ตอบกลับ/like และ `/feedback`; ตรวจสิทธิ์ผ่าน API/RPC/RLS ไม่ใช่ localStorage flags ไม่มี realtime/polling
- Views dedup ด้วย visitor cookie ต่อผลงานในช่วง 24 ชั่วโมง ไม่ใช่จำนวนคนจริงหรือระบบกัน bot

## ฝากโปรเจกต์ / Upload / Deploy

- ปุ่มท้ายฟอร์มมี **Preview / Deploy** ไม่มี Save หรือ auto-save
- ภาพ/โมเดล/PDF และ firmware ที่เตรียมแล้วอยู่ใน browser memory จนกด Deploy ไม่ upload หรือสร้าง draft ตอนเลือกไฟล์
- Preview ใช้ renderer เดียวกับหน้ารายละเอียด ไม่บันทึกหรือเปลี่ยนงาน live; สื่อภายนอก/ไฟล์เดิมอาจมีการอ่านผ่านเครือข่าย
- Deploy ตรวจเอกสาร ล็อกฟอร์ม สร้าง skeleton draft เมื่อต้องเริ่ม upload ส่ง bytes ตรง private Storage ด้วย signed upload URL แล้ว trusted Edge finalizer ตรวจไฟล์ ก่อน save RPC บันทึก snapshot/วัสดุ/แท็กแบบ atomic
- Retry ใช้ไฟล์ที่ finalize แล้วซ้ำ ไม่ reupload ไฟล์เดิม; มี durable cleanup queue และ tombstones แต่ยังไม่กวาด orphan/unregistered uploads อัตโนมัติ
- ปิด/รีโหลดหน้าจะเสียการแก้ไขและไฟล์ที่ยังไม่ Deploy มี beforeunload warning แต่ไม่มีระบบสำรอง
- ภาพสูงสุด 8 MiB; firmware 4 MiB; โมเดล/PDF 50 MiB ต่อไฟล์ มี validation ฝั่ง client/server/Edge

## Firmware: C3 SuperMini และ CYD

- โปรไฟล์ `esp32-c3-supermini` (ESP32-C3) และ `esp32-cyd` (ESP32) ขนาด Flash 4 MB ผู้ใช้เลือกบอร์ดจริงเอง; chip/USB ID ยืนยัน PCB หรือ pinout ไม่ได้
- USB readback อ่านเต็ม Flash จาก address 0 ทีละ 64 KiB ตรวจความยาวและ MD5 ทั้งช่วง ใช้ RAM stub ไม่เขียน/ลบ Flash
- ลอง baud 921600 → 460800 → 115200; เมื่อพลาด reconnect และอ่านใหม่ตั้งแต่ศูนย์ ไม่รวมข้อมูลจากคนละ attempt
- UI มี progress/เวลาที่ใช้/ETA และ diagnostics เฉพาะขั้นตอน/baud/address/bytes/error ไม่มี firmware bytes และไม่ส่ง diagnostics อัตโนมัติ
- USB อ่านแล้วเตรียมไฟล์ในเครื่อง; BIN เลือกแล้วต้องกดเตรียม; ทั้งสองทางรอ **Deploy** จึง upload ไม่มี auto-upload หลังอ่าน
- Full 4MB backup ผ่าน local OTA export แบบ fail-closed: เลือก app ตาม standard OTA metadata, คง offsets/partition layout, ตัด NVS/filesystem/alternate app ออกจาก package และเก็บ OTA metadata ที่จำเป็น ไม่ย้าย application
- ตรวจ image chip/revision, segment/boundary, XOR, optional SHA-256 และ partition MD5; ไม่ยืนยัน provenance, secure-boot signature หรือความปลอดภัยจาก secrets
- Export ไม่ใช่ sanitization: app/bootloader ยังอาจฝัง credentials และการตัด NVS/filesystem อาจทำให้แอปทำงานไม่ครบ
- ติดตั้งแบบ sparse provisioning ด้วย `eraseAll: false` เขียน bootloader/table/app/OTA ที่จำเป็น ตรวจ MD5 แต่ไม่ restore backup ทั้งชิป ไม่แก้ eFuse
- ตรวจ security แยก C3 กับ classic ESP32; ไม่ใช้ C3 register บน ESP32 หลังสำเร็จส่ง hard reset; แจ้งให้รีเซ็ตเองเมื่อส่งไม่ได้ มี Finish หลังสำเร็จเท่านั้น ไม่ยืนยันว่าแอปบูตหรือจอทำงานแล้ว
- `/test-flash` ยังเป็น local/private debug utility; `.local-firmware/` ห้าม commit/deploy/upload และ API ชุด C3 local ปฏิเสธ production

### หลักฐานก่อนหน้า (ไม่ได้ทดสอบซ้ำในรอบนี้)

- ผู้ใช้เคยรายงานว่าแฟลชชุด C3 local ใช้งานได้ ไม่ใช่การรับรองทุกบอร์ด
- `FIRMWARE-CONTRACT.md` บันทึก 2026-10-23: สำรวจ CYD backup 4,194,304 bytes และ export local 1,252,528 bytes โดยไม่เปลี่ยนต้นฉบับ/ไม่ upload; ยังไม่มี hardware throughput measurement
- ตาม contract: migration `cyd_firmware_profile` applied และ Edge `finalize-project-asset` deployed version 4 พร้อม unauthenticated POST → 401; รอบนี้ไม่ได้เรียก remote ตรวจซ้ำ
- ใน repository มี 15 migration files รวม engagement/feedback/comments/multi-tags/share-title/CYD; จำนวนไฟล์ไม่ใช่หลักฐานว่า remote applied ครบหรือ schema ปัจจุบันมีจำนวนตารางตาม README เก่า

## Validation รอบนี้ (2026-10-24)

- `pnpm test`: **240/240 ผ่าน**
- `pnpm typecheck`: ผ่าน
- `pnpm lint`: ผ่าน
- `pnpm build`: รอบแรก compile ผ่าน แต่เก็บ page data ไม่ผ่านเพราะไม่มี public production URL ที่ใช้ได้
- `NEXT_PUBLIC_SITE_URL=https://elephant-maker.vercel.app pnpm build`: **ผ่าน** โดยกำหนด env เฉพาะ process ไม่แก้ `.env.local`
- เครื่องใช้ Node.js **20.19.5**; Supabase SDK เตือน deprecation ควรอัปเกรดเป็น **Node 22+**
- รอบนี้ไม่ได้รัน browser/PGlite/cloud E2E, ไม่ login/upload จริง, ไม่เปิด serial port และไม่อ่าน/แฟลช/ลบฮาร์ดแวร์ ไม่อ่าน firmware หรือ secrets

## Security upgrade (2026-10-24)

- อัปเกรด Next.js และ eslint-config-next จาก 16.4.0 → **16.4.3 stable** พร้อม React/react-dom 19.3.0 → **19.3.1**; เปลี่ยน `package.json` และ `pnpm-lock.yaml` ไม่เปลี่ยน application logic
- Advisory ของ Next 16.4.0 พบ critical 2 / high 1; หลังอัปเกรด `pnpm audit --prod` รายงาน **No known vulnerabilities found** (ไม่ใช่การรับรองว่าปลอดช่องโหว่ทุกชนิด)
- ตรวจซ้ำหลังอัปเกรด: tests **240/240**, typecheck, lint และ build ด้วย production URL เฉพาะ process ผ่านทั้งหมด
- CLI `next upgrade --agent=security` หมดเวลาขณะโหลด tooling; ใช้วิธีติดตั้ง stable packages โดยตรงตามคู่มือใน Next.js แทน ไม่ติดตั้ง canary เป็น dependency ของแอป
- pnpm เตือนลบโฟลเดอร์ SWC 16.4.0 เก่าไม่ได้ แต่ installed Next 16.4.3 และ production build ผ่าน; หาก dev server เดิมยังเปิดอยู่ให้ปิดแล้วเปิดใหม่เพื่อโหลดเวอร์ชันใหม่ ไม่บังคับปิด process ของผู้ใช้
- ยังไม่ commit/deploy และไม่ได้รัน browser/cloud/hardware E2E

## งานถัดไป / ข้อจำกัด

1. ทดสอบ authenticated cloud E2E: สมัคร/ยืนยันอีเมล/Google/recovery → Deploy ไฟล์จริง → อ่าน/ดาวน์โหลด/แก้ไข/cleanup โดยขออนุญาตก่อนสร้างข้อมูลทดสอบ remote
2. ทดสอบ readback/MD5/baud fallback และติดตั้ง C3/CYD บนฮาร์ดแวร์จริงที่ได้รับอนุญาต รวมการบูต/จอ/assets หลัง export; synthetic tests ไม่ยืนยันฮาร์ดแวร์
3. เตรียม firmware ที่ไม่มี credentials และมีสิทธิ์เผยแพร่ชัดเจน ก่อนแจกต่อสาธารณะ
4. ตั้ง production URL ให้ build environment และอัปเกรด Node 22+; ตรวจ deployment ล่าสุดแยกจากสถานะโค้ด
5. ตรวจ remote migrations/Edge/Auth settings/security advisors อีกครั้งเมื่อทำ rollout; สถานะ remote ในเอกสารเดิมเป็นหลักฐานตามวันที่ ไม่ใช่ผลตรวจสด
6. พิจารณา orphan upload cleanup และ spam/rate limiting; feedback/comments ยังไม่มี dedicated moderation/realtime

## คำสั่งทำงานต่อ

```bash
pnpm dev
pnpm test
pnpm typecheck
pnpm lint
NEXT_PUBLIC_SITE_URL=https://elephant-maker.vercel.app pnpm build
```

ดูรายละเอียด workflow ที่ `README.md`, firmware safety/OTA ที่ `FIRMWARE-CONTRACT.md` และฐานข้อมูลที่ `supabase/README.md`, `supabase/SETUP.md`, `supabase/ENGAGEMENT.md`, `supabase/COMMENTS.md`, `supabase/FEEDBACK.md`

อย่า upload/flash ฮาร์ดแวร์หรือเผยแพร่ `.local-firmware`/secrets โดยไม่ได้รับอนุญาต การ commit และ deploy ต้องสั่งแยก
