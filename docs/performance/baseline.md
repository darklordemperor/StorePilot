# บันทึกการปรับประสิทธิภาพ StorePilot รอบแรก

[ผลรอบถัดไปและวิธีรัน PERF-01 ถึง PERF-05](perf-01-05.md)

26 ธันวาคม 2026 • Windows 11 • Intel Core i5-12400F • Node 24.18.0 • Prisma 7.7.0 • PostgreSQL 16 Alpine บน Docker

เทียบ working tree เดียวกันที่มีงานเดิมค้างอยู่หลายไฟล์ อ้างอิง [ขอบเขตงานและเกณฑ์ปิดงาน](../../TASKS.md#performance-optimization-and-scalability) งาน 01–05 ยังเปิดอยู่ งาน 06–10 อยู่ในแผน ไม่มีการแก้ schema หรือ seed ของระบบหลัก

## วิธีวัดซ้ำจาก root ใน PowerShell

```powershell
npm.cmd run verify
npm.cmd run openapi:check
node scripts/perf-bundle.cjs
Push-Location nestbackend
try { node perf-products.cjs } finally { Pop-Location }
```

ต้องติดตั้ง dependencies ตาม lockfile และเปิด Docker ก่อน verify จะสร้าง Prisma Client และ production builds ใหม่ สคริปต์สินค้าใช้ dist ล่าสุด สร้าง PostgreSQL แยกที่พอร์ตสุ่มบน loopback ตั้ง DATABASE_URL ภายใน process ทดสอบเท่านั้น ใช้ db push ใน container ชั่วคราว และหยุด container ด้วย finally ตรวจแล้วว่า container รอบวัดถูกลบ สคริปต์ bundle อ่าน manifest ภายใน Next.js จึงต้องตรวจรูปแบบไฟล์อีกครั้งเมื่ออัปเกรด

## PERF-01 ถึง PERF-03 — รายการสินค้า

[ชุดทดลอง](../../nestbackend/perf-products.cjs) สร้างร้าน 1 แห่ง หมวด 1 หมวด สินค้า 10,000 รายการ สาขา 50 แห่ง และยอดคงเหลือ 500,000 แถว แต่ละสาขามี 2 ชิ้นต่อสินค้า อ่านหน้าแรก 50 รายการแบบต่อเนื่องครั้งละคำขอ สลับลำดับวิธีเดิมและใหม่ อุ่นระบบวิธีละ 5 ครั้ง เก็บวิธีละ 50 ครั้ง ใช้ลำดับ 25 และ 48 ของเวลาที่เรียงแล้ว ตรวจผลทุกครั้งว่ามี 50 รายการและยอดรวมรายการละ 100 ชิ้น

วิธีเดิมจำลอง Prisma query และ reduce ก่อนแก้ในสคริปต์ วิธีใหม่เรียก ProductsService.findAll ที่ build แล้วโดยตรง เวลารวมการอ่านข้อมูลกับการแปลงผลใน service แยกจากการ serialize และ gzip วัดขนาดจาก JSON array ไม่มี HTTP headers หรือ auth ข้อมูลสังเคราะห์ซ้ำกันสูงจึงบีบอัดได้มาก

| ตัววัด | เดิม | ใหม่ | ลดลง |
|---|---:|---:|---:|
| JSON (bytes) | 39,039 | 22,689 | 41.9% |
| gzip จำลอง (bytes) | 992 | 786 | 20.8% |
| P50 (ms) | 9.48 | 8.84 | 6.7% |
| P95 (ms) | 11.57 | 10.72 | 7.4% |

ผลเป็นการทดลองรอบเดียว เครื่องมีงานอื่นทำงานร่วมด้วย ความต่างด้านเวลาอาจผันผวน ต้องทำซ้ำภายใต้โหลดจริงก่อนสรุปผลด้าน latency

- PERF-02 ใน products.service.ts เลือกเฉพาะ store.id/name/code และ category.id/name สำหรับรายการสินค้า ปรับ Product ใน nextjsfrontend/lib/api.ts ให้ตรงกัน รายละเอียดยังคงใช้ query เดิม ผู้ใช้ API ภายนอกที่อ่านข้อมูลอื่น เช่น store.createdAt จากรายการต้องตรวจสอบก่อนปล่อย OpenAPI ผ่านการตรวจความสอดคล้องของไฟล์ แต่ไม่ได้พิสูจน์ว่า client ภายนอกเข้ากันได้
- PERF-03 เปลี่ยนจากส่งยอดสาขา 2,500 แถวมาบวกใน Node เป็น groupBy ตาม productId เฉพาะ ID ในหน้า ผลรวมไม่เกิน 50 แถว คืนค่า 0 หากไม่มียอด และข้าม query ถ้าหน้าว่าง ไม่มีการเขียน stock หรือ ledger
- EXPLAIN ANALYZE ของ SQL จำลองการเลือกหน้าและรวมยอดใช้ InventoryStock_productId_branchId_key แบบ Index Scan 50 รอบ รอบละ 50 แถว เวลารวม 3.701 ms ส่วน Product อ่าน 10,000 แถวแบบ sequential scan แล้ว top-N sort จึงยังต้องวัดหลายร้านและหน้าลึกก่อนตัดสินใจเพิ่ม index แผนนี้เป็น SQL ตัวแทน Prisma จริงแยก query
- products.service.spec.ts ตรวจ projection, ขอบเขต ID, ผลรวม, กรณีไม่มียอด และหน้าว่าง ยังต้องทดสอบ API อื่น ข้อมูลหลายร้าน และคำขอพร้อมกัน

## PERF-04 — การบีบอัด

เปลี่ยน compression.middleware.ts จากดัก res.send และบีบอัดแบบ synchronous มาใช้ compression 1.8.2 พร้อม types และ lockfile ให้ไลบรารีจัดการ stream และการเลือก encoding ตั้ง threshold 1,024 bytes สำหรับ body ที่ทราบขนาด ข้ามเส้นทาง events/stream และ MIME text/event-stream ไม่มีการแก้ Nginx

scale.spec.ts เปลี่ยนจาก mock เป็น HTTP ผ่าน Express และ Supertest ตรวจการถอด JSON, gzip, Brotli, br;q=0, Vary, response เล็ก และ SSE ยังไม่ได้เทียบ CPU, event loop lag, proxy และ throughput ระหว่างโหลดพร้อมกัน

## PERF-05 — JavaScript ตาม route

build ก่อนแก้ด้วย npm.cmd --workspace nextjsfrontend run build และหลังแก้ผ่าน verify ใช้ [สคริปต์เดียวกัน](../../scripts/perf-bundle.cjs) รวมไฟล์ที่ไม่ซ้ำใน entryJSFiles ของ page แล้ว gzip ทีละไฟล์ แยก OrderDetailsPanel ด้วย next/dynamic เมื่อเลือกคำสั่งซื้อ มี FormSkeleton ระหว่างรอ คง NewOrderEditor ซึ่งใช้ตั้งแต่เปิดหน้าไว้ตามเดิม

| Route | bytes ก่อน | bytes หลัง | gzip ก่อน | gzip หลัง |
|---|---:|---:|---:|---:|
| Dashboard | 234,480 | 234,202 | 65,577 | 65,533 |
| Products | 252,958 | 252,680 | 70,914 | 70,858 |
| Sales orders | 273,732 | 263,387 | 77,156 | 75,783 |
| Branch performance | 227,941 | 227,663 | 64,331 | 64,217 |

Sales orders ลด 10,345 bytes หรือ 3.8% ก่อนบีบอัด และ 1,373 bytes หรือ 1.8% เมื่อ gzip ยังต่ำกว่าเป้าหมาย 20–30% ตัวเลขไม่รวม runtime ทุกส่วนและการโหลดเมื่อเปิด panel ต้องตรวจ Network ใน browser, เวลาเปิดครั้งแรก, focus, error และ Core Web Vitals เพิ่มเติม

## ผลตรวจและงานค้าง

- ชุดทดสอบเฉพาะ 14/14 ผ่าน ต่อมา npm.cmd run verify ผ่านทั้ง generate, typecheck, lint, backend 312/312, frontend 23/23, builds และ docker compose config
- npm.cmd run openapi:check ผ่าน ทดสอบ benchmark สำเร็จหลังเปลี่ยนจาก ts-node ที่หา generated Prisma imports ไม่เจอมาใช้ dist ที่ build แล้ว
- ยังไม่มี k6, Lighthouse, browser E2E, Sonar หรือการวัด HTTP ผ่าน proxy ในรอบนี้ ขั้นถัดไปคือเก็บ baseline ของเส้นทางจริงด้วยข้อมูลหลายร้านและเปรียบเทียบ direct/proxy โดยใช้ workload เดียวกัน
