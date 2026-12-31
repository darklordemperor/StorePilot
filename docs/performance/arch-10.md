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
- Historical open gate before ARCH-07: the event timer ends at the in-process SALE_COMPLETED notification. ARCH-07 must provide durable storage and replay before measuring 100,000 outbox events, delivery P95 below two seconds and zero lost committed events across recovery. GitHub Actions results belong to the exact pushed revision.


## Durable replay on 31 December 2026

[Per-route evidence, excluded attempts, replica results and the final audit](arch-10-durable.json). See [ARCH-05 through ARCH-09](arch-05-10.md) for the implementation, operator recovery and separate crash injection.

Before, the harness could verify only a process-local event. After deploying the outbox, run node scripts/arch-events.mjs large once before the seven stages, then node scripts/arch-reconcile.mjs. Each stage now checks the committed event count by kind and consumer acknowledgement, queries the delivery timestamp, and uses the API budget guard and error filter. The final repeatable-read audit compares every event to the activity-v1 inbox and the per-kind effect totals.

|Stage|Requests|HTTP P95 ms|HTTP P99 ms|Events|Delivery P95 ms|Pool ≤50 ms %|CPU avg/peak %|Min free GiB|
|---|---:|---:|---:|---:|---:|---:|---|---:|
|smoke|150|108.001|178.584|68|228|99.798|8.5/20|31.04|
|baseline|897|78.522|105.53|405|209|99.978|7.8/17|31.04|
|load|3735|127.542|157.232|1681|212|99.952|8.8/19.1|32.24|
|stress|7474|224.694|302.86|3364|230|99.978|11.1/24|32.05|
|spike|2992|151.826|170.234|1346|210|99.934|17.3/27.5|32.2|
|soak|17931|191.259|209.327|8069|209|99.994|10.1/29.1|32.1|
|recovery|2992|215.711|227.077|1346|209|100|10.1/21.4|32.26|

All 36,171 requests in accepted stages succeeded. All 16,279 corresponding events reached the consumer. Pool waits within 50 ms exceeded 99.7% throughout. Repeated reads hit 29/30 times per stage, not a mixed-traffic cache ratio. The recovery read took 5.17 ms after retiring a client. The audit included earlier runs and 100,000 synthetic events. All 118,625 committed rows had both delivery timestamps and inbox entries, with zero discrepancies by kind. Across 100 branches, 2,012,946 orders reconciled with no negative stock, duplicate test keys, ledger mismatches or financial findings. Store isolation was separately exercised in the earlier regression suite.

### Changed conditions and failed attempts

- The previous local-only load/stress/soak P95 values were 57.539/62.728/61.170 ms. The new values are higher and still below 300 ms. The database accumulated transactions, the UTC reporting day changed, the guard and dispatcher are active, and CPU placement changed. This is not a controlled estimate of dispatcher cost.
- With only two concurrent report admissions on eight connections, the first load attempt ended early after six 503s. The admission cap is now max(1, pool size minus two) for report requests. It does not reserve physical connections. A regression admits six overlapping requests, rejects the seventh and permits sales. A second partial run under contention saw two 500s and one 503. The earlier harness omitted error codes, so those 500s remain unattributed. The final run uses ApiExceptionFilter.
- The runner and database initially shared CPU affinity mask 1. Spike failed with five 503s and only 23.66% of acquisitions within 50 ms. PostgreSQL was restarted on mask 84 while the runner stayed on 1. Spike was replayed at 100 users, then soak and recovery used that same separation. The single-CPU configuration did not pass spike. The mix, pacing, duration, thresholds and pool size were unchanged. The accepted stages are separate executions. No failed attempt is counted as a pass.
- The final watchdog waited for 25 consecutive seconds below 32% host CPU and above 12 GiB free. A prior verification was stopped at the five-second 85% CPU limit. The final npm.cmd run verify passed (473 backend, 38 frontend, both builds and Compose rendering), host CPU average/peak 13.9/32.4%, minimum free 28.49 GiB. A pg client concurrency deprecation warning remains.
- Backend line coverage rose from the first incomplete run at 87.09% to 88.01% (473 tests, 103 suites). Mutation context/receipt went from 68.08/15.21% to 100% each. Shared cache scored 97.05%, transaction retry 97.5%, and worker, drain, outbox, cache interceptor, resilience, pool budget and summary orders 100%. CPD found 220 duplicated lines across 51,790 lines in 359 files (0.42%, previously 0.43%). GitHub Actions is checked separately on the pushed SHA.

### Browser regression follow-up

[CI run 31](https://github.com/darklordemperor/StorePilot/actions/runs/52879435081) passed the PostgreSQL tests but lost API connectivity during browser test 24. A local replay with an uncaught-exception monitor identified ERR_HTTP_HEADERS_SENT in ApiExceptionFilter after asynchronous logging. A failing regression confirmed a second header write. The filter now records the incident, skips closed responses and ends an already committed stream without writing a second envelope.

That change alone kept the API alive but only 39/40 browser tests passed. Resuming a cart on another register left the first register stale. Nest and the backend resolve RxJS 7.8.2 and 7.8.1 respectively in this workspace. The global cache interceptor exposed a stream as a single Observable value through Nest's instanceof check. A focused test reproduced the nested value. The interceptor now forwards direct SSE messages and flattens nested event streams without caching or waiting for completion.

After both fixes, 16 focused tests passed. npm.cmd run verify passed 475 backend and 38 frontend tests (host CPU average/peak 17.6/39.3%, minimum free 29.40 GiB). A separate freshly seeded browser fixture passed 40/40 with no skips (19.8/39.6%, minimum free 31.36 GiB). The seven capacity stages above predate these two response-handling fixes and did not exercise browser SSE.
