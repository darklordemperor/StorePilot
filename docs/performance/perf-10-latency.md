# PERF-10 ปรับ P95 ของ Load, Stress และ Soak

27 ธันวาคม 2026 • เป้าหมายของรอบนี้คือ P95 ของ http_req_duration ต่ำกว่า 300 ms ในแต่ละระดับ โดยคง workload เดิม รวมคำขอที่ช้าและการเข้าสู่ระบบ ดู [ค่าก่อนแก้](measurements-10.json) และ [วิธีตั้งฐาน](perf-08-10.md)

## สิ่งที่เปลี่ยน

- เดิม JwtStrategy ดึงผู้ใช้แล้วอ่าน refresh token อีกครั้งเพื่อยืนยัน session เปลี่ยนเป็น Prisma filtered relation count ในคำสั่งผู้ใช้เดิม ใช้ activeSessionWhere เดิม ตรวจ family, เวลาหมดอายุและการเพิกถอนพร้อมสถานะบัญชีทุกคำขอ ไม่เก็บผลสิทธิ์ใน cache ตรวจ query event บน PostgreSQL ของ fixture แล้วลดจาก 2 SQL เหลือ 1 ต่อการตรวจ ตรึง Prisma ทั้งสามแพ็กเกจที่ 7.7.0
- AuthService ใช้ bcrypt 6.0.0 แบบ async ผ่าน libuv worker pool เมื่อตรวจรหัสผ่าน 2a และ 2b ทั้ง login และเปลี่ยนรหัสผ่าน เก็บ bcryptjs สำหรับ prefix เก่า เช่น 2y และการสร้าง hash เดิม คง cost 12 และการตรวจบัญชีที่ไม่มีอยู่ ตรวจ Unicode, รหัสผิดและบัญชีถูกระงับ วัดการตรวจ 4 ครั้งต่อเนื่องบน Node ในเครื่องได้ 1,332 → 1,027 ms และช่วงห่างสูงสุดของ timer ที่ตั้งไว้ 5 ms ลด 102 → 20 ms เป็นการทดลองย่อย ไม่ได้แยกผลของแต่ละการแก้ต่อ P95 ทั้งระบบ
- เพิ่ม scripts/perf-latency.mjs หลัง extended matrix ใน .github/workflows/performance.yml ตรวจบิลไม่ซ้ำ ยอด สต็อก และ P95 ทั้งสามรอบ เงื่อนไขเข้มงวดคือ 300 ms พอดีก็ไม่ผ่าน เขียน latency.json ประกอบ artifact ก่อนคืน exit code ทดสอบกับผลเก่าแล้วได้ exit 1 ทั้งสามระดับเกินงบ งาน PR ยังใช้ smoke ตามเดิม

## วิธีเทียบ

เครื่อง Windows และ Docker Desktop เดิม PostgreSQL 16 และ k6 1.0.0 API 1 container จำกัด 2 CPU และ RAM 512 MiB ใช้ image storepilot-perf:latency (bb13071840e2) ตัวสร้างโหลดและตัวรันไม่เปลี่ยน ตรวจ SHA-256 ก่อนและหลัง

- scripts/perf-stages.js — 4A581AB084A554C900D4928FA65E632EBDF99B9B5EA5288F81AEF5A9DE20B581
- scripts/perf-matrix.mjs — EA0F433B4C8201944DCBCC81BFDC78A2B179146EECAAA02C27D37E02CE835A55

Load 100 VU × 10 นาที, Stress 300 × 15 นาที, Soak 100 × 60 นาที คงเป้า 55/60/55 iterations ต่อวินาทีตามลำดับ เวลาพักเฉลี่ย 100/55, 300/60, 100/55 วินาที สุ่ม ±25% คงลำดับอ่าน 5 เส้นทาง ซื้อทุก 30 รอบ ส่งซ้ำด้วยคีย์เดิม และต่ออายุ session ตามเดิม จำนวนคำขอจริงเปลี่ยนตามเวลาตอบและการสุ่ม

เริ่มด้วย smoke → normal → load → stress → spike → soak รอบแรก Docker หยุดก่อนมีผลสรุป Soak ตรวจล่าสุดที่นาที 30 จึงตัดรอบนั้นออกทั้งหมด หลังเปิด Docker ใหม่ ฐานชั่วคราวเดิมถูกลบอัตโนมัติ จึงสร้างฐานใหม่จาก perf-data.sql เดิมและเริ่มเฉพาะ soak ใหม่เต็ม 60 นาทีด้วย image เดิม สภาวะ cache และจำนวนบิลสะสมก่อนเริ่ม Soak จึงต่างจากรอบต่อเนื่อง ภาระอื่นของเครื่องอาจเปลี่ยนระหว่างรอบ

## การตรวจสอบ

เริ่มจากเปลี่ยนชุดทดสอบให้คาดหวัง filtered count พบ 2 ข้อล้มเหลวก่อนแก้ หลังแก้ผ่าน 21/21 ข้อเฉพาะ auth และ JWT จากนั้น npm.cmd run verify ผ่าน 316 backend และ 25 frontend, OpenAPI ตรงกัน PostgreSQL E2E ผ่าน 93/93 หลังแยกเวลารันจากการเตรียมฐานและ build ช่วงแรกพบ migration error และ Windows แจ้ง paging file ไม่พอ ไม่มีการปรับค่าเครื่องหรือแก้ migration ใช้ Docker build บน Alpine ยืนยัน native dependency ทำงานได้ ยังไม่ได้รัน GitHub Actions บน runner ภายนอก

ทำซ้ำใน working tree นี้หลังติดตั้ง dependency และสร้าง Prisma client

```powershell
docker build -t storepilot-perf:latency nestbackend
$env:PERF_IMAGE = 'storepilot-perf:latency'
pwsh -File scripts/perf-run.ps1 prepare
if ($LASTEXITCODE) { throw 'Fixture failed' }
try {
  node scripts/perf-matrix.mjs smoke normal load stress spike soak
  if ($LASTEXITCODE) { throw 'Matrix failed' }
  node scripts/perf-latency.mjs
  if ($LASTEXITCODE) { throw 'Latency budget exceeded' }
} finally {
  pwsh -File scripts/perf-run.ps1 stop
}
```


## ผลก่อน → หลัง (ms)

| ระดับ | คำขอ | P50 | P95 รวม | P99 | Checkout P95 | Dashboard P95 | HTTP error | บิล | P95 ลดลง |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| load | 33320 → 34488 | 22.76 → 14.35 | 529.06 → 107.98 | 1020.0 → 419.75 | 1340.0 → 435.16 | 411.55 → 73.62 | 0 → 0 | 1044 → 1081 | 79.6% |
| stress | 56527 → 57384 | 13.76 → 14.72 | 429.13 → 177.65 | 2620.0 → 621.05 | 601.51 → 621.02 | 362.1 → 111.35 | 7 → 0 | 1748 → 1786 | 58.6% |
| soak | 195361 → 210184 | 27.71 → 7.72 | 742.24 → 27.29 | 1720.0 → 36.87 | 1310.0 → 55.46 | 642.24 → 7.52 | 0 → 0 | 6093 → 6556 | 96.3% |

ผลทั้งสามรอบผ่านเกณฑ์ P95 รวม ตัวตรวจใหม่คืน exit 0 และยอดคงเหลือทุกคู่สินค้าและสาขาตรงกับรายการเคลื่อนไหว [ข้อมูลรายรอบ](measurements-10-latency.json) การซื้อเฉพาะ Stress ช้าลง 601.51 → 621.02 ms ยังเกินเป้าย่อยเดิม 500 ms ค่าเฉพาะเส้นทางนี้ไม่ใช่เกณฑ์ P95 รวมของรอบนี้ ยังไม่ควรนำตัวเลขไปประมาณความจุ production โดยตรง โดยเฉพาะ Soak ที่เริ่มจากฐานใหม่

## ไฟล์ที่แก้ 12 ไฟล์

- nestbackend/src/auth/ — auth.service.ts, auth.service.spec.ts, jwt.strategy.ts, jwt.strategy.spec.ts
- dependency — nestbackend/package.json, nestbackend/package-lock.json, package-lock.json
- การตรวจผล — scripts/perf-latency.mjs, .github/workflows/performance.yml
- เอกสาร — TASKS.md, docs/performance/perf-10-latency.md, docs/performance/measurements-10-latency.json

รวมเฉพาะ Load, Stress และ Soak ที่จบครบ 302,056 คำขอ 9,423 บิล รวม 471,150 หน่วยเงิน HTTP error 0 บิลซ้ำ 0 ยอดสต็อกคลาดเคลื่อน 0
