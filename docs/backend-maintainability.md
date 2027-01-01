# Backend maintenance guide and change log

## BEQ-01 — Establish a repeatable baseline

Before, review depended on a one-off length scan at e8f610e. After, run `npm.cmd run quality:backend` after Prisma generation. It runs backend-only jscpd, Jest coverage serially and the TypeScript inventory, writing output/beq/inventory.json and inventory.md. Keep the [baseline summary](beq-baseline.json) fixed for BEQ-15. The full JSON lists every file, class and function. Use paths relative to nestbackend/src.

The scanner excludes generated, declaration, test and spec files. It counts physical spans including nested text. Each function starts at one plus loops, ifs, non-default switch cases, catches, ternaries and logical &&, || and ?? operators. Depth counts nested controls including switch and else-if. Nested callbacks have separate decision counts. Ties sort by depth, length and location. These are review signals. Constructor parameter counts approximate dependencies. The earlier 10 long named methods plus a 106-line constructor in metrics/metrics.service.ts explain the 11 below.

TypeScript has strictNullChecks enabled and noImplicitAny disabled. Explicit any counts exclude inferred types. Assertions include as const. jscpd uses 10 lines and 70 tokens, with its own eligible lines and files. Compare its backend result separately from the previous full-stack 0.41%. Coverage follows nestbackend/package.json, excluding modules, generated code, main and tests. No thresholds were lowered.

Baseline tests passed 475/475 across 103 suites and both new metric fixtures passed. The coverage run sampled host CPU every second (137 samples, mean 27.7%, peak 72.6%, minimum available RAM 27.01 GiB). The largest function is getBranchPerformance at 167 lines. Review the shorter supply and metrics functions as well as long services.

### Inventory

- files = 276
- lines = 26023
- classes = 255
- functions = 1579
- filesOver500 = 5
- namedOver100 = 11
- complexityOver15 = 9
- nestingOver4 = 2
- constructorsOver5 = 0
- explicitAny = 0
- assertions = 83
- Duplicate lines = 199 of 25489 (0.78%)
- Unit coverage (lines / branches / functions) = 88.02% / 80.87% / 86.7%

### Top 20 by cyclomatic complexity

| Source | Function | Complexity | Depth | Lines |
| --- | --- | ---: | ---: | ---: |
| supply/health.ts:64 | health | 20 | 3 | 42 |
| supply/planning.ts:43 | analyze | 19 | 2 | 88 |
| metrics/rum.ts:28 | record | 19 | 1 | 24 |
| sales-orders/sales-orders.service.ts:319 | (callback) | 18 | 5 | 119 |
| gift-cards/gift-cards.service.ts:116 | (callback) | 18 | 3 | 67 |
| common/image-upload.util.ts:142 | validateAndStoreImage | 17 | 1 | 96 |
| supply/lead.ts:20 | leadProfile | 16 | 3 | 62 |
| common/filters/api-error-log.ts:64 | readRecent | 16 | 3 | 45 |
| common/mutation-receipt.ts:21 | tenant | 16 | 2 | 57 |
| cash-shifts/shift-totals.ts:65 | calculateShiftTotals | 15 | 5 | 99 |
| common/scale/shared-cache.ts:52 | read | 15 | 2 | 84 |
| products/products.service.ts:243 | update | 15 | 2 | 53 |
| activity/activity.service.ts:20 | findAll | 15 | 1 | 72 |
| purchasing/purchase-orders.service.ts:503 | supplierScorecard | 14 | 3 | 101 |
| statistics/statistics.service.ts:612 | staffPerformance | 14 | 2 | 96 |
| statistics/backtest.ts:43 | backtest | 14 | 2 | 44 |
| promo-codes/promo-codes.service.ts:139 | update | 14 | 1 | 51 |
| common/filters/api-exception.filter.ts:31 | catch | 14 | 1 | 50 |
| sales-orders/edit-sale-draft.ts:15 | editSaleDraft | 13 | 2 | 120 |
| purchasing/purchase-orders.service.ts:180 | (callback) | 13 | 2 | 103 |

## BEQ-02 — Feature boundaries

Before, the import checker covered UI/backend separation and a few controller restrictions. It did not identify file cycles or deep imports between features. After, `npm.cmd run quality:boundaries` runs 14 fixtures and checked 464 files with zero violations. The scan found 141 directed feature pairs. Inspect the complete list with `node scripts/check-boundaries.mjs --diagram`. This view shows the main business dependencies.

```mermaid
flowchart LR
  sales-orders --> inventory
  sales-orders --> statistics
  sales-orders --> cash-shifts
  sales-orders --> customers
  sales-orders --> gift-cards
  sales-orders --> promo-codes
  sales-orders --> webhooks
  purchasing --> inventory
  stock-counts --> inventory
  stock-transfers --> inventory
  products --> inventory
  inventory --> events
  inventory --> webhooks
  statistics --> inventory
  statistics --> cash-shifts
  customers --> statistics
  notifications --> statistics
```

The [public path list](../scripts/backend-boundaries.mjs) is feature-owned. Import the exposed service or domain helper, keep new internals private and export providers through Nest modules when injecting them. The composition root wires features and generated Prisma types are shared. Health probes and SSE session revalidation retain the only controller PrismaService exceptions. The common strict validation pipe needs concrete write DTOs. Guards and key scopes link auth and api-keys in both directions at folder level, but the guard depends on a service and decorators, not the controller importing it. No runtime file cycles were found. Extract a leaf contract before introducing a reverse runtime dependency.

The graph resolves literal relative imports, index files, re-exports, require and dynamic imports. Explicit type edges still obey visibility but are excluded from cycle detection. Computed paths, nonrelative aliases and arbitrary Nest injection tokens require review. The HTTP suite boots the composed app.

## BEQ-03 — Feature-first pilot

Before, product and purchase services mixed Prisma list shapes, filters, totals and writes. The order view selector used a nested conditional. ProductsService now delegates to productListQuery (545 → 517 lines), and PurchaseOrdersService uses purchaseListQuery, purchaseDetailInclude and purchaseTotals (604 → 531). The first type check found a leftover summaryIncludes in auto-reordering. It now shares purchaseSummaryInclude. No controller, public DTO, transaction, schema or dependency changed.

Follow the existing sales-orders helper pattern. Keep each feature's controller, injectable service, dto/ and focused helpers together. Place pure query construction in feature-queries.ts and projections beside their consumers. Use satisfies against Prisma shapes to retain narrow results. A service coordinates I/O. A mapper translates response fields. A calculation such as purchaseTotals accepts values and has no Prisma client. A shared helper requires shared semantics. Prefer explicit imports from the feature over a barrel.

| Before | After | Intent |
| --- | --- | --- |
| Inline findMany options | productListQuery and purchaseListQuery | Review filters, cursor and store scope independently |
| seen and c | componentIds and component | Identify duplicate bundle product IDs |
| 50 repeated twice | DEFAULT_CATALOG_LIMIT | Apply the same limit to page offset and take |
| Nested purchase view ternaries | statusByView indexed by the DTO view | Require an entry for every allowed view |
| PurchaseTotal | PurchaseDecimal | Name the existing 30-digit decimal constructor separately from the computed amount |

Use is/has/can for predicates such as hasOutstandingItems. Use tx for a transaction client, dto for an input contract and explicit nouns for domain values. Keep wire fields and enums stable. Co-locate specs. Add subfolders when the workflow needs multiple related files.

Typecheck, 19 focused tests, 14 policy fixtures across 467 scanned files and OpenAPI passed. Two further product tests cover archived components and cursor precedence. The three extracted files now have 100% line and branch coverage. The product query initially covered only 5/9 branches. This is a pilot. Both services still exceed 500 lines and their write workflows remain for BEQ-07 and BEQ-08.

## BEQ-04 — Behavior matrix for subsequent refactors

Before, existing cases covered competing writes and role checks but did not explicitly preserve the original ledger row through sequential repeats or assert the absence of receipt movements after a partially valid over-delivery. Two new sale tests and a stronger HTTP purchase scenario close those gaps.

Use the [isolated PostgreSQL setup](../README.md) in a separate shell. Set DATABASE_URL and STOREPILOT_TEST_DATABASE_URL to the same disposable *_test database and apply migrations. No seed is required. Run `npm.cmd --workspace nestbackend run test:e2e -- --runInBand` before and after each workflow change. Confirm 13 executed suites and check for skips. A run without the database variable skips database-backed suites and is insufficient. Never target development or production. The matrix refers to files under nestbackend/test.

| Workflow | Success | Failure and edge | Evidence |
| --- | --- | --- | --- |
| [Order lifecycle](../nestbackend/test/sale-lifecycle.e2e-spec.ts) | Draft completion deducts two units | Cancelling a draft then completing it fails. Repeating completion and cancellation preserves one original SALE and one RETURN | Stored status, balance, movement IDs, quantities and no queued webhook on rejection |
| [Inventory](../nestbackend/test/stock-order-concurrency.e2e-spec.ts) | Approval and refund move units once | Competing approvals and insufficient later item | Atomic balances, movement attribution and history |
| [Purchasing](../nestbackend/test/stock-order-concurrency.e2e-spec.ts) | Partial quantities and final delivery | An excessive second line after a valid first returns 400. Duplicate references and competing final receipts are checked | Receipt absent and zero movements for rejected ID, both stocks unchanged, two accepted receipts |
| [Payments](../nestbackend/test/payment-concurrency.e2e-spec.ts) and [refunds](../nestbackend/test/sale-lifecycle.e2e-spec.ts) | Split tender and partial refunds | Concurrent spending, insufficient card, points across split refunds | Gift balance, payment allocations, loyalty balance and remaining refundable units |
| [Authentication](../nestbackend/test/sign-in.e2e-spec.ts) | Login and overlapping refresh | Replayed credentials, ended session, single-use recovery | Session behavior, token rejection and recovery outcomes |
| [Authorization](../nestbackend/test/store-isolation.e2e-spec.ts) | Permitted store reads and scoped totals | Foreign references, staff mutations, malformed nested writes | HTTP denial, unchanged data, scoped audit and five-field errors |

### Local results against e8f610e

| Metric | Before | After BEQ-04 |
| --- | ---: | ---: |
| Production files / physical lines | 276 / 26,023 | 279 / 26,047 |
| Files above 500 / functions above complexity 15 | 5 / 9 | 5 / 9 |
| Backend duplicated lines | 199 of 25,489 | 199 of 25,513 |
| Unit suites / tests | 103 / 475 | 105 / 479 |
| Line coverage | 88.02% | 88.03% |
| Branch coverage | 80.87% | 80.98% |
| Function coverage | 86.70% | 86.72% |
| PostgreSQL tests | 116 (115 passed locally, 116 passed in CI #37) | 118 passed locally |

The initial worker delivery timeout repeated on the reused test database. A retry still selected the old isolated fixture, so the subsequent run explicitly checked the new test database name and applied all 53 migrations. A sustained high host CPU reading stopped that run after another worker failure. A focused 3/3 worker run and the full 118/118 run then passed with one Jest process and three logical CPUs available. No worker timeout or assertion changed. The cause of the earlier timing failures is unconfirmed. The disposable BEQ database was dropped and the local test cluster stopped.

Local suites ran sequentially with one-second host sampling, waiting for ten quiet samples below 45% CPU and over 12 GiB free. The guard stops the test process tree at five consecutive samples at or above 85% CPU or under 8 GiB free. Subsecond steps may have no samples.

| Passing run | Samples | Mean CPU | Peak CPU | Minimum available RAM |
| --- | ---: | ---: | ---: | ---: |
| PostgreSQL E2E | 79 | 14.8% | 30.2% | 26.52 GiB |
| verify | 224 | 30.7% | 96.0% | 24.51 GiB |
| Final quality:backend | 131 | 29.7% | 73.0% | 26.93 GiB |

Verify passed backend and frontend tests (479 and 49), production builds and Compose validation. Existing warnings include request-logger.middleware.ts:55 and a pg concurrent query deprecation in E2E. Sonar CLI reported zero secret findings. Vortex was unavailable on the connected account, so the CLI exited 1 with all 14 code files skipped. No Sonar quality-gate pass is claimed. See [branch CI](https://github.com/darklordemperor/StorePilot/actions/workflows/ci.yml?query=branch%3Afeat%2Fphase8-operations-insights) for the pushed revision.

## BEQ-05 to BEQ-10 change log (2027-01-01)

Baseline for the following measurements is 5fb4ad2. Line counts include imports and comments. See the end of this section for cross-module checks.

### BEQ-05 Sales lifecycle

SalesOrdersService fell from 486 to 429 lines. Its update method fell from 131 to 74 against the 80-line target. Previously the method combined state decisions with payment repair, stock, customer points and promotion changes. Now saleAction selects a path before side effects. applySaleAction uses the caller's locked transaction. Refunds keep the existing refund ledger and retry key. Events remain outside the transaction.

| From / to | DRAFT | COMPLETED | CANCELLED | REFUNDED |
| --- | --- | --- | --- | --- |
| DRAFT | edit | complete | discard | reject |
| COMPLETED | reject | edit | cancel | refund |
| CANCELLED | reject | reject | edit | reject |
| REFUNDED | reject | reject | reject | edit |

Edit means no lifecycle transition. Existing field and draft-only restrictions still apply. The new matrix exercises all 16 pairs and checks enum coverage. The sales-orders unit run passed 64 tests.

### BEQ-06 Inventory

InventoryDomainService fell from 588 to 438 lines. Previously stock reads, grouping and stale snapshot checks were interleaved with writes. stock-reads now owns transactional lookups and row locking. stock-rules validates movement quantities, groups multiple order lines by product in stable lock order and compares both quantity and movement count. Returning a balance to its original value cannot bypass reconciliation checks.

Transfers, adjustments, receipts, sales and returns still mutate stock only through InventoryDomainService with the supplied transaction. No new ledger update or delete path was introduced. The inventory unit run passed 46 tests including the extracted rules.

### BEQ-07 Purchasing

PurchaseOrdersService fell from 531 to 194 lines. The receive method fell from 106 to 13. Create and cancel remain separate commands. receive-delivery checks combined quantities against outstanding lines under the existing lock. Replaying a receipt reads the order without another cost or inventory update. generate-low-stock-orders and supplier-scorecard now run independently of receipt code. The score formula is preserved and spend accumulates in Decimal.

The purchasing run passed 19 tests including supplier scoring and partial, full and excessive deliveries. New cost assertions cover equal quantities at 1.00 and 1.01 rounding to 1.01, plus zero initial stock at an old cost of 99 receiving four at 3.29 and ending at 3.29.

### BEQ-08 Catalog import

ProductsService fell from 517 to 356 lines. importCatalog fell from 135 to 25 lines. Catalog normalization, store-scoped duplicate detection and transactional persistence now live in catalog-import. Image replacement and the last 30 price changes have dedicated helpers with the same store authorization and public actor selection. The new optional barcode property appears in the DTO, generated OpenAPI and client. Existing six-column CSV files remain supported. The seventh column is a string, preserving leading zeros. The parser accepts quoted commas and doubled quotes within one line per product. Invalid prices and fractional opening quantities stop preview with a row number.

The regression test first failed because a row with two issues reduced validCount twice (0 instead of 1). Each invalid row now contributes one error with all its issues. The frontend reads message and provides Thai and English duplicate explanations. SKU comparisons ignore case. Barcode matching is exact after trimming. A dry run or any duplicate returns before writes. With a clean batch, categories, products and opening balances share one transaction. The HTTP regression checks zero products after preview, successful barcode persistence, and zero partial inserts when a valid row accompanies two collisions. The focused products run passed 11 tests.

The request limit remains 1–500 rows. The 1,000 and 10,000 row previews below are respectively 2 and 20 serial requests at the service layer. Duplicate detection inside a file applies within one batch. There is no atomicity across requests and no claim about write throughput.

### BEQ-09 Authentication

AuthService fell from 590 to 99 lines. The same Nest constructor and public methods delegate to four collaborators. AuthCredentials owns registration, sign-in and password change. AuthFactors owns TOTP setup, verification and recovery codes. AuthProfile scopes public fields and avatar changes. AuthSessions owns signing, rotation, family locks, expiry, logout and revocation. The 30-second replacement grace period, 15-minute access token and seven-day refresh window are unchanged.

Public signup still sets STAFF explicitly. Login and refresh use the existing field allowlist for output and keep passwordHash internal. Changing a password terminates prior sessions and deletes reset tokens before issuing new credentials. The focused auth and users run passed 57 tests. The linked branch workflow runs the separate security suite and its negative fixture.

### BEQ-10 Reports and comparison

StatisticsService fell from 708 to 311 lines. Executive summary, alerts, inventory valuation, staff performance and consolidated profit now have separate readers and mappers. Consolidated and inventory totals add rounded amounts using Decimal. The branch entry point shrank from 167 to 18 lines. It resolves store time, validates the interval and returns the original response shape. The parameterized SQL and transaction-local JIT setting moved together to branch-performance.query.ts. The CTEs still calculate historical stock, refunds, cancellations, tax and costs in PostgreSQL. The query itself is still long and should be reviewed with its plan when changing joins.

The statistics run passed 43 tests including Bangkok boundaries, reversed ranges, the 23-hour New York day on March 8, 2026, and fractional inventory totals (0.90 cost and 1.98 retail).

#### Same-seed measurements

Use the README commands for scripts/backend-workload.cjs. Both compiled versions read the same isolated seeded PostgreSQL database, scoped to the same completed order's store. Each case ran once for warm-up then 20 times serially without the service cache. Calls are driver histogram deltas divided by 20. P95 is the 19th sorted sample in milliseconds. The harness checks each response hash against warm-up and baseline, compares valid counts for previews, requires no additional queries and caps P95 at the larger of twice baseline or baseline plus 25 ms.

| Workload | Calls before / after | P95 before | P95 after |
| --- | ---: | ---: | ---: |
| Branch | 4 / 4 | 16.84 | 14.32 |
| Executive | 3 / 3 | 14.28 | 15.69 |
| Alerts | 7 / 7 | 19.31 | 9.42 |
| Valuation | 3 / 3 | 3.22 | 2.85 |
| Staff | 2 / 2 | 1.83 | 3.63 |
| Consolidated finance | 5 / 5 | 9.71 | 8.61 |
| Preview 1,000 | 2 / 2 | 9.22 | 8.80 |
| Preview 10,000 | 20 / 20 | 82.98 | 59.92 |

All eight comparisons passed. Staff rose by 1.80 ms and executive by 1.41 ms. This small local sample includes host scheduling noise and excludes HTTP and browser costs. It cannot establish production latency or a general speedup.

#### Cross-module verification and resource log

| Backend production inventory | Before | After |
| --- | ---: | ---: |
| Files / lines | 279 / 26,047 | 299 / 26,531 |
| Files above 500 lines | 5 | 0 |
| Named functions above 100 lines | 11 | 7 |
| Complexity above 15 | 9 | 8 |
| Nesting above 4 | 2 | 1 |
| Explicit any | 0 | 0 |
| Duplicate lines | 199 (0.78%) | 199 (0.77%) |
| Line / branch / function coverage | 88.03 / 80.98 / 86.72% | 88.19 / 81.22 / 87.08% |

The split adds files and lines. The absolute duplicated line count did not change. quality:boundaries found zero violations across 488 files. quality:frontend reviewed 188 files and 18 exceptions. OpenAPI matched the rebuilt schema. verify passed type checking, lint, backend tests (479 to 504 across 108 current suites), frontend tests (49 to 50), builds and Compose validation. Existing warnings remain for request-logger.middleware.ts line 55 and pg concurrent queries.

Local commands ran serially at below-normal priority. The watchdog waited for ten seconds below 45% CPU with over 12 GiB free. It stopped the command at five consecutive seconds at or above 85% or under 8 GiB free. Values below are one-second host samples, including other processes. Two combined E2E attempts stopped at 100% peak. Rerunning one file at a time passed all 70 targeted PostgreSQL tests. An intermediate typecheck saw an incomplete report extraction. The first verify found an unused import after moving product lookups. After removing it the second run was stopped by the CPU guard (99.7% peak, 18.33 GiB minimum free). The final verify and coverage runs used one logical processor with unchanged stop conditions.

| Passing run | Samples | Mean CPU | Peak CPU | Minimum free GiB |
| --- | ---: | ---: | ---: | ---: |
| Baseline workload | 4 | 32.3% | 45.0% | 22.81 |
| Candidate workload | 3 | 27.6% | 28.5% | 25.50 |
| Sale lifecycle (18) | 9 | 26.4% | 41.4% | 24.41 |
| Stock and orders (24) | 21 | 34.7% | 63.5% | 23.92 |
| Payment races (10) | 9 | 14.5% | 22.5% | 24.29 |
| Store isolation (18) | 9 | 43.7% | 75.2% | 23.40 |
| verify | 273 | 24.6% | 98.1% | 20.95 |
| quality:backend | 176 | 41.8% | 93.4% | 20.78 |

The seeded benchmark database was dropped and the isolated PostgreSQL cluster was confirmed shut down. See the [branch workflow](https://github.com/darklordemperor/StorePilot/actions/workflows/ci.yml?query=branch%3Afeat%2Fphase8-operations-insights) for security regression, full PostgreSQL, browser and recovery checks on the pushed revision.

## BEQ-11 through BEQ-15

### BEQ-11 Money, quantity and calendar boundaries

Before, staff commission converted to binary floating point before rounding. A failing test reproduced 0.03 on 0.35 at 10%. After, gross sales and refunds retain the existing cent boundary. Net sales, basket average, refund percentage and commission stay in Decimal until the output mapping. The same case now returns 0.04.

common/amounts shares explicit half-up rounding, percentage multiplication, capped discounts and inclusive versus exclusive sales tax. Purchase weighted cost retains its own precision. Movements and aggregation share a positive quantity check while adjustment to zero remains valid. Order and branch reports use businessRange for ordered local dates with an exclusive next midnight. The staff UTC filter remains separate.

146 focused tests passed across 21 suites. Cases include signed half cents, zero, a capped discount, both tax modes, leap and non-leap February, Bangkok midnight and a 23-hour New York day. Host mean CPU 19%, peak 31.3%, minimum free RAM 25.20 GiB.

### BEQ-12 Public error catalog

Previously an unused Prisma-only filter and the global API filter had separate mappings. The only registered filter remains ApiExceptionFilter in main.ts. publicException converts internal failures to allowlisted Nest exceptions. The filter owns the response and X-Error-Id. The API error log applies tenant, status and reference filters separately from file rotation. The retired filter's tests now exercise the actual public path.

| Layer | Codes and policy | Caller action |
| --- | --- | --- |
| DTO | BAD_REQUEST (400), message may be a list | Correct fields before submitting |
| Identity | UNAUTHORIZED, FORBIDDEN, STORE_ASSIGNMENT_REQUIRED, SIGN_IN_LOCKED, EMAIL_NOT_CONFIRMED | Reauthenticate, check access or follow the indicated recovery flow |
| Domain | DRAFT_ORDER_CHANGED, STALE_STOCK_COUNT, POINTS_EXCEED_ORDER, GIFT_CARD_REQUIRED, REFUND_QUANTITY_UNAVAILABLE | Reload the affected resource and check inputs |
| Replay | IDEMPOTENCY_CONFLICT, REFUND_REFERENCE_REUSED, SALE_REFERENCE_REUSED | Compare the original payload before issuing another request |
| Persistence | P2002 → CONFLICT (409), P2025 → NOT_FOUND (404), remaining known requests → DATABASE_REQUEST_FAILED (409) | Resolve the conflict or refresh |
| Transient | Transaction conflict → TRANSACTION_CONFLICT (409), pool timeout or unavailable database → SERVICE_UNAVAILABLE (503) | Respect retry limits and preserve the original idempotency key |
| Unexpected | INTERNAL_SERVER_ERROR (500) | Report the error reference |

Never include driver text, SQL or metadata in application HTTP exceptions. The response retains statusCode, code, message, path and timestamp. nextjsfrontend/lib/api-error.ts joins validation arrays and keeps status, code, route and reference. 17 filter tests passed, including exact body checks for six failure paths and private-data exclusion from stored entries. Mean CPU 51.3%, peak 66.3%, minimum free RAM 24.35 GiB. See the HTTP checks below for negative checkout, receipt and authorization paths.

### BEQ-13 Transaction boundaries and side effects

Before, tenant resolution, scope locking, reading and writing the retry receipt and pruning shared one callback. requestedStore now isolates the fallback scope. lockReceipt waits on the transaction advisory lock and then performs a separate Read Committed lookup. saveReceipt persists the encrypted response for 24 hours and prunes at most 32 expired entries with SKIP LOCKED. Keep those statements on the supplied transaction. Never move the initial lookup ahead of the lock.

```mermaid
sequenceDiagram
  participant C as Controller
  participant M as mutation
  participant P as PostgreSQL
  participant E as EventsService
  C->>M: Checkout with actor, store and key
  M->>P: Begin, validate scope, lock key and read receipt
  alt Same key and digest
    P-->>M: Saved result
    M-->>C: Restore result and suppress live sale notification
  else Different digest
    M-->>C: Roll back and return conflict
  else New mutation
    M->>P: Lock business rows and persist order, ledger and job
    P->>P: Trigger writes DomainEvent
    M->>P: Save receipt and commit
    M-->>C: Return committed sale
    C->>E: Service emits only for a new completed sale
    E->>E: Invalidate stats and publish live update
  end
```

The controller path above includes SalesOrdersService.create. Without a shared key, mutation delegates directly to the transaction. Legacy checkout keys still use findSubmittedSale. PrismaService retries interactive transactions only for recognized serialization or deadlock rollbacks, at most four attempts. Never retry business rejection as a transient failure. Draft transitions lock the sale before inventory changes. InventoryDomainService locks aggregated products in stable order. LowStockService.check enqueues in the transaction. Its job handler contacts webhooks and dashboards later.

```mermaid
sequenceDiagram
  participant P as PostgreSQL
  participant O as OutboxService
  participant J as Job worker
  participant W as External webhook
  O->>P: Poll dispatch_domain_events after commit
  P->>P: Order by aggregate, deduplicate in EventInbox and update EventTotal
  alt Unsupported event version
    P->>P: Retry then park head and block later events
  else Replayed event
    P->>P: Skip previously counted effect
  end
  J->>P: Claim committed job
  J->>W: Deliver outside business transaction
```

The event projection and job queue are separate. Neither live Redis delivery nor external HTTP is guaranteed exactly once. ReadCacheInterceptor invalidates the shared cache on successful authenticated writes when enabled. The durable trigger and job inserts roll back with their parent write.

ARCH-03/04/07 regression checks passed. 21 focused unit tests and 58 PostgreSQL tests across five suites exercised transactions, receipt races, workers, payment, stock and sale lifecycle. scripts/arch-events.mjs confirmed rollback, a child exit of 73 immediately after commit, blocked successors, replay and unchanged totals. The drill ended before a full sampling interval. E2E used 69 samples, mean CPU 36%, peak 99.1%, minimum free RAM 19.39 GiB.

### BEQ-14 Independent fixtures and regression strength

Before, clearAllMocks reset call counts but retained implementations and queued return values on suite-wide objects. With a new arrangement per case, the sales suite exposed a hidden dependency. The summary test read groupBy data left by another test and failed with an undefined result (25/26 passed). Both cases now explicitly request a fresh completedOrders result with mockResolvedValueOnce. Authentication creates fresh user dates, database doubles, token and confirmation collaborators. Sales and purchase mocks share transactionMock from test/unit-fixtures.ts. It supplies a callback client only. Use PostgreSQL to test rollback and locking.

Running the files individually passed auth 17/17, sales 26/26 and purchase orders 9/9. Six critical suites covering these flows, inventory domain, amounts and transaction retry then passed 80/80 three times in succession with Jest randomization seeds 11, 12 and 13. All runs used --runInBand. Repeat with the critical test step in the CI workflow.

quality:mutations now runs the original ten client mutations and three backend mutations sequentially. The backend runner copies the actual tests and sources to an isolated temporary directory, verifies the unmodified baseline, then changes half-up rounding to round down, minimum to maximum and the percentage divisor from 100 to 10. Each mutation must fail its expected assertion. All 13 were detected. The temporary copies are removed on exit. The first lint run found two unused fixture bindings. Only the service, user and Prisma double are now returned by the auth arrangement.

| Local step | Samples | Mean CPU | Peak CPU | Minimum free GiB |
| --- | ---: | ---: | ---: | ---: |
| Auth alone | 5 | 53.4% | 67.1% | 14.81 |
| Sales then purchasing | 8 | 44.6% | 73.2% | 13.68 |
| Mutations | 26 | 48.5% | 76.1% | 12.92 |
| Three critical runs | 33 | 51.5% | 93.0% | 15.97 |

### BEQ-15 Enforced budgets and onboarding

The BEQ-01 report was informational. quality:boundaries now checks the dependency graph and runs scripts/backend-budgets.mjs over the entire backend source set. The checker compares the frozen [BEQ-01 baseline](beq-baseline.json) with the new inventory. A file over 500 lines, a function or callback over 100 lines, cyclomatic complexity over 15, control depth over 4, a constructor with more than five parameters, or an explicit any fails the check. There are no new size or complexity exemptions. Health readiness and event stream revalidation retain the two reviewed controller database exceptions in scripts/check-boundaries.mjs. common/amounts is an explicit cross-module surface.

The gate initially failed at cash-shifts/shift-totals.ts with depth five. The refund loop now exits early for cash refunds and out-of-period card refunds. Separate helpers handle payment grouping, demand class, delivery risk, RUM value checks, cache gauges, gift card balances, decoding, branch validation, supplier reads, draft pricing and CSV filters. The branch SQL uses two parameterized CTE fragments in the same transaction and preserves local JIT scope. Negative checker tests cover missing sources, boundary values, each individual breach and nested callbacks. All 16 checker tests passed and 489 files had zero dependency violations.

| Production measure | BEQ-01 e8f610e | BEQ-10 7dd033f | BEQ-15 |
| --- | ---: | ---: | ---: |
| Files / lines | 276 / 26,023 | 299 / 26,531 | 300 / 26,630 |
| Files over 500 | 5 | 0 | 0 |
| Named functions over 100 | 11 | 7 | 0 |
| Complexity over 15 | 9 | 8 | 0 |
| Nesting over 4 | 2 | 1 | 0 |
| Constructors over 5 / explicit any | 0 / 0 | 0 / 0 | 0 / 0 |
| Backend-only duplication | 0.78% | 0.77% | 0.76% |
| Line / branch / function coverage | 88.02 / 80.87 / 86.70% | 88.19 / 81.22 / 87.08% | 88.98 / 81.52 / 87.45% |
| Unit tests | 475 | 504 | 516 |

The largest file is 438 lines. Among 1,648 functions the maximum length is 98, complexity 15 and nesting 3. The separate full-stack CPD command passed at 220 of 53,838 eligible lines (0.41%, unchanged at displayed precision). The CI threshold moved from 3% to 0.5%. The backend-only figure uses a different denominator and remains 199 duplicated lines. The additional helpers increase total source length.

#### Verification

The final tests check restricted and authorized CSV output, escaping, the cursor after a full 500-row page, and a fallback low-stock threshold with no early notification. The initial local coverage pass exposed small decreases in sales and inventory coverage. The following results sum covered and eligible counts by source folder, with each percentage truncated to two decimals. V8 and platform differences can affect these local results.

| Module | Lines / functions / branches before | Lines / functions / branches after |
| --- | --- | --- |
| Auth | 89.83 / 83.67 / 79.05 | 89.83 / 83.67 / 79.11 |
| Sales orders | 85.62 / 93.25 / 81.48 | 89.42 / 95.69 / 82.48 |
| Inventory | 93.10 / 91.37 / 72.43 | 93.10 / 91.52 / 72.82 |
| Purchasing | 96.60 / 84.61 / 83.06 | 96.63 / 85.18 / 83.33 |

Local verify passed 108 backend suites, 50 frontend tests, lint, TypeScript, production builds and Compose validation. The isolated PostgreSQL run passed 118/118 across 13 suites. OpenAPI matched. The test cluster was shut down. The prior request logger warning and pg concurrency deprecation remain. Commands ran one at a time on one logical processor at below-normal priority. The watchdog sampled host totals once per second, waiting for 10 seconds below 45% CPU and above 12 GiB free before each job. Stop conditions were five consecutive samples at or above 85% CPU or under 8 GiB free.

| Passing local step | Samples | Mean CPU | Peak CPU | Minimum free GiB |
| --- | ---: | ---: | ---: | ---: |
| Boundaries then CPD | 27 | 60.3% | 95.4% | 16.50 |
| Final verify | 231 | 13.4% | 32.2% | 32.90 |
| Final backend coverage | 117 | 15.8% | 34.5% | 35.76 |
| PostgreSQL HTTP | 108 | 16.3% | 64.0% | 34.37 |
| OpenAPI | 5 | 18.1% | 22.7% | 35.75 |

The [branch workflow](https://github.com/darklordemperor/StorePilot/actions/workflows/ci.yml?query=branch%3Afeat%2Fphase8-operations-insights) runs the checks, three seeded critical passes and the API and browser journeys. The CI summary and coverage artifact now include the inventory. Match the run to the pushed commit when reviewing.

## Backend walkthroughs

Start with the DTO and controller. Check the role and tenant guard before changing a service. Keep amounts in Decimal, pass the transaction client through writes and leave error formatting to ApiExceptionFilter.

### Sales

```mermaid
flowchart LR
  A[CreateSalesOrderDto] --> B[SalesOrdersController]
  B --> C[SalesOrdersService.create]
  C --> D[mutation]
  D --> E[insertSale]
  E --> F[SaleFulfillment]
  F --> G[InventoryDomainService]
  G --> H[Commit]
  H --> I[New completed sale notification]
```

Follow [the DTO](../nestbackend/src/sales-orders/dto/create-sales-order.dto.ts), [controller](../nestbackend/src/sales-orders/sales-orders.controller.ts), [line pricing](../nestbackend/src/sales-orders/create-sale.ts) and [transitions](../nestbackend/src/sales-orders/sale-transition.ts). For a pricing change exercise a saved draft and a new checkout. Confirm split payments still equal the total. Start with sale-totals and sale-transition specs, then run [the lifecycle journey](../nestbackend/test/sale-lifecycle.e2e-spec.ts). Check that an invalid transition changes neither ledger nor queued jobs.

### Inventory

```mermaid
sequenceDiagram
  participant C as InventoryController
  participant S as InventoryService
  participant D as InventoryDomainService
  participant P as PostgreSQL
  C->>S: Validated balance request
  S->>P: Begin
  S->>D: Supply transaction and actor
  D->>P: Read and lock affected rows
  D->>D: Check quantity and movement rules
  D->>P: Update balance and append movement
  S->>P: Commit or roll back together
```

Trace [UpdateInventoryStockDto](../nestbackend/src/inventory/dto/update-inventory-stock.dto.ts) through [the controller](../nestbackend/src/inventory/inventory.controller.ts) to [the service](../nestbackend/src/inventory/inventory.service.ts). An omitted quantity can take a read-only path. Keep writes in [the domain service](../nestbackend/src/inventory/inventory-domain.service.ts). Change [stock-rules.spec.ts](../nestbackend/src/inventory/stock-rules.spec.ts) first for pure validation. Verify final balances and exact movement counts under competing requests in [the concurrency suite](../nestbackend/test/stock-order-concurrency.e2e-spec.ts).

### Purchasing

```mermaid
sequenceDiagram
  participant C as PurchaseOrdersController
  participant S as PurchaseOrdersService
  participant R as receiveDelivery
  participant P as PostgreSQL
  C->>S: Receipt DTO, actor and optional key
  S->>R: Call inside mutation
  R->>P: Lock order and check prior receipt
  alt Prior receipt
    R-->>S: Read current order without a new movement
  else New delivery
    R->>P: Claim reference and persist lines
    R->>P: Update weighted cost and receive via InventoryDomainService
    R->>P: Update status and record activity
  end
  S->>P: Commit receipt and effects together
```

Follow [purchase DTOs](../nestbackend/src/purchasing/dto/purchase-order.dto.ts), [controller](../nestbackend/src/purchasing/purchasing.controller.ts), [service](../nestbackend/src/purchasing/purchase-orders.service.ts) and [delivery](../nestbackend/src/purchasing/receive-delivery.ts). Run purchase-rules and purchase-orders.service specs, then [mutation receipts](../nestbackend/test/mutation-receipts.e2e-spec.ts). Include partial, repeated and excessive quantities.

### Running the checks

Use the workspace Node version and pinned Prisma client described in the README. From the root run `npm.cmd run db:generate`, then `npm.cmd --workspace nestbackend run test -- sales-orders.service.spec --runInBand` (replace the pattern for other suites). For HTTP tests point both DATABASE_URL and STOREPILOT_TEST_DATABASE_URL at the same disposable migrated PostgreSQL database ending in _test. Run `npm.cmd --workspace nestbackend run test:e2e -- --runInBand sale-lifecycle`. Keep development data separate. Run `npm.cmd run quality:boundaries`, `npm.cmd run quality:mutations`, `npm.cmd run quality:backend`, `npm.cmd run lint:cpd` and `npm.cmd run verify` individually. After a DTO change rebuild and check OpenAPI. For integration changes check the branch workflow's PostgreSQL, browser and recovery jobs on the pushed SHA.

### BEQ-14 fixture follow-up after the BEQ-15 scan

The first Sonar CLI scan against 7dd033f reported four secret-pattern matches. The extracted staff fixture had inherited a static bcrypt hash from the previous auth test. It now hashes a random identifier with test-only cost 4 per arrangement. Password-specific tests still supply their own known input and matching hash. Production password settings are unchanged. The repeat scan reported three existing CI test and Compose configuration matches on unchanged workflow lines, with no finding in unit-fixtures.ts. The CLI exited 51 without an agentic report. No Sonar quality-gate pass is claimed. The branch workflow reruns the auth tests and all three seeded suites on this follow-up.
