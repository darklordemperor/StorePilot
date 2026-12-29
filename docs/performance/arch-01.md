# ARCH-01 — SQL baseline and change log

In progress on base d708ca9. The previous OBS snapshot exposed aggregate statement counters. The new [probe](../../scripts/arch-query-baseline.mjs) takes per-request deltas for top-level SELECT and WITH statements by database and role. It ranks cumulative PostgreSQL execution time across the workload, including repeated calls. It does not reset statistics or publish SQL text, values or tokens. Only quoted relation names are extracted as hints. Statement IDs are local diagnostics and can change after rebuilding the fixture.

## Reproduction

1. Use an otherwise idle disposable PostgreSQL instance on 127.0.0.1 with pg_stat_statements preloaded and installed in public. Use the same role for the API and probe. Set DATABASE_URL and STOREPILOT_TEST_DATABASE_URL to the same loopback URL ending in _test without query parameters. Never use a shared database.
2. On a fresh database run npm.cmd run db:deploy, npm.cmd run db:seed and node scripts/crm-scale.mjs --seed-test once. Build the Nest backend with npm.cmd --workspace nestbackend run build.
3. Run node scripts/arch-query-baseline.mjs. The script starts an isolated loopback Nest app, authenticates the demo manager, disables job polling, business sampling, Redis and throttling for the probe, then closes the app. Keep concurrent clients and statistics resets out of the run.
4. Compare by endpoint, query shape and actual rows. Run matching EXPLAIN (ANALYZE, BUFFERS) and repeated warm measurements before accepting a change. The current sample includes the first pass and is for triage only.

## First run

PostgreSQL 18.4 on Windows, 64 MiB shared buffers, parallel workers disabled. The fixture added 100,000 customers and 1,000,000 orders across 100 stores. Requests target the manager store with 10,000 added orders. The default Compose database is PostgreSQL 16, so these local timings need separate confirmation there.

Three sequential rounds across 18 request configurations yielded 54 successful measured requests. The table reports database execution time in milliseconds, excluding network and application time. Calls include shared lookups. The finance endpoint lists existing findings and does not run a full reconciliation scan.

| Rank | Statement ID | Route or routes | Calls | Total ms | Mean ms | Relation hints |
| ---: | --- | --- | ---: | ---: | ---: | --- |
| 1 | `1399380775727560892` | crm/report | 9 | 391.163 | 43.463 | Customer, SalesOrderItem, SalesRefundLine, SalesRefund, SalesOrder |
| 2 | `7392331229987941422` | statistics/executive-summary | 3 | 258.036 | 86.012 | SalesOrderItem |
| 3 | `-5989424510343059963` | crm/benefits | 3 | 191.49 | 63.83 | SalesOrder, SalesOrderItem, Product |
| 4 | `-3667438926968678180` | statistics/executive-summary | 3 | 133.127 | 44.376 | SalesOrder |
| 5 | `8048271870969547806` | customers/directory | 3 | 72.532 | 24.177 | Customer, Store, SalesOrder |
| 6 | `8716684741814527111` | statistics/executive-summary | 3 | 62.344 | 20.781 | Expense |
| 7 | `825757574882543882` | sales-orders/5, sales-orders/50 | 6 | 46.168 | 7.695 | SalesOrder |
| 8 | `-5724809497836075980` | statistics/forecast | 3 | 31.749 | 10.583 | SalesOrder, Customer |
| 9 | `2366997905920693050` | sales-orders/summary | 3 | 23.03 | 7.677 | SalesOrder |
| 10 | `6187928739739231550` | statistics/forecast | 3 | 22.797 | 7.599 | SalesOrder, SalesOrderItem, Product, Category, Expense |
| 11 | `-5368056974577235152` | sales-orders/5 | 3 | 6.578 | 2.193 | Customer |
| 12 | `2977928831581807100` | sales-orders/50 | 3 | 6.485 | 2.162 | SalesOrderItem |
| 13 | `-2044847422811822879` | statistics/inventory-valuation | 3 | 5.492 | 1.831 | SalesOrderItem, SalesOrder |
| 14 | `2593050146680308882` | statistics/forecast | 3 | 3.438 | 1.146 | SalesOrder |
| 15 | `610236669713732197` | customers/5, customers/50 | 6 | 2.196 | 0.366 | Customer |
| 16 | `6752012486602958136` | statistics/forecast | 3 | 2.129 | 0.71 | InventoryStock, Product, InventoryReorderRule, SalesOrderItem, SalesOrder, PurchaseOrderLine, PurchaseOrder |
| 17 | `1533547662597463189` | sales-orders/5, sales-orders/50, customers/5, customers/50, stock-movements/5, stock-movements/50, inventory-stock/5, inventory-stock/50, sales-orders/summary, statistics/executive-summary, statistics/inventory-valuation, customers/directory, finance, crm/report, statistics/forecast, supply/plan, crm/profile, crm/benefits | 54 | 2.104 | 0.039 | User, RefreshToken |
| 18 | `6243728685957762930` | sales-orders/50 | 3 | 2.042 | 0.681 | Customer |
| 19 | `-6438177524578810564` | inventory-stock/5, inventory-stock/50 | 6 | 1.158 | 0.193 | InventoryStock, Product |
| 20 | `-4199469231806497639` | stock-movements/5, stock-movements/50 | 6 | 0.934 | 0.156 | StockMovement, Product |

## Query counts per request

The suffix /5 or /50 indicates the requested limit. A dash means the response is outside this list-size comparison.

| Request | Actual page rows per round | SQL calls per round |
| --- | --- | --- |
| sales-orders/5 | 5, 5, 5 | 7, 7, 7 |
| sales-orders/50 | 50, 50, 50 | 7, 7, 7 |
| customers/5 | 5, 5, 5 | 3, 3, 3 |
| customers/50 | 50, 50, 50 | 3, 3, 3 |
| stock-movements/5 | 5, 5, 5 | 7, 7, 7 |
| stock-movements/50 | 7, 7, 7 | 7, 7, 7 |
| inventory-stock/5 | 5, 5, 5 | 4, 4, 4 |
| inventory-stock/50 | 5, 5, 5 | 4, 4, 4 |
| sales-orders/summary | — | 2, 2, 2 |
| statistics/executive-summary | — | 7, 7, 7 |
| statistics/inventory-valuation | — | 4, 4, 4 |
| customers/directory | — | 2, 2, 2 |
| finance | — | 4, 4, 4 |
| crm/report | — | 5, 5, 5 |
| statistics/forecast | — | 7, 7, 7 |
| supply/plan | — | 6, 6, 6 |
| crm/profile | — | 12, 12, 12 |
| crm/benefits | — | 9, 9, 9 |

Order and customer lists returned 5 and 50 rows with constant counts. Stock movements returned only 5 and 7 rows, and inventory returned 5 at both limits. Extend that fixture before clearing the N+1 gate. A constant number of statements alone cannot rule out expensive correlated subqueries.

## Next decisions

- [CRM report reader](../../nestbackend/src/customers/crm/reader.ts) batches 500 buyers and computes line costs per order. Inspect subplan loops and buffers before choosing pre-aggregation or an index.
- [Executive summary](../../nestbackend/src/statistics/statistics.service.ts) fetches all matching orders and their line items for application-side totals. Compare database aggregation with the current Decimal logic for refunds, tax rounding, payment splits and cost. Preserve store isolation.
- Still open: matched plans and at least 30% execution-time reduction for selected targets, cursor and result parity, expanded inventory and finance coverage, index size and write-cost measurements. No runtime code, schema or index changed. There is no after measurement yet.

## Host telemetry

Tests ran one at a time. Fixture generation sampled CPU 211 times, averaging 45.7% with a 92.3% peak and at least 20.92 GiB free. Baseline collection sampled CPU 10 times, averaging 36.0% with a 50.6% peak and at least 25.42 GiB free. The local test server was stopped after collection.

## Matched retest and decisions

The initial run above identified the targets. To compare like for like we replayed both versions with the same expanded fixture and measurement code. [Before](arch-01-before.json) uses the reader and executive service from d708ca9. [After](arch-01-after.json) uses the new code and deployed migration. Both snapshots include the sampled operator trees, rows and loops, buffer counts, raw timings, response digests and write trials. The query IDs in the discovery table reflect that first run only.

| Target | Before ms | After ms | Reduction |
| --- | ---: | ---: | ---: |
| Executive summary order, payment, refund and line reads | 36.933 | 24.294 | 34.22% |
| CRM report sales history across all batches | 78.340 | 44.077 | 43.74% |

The gate measures median summed PostgreSQL execution time per request for statements referencing the sales tables. We took pg_stat_statements deltas for one warmup and nine measured serial requests per target, excluding authentication and unrelated expense lookups. Run the same scripts against both builds before and after migration using the same data and store-local date. Keep the database idle. Use --extend-stock only on the first run to add 60 synthetic products, balances and movements via InventoryDomainService in one transaction. Use --plans on both runs, redirect stdout as UTF-8 and run:

```text
node scripts/arch-compare.mjs docs/performance/arch-01-before.json docs/performance/arch-01-after.json
```

### Plans and implementation

- CRM formerly generated a JSON object for every order, then sorted and aggregated the objects per customer. The new query emits flat rows and groups them in the reader. A batch counts 500 buyers, including buyers with no sales. The first batch still looks up items per order inside PostgreSQL. It no longer needs the incremental sort or per-buyer JSON aggregate. The median first-batch EXPLAIN fell from 35.759 to 21.982 ms.
- Executive summary formerly loaded orders, payments, refunds and line items into Node. Now PostgreSQL groups simple sales by payment method and reads costs by matching order ID. Split payments, refunds, zero totals, cancellations and exceptional dates retain separate histories for Decimal tax and cash-shift calculations. One grouped statement replaces four reads. An early full hash join scanned 1,000,003 items and took 169.107 ms in EXPLAIN. A lateral alternative took 35.047 ms. Neither was retained.
- Diagnostic EXPLAIN (ANALYZE, BUFFERS, SERIALIZE TEXT) on PostgreSQL 18.4 replayed captured SELECTs with their bound parameters in a read-only transaction. The four original executive statement medians sum to 31.200 ms versus 29.780 ms for the replacement. This instrumented replay showed a smaller improvement than the live request execution counters. It does not independently meet 30%. The gate above covers actual execution, not an HTTP latency claim.
- Each of sales, customer, movement and inventory pages now actually returns 5 and 50 rows. Three passes per size gave constant SELECT counts of 7, 3, 7 and 4 respectively. All 12 response digests matched, including two cursor continuations and both reports. The probe verifies disjoint cursor pages. These checks cover these paths only.

### Index trade-off

The existing B-tree remains for multi-key access. The new hash index serves equality probes on SalesOrderItem.salesOrderId. Prisma 7.7.0 deploys a single CREATE INDEX CONCURRENTLY outside a transaction. Check pg_index.indisvalid after an interrupted build and remove an invalid index before retrying. To reverse the change, remove the schema declaration with a follow-up DROP INDEX CONCURRENTLY migration. Query correctness does not depend on the index.

| Cost | Before | After |
| --- | ---: | ---: |
| Item index bytes, all indexes | 160,849,920 | 194,715,648 |
| INSERT 500 rows, ms | 7.229 | 7.632 |
| UPDATE 500 rows, ms | 8.491 | 9.004 |
| INSERT WAL bytes | 232,693 | 269,119 |
| UPDATE WAL bytes | 264,547 | 304,044 |

Write trials used one warmup and five measured transactions, all rolled back. WAL is the plan's root WAL byte counter. Rollback does not undo physical page growth. The new index accounts for most of the 32.30 MiB increase. The measured write penalty was about 6% in time and 15–16% in WAL. This is a read-heavy trade-off. Monitor write throughput and index usage on representative stores before production rollout. No existing index was dropped.

### Test environment notes

One rehearsal was stopped at the five-second CPU guard. Its data was discarded. A first attempt at the correctness suite on the million-order database hit three 30-second rebuild timeouts. The timed rebuild touches all stores. A separate freshly migrated disposable database isolates correctness tests from the performance fixture. The full-scale rebuild remains a separate capacity risk. The matched baseline averaged 22.6% CPU, peaked at 31% and had at least 20.61 GiB free. The migrated retest averaged 28.3%, peaked at 53.9% and had at least 20.35 GiB free.

### Final local verification

Prisma generate and migrate deploy succeeded on PostgreSQL 18.4. The seed passed on the separate migrated correctness database. Statistics unit tests passed 13/13. The first full verify caught a stale CRM mock returning a nested sales array. Replaced it with the new left-join shape and added a 501-buyer cursor regression, including two sales on one account and buyers without purchases. CRM controller passed 3/3. The isolated PostgreSQL suites passed store figures 16/16, store isolation 18/18 and list budgets 5/5. The comparison script passed both time gates, row counts and payload digests. Final npm.cmd run verify passed 434 backend and 38 frontend tests plus typecheck, lint, builds and Compose rendering. Host CPU averaged 22.7%, peaked at 93.2% and free memory stayed above 21.86 GiB across 247 samples. The existing request logger lint warning and pg deprecation remain. Sonar scanner was unavailable locally.
