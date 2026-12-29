# INFRA-01–05 การเตรียมระบบสำหรับโฮสต์เดียวและการซ้อมกู้คืน

## Before / After

| งาน | ก่อน | หลังและหลักฐาน |
| --- | --- | --- |
| INFRA-01 | dev และ private staging สร้าง image จาก source และใช้ tag ของเครื่องมือ การตั้งค่าบางส่วนตรวจตอนเริ่มบริการ | เพิ่ม Compose แยกสำหรับ release ตรวจ 5 image digest ใน Docker เครื่องนี้ รหัสแยก 4 ค่า HTTPS origin และพอร์ต ก่อนเริ่มบริการ ผ่าน unit 19 กรณีและปฏิเสธ digest ที่ไม่มีจริง |
| INFRA-02 | คำสั่งเริ่ม backend ใน image เดิมเรียก migrate deploy ก่อนเปิด Nest ใช้ URL ฐานเดียวกัน | production override แยก migrate → grants → API รหัส admin ผิดทำให้ migration exit 1 และ API ไม่เริ่ม แก้รหัสแล้วใช้ migration 43 รายการ รันซ้ำยัง 43 บัญชี pilot_app อ่านและเขียนข้อมูลได้ แต่ CREATE TABLE และ SELECT ประวัติ migration ถูกปฏิเสธ |
| INFRA-03 | GET /api/health อ่านฐาน ข้อมูลหน่วยความจำ แคช และคิวในคำขอเดียว | เพิ่ม live และ ready โดยคง endpoint เดิม ก่อนหยุดฐาน ready 200 ระหว่างหยุด live 200 และ ready 503 พร้อม error envelope ครบ หลังสั่งเริ่ม PostgreSQL กลับเป็น 200 ใน 1,870 ms ผ่านเป้า 30,000 ms |
| INFRA-04 | staging มี loopback gateway และ app non-root อยู่แล้ว แต่ขอบเขตทรัพยากรและการเขียนไฟล์ยังต่างกันตามบริการ | แยก data/edge จำกัด CPU หน่วยความจำ PID และ Docker log ตรวจ UID 1000, read-only root และทดสอบเขียน root ไม่ได้ทั้งสอง app เปิดเพียง 127.0.0.1 ผ่าน Nginx ทดสอบ login 200, ready 200, metrics 403 และไฟล์อยู่ครบหลังเปลี่ยน API container |
| INFRA-05 | มี backup.sh และ drill ตรวจตารางกับรูปใน dev และ staging แล้ว ยังไม่มีการเทียบยอดบิลที่รู้ค่าก่อนและหลัง snapshot ใน stack นี้ | เปิด scheduler และตรวจการตั้งค่า 24 ชั่วโมง หยุด scheduler เฉพาะตอนซ้อม manual backup 2,995 ms กู้และเทียบยอดกับไฟล์ 2,577 ms ปฏิเสธกุญแจผิด ฐานต้นทางคงรายการหลัง snapshot ไว้ |

ชุดนี้เพิ่มฐานเปรียบเทียบสำหรับการซ้อมครั้งถัดไป ไม่มีตัวเลขก่อนเปลี่ยนของ workload เดียวกัน จึงไม่คำนวณเปอร์เซ็นต์ที่เร็วขึ้น [ผลวัดและ digest จริง](measurements-infra-01-05.json) มาจากรอบล่าสุดบน Docker Engine 29.9.2, Compose 5.6.1 และ Node 24.18.0 ใช้เวลา 60,667 ms ตั้งแต่ตรวจ release ถึง cleanup ไม่รวม build

### เส้นทางบริการ

```text
External HTTPS proxy (operator) → 127.0.0.1:PILOT_PORT → gateway
  /api/* → backend → PostgreSQL on internal data network
  /*     → frontend
postgres healthy → migrate completed → grants completed → backend ready
backend ready → backup scheduler
frontend healthy + backend ready → gateway
```

API และเว็บใช้ CPU ไม่เกิน 1 core ต่อบริการ หน่วยความจำ 512 MiB, 256 PID, drop capabilities ทั้งหมด และ no-new-privileges PostgreSQL ใช้เพดาน 1 GiB Docker json-file เก็บ 3 ไฟล์ขนาด 10 MB ต่อบริการ การจำกัดนี้ไม่รวมไฟล์ log ที่แอปเขียนใน volume ของตน ขีดจำกัดเป็นค่าเริ่มต้นสำหรับทดสอบ ต้องเทียบกับ workload ของโฮสต์ปลายทาง

GET /api/health/live ไม่ทำ SQL ส่วน GET /api/health/ready ใช้ SELECT 1 ร่วมกันเมื่อมีหลายคำขอซ้อน ตั้ง pg query timeout 1,000 ms และกำหนดเวลาตอบของ controller 1,500 ms โดยแยกจากเวลาที่ใช้ establish connection ใน driver ไม่เปิดเผยข้อความผิดพลาดฐาน คืน Nest 503 เมื่อเชื่อมต่อไม่ได้ ค่า readiness นี้บอกความพร้อมของฐานข้อมูลเท่านั้น ไม่รับรอง SMTP, Redis หรือการส่งงานในคิว

## ซ้อมซ้ำในเครื่อง

ใช้ Docker context ที่เป็นเครื่องทดสอบและรันจาก root โค้ดไม่อ่าน .env ของ dev เพื่อประกอบ production stack ตัวรันสร้างชื่อ project แบบสุ่ม รหัสแบบชั่วคราว และพอร์ตอิสระ หลีกเลี่ยงการใช้โฮสต์ production เป็นที่ซ้อม

```powershell
docker pull postgres:16-alpine
docker pull nginx:alpine
docker build -t storepilot-infra-api:check ./nestbackend
docker build --build-arg NEXT_PUBLIC_API_URL=/api -t storepilot-infra-web:check ./nextjsfrontend
docker build -f scripts/backup.Dockerfile -t storepilot-infra-backup:check ./scripts
node --test scripts/production.test.mjs
node scripts/infra-drill.mjs
```

แท็กเป็นเพียงชื่อสำหรับหา image ในเครื่อง ตัวรันใช้ RepoDigests ของ image ที่หาได้แล้วตั้ง pull_policy เป็น never ถ้าเครื่องไม่มี RepoDigests ให้ใช้ release image ที่โหลดจาก registry และคงชื่อ tag สำหรับตัวซ้อมไว้ การสร้างใหม่อาจได้ digest ต่างจากไฟล์หลักฐาน สำเนา output/infra/results.json ถูกเขียนเมื่อจบรอบสำเร็จเท่านั้น

### การซ้อมกู้ข้อมูล

1. ตรวจ migration ล้มเหลวบนฐานเปล่า เปิดบริการใหม่ด้วย release ถูกต้อง ตรวจว่า scheduler ทำงาน แล้วหยุด scheduler ในโปรเจกต์ชั่วคราวเพื่อไม่ให้ทับรอบ manual
2. ผ่านการเชื่อมต่อ TCP ด้วยบัญชี pilot_app สร้าง store, branch และบิลตัวอย่าง 125.75 ในฐานแยกโดยตรง ใช้ตัวอย่างนี้วัดการกู้ข้อมูล ไม่ได้จำลอง POS หรือสต็อกจริง เขียน probe.txt แล้วเปลี่ยน API container และ reload gateway ยืนยันไฟล์เดิมยังอยู่
3. หยุดและเริ่มเฉพาะ PostgreSQL ของการซ้อม จับเวลาจากคำสั่ง start ถึง GET ready สำเร็จครั้งแรก รวมเวลาคำสั่งและช่วง poll
4. เรียก backup.sh once เพื่อ dump, เข้ารหัส GPG, ทดสอบ restore และเก็บ archive รูป จากนั้นเพิ่มบิล 20.50 ฐานต้นทางเป็น 2 บิล รวม 146.25
5. กู้ในฐาน pilot_recovered บน PostgreSQL ตัวทดสอบเดียวกัน ตรวจรหัสผิดต้องล้มเหลว จากนั้นถอดรหัสแบบ stream ด้วยรหัสถูกต้อง ตรวจยอด 1 บิล 125.75 และเนื้อหาไฟล์ตรงกับ pilot-marker ตรวจฐานเดิมซ้ำได้ 146.25 เวลากู้รวมการเปิด container, pg_restore และตรวจผล ไม่รวมการเตรียมฐานปลายทางหรือการเปลี่ยนเส้นทางผู้ใช้
6. ลบเฉพาะฐาน scratch และ project ชั่วคราว ตรวจว่าไม่เหลือ container ที่ทำงาน volume หรือ network ของ project นั้น ข้อมูลจริงไม่ถูกนำมาใช้

## เตรียม release สำหรับผู้ดูแล

ใช้ไฟล์ .env.production ที่ Git ละเว้น จำกัดสิทธิ์อ่านและเก็บสำเนารหัส backup แยกจากโฮสต์ ใช้ Node ที่มี util.parseEnv และกำหนดค่าต่อไปนี้ผ่านเครื่องมือจัดการ secret ของผู้ดูแล

| ตัวแปร | ค่า |
| --- | --- |
| PILOT_API_IMAGE, PILOT_WEB_IMAGE | ชื่อ repository ตามด้วย @sha256 และ digest ของ release ที่ผ่านการตรวจ เว็บต้อง build ด้วย NEXT_PUBLIC_API_URL=/api |
| PILOT_POSTGRES_IMAGE, PILOT_GATEWAY_IMAGE, PILOT_BACKUP_IMAGE | ใช้ digest ของ PostgreSQL 16, Nginx และ image ที่มี pg tools กับ GPG ตามลำดับ |
| PILOT_ADMIN_PASSWORD, PILOT_APP_PASSWORD, PILOT_JWT_SECRET, PILOT_BACKUP_PASSWORD | สุ่มแยกกันอย่างละ 32 bytes เขียนเป็น lowercase hex 64 ตัว ห้ามซ้ำกัน ตัวตรวจรูปแบบช่วยกรองค่าผิด แต่พิสูจน์ที่มาหรือความสุ่มไม่ได้ |
| PILOT_ORIGIN | HTTPS origin แบบ canonical ไม่มี path หรือ slash ปิดท้าย เช่น https://pilot.example |
| PILOT_PORT | พอร์ต loopback ว่าง 1024–65535 เช่น 8180 |

โหลด image ตาม digest ลงเครื่องก่อน ตรวจความน่าเชื่อถือของ registry และเก็บไฟล์ Compose, nginx/storepilot.conf, scripts/production-grants.sql และ scripts/backup.sh จาก revision เดียวกัน หลีกเลี่ยงการพิมพ์ docker compose config ที่ขยายค่า secret ทั้งหมด ตัวตรวจใช้ config --quiet

```powershell
node scripts/production.mjs preflight .env.production
node scripts/production.mjs up .env.production
node scripts/production.mjs status .env.production
```

คำสั่ง up ใช้ project storepilot-production และเริ่มบริการจริง จึงยังไม่ได้รันกับโฮสต์จริง การซ้อมเรียกฟังก์ชันเดียวกันใน project สุ่ม เตรียม backup ก่อนเปลี่ยน release ตรวจว่า migration รองรับเวอร์ชันก่อนหน้า และใช้ช่วงบำรุงรักษา เพราะ up สร้าง gateway ใหม่เพื่อให้ Nginx resolve upstream ใหม่ ประตู migration ป้องกันการเริ่ม API ใหม่ ไม่ได้หยุด API เดิมถ้า migration รุ่นใหม่ล้มเหลว ไม่ rollback schema อัตโนมัติ

ตั้ง HTTPS proxy ภายนอกที่เชื่อถือได้อีกหนึ่งชั้นก่อน Nginx ตาม TRUST_PROXY_HOPS=2 ยืนยัน headers, domain และ certificate ก่อนเปิดการใช้งาน สคริปต์ไม่สร้าง TLS, บัญชีเจ้าของ, SMTP หรือ seed สำหรับ production รหัส admin ใน image PostgreSQL ใช้ตอนสร้าง volume ครั้งแรก และ grants สร้าง role เฉพาะเมื่อยังไม่มี การเปลี่ยนไฟล์ env อย่างเดียวไม่เปลี่ยนรหัสที่บันทึกในฐาน ให้ประสานการหมุนรหัสฐานและ release พร้อมกัน ผู้มีสิทธิ์ Docker inspect ยังสามารถอ่าน environment ได้

สำรองลง volume archives ทุก 24 ชั่วโมง เก็บ 14 วัน และตั้ง drill อัตโนมัติทุก 7 วัน การทดสอบตรวจว่า scheduler เริ่มและเรียก manual backup สำเร็จ ไม่ได้รอครบหนึ่งสัปดาห์ การสูญเสียทั้งโฮสต์ยังทำให้สูญเสียสำเนาในเครื่องด้วย งาน INFRA-06 ถึง INFRA-10 จะดูแลสำเนานอกเครื่อง PITR การขยายระบบ การสลับ release และการกู้ทั้งโฮสต์

## การตรวจและรายการไฟล์

- npm.cmd run verify ผ่าน 68 ชุด backend จาก 329 เป็น 331 กรณี รวมทดสอบ live, ready, timeout และคำขอพร้อมกัน frontend 31/31 เท่าเดิม ผ่าน typecheck, lint, build, Compose และ OpenAPI ไม่ได้รัน SonarQube เพราะไม่พบ scanner และ token ใน environment
- [Compose](../../compose.production.yml), [ตัวตรวจและเปิดบริการ](../../scripts/production.mjs), [ชุดทดสอบ](../../scripts/production.test.mjs), [สิทธิ์ PostgreSQL](../../scripts/production-grants.sql), [ตัวซ้อม](../../scripts/infra-drill.mjs)
- [Docker context](../../nestbackend/.dockerignore) ตัด uploads และ backups ออกจากการ build [Health controller](../../nestbackend/src/health/health.controller.ts), [unit tests](../../nestbackend/src/health/health.controller.spec.ts), [Prisma pool](../../nestbackend/src/prisma/prisma.service.ts), [OpenAPI](../../nestbackend/openapi.json)
- [README](../../README.md), [TASKS](../../TASKS.md), เอกสารนี้และ [ผลการซ้อม](measurements-infra-01-05.json)
