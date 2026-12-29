# QUAL-01 · ผลตรวจความซับซ้อนของ StorePilot

29 ธันวาคม 2026 · [รายการงาน](../../TASKS.md) · [ข้อมูลรายไฟล์และทุกจุดเกินเกณฑ์](qual-01.json)

## ก่อนและหลัง

ก่อนตรวจ โครงการมีผล coverage และ duplication แต่ยังไม่มีค่าความซับซ้อนรายฟังก์ชันที่วัดซ้ำด้วยคำสั่งเดียว หลังตรวจมีรายการเรียงตามคะแนนแยกสองฝั่ง พร้อม path บรรทัด คอลัมน์ และ digest ของไฟล์ที่ตรวจ งานนี้ยังไม่ได้แยกฟังก์ชัน จึงไม่มีตัวเลขอ้างว่าความซับซ้อนลดลง

| ขอบเขต | ไฟล์ | หน่วยที่วัด | P95 | สูงสุด | คะแนน > 20 | ไฟล์ > 500 บรรทัด |
|---|---:|---:|---:|---:|---:|---:|
| NestJS | 224 | 1,276 | 8 | 46 | 3 ใน 2 ไฟล์ | 6 |
| Next.js | 118 | 1,665 | 10 | 80 | 25 ใน 23 ไฟล์ | 7 |

ทั้งสองฝั่งรวม 28 จุดใน 25 ไฟล์ มี 5 จุดเกิน 40 คะแนน ความยาวไฟล์เป็นอีกตัวชี้วัดหนึ่ง เช่น [i18n.ts](../../nextjsfrontend/lib/i18n.ts) ยาว 1,921 บรรทัดแต่ไม่มีฟังก์ชันที่กฎนี้นับ จึงไม่มีเหตุให้จัดเป็นงานเร่งด่วนจากจำนวนบรรทัดเพียงอย่างเดียว

## ลำดับงานที่แนะนำ

| จุดตรวจ | คะแนน | สิ่งที่ควรแยกและพฤติกรรมที่ต้องทดสอบก่อนแก้ |
|---|---:|---|
| [SalesOrdersService.create](../../nestbackend/src/sales-orders/sales-orders.service.ts#L113) | 46 | เริ่ม QUAL-02 ที่ callback ของ transaction แยกการคำนวณยอดและการตรวจข้อมูลออกจากขั้นบันทึก คง transaction เดียว ทดสอบส่งซ้ำด้วย idempotency key และจำนวนสินค้าคงเหลือ |
| [UsersService.update](../../nestbackend/src/users/users.service.ts#L114) | 31 | แยกเงื่อนไขการแก้สิทธิ์ ตรวจคนละร้าน การเปลี่ยน role และผลต่อ session |
| [SalesOrdersService.update](../../nestbackend/src/sales-orders/sales-orders.service.ts#L1193) | 22 | แยกกฎเปลี่ยนสถานะ คง row lock และตรวจว่าการยกเลิกคืน stock ครั้งเดียว |
| [ProductsPage](../../nextjsfrontend/app/dashboard/products/page.tsx#L56) | 80 | เริ่ม QUAL-03 จากฟอร์มสร้างและแก้ไข แยกการจัดการภาพและหมวดหมู่ ตรวจการกรองและ cache หลังบันทึก |
| [NewOrderEditor](../../nextjsfrontend/app/dashboard/sales-orders/new-order-editor.tsx#L73) | 76 | แยกการสแกนสินค้าและการชำระเงิน ตรวจยอด ส่วนลด และกรณีส่งซ้ำ |
| [CustomersPage](../../nextjsfrontend/app/dashboard/customers/page.tsx#L26) และ [SettingsPage](../../nextjsfrontend/app/dashboard/settings/page.tsx#L42) | 51 ต่อหน้า | แยกแต่ละฟอร์มและสถานะบันทึก ตรวจสิทธิ์และข้อความผิดพลาดทั้งสองภาษา |

## วิธีวัดซ้ำ

ใช้ working tree ของ feat/phase8-operations-insights บนฐาน 798d64f รวมงานที่ยังไม่ commit ใช้ digest ใน JSON ระบุชุดข้อมูลจริง การ checkout เฉพาะ commit ฐานจะได้โค้ดคนละชุด

- ใช้ ESLint 9.39.5 กฎ complexity แบบ classic ผ่าน typescript-eslint นับเส้นทางตัดสินใจของฟังก์ชัน รวม callback และหน่วยแฝงของ class initializer หรือ static block แยกกัน ไม่รวมโปรแกรมระดับบนสุด ค่า P95 ใช้ลำดับที่ปัดขึ้นจาก 95% ของจำนวนหน่วย ค่านี้เป็น cyclomatic complexity ต่างจาก cognitive complexity ของ Sonar
- ตรวจ .ts และ .tsx ใน nestbackend/src, nextjsfrontend/app, components, lib และ proxy.ts ข้ามโค้ด generated ไฟล์ประกาศชนิด และชุดทดสอบ นับบรรทัดรวมคอมเมนต์กับบรรทัดว่าง เกณฑ์ 20 และ 500 เป็นค่าเริ่มต้นสำหรับตรวจทาน ยังไม่มีการเพิ่มด่าน CI
- รันจาก root หลังติดตั้ง dependencies ตามโครงการ สคริปต์ตรวจตัวอย่าง TS ที่มีทางเลือกได้ 2, TSX แบบตรงได้ 1 และปฏิเสธตัวอย่างที่ parse ไม่ได้ก่อนอ่านไฟล์จริง

```powershell
node scripts/complexity-audit.mjs --check
```

ใช้คำสั่งโดยไม่มี flag เพื่อดู JSON ปัจจุบัน ใช้ --write เมื่อตั้งใจเปลี่ยน baseline เท่านั้น การตรวจ --check เทียบทั้งเนื้อหารายงานและ digest ดังนั้นการแก้ข้อความที่ไม่เปลี่ยนคะแนนก็ทำให้ผลต่างได้ เมื่อทำ QUAL-02 หรือ QUAL-03 ให้เปรียบเทียบคะแนนสูงสุด จำนวนจุดเกินเกณฑ์ และผลทดสอบพฤติกรรมเดิมก่อนอัปเดต baseline

## หลักฐานการตรวจในเครื่อง

รันทีละคำสั่งด้วยหนึ่ง logical CPU และ BelowNormal วัด CPU รวมเครื่องและ RAM ว่างเป็นช่วงประมาณหนึ่งวินาที ค่าสูงสุดที่เก็บได้อาจไม่ครอบคลุมช่วงสั้นกว่ารอบเก็บข้อมูล

| คำสั่ง | เวลา | CPU สูงสุด | RAM ว่างต่ำสุด | ผล |
|---|---:|---:|---:|---|
| --write | 6.728 วินาที | 64.6% | 13.48 GiB | สร้าง baseline |
| --check | 6.561 วินาที | 77.1% | 13.46 GiB | ผลตรงทุกไฟล์ |
| verify ปิด --fix ชั่วคราว | 120.684 วินาที | 84.8% | 10.03 GiB | หยุดที่ Prettier 65 จุด มี warning 1 จุด |
| npm.cmd run verify ตามปกติ | 252.590 วินาที | 97% | 11.22 GiB | ผ่าน 72 suites ของ backend รวม 373 ข้อ และ frontend 31 ข้อ |

คำสั่งมาตรฐานผ่าน typecheck, lint (เหลือ 1 warning), build ทั้งสองฝั่งและ Compose config ใช้ Jest --runInBand และ Node --test-concurrency=1 ระหว่าง verify มีตัวอย่าง CPU สูงถึง 97% แต่ไม่เข้าเกณฑ์หยุดที่ CPU ≥ 85% ต่อเนื่อง 5 ตัวอย่างหรือ RAM ว่างต่ำกว่า 8 GiB

การปิด --fix ในรอบแรกทำให้เห็น formatting เดิมใน Prisma ที่สร้างใหม่และไฟล์ pagination-query.dto.ts กับ image-upload.util.ts คืนคำสั่ง lint เดิมก่อนรอบมาตรฐาน จากนั้นตรวจว่าผล Prettier ของโค้ดเดิมกับหลังรันตรงกันก่อนคืนสองไฟล์ให้เหมือนก่อนทำงาน ดังนั้นการรัน lint โดยปิด --fix ยังอาจแจ้งปัญหารูปแบบเดิมได้ ไม่ได้แก้ source ของแอปใน QUAL-01 ไม่ได้รัน SonarQube หรือส่งขึ้น CI

หลังคืนไฟล์ รัน --check ซ้ำใน 6.474 วินาที CPU สูงสุด 68.1% RAM ว่างต่ำสุด 15.52 GiB รายงานและ digest ตรงกับ baseline ทั้งสองฝั่ง
