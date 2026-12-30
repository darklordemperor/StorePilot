# ARCH-03 transaction and concurrency change log

December 30, 2026. Baseline commit 1e66164. The acceptance test exercises Nest services with the real Prisma PostgreSQL adapter. Parallel operations share the configured connection pool. A wave of 100 promises does not imply 100 simultaneous database connections.

## Review and changes

The existing path uses PostgreSQL's default Read Committed isolation and short interactive transactions. Keep the isolation level and enforce each invariant at the shared resource.

- Checkout joins the branch shift with a shared transaction advisory lock before taking payment and inventory locks. The shift close takes the exclusive counterpart and checks status again. Refunds lock the order with FOR UPDATE before validating quantities and recording the refund and stock return.
- Gift cards and the customer points ledger use FOR NO KEY UPDATE on the card and customer, respectively. This serializes spenders while permitting foreign-key references. Promo validation locks the promo row FOR UPDATE before reading its remaining uses.
- Transfers conditionally change the status and validate the route. InventoryDomainService sorts products and branches, decrements only where quantity is sufficient and records both legs in the same transaction. No schema, isolation, stock mutation or money calculation changes were required.
- PrismaService retries a callback only on a recognized transaction rollback (P2034, adapter write conflict, 40001 or 40P01). Four attempts maximum, with jittered exponential waits of 20–60, 40–120 and 80–240 ms. Business errors, unique violations and unknown failures are not replayed. Keep external effects outside the callback.

| Regression | Before | After |
|---|---|---|
| Transfer approval replay | Test observed one TRANSFER_APPROVED before the first attempt committed | Zero early emissions, one after the winning commit. An unchanged transition returns without emitting. |
| Generic Prisma P2034 | HTTP 409 DATABASE_REQUEST_FAILED | HTTP 409 TRANSACTION_CONFLICT |
| Driver 40001 and wrapped 40P01 test inputs | HTTP 500 | Same safe 409 envelope with route and timestamp |
| Payment concurrency suite | Eight tests including the deadlock counter | Ten tests including a full shift and a database-injected serialization failure |

The transfer service returns the change flag from the transaction and publishes only after resolution. The API exception filter shares the retry classifier and preserves existing Nest exceptions. Local post-commit notification does not guarantee delivery after a process crash. Durable delivery remains ARCH-07.

## PostgreSQL results

The seven waves ran sequentially in one shift. The test waits for every promise to settle, checks the specific business rejection and status, then verifies the persisted result. Unexpected exceptions fail the test. Each transfer uses its own approved document and each refund a distinct reference.

| Wave | Attempts | Expected successes | Observed | Reconciliation |
|---|---:|---:|---:|---|
| Single-unit checkout | 100 | 10 | 10 | 10 units to zero |
| Gift card debit | 20 | 10 | 10 | 1,000 less ten debits of 100, zero remaining |
| Full refund | 20 | 1 | 1 | One refund of 100 and one returned unit |
| Redeem 100 points | 10 | 5 | 5 | 500 to zero, five distinct matching orders |
| Single-use promo | 50 | 1 | 1 | One linked order, one use |
| Single-unit transfer | 100 | 50 | 50 | 50 paired movements, 50 requests still approved |
| Shift close | 10 | 1 | 1 | One close audit event, zero variance |

310 attempts, 78 successes and 232 expected rejections. The 16 orders total 1,090 before the 100 refund, leaving 990 cash. The initial 10 units, 55 additional units and one return exactly cover 16 sales and 50 transfers. The source ends at zero and the destination at 50. All 119 movement rows match by branch, type, quantity and order or transfer reference, including both initial receipts. The database deadlock count did not increase.

A separate transaction writes a points adjustment, then raises SQLSTATE 40001 in PostgreSQL on its first attempt. The adapter rolled back the first write and retried once. Exactly one adjustment persisted, taking 100 points to 90. This is controlled fault injection, independent of the business contention cases.

## Verification and reproduction

Use a disposable migrated database ending in _test. Set STOREPILOT_TEST_DATABASE_URL and DATABASE_URL to the same test URL. Run one command at a time.

1. npm.cmd --workspace nestbackend run test -- stock-transfers.service.spec.ts transaction-retry.spec.ts api-exception.filter.spec.ts --runInBand
2. npm.cmd --workspace nestbackend run test:e2e -- payment-concurrency.e2e-spec.ts --runInBand
3. npm.cmd run verify

The first regression runs reproduced pre-commit publication and inconsistent error mapping. After the fixes the focused suites passed 16/16. The initial PostgreSQL run passed 9/9. With injected rollback the suite passed 10/10 in 11.293 seconds on PostgreSQL 18.4. Sampled host CPU averaged 12.0%, peaked at 15.2% and available memory stayed above 34.66 GiB. The pg client emitted its existing overlapping-query deprecation warning. The local cluster was shut down after testing.

Host samples were taken once per second. Each command waited for ten consecutive seconds below 45% CPU with over 12 GiB free. Stop thresholds were five samples at or above 85% CPU or any sample under 8 GiB available. The runner used one CPU affinity and below-normal priority.

Final repository verification passed typecheck, lint, 447 backend tests in 96 suites, 38 frontend tests, builds and Compose configuration. The existing request logger lint warning remains. Over 210 samples the host averaged 12.3% CPU, peaked at 26.2% and retained at least 32.06 GiB of available RAM. Sonar scanner was unavailable locally.
