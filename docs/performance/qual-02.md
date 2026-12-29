# QUAL-02 · แยกงานของ SalesOrdersService และ UsersService

29 ธันวาคม 2026 · [รายการงาน](../../TASKS.md) · [ผลก่อนแก้](qual-01.json) · [ผลหลังแก้และทรัพยากรเครื่อง](qual-02.json)

## ผลก่อนและหลัง

ใช้โค้ดในเครื่องบน feat/phase8-operations-insights ฐาน 798d64f รวมงานที่ยังไม่ commit ใช้เกณฑ์จาก QUAL-01 เนื่องจากยังไม่มีรายการ QUAL-02 ใน TASKS.md ก่อนเริ่มงาน ตรวจฟังก์ชันที่เกิน 20 ทั้งสามจุดและไฟล์ที่แยกออกมาด้วยกฎ ESLint complexity แบบ classic รุ่น 9.39.5 เหมือนเดิม

| ตัววัด | ก่อน | หลัง |
|---|---:|---:|
| จำนวนไฟล์ backend ที่ตรวจ | 224 | 232 |
| หน่วยที่วัด | 1,276 | 1,297 |
| คะแนน P95 | 8 | 8 |
| คะแนนสูงสุดทั้ง backend | 46 | 19 |
| จำนวนจุดที่เกิน 20 | 3 | 0 |
| ไฟล์ backend ที่ยาวเกิน 500 บรรทัด | 6 | 5 |
| SalesOrdersService | 1,531 บรรทัด | 481 บรรทัด |
| คะแนนสูงสุดใน SalesOrdersService | 46 | 18 |
| UsersService | 268 บรรทัด | 280 บรรทัด |
| คะแนนสูงสุดใน UsersService | 31 | 13 |

ไฟล์หลักของใบขายสั้นลง 1,050 บรรทัด (68.6%) แต่รวมไฟล์ใหม่ 8 ไฟล์แล้วมี 1,723 บรรทัด เพิ่มขึ้น 192 บรรทัดจาก import การประกาศชนิดข้อมูล ฟังก์ชัน และเมธอดที่ส่งต่องาน จึงวัดผลที่จำนวนจุดตัดสินใจต่อฟังก์ชันและความชัดเจนของขอบเขตแต่ละไฟล์ จำนวนบรรทัดรวมไม่ได้ลดลง ส่วน frontend มี digest เดิมทั้งชุด

## รายละเอียดการเปลี่ยนแปลง

[SalesOrdersService](../../nestbackend/src/sales-orders/sales-orders.service.ts) ยังคงเป็นจุดเรียกจาก controller และเป็นผู้เริ่ม Prisma transaction เดิม การตรวจคำขอซ้ำเกิดก่อนสร้างใบขาย การบันทึกกิจกรรมยังอยู่ใน transaction และการส่ง event สำเร็จยังเกิดหลัง commit สำหรับใบขายใหม่ที่เสร็จสมบูรณ์ การอัปเดตสถานะยังล็อกแถวก่อนอ่าน ใช้ผลตรวจการเปลี่ยนสถานะเดียวกันสำหรับการบันทึกกิจกรรม

| ไฟล์ที่แยก | หน้าที่ | บรรทัด | คะแนนสูงสุด |
|---|---|---:|---:|
| [create-sale.ts](../../nestbackend/src/sales-orders/create-sale.ts) | ตรวจ idempotency key และ request hash ตรวจร้าน สาขา ลูกค้า สินค้า คิดยอดต่อบรรทัดและสร้างใบขาย | 201 | 8 |
| [sale-pricing.ts](../../nestbackend/src/sales-orders/sale-pricing.ts) | ล็อกโปรโมชัน ตรวจสิทธิ์ใช้แต้ม ภาษี ยอดแยกชำระ และบัตรของขวัญ | 186 | 14 |
| [sale-fulfillment.ts](../../nestbackend/src/sales-orders/sale-fulfillment.ts) | ตัดและคืนสต็อกผ่าน InventoryDomainService ปรับสถิติ แต้ม บัตร และ webhook | 164 | 8 |
| [sale-stock.ts](../../nestbackend/src/sales-orders/sale-stock.ts) | แปลงชุดสินค้าเป็นรายการส่วนประกอบก่อนตัดหรือคืนสต็อก | 50 | 11 |
| [sale-gift-cards.ts](../../nestbackend/src/sales-orders/sale-gift-cards.ts) | ตรวจบัตรของร่าง ตัดยอด คืนเครดิต และออกบัตรจากการคืนเงิน | 173 | 6 |
| [edit-sale-draft.ts](../../nestbackend/src/sales-orders/edit-sale-draft.ts) | ล็อกใบขาย ตรวจรุ่นร่างและสิทธิ์ลบรายการ คำนวณราคาใหม่ | 134 | 13 |
| [sale-queries.ts](../../nestbackend/src/sales-orders/sale-queries.ts) | อ่านรายการ สรุป รายงาน ใบเสร็จ และ CSV พร้อมข้อจำกัดข้อมูลลูกค้าเดิม | 304 | 10 |
| [sale-selects.ts](../../nestbackend/src/sales-orders/sale-selects.ts) | รวม Prisma include และชนิดข้อมูล ใช้ PUBLIC_USER_SELECT | 30 | 0 |

[UsersService](../../nestbackend/src/users/users.service.ts) ใช้การตรวจร้านของสาขาร่วมกันตอนสร้างและแก้ไข ใช้การตรวจเจ้าของคนสุดท้ายร่วมกันเมื่อแก้ไขหรือลบ แยกการล้างข้อมูลเข้าสู่ระบบและการบันทึกกิจกรรมออกจาก callback โดยยังล็อกผู้ใช้ด้วย FOR UPDATE ภายใน transaction เดียว การเปลี่ยน role อย่างเดียวยังคง session ตามเดิม ส่วนการแบนหรือเปลี่ยนรหัสผ่านเพิกถอน refresh token ที่ยังใช้งานอยู่ ไม่มีการเปลี่ยน schema, DTO, endpoint หรือ frontend

## การตรวจพฤติกรรม

เพิ่มสองกรณีก่อนเริ่ม refactor แล้วรันชุดเดียวกันซ้ำทั้งสองฝั่ง

- [sales-orders.service.spec.ts](../../nestbackend/src/sales-orders/sales-orders.service.spec.ts) ตรวจราคา 3.3333 จำนวน 3 ชิ้น ยอดบรรทัด 10.00 เมื่อจ่าย 9.00 ต้องปฏิเสธก่อนสร้างรายการขาย ตัดสต็อก หรือบันทึกกิจกรรม
- [users.service.spec.ts](../../nestbackend/src/users/users.service.spec.ts) ตรวจการเลือกสาขาของร้านอื่นพร้อมคำขอแบน ต้องปฏิเสธก่อนแก้บัญชี เพิกถอน session หรือเขียนกิจกรรม

| ชุด | ก่อน | หลัง |
|---|---:|---:|
| Jest 5 suites | 47/47 ใน 9.303 วินาที | 47/47 ใน 7.009 วินาที |
| PostgreSQL 5 suites | 58/58 ใน 89.150 วินาที | 58/58 ใน 67.268 วินาที |

เวลาในตารางมาจากการรันครั้งเดียวต่อรอบ ไม่ใช้ยืนยันว่า API เร็วขึ้น เวลาฐานข้อมูลนับเฉพาะขั้น database การตรวจแต่ละครั้งใช้ PostgreSQL ชั่วคราวแยกชุด จำกัด 0.5 CPU และ 512 MiB เปิด loopback พอร์ตสุ่ม ใช้ migration เดิม ตรวจ cleanup=true ทั้งสองครั้ง ใช้ขั้น prepare และ teardown จาก [security-check.mjs](../../scripts/security-check.mjs) กับชุด E2E ด้านล่าง ไม่มีการใช้ฐานข้อมูลของร้านจริง

[การส่งใบขายซ้ำ](../../nestbackend/test/sale-lifecycle.e2e-spec.ts#L350) ส่ง 5 คำขอที่ซ้อนกันภายในเทสต์เดียว ตรวจว่าได้ใบขายเดียว สต็อกลดครั้งเดียว ยอดบัตรลดครั้งเดียวและมี webhook เดียว ชุดอื่นครอบคลุมการคืนบางส่วน การยกเลิก การแยกร้าน การเข้าสู่ระบบ และการรีเซ็ตรหัสผ่าน

### วิธีตรวจซ้ำ

รันทีละคำสั่งจาก root สำหรับ E2E ให้ตั้ง STOREPILOT_TEST_DATABASE_URL เป็น PostgreSQL ชั่วคราวที่ลง migration แล้วและมีชื่อฐานลงท้ายด้วย _test

```powershell
npm.cmd --workspace nestbackend run test -- --runInBand sales-orders.service.spec users.service.spec sale-totals.spec sales-refund-plan.spec draft-payments.spec
npm.cmd --workspace nestbackend run test:e2e -- --runInBand stock-order-concurrency.e2e-spec sale-lifecycle.e2e-spec store-isolation.e2e-spec sign-in.e2e-spec password-reset.e2e-spec
npm.cmd run verify
node scripts/complexity-audit.mjs
```

รักษา qual-01.json ไว้เป็นข้อมูลก่อนแก้ การใช้ --check เดิมจะเทียบกับ QUAL-01 จึงคาดว่าจะพบความแตกต่าง หลังแก้ให้เทียบ summary และ digest ของ backend กับ qual-02.json

## การตรวจทั้งโครงการและทรัพยากรเครื่อง

- npm.cmd run verify ผ่านในเครื่อง รวม typecheck, lint (0 errors, 1 warning), backend 375/375 ใน 72 suites, frontend 31/31, build ทั้งสองฝั่งและ Docker Compose config จาก QUAL-01 ที่ผ่าน 373 และ 31 ตามลำดับ จำนวน backend เพิ่ม 2 ข้อจาก regression tests ข้างต้น ชุด 47 ข้อเป็นส่วนหนึ่งของ 375 ข้อ
- npm.cmd run openapi:check หลัง build ผ่าน ผลวัดความซับซ้อนก่อนและหลัง verify ตรงกันทุกไฟล์ คืนรูปแบบเดิมของ image-upload.util.ts และ pagination-query.dto.ts ที่ lint จัดรูปแบบอัตโนมัติหลังตรวจผล Prettier ตรงกัน
- ใช้หนึ่ง logical CPU กับ BelowNormal สำหรับคำสั่งในเครื่อง รันทีละชุด Jest --runInBand และ Node --test-concurrency=1 เริ่มเมื่อ CPU ต่ำกว่า 45% และ RAM ว่างอย่างน้อย 12 GiB ครบ 10 ตัวอย่าง หยุดหาก CPU ถึง 85% ต่อเนื่อง 5 ตัวอย่างหรือ RAM ว่างต่ำกว่า 8 GiB ไม่มีรอบใดถูกหยุด ค่ารวมทั้งเครื่องเก็บช่วงประมาณ 1 วินาที เวลาในตารางรวมการเริ่มโปรแกรมและการเตรียมฐานข้อมูล แต่ไม่รวมช่วงรอให้เครื่องว่าง

| รอบ | วินาที | CPU เฉลี่ย | CPU สูงสุด | RAM ว่างต่ำสุด GiB |
|---|---:|---:|---:|---:|
| Unit ก่อน | 13.188 | 35.8% | 58.9% | 13.27 |
| PostgreSQL ก่อน | 100.064 | 52.6% | 94.3% | 11.24 |
| Typecheck | 22.265 | 43.9% | 76.1% | 12.92 |
| วัดคะแนนหลังแก้ | 8.565 | 41.4% | 48.8% | 13.40 |
| Unit หลัง | 8.261 | 36.8% | 66.4% | 13.58 |
| PostgreSQL หลัง | 75.892 | 34.0% | 72.2% | 13.19 |
| Verify | 260.620 | 34.8% | 74.9% | 10.99 |
| วัดคะแนนซ้ำ | 6.677 | 36.3% | 59.4% | 13.49 |
| OpenAPI | 5.960 | 56.8% | 91.5% | 13.76 |

ผลทั้งหมดเป็นการตรวจในเครื่อง ยังไม่ได้ commit, push, รัน GitHub Actions หรือ SonarQube สำหรับ QUAL-02 ผลของสาขา security/access-regression เป็นของงาน SEC และไม่ได้นำมานับในงานนี้
