# ARCH-04 shared mutation receipts

## Change log and rollout

Baseline 38869fb, December 30, 2026. The test used the same top-up amount (5), starting balance (10), 100 concurrent HTTP requests, one authenticated manager, one random key and two Nest application instances sharing disposable PostgreSQL 18.4. Rate limits and job polling were disabled for the fixture. The two instances have independent Prisma pools within one Jest process.

| Behavior | Before | After |
|---|---|---|
| Card ledger entries from 100 identical top-ups | 100, failing the single-entry assertion | 1, all 100 responses equal |
| Scope | Several endpoint-specific references, no common header | Store, authenticated actor, operation and opaque key |
| Changed amount on the same key | Header ignored | HTTP 409 IDEMPOTENCY_CONFLICT |
| Replay after a subsequent top-up | Another top-up possible | Original balance 15 returned even after the balance reached 20 |
| Legacy checkout body reference | Lookup checked store and payload | Also checks the original operator, rejects a different operator |
| Recovery | No shared response for these operations | A committed response survives app restart. An aborted transaction leaves no pending claim. |

Deploy the additive Prisma 7.7.0 migration with npm.cmd run db:deploy and regenerate the client with npm.cmd run db:generate before serving keyed writes. Keep all writers on the updated version before enabling clients. Older servers ignore this header. A rollback to such servers requires pausing keyed traffic and reconciling outstanding requests first. The demo seed clears receipts along with the records it replaces. Never seed a live store.

## Client contract

Send one unpredictable Idempotency-Key per logical action, preferably a UUID. Use 1–128 ASCII letters, digits or the characters dot, underscore, colon and hyphen. Keep the same key, target, body, store and account when recovering from a lost response. Retain existing refundId, receiptId, redemptionId, campaign quote and checkout body reference when applicable. Separate actions need separate keys. Without the header the existing operation-specific behavior applies.

The key is scoped by resolved store, actor and operation. The fingerprint includes the path ID and JSON body. Object keys are sorted recursively, array order is significant. A changed valid request within this scope conflicts. Authentication, authorization and validation still take priority. Both the first execution and replay use the original HTTP endpoint status and body. Request tracing headers are fresh. Missing or newly inaccessible records can prevent a replay.

| Operation | API path after /api | What is protected |
|---|---|---|
| Checkout and refund | POST sales-orders, POST sales-orders/:id/refunds | Order creation, tender, points and stock, refund lines and reversals. The legacy body reference remains store-unique. |
| Purchase receipt | POST purchase-orders/:id/receipts | Received quantities, stock and cost changes |
| Transfers | POST stock-transfers, PATCH stock-transfers/:id/{approve,receive,cancel} | Creation and each transition have separate scopes |
| Gift cards | POST gift-cards, POST gift-cards/redeem, POST gift-cards/:id/{adjust,top-up}, PATCH gift-cards/:id/status | Issue, debit, adjustment, top-up and status |
| Loyalty | POST customers/:id/points, POST crm/expire | Point entries and inactivity expiry |
| Cash | PATCH cash-shifts/:id/close | Close, audit and transactional webhook enqueue |
| CRM | POST crm/campaigns | Existing campaign creation, audience and codes. Preview stays read-only. MKT is on hold. |

## Lifetime, failure handling and data protection

All 16 operations share a 24-hour retry window measured by PostgreSQL from receipt creation. A replay does not extend it. Expired entries are ignored immediately. A new successful keyed write removes up to 32 expired rows with SKIP LOCKED. Idle databases can retain expired ciphertext until writes resume. For strict physical retention, schedule the same bounded deletion independently. After expiry a request may perform another mutation. Check the original ledger or business reference before retrying outside the window.

The Nest interceptor carries request-local state only. The service resolves the store and authorizes the current caller before returning a snapshot. Transactions acquire a scoped PostgreSQL advisory lock. Read Committed lets a waiter see the previous commit after the lock is acquired. A separate SHA-256 scope digest identifies the row. A lock collision can serialize unrelated requests without sharing results. There is no persistent in-progress marker to steal or abandon.

Business writes, response storage and expiry commit together. Losing the session before commit rolls everything back and releases the lock. Losing the response after commit permits replay. A failed business request is not saved. Local sale, transfer and shift events are skipped on replay. This does not guarantee durable event delivery after a crash. ARCH-07 owns that requirement.

The table contains the scoped digest, HMAC request fingerprint, sealed snapshot and expiry. No request headers, raw key or request body are stored. The serializer excludes credential fields, card codes, sale receipt tokens and legacy sale key/hash fields. The card and sale fields required by the existing API are read from their authorized source records during replay. Remaining data can include personal information. AES-256-GCM seals it with a random nonce and authenticates the scope and fingerprint. Protect database backups and restrict table access.

All replicas need the same existing JWT keyring. The snapshot uses a separately derived key and retains the key ID. Rotate to a new ID and keep the previous key available for at least 24 hours after its last write. Do not repurpose an ID. Missing key material returns 503 without posting again. Restore it before retrying. Never put a token, card number or customer information in an idempotency key.

## Evidence

Run npm.cmd --workspace nestbackend run test:e2e -- mutation-receipts.e2e-spec.ts --runInBand against a migrated, disposable PostgreSQL database. Set DATABASE_URL and STOREPILOT_TEST_DATABASE_URL to its URL ending in _test. Each test wave completes before the next one starts.

- The top-up test plus the other 15 endpoint waves sent 1,600 requests in groups of 100, split between two app instances. Every wave asserted matching responses. Ledger checks cover card entries, stock, orders, refunds, points and campaign count. Additional setup, access checks and retries are excluded from the 1,600.
- Closed both app instances and created fresh instances against the same database. Replayed the original top-up after another actor changed the balance. A different store could use the same key independently. Cross-store access and a downgraded role returned 403. Using another operator's legacy checkout reference returned 409.
- Verified a thrown callback and an explicitly disconnected PostgreSQL session with a lock and uncommitted balance change. The next top-up completed exactly once. Forced expiry through the test row timestamp, verified reuse and bounded cleanup, and checked key rotation with and without the original key.
- The final focused suite passed 3/3 in 16.837 seconds. Host CPU averaged 13.3%, peak 19.5%, minimum available RAM 34.22 GiB. Serial runner, one-second samples, ten consecutive seconds below 45% CPU and above 12 GiB free to start. Stop after five samples at or above 85% CPU or immediately under 8 GiB free. The existing pg client deprecation warning remains.
- Separate compiled-process check outside Jest on the same disposable cluster. The first process (PID 9492) logged in and topped up a new card, then exited. The second (PID 27036) booted independently, logged in again and retried with the same key. Both saw one ledger entry, a balance of 15 and matching response digests. CPU peak 13.9%, minimum available RAM 34.64 GiB. PostgreSQL shut down cleanly.
- npm.cmd run verify passed Prisma generation, typecheck, lint, 447 backend and 38 frontend tests, builds and Compose validation. Host CPU averaged 12.5%, peaked at 25.4% and available memory stayed at or above 31.73 GiB over 214 samples. The existing request logger warning remains. OpenAPI check passed with all 16 headers documented. Duplication was 0.43% across 353 files.

### CI follow-up

[Run 29](https://github.com/darklordemperor/StorePilot/actions/runs/52684768735) passed verification and coverage but returned ECONNRESET in both concurrent HTTP cases. Supertest's first request owned a temporary listener and could close it while other clients were connecting. Each test instance now listens on its own ephemeral loopback port until app.close(). No request retries, reduced concurrency or relaxed assertions. Two consecutive local reruns passed all three cases each, with 1,600 wave requests per run. CPU peaks were 17.4% and 17.5%, with at least 34.39 GiB available.
