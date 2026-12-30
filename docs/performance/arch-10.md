# ARCH-10 capacity validation and change log

Local run, December 2026. [Per-route distributions, checks, failed attempts and host samples](arch-10-runs.json). Database and pool baselines are in [ARCH-01](arch-01.md) and [ARCH-02](arch-02.md).

## Reproduction and scope

Use a fresh disposable PostgreSQL 18.4 database called pilot_arch10_test at 127.0.0.1 (tested port 55716). Set DATABASE_URL and STOREPILOT_TEST_DATABASE_URL to its identical connection string. Generate the pinned Prisma client, deploy migrations, seed and build nestbackend. From the repository root run each command separately.

1. Run node scripts/arch-scale.mjs base, then node scripts/arch-capacity.mjs check and node scripts/arch-capacity.mjs baseline.
2. Run node scripts/arch-scale.mjs large once. Historical sales have balancing receipts via InventoryDomainService. The 100k completed jobs measure table size only.
3. Run node scripts/arch-capacity.mjs STAGE for each row below in order. For the before comparison use the same harness with the ARCH-02 backend. Rebuild the updated backend before repeating. Writes accumulate between stages. The reporting date uses the UTC date at run time. Use the same date for matched comparisons.
4. Run node scripts/arch-reconcile.mjs for a read-only repeatable-read audit.

| Snapshot | Customers | Orders | Items | Movements | Jobs |
|---|---:|---:|---:|---:|---:|
| Small |100002|1000002|1000003|1000507|0|
| Large |250002|2000144|5000145|5001143|100001|

One branch per test store across 100 stores. HTTP traffic used a single manager store, real Nest authentication and validation on loopback, an eight-connection API pool and a single CPU affinity for the runner. Redis, job processing, throttling and business sampling were disabled. Each staggered user attempted one request every two seconds. Nine routes exercised products/inventory (30%), dashboard, order reads and checkout (15% each), CRM profile (10%), stock receipts, refunds and customer list (5% each). This measures paced local capacity. Multi-replica saturation and production throughput remain unmeasured.

## Before and after

Small baseline P95 was 164.799 ms. Growing the fixture raised it to 748.338 ms. Large smoke, baseline and load were run before tuning. The load threshold failed, so higher stages have no before measurement.

| Large fixture metric (ms) | Before | After |
|---|---:|---:|
| Smoke P95 |743.175|66.596|
| Baseline P95 |748.338|60.522|
| Load P95 |798.824|57.539|
| Load P99 |834.928|67.280|
| Dashboard load P95 |838.065|65.446|

The old branch report scanned 5,002,340 movements and fetched history for about 20,000 orders. In branch-performance.ts, correlated LATERAL scans with OFFSET 0 keep stock and cost lookups scoped to the selected branches and orders. The touched set retains earlier orders with in-window activity, including old drafts completed later and partial refunds. Cancelled and refunded orders remain eligible. The matched plan fell from about 917 to 42 ms, shared reads from 141,688 to 1,043 and history lookups to 54. Response JSON matched including tax and stock. The store-figures suite passed 17/17 including the added cross-date regression. Store isolation passed 18/18.

## Final stages

Latency in ms. CPU is host average/peak percent and RAM is minimum available GiB. The watchdog sampled every second and required ten seconds below 45% CPU with over 12 GiB free before each suite. Stop thresholds were five consecutive samples at 85% CPU or higher, or under 8 GiB free.

| Stage | VU/min | Requests | P95 | P99 | Dashboard P95 | Local event P95 | CPU | RAM |
|---|---|---:|---:|---:|---:|---:|---|---:|
| Smoke |5/1|150|66.596|106.733|66.767|59.024|12.9/41.7|24.33|
| Baseline |10/3|897|60.522|83.944|69.905|63.562|12.3/26.5|24.37|
| Load |25/5|3738|57.539|67.280|65.446|49.411|13.3/26.6|24.16|
| Stress |50/5|7474|62.728|73.342|71.560|61.988|14.8/40.6|24.03|
| Spike |100/1|2989|73.479|103.815|82.843|77.427|18.7/34.7|23.98|
| Soak |20/30|17934|61.170|72.567|69.078|62.549|12.9/36.4|24.15|
| Recovery |20/5|2988|62.898|74.403|72.908|50.770|13.1/28.8|24.09|

- The first spike scheduled a refund before a checkout was available. The harness now waits up to two seconds, charged to request latency. Use spikeFinal in place of tunedspike. The isolated rerun followed the other stages. Recovery retired one database client and measured 12.55 ms to the first read. This exercises pool replacement only.
- Across the seven accepted runs, 36,170 requests produced zero unexpected errors, 5,426 checkouts, 1,808 refunds and 1,811 stock receipts. Over 99.9% of successful pool waits fell within 50 ms in every stage. A separate read-heavy probe had 29 L1 hits in 30 reads (96.67%) per stage. Mixed traffic has no measured hit ratio.
- Reconciliation covered 2,006,735 completed/refunded orders across 100 branches including earlier trials. Zero financial findings, negative balances, duplicate keys or ledger mismatches.
- Added callback and promise tests for the timed pool. Backend coverage passed 443 tests in 96 suites, 87.56% lines overall and 100% in both new modules (pool-budget.ts and summary-orders.ts). Duplication was 0.43% across 351 files.
- Open gate: the event timer ends at the in-process SALE_COMPLETED notification. ARCH-07 must provide durable storage and replay before measuring 100,000 outbox events, delivery P95 below two seconds and zero lost committed events across recovery. GitHub Actions results belong to the exact pushed revision.
