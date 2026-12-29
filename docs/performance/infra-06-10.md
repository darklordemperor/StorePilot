# INFRA-06 ถึง INFRA-10 บันทึกการเปลี่ยนแปลงและแผนกู้ระบบ

28 ธันวาคม 2026 · [ผลดิบและ digest ทั้งหก](measurements-infra-06-10.json) · [รายการงาน](../../TASKS.md)

ทดสอบบน Docker Desktop เครื่องเดียว โดยใช้ PostgreSQL 16, Redis 7, Nginx และ image จาก INFRA-01 ถึง 05 ชุดทดสอบและชุดกู้คืนมี project, network และ volume คนละชุด ทดสอบ local ผ่านทั้งห้าหัวข้อ ปิด INFRA-07 ถึง 09 ส่วน INFRA-06 และ 10 ต้องยืนยันอีกครั้งบนเครื่องอิสระ ไม่มีการ deploy, ตั้ง cron หรือส่งข้อมูลออกไปยังเครื่องจริง

## ผลก่อนและหลัง

| งาน | ก่อน | หลังการแก้และหลักฐาน |
|---|---|---|
| 06 | เก็บคู่ GPG ใน volume ต้นทาง ตัวเลือก copy เดิมเขียนแยกทีละไฟล์ | ทดลองปลายทางหายและพื้นที่ไม่พอแล้ว retry คู่ auto-pilot-20261228-004149 รวม 209,443 bytes ตรวจ SHA-256 ทั้งสองไฟล์และยืนยันซ้ำหลังเผยแพร่ ปฏิเสธคู่ไฟล์ไม่ครบ ไฟล์เก่า และข้อมูลที่ขนาดเท่ากันแต่เนื้อหาต่าง |
| 07 | กู้จาก logical snapshot ครั้งล่าสุดเท่านั้น | pg_basebackup ตามด้วย pg_verifybackup จากนั้นปิดทางเข้า WAL จน PostgreSQL หยุดด้วย exit 1 และข้อความว่า recovery ไปไม่ถึง target เมื่อเปิด WAL กลับมา กู้ฐานใหม่ที่ 2026-12-28T00:41:00.038Z พบ marker 1 เท่านั้น |
| 08 | API และ web อย่างละหนึ่งตัว pool API 10 ไม่มี Redis ใน production stack | เพิ่มเป็นสองชุด pool ละ 5 ทั้งสองใช้ JWT เดียวกัน, Redis มี 2 subscribers ทดสอบอ่านสถิติบน slot 2 ก่อนและหลังได้รับ SALE_COMPLETED จาก slot 1 สถิติเปลี่ยนหลัง event ภายใน TTL 15 วินาที งาน history.prune สร้างหนึ่งแถว จบในหนึ่ง attempt |
| 09 | gateway เดิมต้องสร้างใหม่เพื่อเปลี่ยน upstream | ตรวจ candidate ก่อนสลับ หยุด frontend ตัวที่ 2 แล้วคำสั่งสลับถูกปฏิเสธ slot 1 ยังตอบได้ เพิ่มคอลัมน์ nullable ขณะทั้งสองรุ่นทำงาน ใช้ nginx reload รักษา request เดิม ลูกค้าทดสอบปิดและเปิด SSE ใหม่สำเร็จ 1 → 2 → 1 ทั้งก่อนและหลังกู้ |
| 10 | กู้ DB ชั่วคราวใน PostgreSQL เดิมใช้ 2,577 ms และอ่านภาพหนึ่งไฟล์ | ลบ volume ต้นทางรวม WAL และลบสำเนาที่ใช้ส่ง กู้จาก vault ใน project ว่าง เปลี่ยน admin/app password และ JWT ปฏิเสธกุญแจผิด แล้วใช้กุญแจเดิมที่แยกเก็บในหน่วยความจำ DB และภาพกู้ใน 2,181 ms รวมขั้นตอนกู้และทดสอบบริการ 46,193 ms ขอบเขตการจับเวลาต่างจากรอบก่อน |

### ขอบเขตของการวัด

- **PITR** เวลาจาก marker ที่สองถึงการเก็บ WAL สำเร็จ 410 ms โดยบังคับ pg_switch_wal เวลาจากเปิด cluster ใหม่ถึงตรวจว่า promote และอ่าน marker ได้ 1,856 ms ระยะระหว่าง target กับ marker ล่าสุดที่กู้ได้ 322 ms ใช้เป็นค่า RPO ของ marker ในการซ้อม ไม่มี transaction ก่อน target หาย การเก็บ base และ WAL ใช้ 96,248 KiB ณ เวลาทดสอบ ตัวเลขนี้วัดก่อน seed ข้อมูลร้าน
- **การเพิ่มจำนวน API** ทำ 10 รอบ รอบละ 4 คำขอพร้อมกัน ได้แก่ products, branch performance, sales orders และ readiness ใช้ token และข้อมูลเดียวกัน p95 แบบ nearest rank ที่อันดับ 38 จาก 40 วัดถึงอ่าน body เสร็จ ผ่าน gateway บน loopback ไม่มีการหยุดพักระหว่างรอบ

| จำนวน API | requests | p95 | requests/s |
|---|---:|---:|---:|
| 1 | 40 | 82 ms | 104 |
| 2 | 40 | 49 ms | 136 |

p95 ต่ำลง 33 ms ในรอบนี้ ผลลัพธ์อาจได้รับผลจาก warm cache และลำดับทดสอบ ใช้ตรวจกลไกการเพิ่มจำนวนบริการเท่านั้น ต้องวัดซ้ำระยะยาวก่อนใช้วางแผนกำลังผลิต ค่า 104 requests/s กระตุ้น scale-out จริง ตรวจ cooldown ด้วยเวลาเสมือนที่ 15 วินาที ยังคงสองตัวแม้ RPS เป็นศูนย์ ครบ 60 วินาทีจึงอนุญาตให้ลด เห็น connection ของ pilot_app 10 จาก 100 หลัง workload เมื่อกัน 20 เหลือ 70 ตามงบ

- **คำขอเขียนซ้ำ** draft SO-1002 ใช้ชาที่สาขา Riverside ซึ่งไม่มีใน seed ของสาขานั้น รอบแรกจึงถูกปฏิเสธตามกฎ ปรับ fixture โดยรับเข้า 10 ชิ้นผ่าน stock-movements API ตั้ง trigger หน่วง 3 วินาทีในฐานจำลอง ตรวจ PgSleep ก่อนและหลังสลับ จากนั้นส่งคำขอปิด draft เดิมไป slot 2 ระหว่างที่ slot 1 ยังเขียนอยู่ ทั้งคู่สำเร็จใน 3,091 และ 1,746 ms เหลือ 8 ชิ้น มี SALE เพียง 1 แถว จำนวน 2 ชิ้น ลบ trigger ก่อนสำรอง
- **DR** วัดอายุ snapshot แบบเผื่อจากก่อนเริ่ม dump ถึงประกาศเหตุ 4,232 ms ซึ่งเป็นขอบบนของ RPO รอบนี้ ไม่ใช่การรับประกันเมื่อเกิดเหตุระหว่างรอบรายวัน ตารางทดสอบหลัง snapshot ไม่ถูกกู้ RTO 46,193 ms เริ่มก่อนทำลาย project ต้นทาง จบหลังตรวจ rollback ของระบบที่กู้แล้ว ใช้ image ในเครื่องจึงไม่มีเวลาดาวน์โหลดหรือรอผู้ถือกุญแจ
- **การตรวจยอด** ทั้งสองฝั่งมีรายการ COMPLETED 2 ใบ รวม 46.55 สต็อก 6 แถว 179 ชิ้น checksum ตามสาขาและสินค้าตรงกัน รายการเคลื่อนไหว 4 แถว ผลรวมช่อง quantity 41 และเนื้อหาไฟล์ recovery.txt ตรงกัน ยืนยันว่าไม่มี volume จำลองเหลือ

### ลำดับการสลับ traffic

ใช้ GET /api/health/ready ผ่าน connection ใหม่ทุกครั้ง เว้นประมาณ 40 ms หลังแต่ละ response ตรวจว่าเห็นทั้งสอง slot ระหว่างช่วงที่วัด ค่า p95 ด้านล่างไม่รวมคำขอ checkout ที่ตั้งใจหน่วงเวลา

| ลำดับ | เส้นทาง | ช่วงวัด ms | คำขอ | error | p95 / max ms |
|---|---|---:|---:|---:|---:|
| ก่อนสำรอง | 1 → 2 | 637 | 12 | 0 | 9 / 9 |
| ย้อนกลับ | 2 → 1 | 640 | 13 | 0 | 13 / 13 |
| หลังการกู้ | 1 → 2 | 692 | 13 | 0 | 11 / 11 |
| ย้อนกลับหลังกู้ | 2 → 1 | 619 | 12 | 0 | 9 / 9 |

### ผลตรวจและไฟล์ที่แก้

- npm.cmd run verify ผ่าน typecheck, lint, backend 331/331, frontend 31/31, build และ Compose ตรวจ Node 23/23 รวมการทดสอบนโยบายใหม่ 4 รายการ ไม่มีการรัน SonarQube ในรอบนี้
- [production.mjs](../../scripts/production.mjs), [Compose](../../compose.reliability.yml), [slots.mjs](../../scripts/slots.mjs) จัดการ digest, เครือข่าย, งบ connection และเส้นทาง
- [replicate.mjs](../../scripts/replicate.mjs), [restore-pair.sh](../../scripts/restore-pair.sh), [pitr.sh](../../scripts/pitr.sh), [reliability.cron](../../scripts/reliability.cron) จัดการสำรองและกู้
- [reliability-drill.mjs](../../scripts/reliability-drill.mjs), [pitr-drill.mjs](../../scripts/pitr-drill.mjs), [reliability.test.mjs](../../scripts/reliability.test.mjs) ทดสอบกรณีปกติและจำลองความเสียหาย
- [README](../../README.md), [TASKS](../../TASKS.md), บันทึกนี้ และ [JSON](measurements-infra-06-10.json) เก็บคำสั่ง สถานะ และผลวัด

## วิธีทดสอบซ้ำ

ใช้ Node 24, Docker Compose v5.6.1 และ Linux containers สร้าง image ตาม [INFRA-01 ถึง 05](infra-01-05.md) จากนั้นรันจาก repo root

```powershell
docker pull redis:7-alpine
node --test scripts/production.test.mjs scripts/reliability.test.mjs
node scripts/reliability-drill.mjs
npm.cmd run verify
```

สคริปต์สร้าง project แบบสุ่มสองชุดและ seed เฉพาะฐานข้อมูลจำลอง ใช้พอร์ต loopback ชั่วคราว ยืนยัน digest จาก image ที่โหลดไว้ เก็บผลใน `output/infra/reliability.json` เมื่อผ่านทุกด่าน รวมการลบ volume จำลอง ห้ามนำขั้นตอน seed หรือทำลาย source ในสคริปต์ไปใช้กับระบบจริง หากเครื่องดับกลางทาง ให้ตรวจชื่อ project ใน Docker ก่อนเก็บกวาดเฉพาะชุดทดสอบ

## วิธีใช้งานและเกณฑ์หยุด

### INFRA-06 การสำรองข้ามเครื่อง

- DBA รับผิดชอบให้ scheduler ต้นทางสำรอง DB และ uploads ทุก 24 ชั่วโมง เก็บ 14 วัน จำกัดสิทธิ์อ่านที่เก็บต้นทางให้บัญชีสำรองเท่านั้น ใช้เฉพาะไฟล์จาก backup.sh ที่เปิด GPG เสมอ ตัวคัดลอกตรวจชื่อและ checksum ส่วนการยืนยันว่าถอดรหัสได้อยู่ในขั้นตอน backup และ restore
- ผู้ดูแล vault จัดพื้นที่บนเครื่องอิสระ เปิด mount ผ่านช่องทางเข้ารหัสที่อนุญาตให้สร้างชุดใหม่และอ่านตรวจสอบ แยกสิทธิ์ลบออกจากบัญชีต้นทาง สร้างไฟล์ `.storepilot-vault` เนื้อหา `v1` ที่ปลายทางเท่านั้น ห้ามสร้างบน mount point ที่ยังไม่ได้เชื่อมต่อ เก็บ key ที่ใช้กับแต่ละ snapshot ในระบบจัดการ secret แยกต่างหาก ให้ผู้ดูแลกุญแจกู้คืนเมื่อผู้บัญชาการเหตุการณ์อนุมัติ
- ตั้งค่า [crontab ตัวอย่าง](../../scripts/reliability.cron) หลังตรวจ mount, สิทธิ์ไฟล์ lock, PATH และช่องทางส่งแจ้งเตือน โดยเปิด volume archives ต้นทางแบบอ่านอย่างเดียวที่ /mnt/pilot-archives และปลายทางที่ /mnt/pilot-vault ใช้ Node บน host ของตัวคัดลอก ตรวจพื้นที่ว่างเผื่อ 1 GiB ตรวจ SHA-256 จากไฟล์จริงทั้งสองด้านก่อนเปลี่ยนชื่อ directory บน filesystem เดียวกัน ต้องรองรับ atomic rename
- `node scripts/replicate.mjs copy SOURCE VAULT` ทุก 15 นาที ตรวจทุกคู่ที่ยังมีในต้นทาง แจ้ง `ALERT storepilot_replication_gap` และ exit 1 เมื่อขาดไฟล์ ไม่พบ mount, DB dump ล่าสุดเก่ากว่า 26 ชม., พื้นที่ไม่พอ หรือ checksum ต่างกัน ตรวจ log และรันซ้ำหลังแก้สาเหตุ ห้ามเขียนทับคู่ที่เสีย ควรเฝ้าดูเวลาสำเร็จจากนอกโฮสต์เผื่อ scheduler หยุดเอง
- เฉพาะเจ้าของ vault รัน `node scripts/replicate.mjs retain VAULT` ทุกวัน ลบเฉพาะโฟลเดอร์ชื่อมาตรฐานที่มีสองไฟล์ตรงชุดและอายุครบ 30 วันตาม mtime ของ directory คงชุดล่าสุดเสมอ ก่อนเปิดใช้จริงต้องทดสอบ ACL และการกู้ key จากผู้ควบคุมอีกคน

### INFRA-07 WAL และ PITR

ใช้ [Compose overlay](../../compose.reliability.yml) คู่กับ compose.production.yml และไฟล์ release ภายนอก repo เพิ่ม PILOT_REDIS_IMAGE ที่ระบุ digest เช่นเดียวกับ image อื่น ตรวจ preflight ด้วย `stack(env, project, true).preflight()` ใน scripts/production.mjs ใช้ชื่อ project คงที่และคำสั่ง Compose ที่รวมทั้งสองไฟล์ตลอดอายุระบบ ตรวจการตั้งค่าโดยไม่พิมพ์ secret

```sh
dc() { docker compose --env-file /secure/release.env -p storepilot-production -f compose.production.yml -f compose.reliability.yml "$@"; }
dc config --quiet
dc up -d --wait backend frontend backup
dc up -d --no-deps --wait gateway
dc exec -T -u postgres postgres sh /pitr.sh base
dc exec -T postgres psql -U pilot_admin -d pilot -c 'SELECT last_archived_wal,last_archived_time,failed_count,last_failed_wal FROM pg_stat_archiver'
```

ตั้งเวลา base ทุก 01:15 UTC และตรวจด้วย pg_verifybackup ก่อนเปิดให้ใช้ เก็บ base กับ WAL แยกจาก PGDATA ใน volume wal ระวังว่าข้อมูลกายภาพนี้อ่านได้โดยผู้มีสิทธิ์บน host ให้เข้ารหัสดิสก์และจำกัดสิทธิ์ ห้ามส่งผ่านช่องทางคัดลอกคู่ไฟล์ GPG ค่า archive_timeout 60 วินาทีอาจสร้าง WAL ขนาด 16 MiB ถึง 1,440 ชุดต่อวันในกรณีมีการเขียนเล็กน้อยต่อเนื่อง คิดเป็น 22.5 GiB ต่อวัน บวกขนาดฐานรายวัน งานเขียนหนักอาจสูงกว่านี้ วัดจริงด้วย du และ pg_stat_archiver แจ้งเตือนเมื่อ failed_count เพิ่มหรือพื้นที่ถึง 80% ยังไม่มีการลบ WAL อัตโนมัติ DBA ต้องยืนยันช่วงที่กู้ได้จาก base ที่เก็บไว้ก่อนตัดข้อมูลเก่า ห้ามลบตามอายุอย่างเดียว

กู้ลง volume ว่างที่สร้างใหม่เท่านั้น ใช้ PostgreSQL digest และ major version เดิม ระบุ BASE และ TARGET จากเหตุการณ์จริง พร้อม WAL ต่อเนื่องเลยเวลาที่ต้องการ หยุดทันทีหากไม่ได้ถึง target

```sh
# Set PG_IMAGE to the pinned digest and NEW_DATA to a new, unused volume name.
docker volume create "$NEW_DATA"
docker run --rm --network none -v storepilot-production_wal:/archive:ro -v "$NEW_DATA:/var/lib/postgresql/data" -v "$PWD/scripts/pitr.sh:/pitr.sh:ro" "$PG_IMAGE" sh -ec 'chown postgres "$PGDATA" && exec su-exec postgres sh /pitr.sh restore "$1" "$2"' restore "$BASE" "$TARGET"
docker run -d --network none --name pilot-replay -v storepilot-production_wal:/archive:ro -v "$NEW_DATA:/var/lib/postgresql/data" "$PG_IMAGE"
docker exec pilot-replay psql -U pilot_admin -d pilot -c 'SELECT pg_is_in_recovery(),pg_last_xact_replay_timestamp()'
```

ตรวจว่าออกจาก recovery แล้ว ตรวจรายการทั้งสองฝั่งของจุดตัด เช่น order ID ก่อนและหลัง TARGET ตรวจ uploads ให้ตรงช่วงเวลา ก่อนสลับบริการ อย่าข้าม WAL ที่หายไป

### INFRA-08 และ 09 การเพิ่มจำนวนบริการและสลับรุ่น

- JWT ใช้ secret ร่วมกันและตรวจ session ใน PostgreSQL ทั้งสอง process ใช้ Redis ใน network ภายในร่วมกัน ส่ง event เพื่อล้าง cache สถิติบนอีกเครื่อง งาน background ใช้ dedupeKey และ FOR UPDATE SKIP LOCKED ในฐานเดียวกัน worker ฝังใน API ใช้ pool เดียวกัน concurrency 2 ต่อ process กำหนด pool 5 ต่อ API หรือ worker อิสระ สำรอง 20 connections ทุกครั้ง หากเพิ่ม worker แยกต้องรวมใน capacity() ก่อนใช้งาน
- ตัวควบคุมรับ RPS กับเวลาจากรอบปรับขนาดล่าสุดเป็น ms จากระบบวัดภายนอก เรียกเป็นลำดับทีละรอบ เพิ่มเมื่อ ≥10 ลดเมื่อ ≤3 คงจำนวนเดิมเมื่อยังไม่ครบ 60 วินาที จำกัด 1 หรือ 2 ชุด ค่าเริ่มต้นนี้ใช้กับการซ้อม ต้องปรับตาม SLO ของ production ตัวอย่าง `node scripts/slots.mjs /secure/release.env storepilot-production scale 12 90000` ลดขนาดโดยส่งไป slot 1 ก่อนแล้วรอ 32 วินาที อย่ารันตัวปรับขนาดพร้อมกับการ deploy
- เริ่มจาก slot 1 ที่ healthy ทำเฉพาะ migration ที่รุ่นเก่าอ่านได้ เช่นเพิ่ม nullable column หลีกเลี่ยงการเปลี่ยนชื่อหรือลบ column จนพ้นช่วง rollback เตรียมไฟล์ candidate ที่เปลี่ยนเฉพาะ digest API และ web ใช้ schema, secret, network และชื่อ project เดิม ตรวจว่า image อยู่ในเครื่องแล้ว รัน migrate และ grants แบบ one-shot ก่อน stage หากจำเป็น
- ใช้คำสั่งต่อไปนี้แยกตามจังหวะ ตรวจ login, readiness, SSE และ error rate ทุกครั้งก่อนเดินหน้า เก็บรุ่นเดิมไว้ระหว่างช่วง rollback ตัวสลับตรวจทั้ง API และเว็บก่อนทดสอบ nginx -t แล้ว reload อย่างนุ่มนวล จำกัด drain 30 วินาที ให้ client เชื่อม SSE ใหม่และโหลดข้อมูลปัจจุบัน ห้าม retry การเขียนแบบไม่ตรวจสถานะ

```sh
node scripts/slots.mjs /secure/candidate.env storepilot-production stage
node scripts/slots.mjs /secure/candidate.env storepilot-production route 2
# Roll back if any gate fails
node scripts/slots.mjs /secure/release.env storepilot-production route 1
```

การซ้อมใช้ digest เดียวกันทั้งสอง slot และ schema ที่เพิ่มคอลัมน์ในฐานทดสอบ การทดสอบนี้ยังไม่ครอบคลุม compatibility ของ release คู่ใด ๆ ในอนาคต การตรวจสุขภาพเป็นด่านก่อนสลับและมี healthcheck ของ Compose ยังไม่มีตัวควบคุม failover ต่อเนื่องเมื่อเครื่องหลักล่ม

### INFRA-10 คู่มือกู้ระบบ

1. ผู้บัญชาการเหตุการณ์หยุดการเขียนและกัน source ออกจาก traffic บันทึกเวลา เลือก snapshot สมบูรณ์ล่าสุด ตั้งเป้าอายุ snapshot ≤26 ชั่วโมงและ RTO ในห้องทดสอบ <180 วินาที เครื่องจริงต้องเผื่อเวลาจัดหา host และ image ด้วย ห้ามเปิดเขียนพร้อมกันสองฝั่ง
2. ฝ่าย platform เตรียมเครื่องสะอาด โหลด release ตาม digest และไฟล์ประกอบจาก revision เดิม เปลี่ยน admin/app password กับ JWT ใหม่ ประสานผู้ดูแล key เพื่อใช้ BACKUP_PASSWORD เดิมเฉพาะขั้นตอน restore แล้วเปลี่ยนกลับเป็น key สำหรับรอบสำรองใหม่ ตรวจว่า project ใช้ volume ว่าง ห้ามเปิด API หรือ migrate ก่อน restore
3. ใช้ฟังก์ชัน dc ด้านบนบนเครื่องใหม่ กำหนด PAIR เป็น absolute path ของ directory หนึ่งชุดที่ตรวจแล้ว ใช้ไฟล์ release ชั่วคราวที่จำกัดสิทธิ์สำหรับ key กู้คืน

```sh
dc up -d --wait postgres
dc run --rm --no-deps -T -v "$PAIR:/pair:ro" -v storepilot-production_uploads:/recovered -v "$PWD/scripts/restore-pair.sh:/restore.sh:ro" --entrypoint sh backup /restore.sh
# Switch back to the normal release secrets before starting services.
dc up -d --wait backend frontend
dc up -d --wait --no-deps gateway
```

4. DBA เทียบจำนวนและยอดรวม order COMPLETED, จำนวนแถวและยอดสินค้ารายสาขา, ledger และไฟล์ภาพกับหลักฐานก่อนเกิดเหตุ ตรวจ login ด้วย session ใหม่ หาก checksum, key, WAL, schema หรือยอดใดไม่ตรงให้หยุดและเก็บหลักฐาน ใช้ volume ว่างชุดใหม่สำหรับการลองอีกครั้ง
5. ฝ่าย platform เปิด traffic ไปยังชุดที่ตรวจแล้ว สังเกต 5xx, p95, SSE และสถานะรายการค้าง หากมี error หรือยอดคลาดเคลื่อนให้ปิดเขียนและย้อน route ไปยัง slot ล่าสุดที่ตรวจแล้วบนฐานที่กู้ ห้ามชี้กลับฐานเก่าที่ไม่ทันการเขียน จากนั้นเปิด backup และซ้อมตรวจการกู้ซ้ำ
6. งานต่อเนื่องคือซ้อมบนเครื่องอีกแห่ง วัดเวลารวมดึง image, กู้ key จากผู้ถือกุญแจจริง, ตรวจ alarm ที่ปลายทาง, สลับ external ingress และบันทึก RPO/RTO ใหม่ เก็บผลแยกจาก local drill
