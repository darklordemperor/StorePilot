# StorePilot — Clean Architecture & Optimization Task Backlog

This document is an actionable engineering specification for AI coding agents and developers to refactor, secure, and optimize **StorePilot** following Clean Architecture principles.

---

## Project Context & Guardrails (Read Before Starting)

- **Monorepo Root**: `C:\projects\StorePilot` (`nextjsfrontend` + `nestbackend`)
- **Database**: PostgreSQL 16 (`localhost:5433` on host, `5432` in Docker)
- **Prisma Constraint**: Prisma is pinned to `7.7.0` (`@prisma/client`, `@prisma/adapter-pg`, `prisma`). **Do NOT upgrade Prisma to `7.8.0` or run `npm audit fix --force`**, as `7.8.0` triggers Windows Defender quarantine on this environment.
- **Standard API Error Envelope**: All backend errors must preserve the shape enforced by `nestbackend/src/common/filters/api-exception.filter.ts`:
  ```json
  {
    "statusCode": 400,
    "code": "BAD_REQUEST",
    "message": "...",
    "path": "/api/...",
    "timestamp": "2026-11-03T..."
  }
  ```
- **Verification Command**:
  ```powershell
  npm.cmd run verify
  ```

---

## Priority 1 — Critical Security & Data Exposure Fixes

### [x] Task 1: Prevent Privilege Escalation on Public Registration
- **Files**:
  - `nestbackend/src/auth/dto/register.dto.ts` (lines 26–29)
  - `nestbackend/src/auth/auth.service.ts` (lines 41–61)
  - `nestbackend/src/auth/auth.service.spec.ts`
- **Problem**: `RegisterDto` exposes an optional `role?: Role` field and `AuthService.register()` assigns `role: registerDto.role ?? Role.STAFF`. Any unauthenticated user can self-register as `OWNER`.
- **Action Required**:
  1. Remove `role` from `RegisterDto` (`nestbackend/src/auth/dto/register.dto.ts`).
  2. Hardcode `role: Role.STAFF` inside `AuthService.register()` (`nestbackend/src/auth/auth.service.ts`).
  3. Keep privileged user creation/promotion restricted to `OWNER` via `UsersController` (`POST /api/users`, `PATCH /api/users/:id`).
- **Acceptance Criteria**:
  - `POST /api/auth/register` ignores or rejects `role` in request body (via `ValidationPipe` whitelist) and always creates a `STAFF` user.
  - Unit tests in `auth.service.spec.ts` verify `Role.STAFF` assignment on registration.

---

### [x] Task 2: Stop Leaking `passwordHash` in Relational API Responses
- **Files**:
  - `nestbackend/src/users/users.service.ts` (lines 8–20)
  - `nestbackend/src/sales-orders/sales-orders.service.ts` (lines 63, 124, 136)
  - `nestbackend/src/stock-movements/stock-movements.service.ts` (lines 50, 58, 65, 73)
- **Problem**: `SalesOrdersService` and `StockMovementsService` use `include: { user: true }`, which serializes the entire Prisma `User` record—including `passwordHash`—in HTTP responses.
- **Action Required**:
  1. Extract a shared `PUBLIC_USER_SELECT` constant (e.g., in `nestbackend/src/common/constants/prisma-selects.ts` or a dedicated User presenter/mapper):
     ```ts
     export const PUBLIC_USER_SELECT = {
       id: true,
       email: true,
       name: true,
       role: true,
       isBanned: true,
       storeId: true,
       branchId: true,
       createdAt: true,
       updatedAt: true,
     } as const;
     ```
  2. Replace every `user: true` inside `include` blocks across `SalesOrdersService` and `StockMovementsService` with `user: { select: PUBLIC_USER_SELECT }`.
  3. Add response DTOs / serializer interceptors so raw database models are not leaked directly from controllers.
- **Acceptance Criteria**:
  - No endpoint under `/api/sales-orders`, `/api/stock-movements`, `/api/users`, or `/api/auth` ever includes `passwordHash` in its response payload.

---

### [x] Task 3: Enforce User Ban & Role Checks on Token Refresh and JWT Validation
- **Files**:
  - `nestbackend/src/auth/auth.service.ts` (lines 88–109)
  - `nestbackend/src/auth/jwt.strategy.ts` (lines 28–30)
  - `nestbackend/src/users/users.service.ts` (lines 56–65)
- **Problem**:
  - `AuthService.refresh()` does not check `storedToken.user.isBanned`, allowing banned users to mint fresh access tokens for up to 7 days.
  - `UsersService.update()` does not revoke active refresh tokens when `isBanned: true` is set.
  - `JwtStrategy.validate()` trusts the static JWT payload without checking if the user was banned or had their role changed in PostgreSQL.
- **Action Required**:
  1. In `AuthService.refresh()`, check `if (storedToken.user.isBanned)` -> revoke the token and throw `UnauthorizedException('Your account is banned')`.
  2. In `UsersService.update()`, when `dto.isBanned === true`, revoke all active refresh tokens for that user (`refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } })`).
  3. In `JwtStrategy.validate(payload)`, look up the user in `PrismaService` (selecting `id, email, role, isBanned`), throw `UnauthorizedException` if missing or `isBanned`, and attach the live database `role` to `request.user`.
- **Acceptance Criteria**:
  - Banning a user immediately blocks subsequent authenticated API calls and token refresh attempts with `401 Unauthorized`.

---

## Priority 2 — Clean Architecture & Domain Invariant Refactoring

### [x] Task 4: Extract Shared Inventory Domain Service / Use Cases
- **Files**:
  - `nestbackend/src/inventory/inventory.service.ts`
  - `nestbackend/src/stock-movements/stock-movements.service.ts`
  - `nestbackend/src/sales-orders/sales-orders.service.ts`
- **Problem**: Stock calculation, negative-stock validation, `InventoryStock` upsert logic, and `StockMovement` creation are duplicated across `SalesOrdersService` and `StockMovementsService`, tightly coupling controllers/services to Prisma transaction internals.
- **Action Required**:
  1. Create a domain/application service (e.g., `InventoryDomainService` or `RecordStockMovementUseCase`) that accepts a Prisma transaction client (`Prisma.TransactionClient`) and handles:
     - Computing delta from `StockMovementType` (`IN`/`RETURN` = `+qty`, `OUT`/`SALE` = `-qty`, `ADJUSTMENT` = absolute or signed delta).
     - Enforcing non-negative stock invariants (`quantity >= 0`).
     - Updating `InventoryStock` and appending a `StockMovement` audit record atomically.
  2. Refactor both `StockMovementsService` and `SalesOrdersService` to delegate stock changes to this shared domain service.
- **Acceptance Criteria**:
  - Stock adjustment rules exist in a single canonical domain service with unit tests covering all `StockMovementType` values and negative stock rejection.

---

### [x] Task 5: Enforce Sales Order Lifecycle State Machine & Immutable Stock Ledger
- **Files**:
  - `nestbackend/src/sales-orders/sales-orders.service.ts` (lines 11–152)
  - `nestbackend/src/sales-order-items/sales-order-items.service.ts` (lines 10–98)
  - `nestbackend/src/stock-movements/stock-movements.service.ts` (lines 69–79)
- **Problem**:
  - Approving a `DRAFT` order via `PATCH /api/sales-orders/:id` (`{ status: 'COMPLETED' }`) updates the status column in `SalesOrdersService.update()` **without deducting `InventoryStock` or creating `StockMovement` (`SALE`) records**.
  - Changing a `COMPLETED` order to `CANCELLED` or `REFUNDED` (or deleting it) does not restore branch inventory or record a `RETURN` movement.
  - Mutating `SalesOrderItemsService` (`create`/`update`/`remove`) on an already `COMPLETED` order changes `totalAmount` without adjusting inventory stock.
  - `StockMovementsService.update()` and `remove()` mutate or delete historical ledger records without updating `InventoryStock`.
- **Action Required**:
  1. Refactor `SalesOrdersService.update()` to run inside `this.prisma.$transaction(...)` and enforce valid state transitions:
     - `DRAFT -> COMPLETED`: Deduct stock for all order items and create `StockMovementType.SALE` records.
     - `COMPLETED -> CANCELLED` or `COMPLETED -> REFUNDED`: Restore stock for all order items and create `StockMovementType.RETURN` records.
     - Reject invalid transitions (e.g., `CANCELLED -> COMPLETED` or `REFUNDED -> DRAFT`) with `BadRequestException`.
  2. In `SalesOrdersService.remove()`, either restrict deletion to `DRAFT`/`CANCELLED` orders or automatically restore stock inside a transaction before deleting a `COMPLETED` order.
  3. Restrict `SalesOrderItemsService` mutations (`create`, `update`, `remove`) to orders in `DRAFT` status only.
  4. Make `StockMovement` an append-only ledger (restrict `PATCH`/`DELETE` or ensure compensating stock adjustments are applied).
- **Acceptance Criteria**:
  - Creating a `DRAFT` order leaves stock unchanged; approving it to `COMPLETED` deducts stock and logs `SALE` movements; cancelling/refunding it restores stock and logs `RETURN` movements.

---

### [x] Task 6: Validate Duplicate Product Lines & Tenant Ownership in `SalesOrdersService.create`
- **Files**:
  - `nestbackend/src/sales-orders/sales-orders.service.ts` (lines 16–46)
- **Problem**:
  - `if (products.length !== dto.items.length)` fails when an order contains two line items with the same `productId`.
  - No check verifies that `branch.storeId === dto.storeId`, `product.storeId === dto.storeId`, or `customer.storeId === dto.storeId`.
- **Action Required**:
  1. Deduplicate `dto.items.map(i => i.productId)` into a `Set` before comparing against `products.length`, and aggregate or sequentially apply quantities per product when checking available stock.
  2. Validate that the target `branch`, all `products`, and optional `customer` belong to `dto.storeId` (and that `product.isActive === true`).
- **Acceptance Criteria**:
  - Orders with duplicate product IDs or cross-store branch/product mismatches are handled deterministically with clear `400 Bad Request` errors and unit tests.

---

### [x] Task 7: Validate Statistics Query Parameters & Sync Live Order Metrics
- **Files**:
  - `nestbackend/src/statistics/statistics.controller.ts`
  - `nestbackend/src/statistics/statistics.service.ts`
  - `nestbackend/src/statistics/dto/statistics-query.dto.ts` (new file)
- **Problem**:
  - `StatisticsController.findAll` manually casts `month` and `year` with `Number()` without validation (`NaN` or out-of-range values can produce invalid dates).
  - `BusinessStatistic` only reflects static seed data and never updates when live `SalesOrder` or `StockMovement` operations occur.
- **Action Required**:
  1. Create `StatisticsQueryDto` with `@IsOptional()`, `@IsIn(['week', 'month', 'year'])`, `@Type(() => Number)`, `@IsInt()`, `@Min(1)`, `@Max(12)` for `month`, and `@Min(2000)`, `@Max(2100)` for `year`.
  2. Update `BusinessStatistic` (upsert by UTC day) when orders complete/refund or stock movements (`IN`/`RETURN`) are recorded, so live operations immediately reflect on the dashboard.
- **Acceptance Criteria**:
  - Invalid query params (`?month=99&period=invalid`) return `400 Bad Request` via `ValidationPipe`.
  - Completing a new sales order increments today's/current period's revenue, order count, and units sold.

---

## Priority 3 — Backend Performance, Pagination & Query Optimization

### [x] Task 8: Eliminate N+1 Queries & Race Conditions in `SalesOrdersService.create`
- **Files**:
  - `nestbackend/src/sales-orders/sales-orders.service.ts` (lines 67–111)
  - `nestbackend/src/inventory/inventory-domain.service.ts`
- **Problem**: `SalesOrdersService.create` runs `findUnique`, `upsert`, and `stockMovement.create` sequentially inside a `for (const item of items)` loop, and uses JS `Number` float math for `Decimal` currency totals.
- **Action Required**:
  1. Batch-fetch all `InventoryStock` rows for the branch and product IDs in a single `tx.inventoryStock.findMany(...)` call before the loop.
  2. Use atomic stock updates (`updateMany` with `where: { productId, branchId, quantity: { gte: item.quantity } }, data: { quantity: { decrement: item.quantity } }`) and verify `count === 1` to prevent race conditions under concurrent requests.
  3. Batch-insert stock movements with `tx.stockMovement.createMany(...)`.
  4. Round currency calculations to 2 decimal places (`Math.round(val * 100) / 100` or `Prisma.Decimal`) to avoid IEEE-754 floating-point drift.
- **Acceptance Criteria**:
  - Stock verification and movement logging execute in batched queries without N+1 roundtrips or concurrent negative-stock race conditions.

---

### [x] Task 9: Add Optional Filtering & Pagination Support to List Endpoints
- **Files**:
  - `nestbackend/src/common/dto/pagination-query.dto.ts` (new file)
  - `nestbackend/src/products/products.controller.ts` & `products.service.ts`
  - `nestbackend/src/sales-orders/sales-orders.controller.ts` & `sales-orders.service.ts`
  - `nestbackend/src/stock-movements/stock-movements.controller.ts` & `stock-movements.service.ts`
  - `nestbackend/src/customers/customers.controller.ts` & `customers.service.ts`
  - `nestbackend/src/inventory/inventory.controller.ts` & `inventory.service.ts`
  - `nextjsfrontend/lib/api.ts`
- **Problem**: All `findAll()` endpoints return unbounded table dumps with no `limit`, `offset`/`page`, `storeId`, `branchId`, or `search` filtering.
- **Action Required**:
  1. Introduce a shared query DTO supporting optional `limit`, `offset` (or `page`), `search`, `storeId`, and `branchId`.
  2. Maintain backward compatibility (returning the array when pagination metadata is not requested, or updating `nextjsfrontend/lib/api.ts` in lockstep if a paginated envelope is used).
- **Acceptance Criteria**:
  - Endpoints support `?limit=5` (used by Dashboard Overview) and `?search=...` without over-fetching entire tables.

---

## Priority 4 — Frontend State, Caching & UX Improvements

### [x] Task 10: Fix Stale Module-Level Cache Across Sessions & Cross-Resource Mutations
- **Files**:
  - `nextjsfrontend/lib/use-api-resource.ts` (lines 14–96)
  - `nextjsfrontend/components/auth-provider.tsx` (lines 84–89)
  - `nextjsfrontend/app/dashboard/sales-orders/page.tsx`
  - `nextjsfrontend/app/dashboard/stock-movements/page.tsx`
  - `nextjsfrontend/app/dashboard/products/page.tsx`
- **Problem**:
  - `resourceCache` in `use-api-resource.ts` is a global `Map<string, unknown>` that is never cleared on logout/login, leaking cached data across user roles in the same browser tab.
  - Mutating orders or stock movements only calls `reload()` for the current page's cache key, leaving `"dashboard:overview:..."` and `"dashboard:inventory"` stale when navigating between tabs.
- **Action Required**:
  1. Export `clearResourceCache(prefix?: string)` from `nextjsfrontend/lib/use-api-resource.ts`.
  2. Call `clearResourceCache()` inside `clearStoredAuth()` and `persistAuth()` in `nextjsfrontend/components/auth-provider.tsx`.
  3. Invalidate related cache keys (e.g., `clearResourceCache("dashboard:")`) whenever a create/update/delete mutation succeeds on any dashboard page.
- **Acceptance Criteria**:
  - Logging out or switching accounts immediately purges all cached API responses.
  - Creating a sales order or stock movement immediately reflects updated stock and KPIs when navigating to Overview or Inventory.

---

### [x] Task 11: Complete Unfinished UI Actions & Thai/English Localization
- **Files**:
  - `nextjsfrontend/app/dashboard/page.tsx` (lines 150–152, 173–271)
  - `nextjsfrontend/app/dashboard/settings/page.tsx` (lines 48–58)
  - `nextjsfrontend/lib/i18n.ts`
- **Problem**:
  - The `+ New Sale` button in `DashboardPage` (`app/dashboard/page.tsx` line 150) has no navigation or click handler.
  - Analytics card titles, descriptions, and chart labels in `app/dashboard/page.tsx` (lines 173–271, 517, 590, 678–716) are hardcoded in English instead of using `t(...)` from `nextjsfrontend/lib/i18n.ts`.
  - The Business Profile inputs and `Save Changes` button in `SettingsPage` (`app/dashboard/settings/page.tsx` lines 48–58) are unconnected static inputs.
- **Action Required**:
  1. Link the `+ New Sale` button on `DashboardPage` to `/dashboard/sales-orders`.
  2. Move hardcoded English strings in `DashboardPage`, `SalesOrdersPage`, and `SettingsPage` into `nextjsfrontend/lib/i18n.ts` with both Thai (`th`) and English (`en`) translations.
  3. Wire the Business Profile section in `SettingsPage` to read and update the primary `Store` record via `PATCH /api/stores/:id`.
- **Acceptance Criteria**:
  - Switching between Thai (`th`) and English (`en`) translates all dashboard analytics headings and labels.
  - Clicking `+ New Sale` navigates to `/dashboard/sales-orders`, and `SettingsPage` persists store profile changes.

---

## Priority 5 — Testing & Verification Suite

### [x] Task 12: Expand Unit & Integration Test Coverage
- **Files**:
  - `nestbackend/src/sales-orders/sales-orders.service.spec.ts` (new file)
  - `nestbackend/src/users/users.service.spec.ts` (new file)
  - `nestbackend/src/statistics/statistics.service.spec.ts` (new file)
  - `nestbackend/src/auth/roles.guard.spec.ts` (new file)
- **Problem**: Only 4 spec files currently exist (`app.controller.spec.ts`, `auth.service.spec.ts`, `api-exception.filter.spec.ts`, `stock-movements.service.spec.ts`). Core business workflows (`SalesOrdersService`, `UsersService`, `StatisticsService`, `RolesGuard`) have zero unit tests.
- **Action Required**:
  1. Add unit tests for `SalesOrdersService`:
     - Order creation (`DRAFT` vs `COMPLETED`), stock deduction, insufficient stock rejection, duplicate product IDs, and status transitions (`DRAFT -> COMPLETED -> CANCELLED/REFUNDED`).
  2. Add unit tests for `UsersService`:
     - Ensuring `passwordHash` is excluded, role promotion/demotion, and refresh token revocation on ban.
  3. Add unit tests for `RolesGuard` (`OWNER`, `MANAGER`, `STAFF` access matrix) and `StatisticsService` (`week`, `month`, `year` range calculations).
  4. Run full verification:
     ```powershell
     npm.cmd run verify
     ```
- **Acceptance Criteria**:
  - All unit tests, ESLint checks, Next.js production build, NestJS build, and `docker compose config` pass cleanly.

---

## Completed Feature Phases (Post-Refactor Roadmap)

### [x] Phase 1 — Multi-Tenant Hardening, Purchasing Lifecycle & Costing
- Store ISO-4217 `currency` and IANA `timezone` settings, owner self-lockout guard, and tenant store isolation.
- Purchase Order cancellation/short-close (`PATCH /api/purchase-orders/:id/cancel`) and supplier archival (`DELETE /api/suppliers/:id`).
- Refresh token family rotation & reuse revocation, `HttpOnly` refresh cookies, `PATCH /api/auth/password`, and `POST /api/auth/logout-all`.
- `SalesOrderItem.unitCost` snapshot and COGS / Gross Profit / Gross Margin % in `GET /api/statistics/branch-performance`.
- Owner API error log lookup (`GET /api/activity/errors`).

### [x] Phase 2 — POS Checkout, WAC Costing, CSV Import, Cash Shifts & CI Gates
- Dynamic store `currency` & `timezone` formatting via `StoreContextProvider` and global store switcher + default branch pre-selection.
- Weighted Average Cost (WAC) recalculation on Purchase Order receipts.
- POS SKU/barcode quick-scan, discounts, VAT/tax, payment methods (`CASH`/`CARD`/`QR`/`TRANSFER`), and updated printable receipts.
- CSV bulk product & opening-stock import with dry-run preview (`POST /api/products/import`).
- Branch cash drawer shifts (`CashShift`: open/close/reconcile variance) and `/dashboard/cash-shifts` UI.
- CI quality gates (`sonar-project.properties`, Jest `coverageThreshold`, `npm run lint:cpd`), structured JSON request logging (`X-Request-Id`), enriched `/api/health`, and `scripts/backup-staging.ps1`.

### [x] Phase 3 — Promo Codes, Loyalty Ledger, Z-Report, Labels, Sessions & Frontend LCOV
- PostgreSQL HTTP E2E tests for Phase 2 features (`25/25` passing).
- Global `activeStoreId` filtering across dashboard pages.
- Store-scoped `PromoCode` rules engine (`PERCENTAGE` / `FIXED`) wired into POS checkout.
- Append-only `CustomerPointEntry` loyalty points ledger (`GET/POST /api/customers/:id/points`, earn on sale, redeem at checkout).
- Mid-shift `CashShiftMovement` (`CASH_IN`/`CASH_OUT`/`SAFE_DROP`) and printable End-of-Day Z-Report (`GET /api/cash-shifts/:id/z-report`).
- One-click low-stock PO generation, store-unique `Product.barcode`, printable shelf labels, and formula-safe CSV exports across Branch Performance, Cash Shifts, and Activity logs.
- Active session management (`GET /api/auth/sessions`, `DELETE /api/auth/sessions/:id`), route-level `@Throttle` hardening, expanded Playwright browser E2E, and frontend LCOV coverage (`test:frontend:cov`) wired into SonarQube and CI.

### [x] Phase 4 — Store Timezone Reports, Hardened Docker, OpenAPI Check, Alerts, Split Payments, Expenses P&L & Variants/Bundles
- Store-timezone date-range bounds (`nestbackend/src/common/timezone.ts` + frontend timezone labels), expanded `ActivityAction` audit coverage, POS keyboard shortcuts (`F2` / `Ctrl+Enter`), Code 39 receipt/PO/transfer barcodes, and CSV exports across Products, Customers, Purchases, and Expenses.
- Non-root hardened Dockerfiles with `HEALTHCHECK`, `nestbackend/openapi.json` export & CI contract gate (`npm run openapi:check`), and CI LCOV/Playwright artifact uploads.
- Operational alerts endpoint (`GET /api/statistics/alerts`) + header notification bell, split-tender `SalesOrderPayment` checkout & cash-shift reconciliation, `ExpensesModule` + Branch Performance Net Profit P&L, and Product Variants (`parentProductId` / `variantAttributes`) + Bundle Kits (`ProductBundleItem`).

### [x] Phase 5 & 6 — Gift Cards, Signed Webhooks, Executive P&L, Daily Digest, Command Palette & DR Verification
- Multi-component Bundle & Variant editing UI, split-payment breakdown on Order Details & Receipts, bundle component stock restoration on cancel/refund, and `phase4.e2e-spec.ts` PostgreSQL HTTP E2E suite.
- Expense filters/KPIs + `ActivityEvent` audit logging, Executive P&L & Payment Mix overview panel (`GET /api/statistics/executive-summary`), and configurable `STAFF` branch isolation (`ENFORCE_STAFF_BRANCH_ISOLATION`).
- `GiftCardsModule` + `/dashboard/gift-cards` UI + POS `GIFT_CARD` payment option, `WebhooksModule` (HMAC-SHA256 signing, delivery logs, retry, Settings UI, and live dispatch on `SALE_COMPLETED`, `CASH_SHIFT_CLOSED`, `LOW_STOCK`), `NotificationsModule` daily digest, `POST /api/customers/import` + downloadable CSV template, `Ctrl+K` Command Palette, and `scripts/verify-backup-restore.ps1` DR smoke test.

## Performance optimization and scalability

[Full change log and before/after results](docs/performance/perf-01-05.md) · [First product benchmark](docs/performance/baseline.md). P0 is highest priority. M and L estimate relative effort. Unchecked items include partial work. Proposed targets below are hypotheses to validate against the baseline. Use isolated fixtures, identical data and build settings, warm-up and repeat runs. Record commit or working tree, hardware, versions, sample count, error rate, cache state and raw artifacts. Never use real customer data or shared checkout accounts.

### [x] PERF-01 — Reproducible baseline (P0, M, verified locally)

Two fresh PostgreSQL fixtures, 3 VUs × 30 iterations × 9 endpoints, 270/270 successful checks per run. Recreate with scripts/perf-run.ps1. Fresh rerun P95 was 695 ms overall and 699 ms at checkout. Keep the PERF-10 latency targets open.

- Build the production console and record route chunks, compressed transfer, LCP, INP and CLS. Measure login, dashboard, product list/search, inventory, orders, checkout, branch performance and reports using k6 against a disposable deployment. Keep checkout writes isolated per worker.
- Start with the product fixture. Expand to 5 stores, 50 branches, 10k products, 20k customers, 100k orders and 500k movements. Capture cold and warm runs, P50/P95/P99, throughput, request/response bytes, SQL duration, CPU, RSS and event loop delay.
- Done when a fresh environment reproduces the dataset, run commands and baseline table with sample sizes and failures. Separate synthetic service timings from HTTP and browser results.

### [x] PERF-02 — API response size (P0, M, verified locally, depends on 01)

CI runs stock-lists.e2e-spec.ts against PostgreSQL. Product and customer JSON fell 41.9% and 40.2% on their respective fixtures. Verified a 2,000-SKU export. Clients consuming full lists must follow cursors.

- Compare fields used by each list and detail screen with Prisma selects and nested relations. Start with products, then orders, inventory and customers. Keep PUBLIC_USER_SELECT, ownership and role filtering. Bound list sizes and verify stable cursor ordering.
- Align list/detail DTOs, OpenAPI and frontend types. Test empty pages, optional relations and real serialized payload sizes. Preserve detail and edit flows. Check external clients before releasing narrower responses.
- Done when contract tests and openapi:check pass and CI flags payload growth. Aim for 30–50% fewer raw bytes on overfetching routes and under 100 KB compressed per normal list page.

### [x] PERF-03 — Database queries and indexes (P0, L, verified locally, depends on 01)

Product page and aggregation plans use existing indexes. Partial and empty page tests passed. Report-local JIT control brought branch P95 from 3.12 s to 587 ms on the reused fixture and 710 ms on the fresh repeat. Reconciled all 30 fresh checkouts.

- Profile product search and stock totals, order date/status filters, stock ledger, reports and customer lookup. Capture query counts and EXPLAIN (ANALYZE, BUFFERS) on representative reads. Compare single and many-branch stores, deep pages and sparse stock.
- Remove N+1 reads, aggregate page IDs in SQL and review existing composite indexes before adding migrations. Check pool waits and transaction duration. Keep stock writes in InventoryDomainService.
- Done when plans, transferred rows and timings support each change, totals match across empty/partial pages and concurrency tests pass. Target hot query P95 below 50 ms.

### [x] PERF-04 — Streaming response compression (P0, M, verified locally, depends on 01)

Direct and proxy decoding checks passed after disabling proxy gzip for Nest API traffic. Eight-way gzip loop delay P95 fell 6.47 to 2.85 ms. Brotli quality 5 costs 398 extra bytes on the synthetic fixture.

- Replace synchronous zlib calls. Compare direct Nest streaming with proxy compression. Check Brotli and gzip levels, threshold, q-values, Vary, identity, existing encoding, no-transform, media and SSE.
- Test decoded JSON and CSV equality, first SSE event delivery and proxy passthrough. Measure event loop delay, CPU, throughput, wire bytes and P95 with and without compression.
- Done when no response is double encoded, direct access works and concurrent runs confirm lower blocking without material latency or transfer regression.

### [x] PERF-05 — Route JavaScript size (P1, M, verified locally, depends on 01)

Cold encoded route JS fell from 213,098 to 211,692 bytes against the previous implementation. Median click-to-dialog fell from 367 to 167 ms (65 ms after hover). The aspirational 20–30% reduction was not reached.

- Inspect production route manifests and browser network traces for dashboard, sales/POS, products, inventory and reports. Review shared translations, dependencies, client boundaries, tree shaking and server component candidates.
- Defer optional panels, charts and import/export tools where profiling supports it. Preserve localized loading states, focus and errors. Test initial navigation and first interaction on slow networks.
- Done when cold browser traces confirm savings without moving unacceptable delay to first use. Aim for 20–30% savings on heavy routes and under 250 KB initial compressed JS per route.

### [x] PERF-06 — Product media and static assets (P1, M, verified locally, after 05)

Chromium at 390 and 1366 px fetched a 4,060-byte thumbnail instead of a 122,498-byte original. Verified orientation, fallback, authorization, cache headers and replacement. WebP selected. S3/R2 tested with mocks only. [Measurements and exceptions](docs/performance/perf-06-07.md)

- Audit upload validation, dimensions and actual bytes. Generate bounded thumbnails and responsive WebP/AVIF variants. Review next/image, sizes, lazy loading below the fold, versioned cache headers and S3/R2 CDN delivery.
- Test invalid images, orientation, fallback, replacement and cleanup. Verify authorization and visual quality at mobile and desktop widths.
- Done when lists avoid originals and measured budgets are reviewed against quality. Proposed limits are 30 KB thumbnail/avatar, 80 KB card and 200 KB detail.

### [x] PERF-07 — Requests and caching (P1, L, verified locally, after 02–03)

Cold concurrent report loads fell from 20 to 1. The warm workload hit 90%. Confirmed isolation, invalidation, cross-tab refresh on navigation and Redis outage fallback. Kept a 15 s branch report TTL for freshness. [Measurements and exceptions](docs/performance/perf-06-07.md)

- Trace waterfalls and duplicate calls. Deduplicate in-flight reads, cancel stale requests, debounce search and parallelize independent work. Scope keys by user permissions, store, branch and filters. Invalidate related keys after writes and prevent stampedes.
- Trial TTLs of 5 min for settings/categories, 30 s products, 15 s dashboard and 60 s reports. Verify Redis failure, cross-tab updates and store switching. Always recheck checkout stock transactionally.
- Done when request counts drop, isolation and freshness tests pass and eligible cache hit rates are measured against an 80% target.

### [x] PERF-08 — React rendering (P1, M, verified locally, after 05)

- Profile product, inventory, customer and order tables, POS cart and charts. Record commits, long tasks, DOM size and input delay during filtering, scrolling and cart changes.
- Split frequently changing context, memoize expensive work only where measured, virtualize large lists if needed and preserve keyboard access, focus, skeletons and print views.
- Done when repeat traces show shorter interactions and no accessibility regressions. Target INP ≤200 ms, LCP ≤2.5 s and CLS ≤0.1.

Product interaction 128 → 56 ms and inventory 72 → 64 ms in Chromium. Browser tests passed 33/33. [Trace conditions and field INP limits](docs/performance/perf-08-10.md)

### [x] PERF-09 — Network and runtime infrastructure (P1, L, verified locally, after 04 and 07)

- Compare TLS/HTTP2, upstream keep-alive, proxy buffering, static caching and SSE timeouts. Inspect Docker layers, standalone Next output, runtime dependencies, resource limits and cold startup.
- Measure PostgreSQL pool waits, autovacuum and slow queries before evaluating PgBouncer. Review Redis eviction, memory and connection reuse. Test degraded dependencies and rollback.
- Done when direct/proxy reports cover image size, startup, CPU, memory, throughput and latency with working health checks, stream delivery and rollback instructions.

Next image 866.45 → 306.42 MB. Verified direct and proxied traffic, HTTP/2, SSE, Redis outage and restart of prior images. [Results and rollback](docs/performance/perf-08-10.md)

### [x] PERF-10 — Load testing and CI budgets (P0, L, verified locally, build on 01 and rerun after 02–09)

- Run isolated k6 smoke (5 VUs/1 min), normal (50/5 min), load (100/10 min), stress (300/15 min), spike (500/2 min) and soak (100/60 min). Scale gradually to host capacity. Abort on saturation or integrity failure. Validate order totals, stock and duplicate submissions.
- Gate PRs on smoke, payload, bundle and Lighthouse CI. Schedule heavier runs separately. Publish sanitized artifacts and Grafana trends. Calibrate thresholds on stable runners and verify a deliberate regression fails.
- Proposed targets are P50/P95/P99 below 100/300/800 ms, checkout and dashboard P95 below 500 ms, errors below 0.1%, TTFB ≤800 ms and Lighthouse performance ≥90. Done when gates consistently catch regressions and owners can reproduce failures locally.

Initial baseline (before latency tuning) — completed all six isolated profiles including the 60-minute soak. Reconciled 9,648 sales and 482,400 in total with zero stock mismatches. Smoke passed all budgets and 14 deliberate regressions were rejected. Load, stress and soak missed proposed latency targets. Hosted runner calibration and remote artifact publication remain unverified. [Before/after, aborted runs and reproduction](docs/performance/perf-08-10.md) · [Metrics](docs/performance/measurements-10.json)

#### [x] PERF-10 follow-up — HTTP P95 below 300 ms (2026-12-27, local)

Same k6 script, pacing, duration and API limits. Load 529.06 → 107.98 ms, Stress 429.13 → 177.65 ms, Soak 742.24 → 27.29 ms. All three passed with zero HTTP errors and stock mismatches. Docker stopped during the first soak. The full replacement hour used a fresh fixture. Stress checkout P95 remains above its separate 500 ms target at 621.02 ms. Extended CI now checks all three overall P95 values. [Change log and reproduction](docs/performance/perf-10-latency.md) · [Before and after](docs/performance/measurements-10-latency.json)

## Realistic Mock Data & Database Scaling

Keep the demo and PERF-10 baselines intact. These are isolated PostgreSQL fixtures with synthetic identities. [Pilot setup, evidence and limitations](docs/performance/mock-data.md)

### [x] DATA-01 — Reproducible pilot and safe lifecycle (P0)

- Create a fresh PostgreSQL 16 container per run, apply repository migrations, validate container labels, loopback port and empty store table. Stop it on success or failure.
- Seed a reproducible transaction plan with a fixed end date. Separate deterministic business inputs from random credentials and receipt identifiers.
- Acceptance: two independent runs yield the same plan hash, business totals and daily output. Reject invalid dates and seeds. Do not connect to an existing application database.

### [x] DATA-02 — Multiple stores and shoppers (P0, after 01)

- Generate two stores, four branches, owners, managers and cashiers, six categories per store, 120 SKUs with varied prices and costs, and 400 synthetic members. Include guests and repeat visits.
- Acceptance: each branch receives sales. Check user, customer, product and branch ownership against the order store. Use only reserved example addresses and exclude credentials from reports.

### [x] DATA-03 — Historical sales and inventory (P0, after 02)

- Create 1,200 baskets over 90 Bangkok calendar days with one to five lines, four payment methods and a higher chance of popular SKUs, lunch hours and weekends. Include drafts, full refunds and cancellations.
- Acceptance: use application sales and inventory services, validate line amounts to two decimals and match SALE and RETURN quantities to order state. No negative closing stock or mismatched balances.

### [x] DATA-04 — Daily reporting and repeatability checks (P0, after 03)

- Rebuild BusinessStatistic and compare again with the source records. Export anonymous per-store daily series plus counts, duration, database size and aggregate totals.
- Acceptance: zero changed days after rebuild, exact net revenue at currency precision, and repeatable daily series across clean databases. Keep the original PERF-10 workload separate.

### [x] DATA-05 — Small profile and scaling controls (P0, verified locally after 04)

- Add configurable profiles and a dry run estimating rows, disk and runtime. Bound batch size and concurrency. Preflight capacity and stop before writing when the selected profile exceeds available resources.
- Small target: 5 stores, 50 branches, 100 users, 10K products, 20K customers, 100K orders, approximately 300K lines and 500K movements over three months.
- Acceptance: complete a full Small run twice. Record actual cardinalities and throughput, verify balanced stock and revenue by store and prevent double counting on retries.

Two fresh runs matched all business counts and daily data byte for byte. Each imported 100,000 orders, 299,860 lines and 500,090 movements at 856.99 and 761.94 orders/s. All five stores reconciled. Retries rebuild from an empty database. [Runbook and results](docs/performance/mock-small.md) · [Measurements](docs/performance/measurements-data-05.json)

### [x] DATA-06 — Demand patterns and customer cohorts (P1, after 05)

- Model holidays, promotions, regional demand, repeat intervals, new versus returning customers, inactive members and slow sellers. Derive seasonal windows from the configured calendar.
- Acceptance: publish the expected distributions and tolerances. Validate weekend and campaign lift, repeat rate, category mix and inactive cohorts against each seed.

Seeded seasonal profiles check each store against [published bounds](docs/performance/data-06-10.md). The original pilot and non-seasonal Small remain available. Verified calendar overrides, multiple seeds and all 600 Large/Enterprise store plans in memory.

### [x] DATA-07 — Purchasing, losses and financial edge cases (P1, after 05)

- Add receipts, replenishment, low-stock items, waste, transfers and physical counts through domain services. Cover split tender, tax, coupons, points, partial refunds and refunds on later dates.
- Acceptance: reconcile receipts, movement history, payments, refunds and net sales per day and branch. Fail on orphan references, overselling, cross-store records or incorrect reversal amounts.

Isolated scenario passed. One replayed receipt, a rejected oversell, an expired-stock loss, a transfer and a physical count closed at 11 and 5 units after a split THB 203.30 sale and a next-day THB 101.65 partial refund. [Daily branch reconciliation](docs/performance/data-tenant.json)

### [x] DATA-08 — Medium profile and query plans (P1, after 05–07)

- Target 20 stores, 200 branches, 1K users, 50K products, 100K customers, 1M orders, 3M lines and 5M movements over one year.
- Compare EXPLAIN (ANALYZE, BUFFERS) on search, cursor paging, stock and daily reporting against Small. Measure index size and write overhead before adding any migration.
- Acceptance: publish before/after plans, p95, disk and import cost. Verify statistics and inventory invariants after import and interrupted-run recovery.

Seasonal Small and Medium passed interruption, replay, reconciliation and dump/restore checks. Medium imported 1,000,000 orders, 3,002,995 lines and 5,003,438 movements. All 20 stores reconciled with zero violations before and after restore. [Cost and SQL p95 comparison](docs/performance/data-06-10.md) · [Small plans](docs/performance/data-plans-small.json) · [Medium plans](docs/performance/data-plans-medium.json)

### [ ] DATA-09 — Large and Enterprise capacity trials (P2, after 08)

- Large target over three years: 100 stores, 1K branches, 10K users, 200K products, 1M customers, 5M orders, 15M lines and 25M movements.
- Enterprise target over five years: 500 stores, 5K branches, 50K users, 1M products, 5M customers, 20M orders, 60M lines and 100M movements.
- Acceptance: run explicitly selected profiles on sized infrastructure only. Record memory, WAL, disk, import time and restore checks. Distinguish capacity estimates from measured results.

**Blocked before migration.** Large needs 166,096 MiB free and Enterprise needs 673,680 MiB. Neither fits this host. [Demand-only results and preflight](docs/performance/capacity-data-09.json) are separate from pending database, WAL, memory and restore measurements. [Dedicated workflow](.github/workflows/data-scale.yml)

### [ ] DATA-10 — Multi-tenant workload and regression automation (P1, after 05, expand after 08–09)

- Add an independent k6 scenario with distinct users, stores and roles. Exercise catalogue reads, purchases, retries, reporting and refunds without altering PERF-10 baseline scripts.
- Acceptance: verify access boundaries, reconcile each store, publish sanitized latency and throughput per operation, and prove the CI check fails on a deliberately inconsistent fixture. Run the pilot in CI and larger profiles on dedicated runners.

Local gate passed, including 162/162 checks across six users, two stores and three roles. Injecting a THB 1 discrepancy made the same command exit 1 for both sale and refund invariants. [Results](docs/performance/data-tenant.json) · [CI configuration](.github/workflows/performance.yml) · [Detailed log](docs/performance/data-06-10.md). Hosted CI and dedicated runner execution still pending.

## Observability and production reliability

[Setup, before/after results and limitations](docs/performance/obs-01-05.md) · [Dashboard](monitoring/dashboards/storepilot-dependencies.json) · [Disposable integration test](scripts/obs-smoke.mjs)

### [x] OBS-01 — Distributed tracing (P0)

- Propagate W3C trace context from the console through Nginx. Trace API, PostgreSQL and Redis operations with configurable server-side sampling. Export via an internal Collector to Tempo.
- Acceptance: preserve a valid trace ID, reject invalid context, retrieve both dependencies under the same ID in Tempo and exclude statements, arguments, credentials and cache keys. Preserve API operation with export disabled.

### [x] OBS-02 — Structured request logs (P0)

- Emit one structured completion per API request with a validated correlation ID, trace and span IDs when enabled, error ID when present, route, duration, severity and outcome. Provision Loki-to-Tempo linking.
- Acceptance: correlate a real API log with the response and trace ID. Assert that test credentials and arbitrary paths or query values do not appear in request logs. Keep identifiers out of metric and stream labels.

### [x] OBS-03 — API metrics (P0)

- Add per-route latency percentiles, throughput, error ratios, pre/post compression bytes, event loop lag and memory to Grafana.
- Acceptance: expose a 300 ms histogram boundary, validate PromQL, compare both byte counters on a compressed response and bound unmatched route labels.

### [x] OBS-04 — PostgreSQL visibility (P0)

- Measure driver time and slow operations, pool saturation, waiting locks, deadlocks, scan rates, database size, WAL position and optional pg_stat_statements aggregates.
- Acceptance: scrape a PostgreSQL 16 fixture with statement statistics enabled, export operation-only query spans and skip extra diagnostic queries when the pool is full.

### [x] OBS-05 — Cache and Redis visibility (P1)

- Distinguish memory and Redis hits, misses, joins, invalidation, eviction, source loads, Redis memory and failures.
- Acceptance: validate a cold and warm read, concurrent joins and invalidation, then stop the disposable Redis server and verify a fresh report succeeds while exposing the read failure.

[OBS-06 through OBS-10 runbook and verification](docs/performance/obs-06-10.md) · [Local measurements](docs/performance/measurements-obs-06-10.json) · [Reliability dashboard](monitoring/dashboards/storepilot-reliability.json). Verified locally, pending production rollout and validation with live traffic.

### [x] OBS-06 — Real user monitoring (P1)

- Capture sampled LCP, INP, CLS, navigation, client exceptions and fetch latency by route template and device class.
- Acceptance: compare a mobile and desktop session, check opt-out and payload limits, and verify no raw URLs, customer identities or secrets leave the browser.

### [x] OBS-07 — Business anomalies (P1)

- Track completed sales, checkout failures, cancellations, refunds, shortages and ledger discrepancies. Compare hourly activity against weekday and campaign baselines.
- Acceptance: reconcile a seeded day to the financial report, count retries once and detect an injected discrepancy without paging on an expected campaign.

### [x] OBS-08 — Service levels and error budgets (P1)

- Define valid events, exclusions and a rolling window. Evaluate 99.9% availability, core API p95 below 300 ms, p99 below 800 ms, 5xx below 0.1%, checkout success at least 99.5%, zero stock discrepancies, LCP at most 2.5 s and INP at most 200 ms.
- Acceptance: document denominators, distinguish missing samples from success, show budget remaining and test a synthetic breach and recovery.

### [x] OBS-09 — Incident response (P1)

- Add multi-window burn-rate rules, P1–P4 severity, deduplication, dashboard links and incident runbooks alongside existing alerts.
- Acceptance: exercise firing, suppression and resolution with promtool and a local notification sink. Document owner, triage, mitigation and rollback for each critical alert.

### [x] OBS-10 — Failure and recovery drills (P1)

- Inject database, Redis, process, latency, pool and storage faults in disposable infrastructure only. Define abort conditions and recovery targets before each run.
- Acceptance: publish detection and recovery times, reconcile orders and inventory after each drill and verify cleanup without affecting developer or production services.

## Business Intelligence & Data Analytics

[BI-01 through BI-05 definitions, before/after and verification](docs/performance/bi-01-05.md). The first five cover the backend sales trends report. Client integration follows in BI-06.

### [x] BI-01 — Sales metric definitions (P1)

- Define which orders qualify, the time basis, currency, refunds, order value and rounding. Explain differences from the existing daily ledger.
- Acceptance: document formulas and demonstrate exact cents above the JavaScript safe integer limit. Missing denominators must return null.

### [x] BI-02 — Store access and reporting window (P1)

- Add a JWT-protected statistics route using the tenant resolver and existing date DTO. Limit each report to one store and 1–90 inclusive calendar days.
- Acceptance: test assigned manager access, cross-store denial, staff denial, unassigned owner selection, unknown store, reversed dates and 90/91-day limits.

### [x] BI-03 — Daily sales series (P1)

- Aggregate by local completion date in PostgreSQL. Return ordered points including empty days with currency and timezone metadata.
- Acceptance: test real orders around a DST transition, include local midnight, exclude the next window and fill gaps without fetching individual orders.

### [x] BI-04 — Previous period comparison (P1)

- Compare the immediately preceding equal number of local dates. Return both ranges, monetary difference and signed percentage change.
- Acceptance: use one aggregate query across both windows, verify a decline against a known baseline and return null for growth from zero.

### [x] BI-05 — Refund breakdown (P1)

- Count partially and fully refunded orders separately and calculate refunded share of gross receipts. Exclude cancelled sales.
- Acceptance: reconcile actual partial and full refund transactions to gross, net, refund percentage and per-order values in disposable PostgreSQL.

### [x] BI-06 — Sales trends dashboard (P1)

- Connect the typed client to sales trends with store selection, date controls, localized labels and comparison cards. Invalidate after sale or refund mutations.
- Acceptance: test Thai and English, loading, errors, empty results and switching stores without stale values. Hide from staff and verify mobile and desktop layouts.

### [x] BI-07 — Product contribution (P2)

- Rank products by retained units and net sales. Define order discount allocation and refund handling before calculating shares.
- Acceptance: fixture with two products, discount and partial return reconciles to order cents. Bound response size and use stable tie breaking.

### [x] BI-08 — Repeat customer analysis (P2)

- Separate guest sales from identified buyers. Define first purchase within each store and compare new and returning buyers without exposing contact data.
- Acceptance: test earlier purchases, repeat visits within the window, refunds and store isolation. Count unique buyers once per period.

### [x] BI-09 — Branch comparison (P2)

- Extend the existing branch performance view with comparable periods and drill-down by branch. Explain differences between event and original-sale dates.
- Acceptance: reconcile branch totals for one store, include branches with no activity and prevent cross-store access.

### [x] BI-10 — Analytics validation and performance (P1)

- Build deterministic reconciliation fixtures for BI reports and capture EXPLAIN ANALYZE, response bytes and p95 on a documented dataset and workload.
- Acceptance: fail on unexplained cent differences or tenant leaks. Record cold and warm measurements for 1, 30 and 90 days and investigate p95 above 300 ms before rollout.
- Local authenticated HTTP p95 (cold / warm) for 1, 30 and 90 days was 164.50 / 54.01, 110.42 / 115.05 and 210.23 / 99.49 ms. [Workload and results](docs/performance/bi-06-10.md) · [Samples and plans](docs/performance/measurements-bi-10.json)

## Frontend UX & Data Visualization

[UX-01 through UX-05 changes and local verification](docs/performance/ux-01-05.md)

[UX-06 through UX-10 before/after and reproduction](docs/performance/ux-06-10.md) · [Raw samples](docs/performance/measurements-ux-06-10.json). Local Chromium gate passed with 1,376,273 JS bytes, no repeated trend reads during metric changes and p95 of 102.14 ms (Thai mobile) and 100.42 ms (English desktop).

### [x] UX-01 — Store-local quick ranges (P1)

- Add 7, 30 and 90 day shortcuts to the branch report alongside the custom dates. Use the selected store clock.
- Acceptance: Include today, cross leap days and year boundaries, preserve store selection and keep custom Apply behavior.

### [x] UX-02 — Sales KPI hierarchy (P1)

- Prioritize net sales, previous period, change and refunds. Show currency, dates and supporting buyer metrics.
- Acceptance: Show direction in text and symbols for up, down and flat. Distinguish zero from unavailable percentages and keep exact amounts.

### [x] UX-03 — Interactive daily explorer (P1)

- Switch daily net, refunds and order volume in place. Inspect dates by touch, pointer or keyboard and retain a text alternative.
- Acceptance: Exercise one day, zero series and 90 days. Show the precise selected value, support arrow keys and never fetch on local inspection.

### [x] UX-04 — Product contribution bars (P1)

- Turn both top-ten lists into labeled horizontal bars scaled to the leader of the selected metric.
- Acceptance: Switch retained units and net without new requests. Show rank, share, units and exact net, handle ties and zero safely.

### [x] UX-05 — Branch period comparison (P1)

- Put current and previous branch amounts on a shared scale with an explicit legend. Keep per-branch disclosure for dates and order counts.
- Acceptance: Include inactive branches and zero baselines. Verify Thai mobile, English desktop, keyboard disclosure and no STAFF access.

### [x] UX-06 — Customer mix and retention (P2)

- Visualize new and returning unique buyers separately from guest orders. Explain the definition near the figures.
- Acceptance: Exclude guests from the buyer denominator. Test all-guest, all-new, mixed and empty periods with text equivalents.

### [x] UX-07 — Refund investigation (P2)

- Compare full and partial refunds and let managers inspect the selected day with scoped order links.
- Acceptance: Reconcile counts to original sale dates, preserve store and role checks, and cover a fully refunded day and a later partial return.

### [x] UX-08 — Accessible overview charts (P2)

- Improve dashboard activity and donut charts with keyboard navigation, exact values and equivalent tables.
- Acceptance: Check focus order, color-independent labels, reduced motion, Thai and English and empty data at mobile and desktop widths.

### [x] UX-09 — Restorable report filters (P2)

- Preserve applied dates, metric and permitted store across reload and back/forward navigation without persisting buyer data.
- Acceptance: Validate malformed parameters, denied stores and session changes. Restore the same report without showing stale figures.

### [x] UX-10 — Visual and performance regression gate (P2)

- Capture stable light and dark analytics baselines and track client bundle, requests and interaction latency.
- Acceptance: Document thresholds and fixtures. Fail on horizontal overflow, duplicate requests, missing accessible labels or budget regressions and retain diagnostic artifacts.

## Production Infrastructure & Reliability

[INFRA-01 through INFRA-05 before/after, deployment notes and drill](docs/performance/infra-01-05.md) · [Local evidence](docs/performance/measurements-infra-01-05.json). Verified locally in an isolated Compose project. Database readiness recovered in 1,870 ms, encrypted backup took 2,995 ms and scratch restore took 2,577 ms. Live rollout and off-host failover remain unverified.

### [x] INFRA-01 — Release preflight and immutable images (P1)

- Create an isolated single-host production stack with prebuilt image digests, independent credentials and explicit HTTPS origin. Keep development and staging independent.
- Acceptance: Reject missing, reused or weak secrets, mutable images, unavailable local images, invalid origins and invalid ports before starting services. Never print resolved secrets. Verify both a valid configuration and negative cases.

### [x] INFRA-02 — Migration barrier and runtime database permissions (P1)

- Move Prisma deploy into a one-shot job before API startup. Separate migration and runtime credentials and keep migrations out of the request-serving container.
- Acceptance: Prove repeat deployment adds no migrations. Block API startup on failed migration, then recover. Verify the runtime account can read and write business records but cannot create tables or read migration history.

### [x] INFRA-03 — Liveness and readiness (P1)

- Separate process liveness from bounded database readiness while preserving the existing diagnostics endpoint and error envelope. Point production health checks at readiness.
- Acceptance: Prove healthy responses, coalescing and timeout handling. Stop only the disposable database and confirm live stays 200 while ready returns 503. Require recovery within 30 seconds of restart.

### [x] INFRA-04 — Runtime isolation and resource limits (P1)

- Expose a loopback gateway only, separate database traffic, cap service resources and log growth, drop application capabilities and persist uploads across replacement.
- Acceptance: Inspect live limits, user IDs, read-only roots and published ports. Exercise login, API and blocked metrics through the gateway and verify a marker survives API replacement.

### [x] INFRA-05 — Encrypted recovery rehearsal (P1)

- Reuse the existing GPG backup tooling with isolated database and upload volumes. Verify a known snapshot rather than just a readable archive.
- Acceptance: Restore an order total and upload marker into a scratch destination, check that later data remains untouched, reject a wrong key and prove cleanup. Record local dump and restore times and snapshot boundary.

[INFRA-06 through INFRA-10 change log and recovery commands](docs/performance/infra-06-10.md) · [Measured results](docs/performance/measurements-infra-06-10.json). The drill uses two isolated Compose projects on one Docker engine. The two outstanding checks require an independently controlled host.

### [ ] INFRA-06 — Off-host backup replication (P2)

- Replicate only encrypted archive pairs to a separately controlled destination with retention, capacity checks and alerts for gaps.
- Acceptance: Exercise a disconnected target, retry and verify byte equality and independent recovery after source loss. Record retention and key recovery ownership.

- Local pass. Disconnect, low capacity, retry, byte verification, retention and post-loss recovery tested with a 209,443-byte encrypted pair. Pending separate host, vault permissions and notification delivery.

### [x] INFRA-07 — PostgreSQL point-in-time recovery (P2)

- Archive WAL and schedule base backups. Restore into a fresh cluster to a timestamp between two transactions.
- Acceptance: Recover the first marker while excluding the second. Measure replay lag and RPO, detect missing WAL and document storage costs and recovery commands.

- Local pass. Missing WAL prevented promotion. Restored marker 1 only, archive lag 410 ms, replay to verified promotion 1,856 ms, target-to-marker gap 322 ms. Daily base job supplied in scripts/reliability.cron.

### [x] INFRA-08 — Horizontal scaling and autoscaling (P2)

- Budget pooled connections across replicas and workers. Configure shared sessions, cache invalidation, job coordination and scale thresholds.
- Acceptance: Run the same mixed workload at one and multiple replicas. Verify scale-out and cooldown, no double checkout or duplicate jobs, and record p95 and connection headroom.

- Local pass. Same 40 requests per run, p95 82 → 49 ms. Two subscribers, 70 connections unallocated after reserve, one job attempt and one sale movement. Cooldown tested with simulated elapsed times.

### [x] INFRA-09 — Zero-downtime rollout and rollback (P2)

- Introduce two application slots behind a health-aware gateway with graceful drain and backward-compatible schema changes.
- Acceptance: Drive requests during switch and rollback, reject an unhealthy candidate, verify in-flight writes and SSE reconnect and publish an error and latency timeline.

- Local pass. Rejected a stopped frontend. 25/25 readiness requests during switch and rollback, write survived reload, SSE reconnected 1 → 2 → 1. Both slots used the same pinned release.

### [ ] INFRA-10 — Disaster recovery exercise (P2)

- Rebuild on a clean host from pinned releases, off-host backups and separately recovered secrets. Define incident roles, abort criteria and service objectives.
- Acceptance: Demonstrate restoration without the original volumes, reconcile sales and stock, exercise traffic cutover and rollback, and record measured RPO, RTO and follow-up actions.
- Local pass. RPO bound 4,232 ms, RTO 46,193 ms. Sales 46.55 and stock 179 matched, 25/25 traffic probes passed. Pending clean independent host, real key escrow and external ingress drill.

## Security Hardening & Access Control

[SEC-01–05 change log, verification and rollout notes](docs/performance/sec-01-05.md)

SEC-01 through SEC-05 completed locally. The five focused suites improved from 22/31 to 31/31 on the same cases. PostgreSQL E2E passed 15/15 in the earlier run. The subsequent serial verification passed 341 backend and 31 frontend tests, lint, builds and Compose validation. [CPU and RAM samples](docs/performance/measurements-sec-05.json)

### [x] SEC-01 — Security configuration and secrets (P0)

- Validate the JWT signing keyring during backend initialization. Preserve the active first entry and the legacy default secret for rotation. Keep release secrets out of source control and validation errors.
- Acceptance: reject malformed or duplicate key IDs, published example material and production keys below 32 UTF-8 bytes, including inactive accepted keys. Verify valid rotation and document deployment prerequisites.

### [x] SEC-02 — Authentication and session hardening (P0)

- Revalidate the role, store and branch on long-lived SSE subscriptions against the active refresh family. Reuse the existing revocation, expiry, user and ban filters.
- Acceptance: keep an unchanged session open. End the stream at the next completed 30-second check on reassignment, role change, session end or database failure. Run sign-in and password-reset integration checks.

### [x] SEC-03 — RBAC permission enforcement (P0)

- Make role declarations nonempty at compile time. Distinguish absent policy from an explicitly empty list at runtime. Verify enforcement on HTTP handlers using the actual Nest module graph.
- Acceptance: pass the OWNER, MANAGER and STAFF matrix, deny missing users on restricted routes, reject empty policies and require authentication before RolesGuard on every declared HTTP role policy. Include owner-only user and key management plus sales writes.

### [x] SEC-04 — Multi-tenant data isolation (P0)

- Require a principal in StoreRecordGuard. Keep the branch ID when resolving branch references, inventory, movements, counts and purchase orders. Preserve store-wide management and global owner semantics.
- Acceptance: verify same-store and foreign-store cases against disposable PostgreSQL. With staff branch isolation enabled reject another branch’s stock and branch references, preserve manager access and retain the existing default when disabled.

### [x] SEC-05 — API rate limiting and abuse prevention (P1)

- Count public authentication requests by the proxy-aware client address per route even if a bearer is present. Keep authenticated routes per verified user. Reject invalid budgets by falling back to each route default.
- Acceptance: with a budget of two, public recovery returns 202, 202, 429 and a positive Retry-After. Verify authenticated users behind one address retain separate budgets, forwarded IP handling and invalid limits. Document per-instance scope.
- Verified 2026-12-28. Jest passed 5/5 including all seven limit inputs, client IP tracking, proxy handling, separate authenticated budgets and Retry-After. Counters are per route per API process. The first full retry stopped at the CPU threshold. Serial verification on one logical CPU passed with 44.8% peak system CPU and at least 22.52 GiB free RAM.

### [x] SEC-06 — Input validation and data sanitization (P1)

- Inventory write DTOs and query parameters for orders, purchases, reports and inventory. Align nested validation, pagination bounds and documented field lengths. Keep business rules in services.
- Acceptance: table-driven tests cover missing, excessive and valid boundary values, invalid decimals and unsupported nested fields. Confirm rejected requests leave stock and sales unchanged and preserve the shared error envelope. Run OpenAPI sync.
- Verified in [SEC-06–10](docs/performance/sec-06-10.md). 20 DTO cases including valid 3.3333 and rejected 1.12501 sale prices plus PostgreSQL snapshots for rejected writes and the five-field response. Backend build and OpenAPI sync passed. Full HTTP regression improved from 96/97 to 97/97 with the original partial-refund test unchanged.

### [x] SEC-07 — File uploads and storage (P1)

- Review product images and avatars across local storage and S3-compatible storage. Enforce decoded format, byte and pixel ceilings, generated names and resource ownership. Define cleanup after replacement and failed writes.
- Acceptance: use local test fixtures for valid, incorrectly labelled, oversized and unreadable images. Assert denied uploads create no object, interrupted replacement preserves the prior object and an unrelated store cannot change it.
- Verified in [SEC-06–10](docs/performance/sec-06-10.md). Local Sharp fixtures, three-variant rollback and cross-store denial passed. S3 calls were intercepted with a mock. No live bucket was used.

### [x] SEC-08 — Sensitive data protection and log redaction (P1)

- Trace public user selections, HTTP logs, exception logs, traces, analytics and exports. Centralize redaction for authorization headers, cookies, reset data, API credentials and personal fields while keeping correlation IDs.
- Acceptance: synthetic canaries are absent from captured success and failure logs, spans, metrics and response fixtures. Verify public serializers omit passwordHash and staff exports only include approved fields.
- Verified in [SEC-06–10](docs/performance/sec-06-10.md). Pino, HTTP 200/403/500, span and metric canaries, public selection and staff versus manager CSV checks passed.

### [x] SEC-09 — Security audit trail and incident detection (P1)

- Map role changes, session revocation, key rotation and repeated authorization failures to existing audit and monitoring facilities. Define actor, store, action, outcome, time and request ID fields, access rules and retention.
- Acceptance: prove audit visibility is tenant-scoped and ordinary users cannot mutate entries. Test a local alert firing and resolving with bounded labels and no credentials. Document triage, ownership and escalation.
- Verified in [SEC-06–10](docs/performance/sec-06-10.md). Scoped owner reads, foreign-store filtering, staff denial and unchanged records passed. Promtool confirmed firing at 5m and resolution at 12m.

### [x] SEC-10 — Automated security regression testing and CI (P1)

- Bundle the focused checks, disposable PostgreSQL suite, configuration tests and redaction fixtures into a repeatable command and CI job with minimal permissions and sanitized reports.
- Acceptance: a clean run succeeds, a deliberate failure in an isolated fixture makes the gate fail, teardown runs on either outcome and reports contain no test secrets. Record local and hosted CI evidence separately.
- Verified in [SEC-06–10](docs/performance/sec-06-10.md). Hosted run [52341371771](https://github.com/darklordemperor/StorePilot/actions/runs/52341371771/job/161885300346) passed 103 unit and 17 database tests. Both scenarios cleaned up and both JSON reports were inspected. Local focused rerun passed 28/28 after 16/28, plus 33/33. The local full gate stopped at the CPU threshold.

## Code Quality & Maintainability

### [x] QUAL-01 — Codebase complexity audit (P0)

- Measure production TypeScript on both sides. Separate function complexity from file length. Exclude tests, declarations and generated code.
- Acceptance requires a reproducible snapshot, parser checks, a ranked list with file and line references, and specific follow-up recommendations. No runtime changes.
- Verified 2026-12-29 on the local working tree. Two serial scans matched across 342 files and 2,941 units. 28 units exceeded 20 and 13 files exceeded 500 lines. These are review thresholds only.
- [Before and after, scope and priorities](docs/performance/qual-01.md) · [Machine-readable baseline](docs/performance/qual-01.json) · [Repeatable audit](scripts/complexity-audit.mjs)

### [x] QUAL-02 — Refactor large backend services (P0)

- Use the QUAL-01 findings to split sales reads, creation, draft edits, pricing, gift cards, stock and fulfillment from the transaction coordinator. Separate user access checks, credential invalidation and audit writes.
- Acceptance requires no backend function above 20 on the same ESLint scan, including extracted helpers. Keep SalesOrdersService and each new module within 500 lines. Preserve public methods, tenant checks, transaction boundaries, stock ledger, retry semantics and public user selections.
- Compare identical unit and disposable PostgreSQL suites before and after, including overlapping submissions, refunds, role changes and sessions. Run repository verification serially and record CPU and memory readings.
- Verified locally 2026-12-29. Backend peak 46 → 19, units above 20 fell from 3 to 0. SalesOrdersService shrank from 1,531 to 481 lines. The eight extracted files each have 304 lines or fewer. Both rounds passed 47/47 focused tests and 58/58 PostgreSQL tests. Full verify passed 375 backend and 31 frontend tests with one lint warning. OpenAPI passed. No hosted CI run for QUAL-02.
- [Detailed changes, test results and file list](docs/performance/qual-02.md) · [Measured complexity and resource summaries](docs/performance/qual-02.json)

## Code Quality & Maintainability · QUAL-03–10

### [x] QUAL-03 — Split the product, checkout, customer and settings screens

- Acceptance: Reduce the four largest function scores below 40, separate panel rendering from page state and preserve form payloads.
- TypeScript passed after sharing the customer pagination constant. Two product update cases passed. Frontend lint reported three unused bindings, removed before commit. [Change log](docs/performance/qual-03-10.md#qual-03)

### [x] QUAL-04 — Share checkout and draft payment rules

- Acceptance: Use a single subtotal function in both editors and a single gift-card predicate for display and lookup. Cover invalid and pending splits.
- Unit cases passed for cent rounding, zero and excessive splits, pending promotions and the secondary gift-card switch. [Change log](docs/performance/qual-03-10.md#qual-04)

### [x] QUAL-05 — Validate authentication responses at runtime

- Acceptance: Validate the session, registration and profile responses before storing them. Reject malformed roles and tokens, and discard extra fields.
- Valid roles, profile projection, missing or invalid fields, credential rejection and confirmation cases passed. [Change log](docs/performance/qual-03-10.md#qual-05)

### [x] QUAL-06 — Unify API errors for JSON and CSV requests

- Acceptance: Preserve HTTP status, code, route and error ID. Do not consume successful downloads.
- All eight quality tests passed, including malformed bodies, header correlation, successful JSON and CSV. Frontend TypeScript passed. [Change log](docs/performance/qual-03-10.md#qual-06)

### [x] QUAL-07 — Remediate audited runtime dependencies with Prisma pinned

- Acceptance: Reduce npm audit --omit=dev to zero high or critical findings for the workspace and standalone backend. Preserve Prisma 7.7.0.
- Clean workspace install, Prisma generation and backend typecheck passed. The workspace and backend production audits each reported zero findings. Development-only advisories are outside this result. [Change log](docs/performance/qual-03-10.md#qual-07)

### [x] QUAL-08 — Enforce TypeScript import boundaries

- Acceptance: Reject cross-application imports and dependency reversals with file and line diagnostics. Test valid imports, invalid imports and syntax errors.
- Nine fixtures passed. The scanner checked 340 production files and reported zero violations. [Change log](docs/performance/qual-03-10.md#qual-08)

### [x] QUAL-09 — Test product, payment, session and error rules with mutations

- Acceptance: Enforce 90% lines, functions and branches for the focused suite. Detect all ten intentional changes without touching source files. Include focused tests in LCOV.
- All 11 focused tests passed with 100% lines, functions and branches across five exercised modules. All 10 mutations were detected. The combined LCOV run passed 36 tests, with 99.40% lines, 92.52% branches and 93.75% functions in loaded files. [Change log](docs/performance/qual-03-10.md#qual-09)

### [x] QUAL-10 — Require the quality checks in CI

- Acceptance: Provide one local command, fail the verify job on quality regressions or high and critical production advisories, and document how to reproduce the checks.
- Local quality:check, security:check and verify passed. Security covered 103 unit and 17 database tests. Verify covered 358 backend and 25 frontend tests. Seven selected browser scenarios passed. No hosted CI result is claimed. [Change log](docs/performance/qual-03-10.md#qual-10)

## Financial Integrity & Reconciliation

### [x] FIN-01 — Financial integrity audit

- Acceptance: Provide a read-only PostgreSQL audit scoped to a required store and optional branch. Compare line totals, subtotals and tax-inclusive or exclusive totals. Return bounded, deterministic findings and distinct exit codes for drift and execution failure.
- PostgreSQL passed 2/2 scenarios. A fresh seed went from 2 findings to 0. The original focused unit baseline passed 63/63. [Evidence](docs/performance/fin-01-05.md#fin-01)

### [x] FIN-02 — Money precision and rounding

- Acceptance: Round line extensions and tax half up at the cent in both order editors and the API. Preserve four-place unit prices. Cover half-cent ties, zero point rates and inclusive tax.
- Sale totals passed 8/8. Frontend passed 33/33 after the two regression failures. [Evidence](docs/performance/fin-01-05.md#fin-02)

### [x] FIN-03 — Order and payment reconciliation

- Acceptance: Reject one-cent underpayments and overpayments before stock or payment writes. Check persisted split tenders independently of original payment method and exclude drafts. Preserve implicit single-method sales.
- SalesOrdersService passed 26/26 including both one-cent mismatches. PostgreSQL passed 3/3 scenarios. [Evidence](docs/performance/fin-01-05.md#fin-03)

### [x] FIN-04 — Refund integrity

- Acceptance: Reject duplicate and invalid requested units before side effects. Compare refund headers, amounts and line quantities against original sales and identify over-refunds. Preserve zero-value returns and idempotent retries.
- Focused backend passed 67/67. PostgreSQL passed 4/4 including a valid partial return and five simultaneous discrepancies. Bangkok boundary and concurrency suite improved from 23/24 to 24/24. [Evidence](docs/performance/fin-01-05.md#fin-04)

### [x] FIN-05 — Inventory ledger reconciliation

- Acceptance: Reconstruct product balances per branch from the latest absolute adjustment and subsequent signed movements. Flag ambiguous ordering and missing or negative balances. Never rewrite the ledger. Exercise discrepancies and clean seeds on PostgreSQL.
- PostgreSQL passed 6/6 scenarios. Fresh demo stock discrepancies fell from 5 to 0 across two branches. The real CLI exited 1 on drift and 0 after reseeding. Resource evidence includes failed baseline runs and omits secrets. [Evidence](docs/performance/fin-01-05.md#fin-05)

### [x] FIN-06 — Gift card balance reconciliation

- Acceptance: Compare issued, redeemed and returned credits with current balances. Cover expiry, retries and concurrent use.
- PostgreSQL 7/7 and HTTP 4/4 passed, including simultaneous replay, two competing debits, refusal after expiry and retry after expiry. [Evidence](docs/performance/fin-06-10.md#fin-06)

### [x] FIN-07 — Cash shift and revenue reconciliation

- Acceptance: Compare expected cash with shift movements and cash portions of split payments and refunds across closing boundaries.
- PostgreSQL 9/9 and cash shift units 15/15 passed. Demo went from two shift findings to zero. [Evidence](docs/performance/fin-06-10.md#fin-07)

### [x] FIN-08 — Scheduled anomaly detection

- Acceptance: Run bounded checks per store, deduplicate alerts and expose last successful execution and drift counts.
- PostgreSQL passed 11/11, including a 501-finding sample and replay/change/clear/reopen. A manual scan recorded zero drift in the seeded store. [Evidence](docs/performance/fin-06-10.md#fin-08)

### [x] FIN-09 — Investigation dashboard

- Acceptance: Give permitted managers a localized discrepancy list with branch and date filters, drill-downs and an audited resolution history.
- Store isolation HTTP suite 10/10. Chromium passed 1/1 using a real scanned shift, English review, date and branch filters, Thai mobile history and denied staff access. TypeScript and targeted lint passed. [Evidence](docs/performance/fin-06-10.md#fin-09)

### [x] FIN-10 — Financial failure simulations

- Acceptance: Exercise retries, interruptions and concurrent transactions against disposable PostgreSQL and publish sanitized CI evidence.
- Finance CI passed 13/13 (9 reconciliation, 4 worker). Sale lifecycle HTTP passed 16/16. Quality mutations passed 10/10. Measurements cover the local focused runs. [Evidence](docs/performance/fin-06-10.md#fin-10)

## Business Intelligence & Forecasting (BI2)

[BI2-06 through BI2-10 changes, metric definitions and reproducible rolling holdouts](docs/performance/bi2-06-10.md).

BI2 preserves the original BI-01 to BI-10 sales analytics history. Each number maps to the new forecasting plan.

[BI2-01 to BI2-05 definitions, before and after results, tests and resource measurements](docs/performance/bi2-01-05.md). Forecast unit tests passed 10/10 and PostgreSQL store isolation passed 12/12.

### [x] BI2-01 — Data readiness audit

- Acceptance: Measure complete local days, missing completion dates, invalid totals and recent activity. Block insufficient history and exclude today.

### [x] BI2-02 — Sales forecasting

- Acceptance: Return 7/30/90-day net sales estimates with a named baseline, timezone, observation window and exact cent rounding.

### [x] BI2-03 — Demand forecasting

- Acceptance: Return a stable page of branch SKUs with retained units, observed days and projected units. Distinguish no demand from limited history.

### [x] BI2-04 — Smart reorder recommendations

- Acceptance: Combine lead time, safety days, open purchase balances, available stock and configured minimum/target. Never create a purchase.

### [x] BI2-05 — Dead stock detection

- Acceptance: Distinguish new stock and empty shelves from aged stock. Expose last retained sale, idle days and cost tied up. Verify branch isolation and access via PostgreSQL HTTP.

### [x] BI2-06 — Profitability intelligence

- Acceptance: Reconcile net sales, historical COGS and allocated costs by SKU, category and branch. Flag unavailable costs and test refund allocation.

### [x] BI2-07 — Customer segmentation

- Acceptance: Compute store-scoped RFM segments from retained purchases with documented thresholds. Exclude anonymous customers and test ties and returns.

### [x] BI2-08 — Anomaly detection

- Acceptance: Compare completed days to weekday baselines, suppress sparse signals and surface evidence for outliers. Test spikes, drops and zero baselines.

### [x] BI2-09 — Executive dashboard

- Acceptance: Connect forecast, profit and stock insights to a bilingual responsive owner/manager view. Test filtering, empty, denied and error states on desktop and mobile.

### [x] BI2-10 — Forecast accuracy and backtesting

- Acceptance: Run time-ordered holdouts for each horizon with no future leakage. Compare seasonal and simple baselines using WAPE, MAE and bias, including zero demand. Publish reproducible results before model promotion.

## Inventory & Supply Chain Optimization

[SCM-01 to SCM-05 implementation, before and after, verification and operational limits](docs/performance/scm-01-05.md). Delivery order follows dependencies, with SCM-03 before SCM-02 and SCM-05 before SCM-04.

### [x] SCM-01 — Inventory health and data audit

- Acceptance: Owner/manager branch and SKU pages for 30/60/90 closed days. Reconcile the signed movement ledger, report turnover, DIO, cover, stockouts, overstock, carrying cost and ABC/XYZ. Separate unknown history from observed zeros. Verify with unit tests and PostgreSQL HTTP.

### [x] SCM-02 — Dynamic safety stock

- Acceptance: Model demand and lead variation by SKU and branch at 90/95/99% service levels. Explain the calculation and fallback, guard zero and negative values and compare with three fixed days on historical observations.

### [x] SCM-03 — Supplier lead time intelligence

- Acceptance: Snapshot lead days at purchase. Distinguish first and last receipts. Report average, median, P95, OTIF, partial rate, delay, reliability, risk, ETA and sample confidence. Feed measured lead time into safety stock.

### [x] SCM-04 — Intelligent purchase planning

- Acceptance: Preview EOQ, reorder point, outstanding PO timing, MOQ, packs, priority, supplier consolidation and costs within budget. Require manager/owner confirmation. Recheck the quote, prevent repeated purchases under retries and simultaneous requests.

### [x] SCM-05 — Inter-branch stock optimization

- Acceptance: Compare transfer cost and time against purchasing. Protect donor stock, prevent cross-store routing and double counting pending units. Use the existing approval/receipt flow. Exercise concurrent requests, receipts, ledger conservation and rollback.

## Supply planning decisions

[SCM-06 to SCM-10 before and after, limitations and test results](docs/performance/scm-06-10.md)

### [x] SCM-06 — Demand scenarios

- Acceptance: Show 7/14/30 day baseline and adjusted demand with -50%, flat, +25% or +50% demand, rounded up per SKU. Preserve unknown and observed zero. Never alter approvals.

### [x] SCM-07 — Inbound exposure

- Acceptance: Show committed outbound, pending transfers, overdue orders and the unit gap before a new delivery under 0/3/7 days of delay. Do not credit uncertain receipts.

### [x] SCM-08 — Safety stock backtest

- Acceptance: Show comparable weekly holdouts, units short and the lower-shortfall policy per SKU. Preserve ties and insufficient data.

### [x] SCM-09 — Exception queue

- Acceptance: Rank data issues, late deliveries, gaps and blocked actions once per SKU. Jump to the line without hiding any approved items.

### [x] SCM-10 — Planning export and regression

- Acceptance: Download the current page with scenario, branch, dates, actionable quantities, exceptions and currency in formula-safe CSV. Check manager, staff, mobile layout and approval on PostgreSQL.

## Customer intelligence and CRM optimization

[CRM-01 to CRM-05 implementation, test results, historical assumptions and limitations](docs/performance/crm-01-05.md). Profile P95 was 23.55–37.54 ms on the small synthetic fixture. The 90-day model underperformed its baseline and churn recall was 0% on 24 buyers. Keep predictions advisory.

### [x] CRM-01 — Customer 360 profile

- Acceptance: Store-scoped owner and manager profile for 30/90/180/365 days, retained sales, profit, order frequency, top products and categories, points, purchases and refunds. Reconcile against PostgreSQL and measure authenticated profile P95 below 300 ms on the documented fixture.

### [x] CRM-02 — Customer lifetime value

- Acceptance: Separate actual lifetime revenue and gross profit from a 90-day profit projection. Rank eligible buyers, show lifespan, gate short histories and compare against a recent run-rate baseline on held-out sales.

### [x] CRM-03 — Churn risk

- Acceptance: Score 0–100 using personal purchase cadence, explain inactivity, distinguish insufficient evidence and backtest 30-day inactivity with precision and recall.

### [x] CRM-04 — Retention cohorts

- Acceptance: Weekly and monthly customer and revenue retention heatmaps with cell drill-down, CSV, closed-period boundaries and unknown versus zero.

### [x] CRM-05 — Segment migration

- Acceptance: Reuse BI2 RFM defaults, offer custom thresholds, reconstruct historical segments from dated purchases and refunds, show migration counts and individual paths. Verify permissions, UI and CSV.

[CRM-06 to CRM-10 change log, backtests and performance results](docs/performance/crm-06-10.md)

### [x] CRM-06 — Product affinity and recommendations

- Acceptance: Use distinct retained baskets, support, confidence and lift. Suggest unowned active complements and higher-priced same-category alternatives from customer history. Exclude cross-store data.

### [x] CRM-07 — Loyalty optimization

- Acceptance: Show spend tiers, outstanding point value and redeemed-to-earned ratio. Preview and explicitly expire positive balances after 365 days of point inactivity with ledger entries, locking and concurrent replay tests.

### [x] CRM-08 — Campaign targeting

- Acceptance: Opt-in only, RFM targeting, scheduled fixed personal codes, budget caps and explicit preview before creation. Recheck consent, block wrong-customer redemption and never send messages.

### [x] CRM-09 — Campaign ROI and A/B

- Acceptance: Freeze randomized treatment and holdout groups. Compare conversion, retained revenue and tax-exclusive gross profit. Distinguish actual discounts and spend, incremental profit, ROI and uncertainty.

### [x] CRM-10 — CRM dashboard and validation

- Acceptance: Integrate bilingual UI, manager and staff checks, coverage and serial load, stress and soak probes. Evaluate alternative CLV and churn rules on larger varied histories against held-out outcomes and document limits.

## Advanced Backend Architecture & Infrastructure Optimization (ARCH)

MKT remains on hold. ARCH-01 through ARCH-10 passed their local checks. Unchecked gates remain targets. Keep Prisma 7.7.0. Reuse existing PERF, OBS, INFRA, SEC and QUAL checks. Document a baseline, a matching retest, limitations, changed files and CI evidence per task. Keep commits separate.

Run suites serially against disposable test data. Sample host CPU and available RAM every second. Wait for 10 seconds below 45% CPU with over 12 GiB free before each suite. Stop on five consecutive samples at or above 85% CPU or any sample below 8 GiB free. Ramp gradually, preflight disk and move oversized tests to a suitable runner. Never mark an unrun gate as passed.

### Phase 1 — Database and backend reliability

### [x] ARCH-01 — Advanced database query optimization (P0, High, verified locally)

- Review sales list filters and cursors, inventory balances and movements, CRM history and segments, BI2 forecasts and profit, SCM reorder, FIN reconciliation and dashboard aggregates. Check projection, joins, repeated queries, index usage and bloat before proposing composite, covering or partial indexes.
- [x] Ranked 20 application statements using pg_stat_statements on 1,000,000 added orders. Recorded calls, execution times and workload scope in the [before/after results](docs/performance/arch-01.md).
- [x] Compare EXPLAIN (ANALYZE, BUFFERS) before and after on the same fixture and inputs. Reduce execution time of selected slow queries by at least 30% each.
- [x] Verify bounded query counts as page size grows, including relations. Compare rows, ordering, pagination, store boundaries and monetary totals. No N+1 or business result drift on selected paths.
- [x] Measure INSERT and UPDATE cost, index bytes and write amplification before accepting any index change.

### [x] ARCH-02 — Database connection pool and resource management (P0, High)

- Budget PostgreSQL connections across API replicas, workers and scheduled processes. Reserve admin and monitoring capacity. Separate pool settings, bound connection and statement waits, expose saturation and drain on shutdown.
- Acceptance: Stay within the global budget. Normal-load pool wait P95 below 50 ms. No leak after a 30-minute soak and cooldown. Saturation must produce a bounded error. Compare PgBouncer transaction pooling with direct access for throughput and latency. Verify transactions and migration paths before adoption.
- [Measured budget, 30-minute soak, direct and PgBouncer comparison](docs/performance/arch-02.md). Kept direct PostgreSQL.

### [x] ARCH-03 — Advanced transaction and concurrency control (P0, Very high)

- Review transaction boundaries, isolation and lock order. Use version checks or locks as appropriate. Preserve InventoryDomainService and order locks. Retry only safe transient conflicts with bounded exponential backoff and jitter.
- Acceptance: Race 100 single-unit checkouts for 10 units, 20 debits of 100 against 1,000, 10 redemptions of 100 against 500 points and 50 claims for a single-use promo. Expect 10, 10, 5 and 1 successes respectively. Race 20 refunds on one order, 100 unit transfers against 50 units and 10 closes on one shift.
- Require no excess refunds or transfers, one shift closure, no negative balances or duplicate ledger entries, controlled conflict handling and 100% financial and inventory reconciliation on real PostgreSQL.

- [x] [ARCH-03 review and measured results](docs/performance/arch-03.md). Seven waves on PostgreSQL, 310 attempts, 78 commits and 232 expected business rejections. All 119 stock movements matched. Cash variance zero. Injected serialization failure rolled back before retry. Approval emits after commit.

### [x] ARCH-04 — Shared idempotency and duplicate request protection (P0, High)

- Extend checkout protection to refunds, purchase receipts, transfers, gift cards, loyalty, shift closing and later campaign creation. Persist scoped keys, payload fingerprints and safe response data. Define expiry, cleanup and crash recovery per operation.
- Acceptance: Across replicas and restarts, 100 identical requests cause one mutation and replay the original result. Changed payload with the same scoped key returns 409. Recover abandoned work without double posting. Recheck authorization, isolate stores and users, and exclude secrets from records.

- [x] [Before and after, scope, key rotation, expiry and recovery](docs/performance/arch-04.md). 16 operations × 100 requests across two Nest instances. Top-up entries dropped from 100 to 1. Separate Node process restart returned the same result. Verified 409 for changed input, access denial, aborted transactions and cleanup.

### [x] ARCH-05 — Distributed Redis caching and consistency (P0, Very high)

- Coordinate invalidation, versioning and concurrent cache fills across replicas. Test TTL jitter, appropriate negative caching, bounded stale reports, late writes and Redis outage fallback. Start with TTLs of 60s for products and CRM, 300s for categories, 30s for statistics, 120s for BI and 5s for inventory display.
- Acceptance: On three or more replicas achieve at least 85% hits and 40% fewer DB queries on matched read-heavy runs. Invalidate within two seconds with healthy Redis. Test synchronized expiry, stale loader completion, outage and recovery. No cross-store leakage. Always validate checkout stock and payments against the database.

- [x] [Redis results](docs/performance/arch-05-10.md) across three clients. 298/300 hits, 300 → 2 loader queries and 30 ms to refill. Two-store, expiry, late write and outage checks passed.

### Phase 2 — Distributed architecture and scalability

### [x] ARCH-06 — Background jobs and worker architecture (P1, Very high)

- Extend the PostgreSQL queue with dedicated worker operation, priority lanes, concurrency caps, deduplication, schedule coordination, backpressure, history and controlled dead-letter replay. Protect webhook, finance and inventory jobs from bulk exports.
- Acceptance: Run at least 10,000 synthetic jobs across three workers separately from the API. Recover abandoned leases, prevent duplicate business effects, enforce retry limits and demonstrate high-priority progress during exports. Expose depth, duration, retries and failures. Benchmark BullMQ before switching if the current queue is a measured bottleneck.

- [x] [Worker results](docs/performance/arch-05-10.md) with 10,000 bulk jobs and a finance probe on three worker processes. 10,001 distinct effects. Lease recovery, backpressure, priority and retry limit passed.

### [x] ARCH-07 — Domain events and transactional outbox (P0, Very high)

- Persist versioned events in the business transaction, starting with SALE_COMPLETED. Cover cancellations, refunds, stock changes, purchase receipts, gift cards, points and shift closes. Build an ordered per-aggregate dispatcher with consumer deduplication, retry, dead letters, monitoring and replay.
- Acceptance: Rollbacks leave no event. Crash immediately after commit and prove eventual delivery. Test at-least-once delivery without repeated effects in controlled consumers. Normal-load delivery P95 below two seconds. Inspect and replay stalled events. Keep stock and financial writes atomic in the original transaction.

- [x] [Delivery and recovery](docs/performance/arch-05-10.md) including 100k events and a five-user smoke delivery P95 of 367 ms.

### [x] ARCH-08 — API resilience and fault tolerance (P1, High)

- Set network deadlines, retry budgets, backoff and jitter. Isolate resource pools, shed excess load and monitor dependencies. Exercise closed, open and half-open circuit states.
- Acceptance: Inject Redis loss, SMTP outage, webhook timeout, database saturation, analytics overload, worker loss and metrics outage separately. Demonstrate bounded failures, automatic recovery and no retry storms. Checkout must not wait for notification delivery or report false payment success. Preserve the standard API error envelope.

- [x] [Seven fault scenarios and recovery](docs/performance/arch-05-10.md). Pool saturation bounded to 513 ms, 54 focused tests passed.

### [x] ARCH-09 — Horizontal scaling and workload isolation (P1, Very high)

- Separate transactional, reporting and worker capacity. Validate stateless routing, connection budgets, balancing and graceful draining. Evaluate read replicas only for eligible reports with defined staleness limits and lag monitoring.
- Acceptance: Compare 1, 2 and 3 replicas under matching workloads. Record throughput, P95, P99, CPU and RAM. Target at least 1.8x single-replica throughput at three replicas when API-bound. Keep checkout P95 below 300 ms under the defined analytics load without pool starvation. Remove one replica without session loss, duplicate writes or loss of new request service.

- [x] [Replica measurements and drain](docs/performance/arch-05-10.md). 743.21 to 1594.48 requests/s, checkout P95 97.79 ms with reporting. Compose validated separately.

### [x] ARCH-10 — Capacity planning and architecture validation (P0, Very high)

- Target 100 stores, 250,000 customers, 2M orders, 5M items, 5M stock movements, 100k jobs and 100k outbox events. Baseline against the smaller 100-store, 100k-customer, 1M-order fixture and compare changes at equal scale.
- Mix: 30% products and inventory, 15% dashboards, 15% order reads, 15% checkout, 10% CRM and analytics, 5% stock writes, 5% refunds and 5% other.
- Sequential stages (virtual users / minutes): smoke 5/1, baseline 10/3, load 25/5, stress 50/5, spike 100/1, soak 20/30, recovery 20/5.
- Acceptance: Report aggregate and per-route results. Load, stress and soak P95 below 300 ms, load P99 below 600 ms, unexpected HTTP errors below 0.1%, pool wait P95 below 50 ms, read-heavy cache hits at least 85% and event delivery P95 below two seconds.
- Require 100% reconciliation and store isolation, zero duplicate transactions, lost committed events or negative stock, new backend module line coverage at least 90%, duplication below 3% and all GitHub Actions jobs green.

- [x] [Fixture counts, matched comparisons, serial stages, reconciliation and limitations](docs/performance/arch-10.md). [Route metrics](docs/performance/arch-10-runs.json). Load P95 fell from 798.824 to 57.539 ms. Stress and soak P95 were 62.728 and 61.170 ms.
- [x] 36,170 accepted-stage requests, zero unexpected errors, pool P95 within 50 ms, 96.67% repeated-read hits. All 100 branches reconciled. Store isolation passed. New module line coverage 100%, duplication 0.43%.
- [x] [Durable replay and excluded attempts](docs/performance/arch-10.md#durable-replay-on-31-december-2026). 36,171 requests, zero errors across accepted runs. Load/stress/soak P95 127.542/224.694/191.259 ms. Spike required separate PostgreSQL CPU capacity. Durable P95 ≤230 ms. All 118,625 committed events reconciled, including the 100k burst. New modules ≥97.05% lines, CPD 0.42%. [Revision-specific CI](https://github.com/darklordemperor/StorePilot/actions/workflows/ci.yml) must pass for the pushed commit.
- [x] [Browser regression follow-up](docs/performance/arch-10.md#browser-regression-follow-up). Fixed late header writes and SSE forwarding after run 31. Local verify 475 backend and 38 frontend tests, browser 40/40.

## Frontend Code Quality & Maintainability (FEQ)

Work feature by feature. Preserve URLs, public imports, API payloads, permissions and Thai/English behavior. Length thresholds trigger review, not mechanical splitting. [Measurements and change log](docs/frontend-maintainability.md).

### [x] FEQ-01 — Readability and complexity baseline (P0)
Inventory production TypeScript in app, components and lib. Record file and function sizes, direct branch counts, hook state and cache clearing. Acceptance requires a repeatable read-only command, a baseline snapshot, definitions and named priorities.

### [x] FEQ-02 — Feature-based organization (P0)
Pilot route-local organization on Dashboard. Separate chart rendering, controls and summary calculations from fetching. Document dependency direction, where a new feature belongs and testing entry points. Preserve routes and pass import boundaries.

### [x] FEQ-03 — Modular API client and types (P0)
Separate transport, query serialization, domain methods and contracts. Keep the public lib/api import and all previous exports. Verify endpoint bodies and type definitions against the baseline and typecheck all consumers. No changes to auth, retries or caching.

### [x] FEQ-04 — Business logic extraction (P0)
Extract sale submission mapping, retry-key reuse and cash shift branch selection as pure functions. Test unchanged retries, changed payload, split payments, missing and stale branch IDs. Require ≥90% line coverage in extracted rules. Backend retains validation and authorization.

### [x] FEQ-05 — Component responsibilities (P0)
Split the cash shift screen into independently understandable data, actions, list and form responsibilities. Reset store-specific state on a store change. Separate product catalog and editor concerns. Target ≤200 lines per component and ≤150 per hook in these extractions. Verify store switching and existing workflows with the browser suite, lint, build and before/after metrics.

### [x] FEQ-06 — State and form lifecycle (P0)
Review product, CRM and sale forms for stale drafts, racing requests and repeated submissions. Group related transitions and test cancellation, store switching, failure recovery and intentional draft preservation. No silent cross-store carry-over.

### [x] FEQ-07 — Cache invalidation and mutations (P1)
Unify mutation and live-event invalidation paths. Audit full clears and document necessary exceptions. Test affected lists and aggregates, unaffected entries, late responses and logout isolation.

### [x] FEQ-08 — Shared UI and validation (P1)
Consolidate repeated form fields and validation for money, dates and quantities. Preserve keyboard access and focus. Test invalid input, rounding and bilingual errors on mobile and desktop.

### [x] FEQ-09 — Localization and naming (P1)
Partition translations by domain while preserving t(), TranslationKey and language parity. Check missing and duplicate keys, CSV labels, fallback behavior and naming examples.

### [x] FEQ-10 — CI and developer onboarding (P1)
Compare against FEQ-01 and document justified exceptions for files over 500 lines, components over 200 and hooks over 150. Add reviewed regression checks, ownership guidance and a worked change spanning UI, API, tests and cache. Require green CI and browser journeys.

## Backend Code Quality & Maintainability (BEQ)

Track work against [the backend maintenance guide](docs/backend-maintainability.md). Preserve the API, Prisma 7.7.0 and transaction semantics. Run local checks serially against an isolated test database and sample host CPU and available RAM. Size thresholds are review signals with documented exceptions.

### Phase 1 — Foundation

### [x] BEQ-01 — Backend readability and complexity audit (P0, Medium)
Inventory production TypeScript by module, file, class, function and constructor. Measure length, complexity, nesting, dependency count, duplication, type safety and baseline coverage.
- Acceptance requires a repeatable command, JSON and Markdown, the top 20 ranked hotspots, exclusions, metric definitions and a pinned baseline for BEQ-15.

### [x] BEQ-02 — Module boundaries and dependency direction (P0, High)
Map feature dependencies and public entry points. Review cross-module imports, cycles and Prisma access in controllers.
- Acceptance requires a dependency diagram, documented exceptions, no unmanaged cycles and positive and negative fixtures enforced by the existing boundary check.

### [x] BEQ-03 — Naming, folder structure and coding conventions (P1, Medium)
Clarify service, query, helper, mapper, type, constant and boolean names. Apply a consistent feature-first layout in the pilot modules without altering public contracts.
- Acceptance requires before/after examples, conventions for future modules, passing imports and boundaries and unchanged OpenAPI.

### [x] BEQ-04 — Business logic characterization tests (P0, High)
Capture sales, inventory, purchase receiving, payment/refund, authentication/session, RBAC and tenant isolation before larger refactors.
- Acceptance requires a behavior matrix linked to executable happy, failure and edge cases, observed database side effects and repeatable checks on an isolated PostgreSQL fixture before and after changes.

### Phase 2 — Business workflows

### [x] BEQ-05 — Sales order lifecycle and state transitions (P0, Very high)
Separate draft edits, completion, cancellation and refunds from orchestration. Preserve retry keys, payment, stock and loyalty effects.
- Acceptance requires a tested transition matrix, unchanged data on invalid transitions, no duplicate deductions or refunds, green concurrency tests and a target of 80 lines for update with reviewed exceptions.

### [x] BEQ-06 — Inventory domain service decomposition (P0, Very high)
Extract availability, movement validation, batch aggregation, transfer, reconciliation and receiving rules behind InventoryDomainService.
- Acceptance requires all mutations through the existing transactional entry point, nonnegative stock, append-only movements, rollback and concurrent sale/transfer/adjustment tests, plus pure rule tests.

### [x] BEQ-07 — Purchasing and supplier logic separation (P0, High)
Separate creating, receiving, cancelling, weighted costs, reorder generation and supplier scoring.
- Acceptance requires partial/full delivery, over-receipt rejection and retry tests, exact decimal cost expectations, and equivalent supplier scores independent of receiving.

### [x] BEQ-08 — Product catalog and bulk import (P1, High)
Separate CSV parsing, normalization, duplicate checks, persistence, images and price history.
- Acceptance requires row-level errors, duplicate SKU/barcode cases, a write-free dry run, unchanged transaction behavior and benchmarks at 1,000 and 10,000 rows where supported. Document enforced limits.

### [x] BEQ-09 — Authentication and session separation (P0, Very high)
Isolate login, registration, token rotation, MFA/recovery, password handling, profile and session lifecycle.
- Acceptance requires working rotation, logout and revocation, STAFF-only public registration, no passwordHash exposure and a passing security regression suite.

### [x] BEQ-10 — Analytics and reporting decomposition (P1, High)
Split executive, alert, inventory valuation, staff, branch and finance reports into query, calculation and mapping responsibilities.
- Acceptance requires a simpler getBranchPerformance, decimal/timezone/range tests, equivalent baseline outputs and query/latency comparisons against agreed budgets.

### Phase 3 — Shared logic

### [x] BEQ-11 — Money, date and quantity rules (P0, Medium)
Share equivalent decimal rounding, tax, discount, percentage, quantity and business-date rules. Keep distinct business policies separate.
- Acceptance requires Decimal-safe computation and tests for rounding boundaries, zeroes, leap days and time zone boundaries.

### [x] BEQ-12 — Error handling and domain validation (P1, Medium)
Distinguish DTO validation, business rules, persistence errors and public exceptions.
- Acceptance requires a code catalog, unchanged error envelope and frontend compatibility, no database internals in responses and negative cases for critical endpoints.

### [x] BEQ-13 — Transaction, event and side-effect readability (P0, Very high)
Trace locking, retry receipts, durable events, cache, jobs and external calls through ARCH-03, ARCH-04 and ARCH-07.
- Acceptance requires sequence diagrams, clear transaction boundaries, no unnecessary external calls inside transactions, rollback and retry safety and passing ARCH regressions.

### [x] BEQ-14 — Test quality and reusable fixtures (P1, Medium)
Improve data builders, Prisma mocks, authentication fixtures, setup and arrange/act/assert naming.
- Acceptance requires isolated, independently runnable suites, less repeated setup, no shared mutable state, maintained coverage, green mutation checks and three successive critical runs.

### Phase 4 — Long-term assurance

### [x] BEQ-15 — Maintainability CI gate and developer onboarding (P1, High)
Compare BEQ-01 metrics and enforce complexity, dependency and size budgets with reviewed exceptions. Provide onboarding from DTO through tests and diagrams for sales, inventory and purchasing.
- Acceptance requires reviewed before/after reports, regression fixtures, verify, API and browser journeys and green Actions on the latest SHA. Review targets are at most one file above 500 lines, two methods above 100, maximum method length 100, complexity 15 and nesting 4. Track whole-project duplication at or below 0.5%, preserve critical coverage and document any exceptions. No breaking contracts or business regressions.

## API Contract & Full-Stack Type Safety (API)

### [x] API-01 — Contract inventory and baseline (P0)
Compare Nest routes with the exported spec, count operations, request bodies, responses, parameters and frontend hand-written calls. Record deliberate exclusions.
- Acceptance requires a reproducible baseline, per-operation gaps, unique operation IDs, resolvable local refs and failing fixtures for malformed contracts.

### [x] API-02 — DTO and response schema coverage (P0)
Audit body DTOs, parameter names, success status and media types. Derive wire shapes from controller returns, with explicit exceptions for streams and non-JSON responses.
- Acceptance requires all public operations accounted for, response schemas or documented empty responses, a list of unresolved types, and matching served and exported Swagger.

### [x] API-03 — Generate TypeScript contracts (P0)
Generate frontend declarations for paths, operations and components from the committed OpenAPI. Keep them out of the runtime bundle.
- Acceptance requires deterministic regeneration, CI drift rejection, type checking and proof that invalid DTOs are rejected.

### [x] API-04 — Type-safe client (P0)
Bind methods, path parameters, queries, request and response types to the generated definitions. Reuse existing auth, request, cache and error handling.
- Acceptance requires real consumers for reads and writes, positive and negative compile tests, URL and body tests, and safe separation of non-JSON endpoints.

### [x] API-05 — Request and response conventions (P0)
Document body, query, success, list, nullability, errors, cookie and cache conventions. Migrate representative callers and replace duplicate models.
- Acceptance requires backward-compatible wire behavior, shared error schema, tested consumer examples, before/after counts, verify, OpenAPI check and green CI.

### [x] API-06 — Decimal, date, enum and nullable fields (P0)
Compare Prisma output and DTO transformations with serialized fixtures. Specify timezone and missing versus null behavior.
- Acceptance requires boundary tests for money, leap days, enum evolution and optional relations without lossy conversion.

### [x] API-07 — Error contracts (P1)
Map the error catalog to operations and typed UI handling. Retain the existing envelope and reference header.
- Acceptance requires fixtures for validation, authorization, conflict, throttling and safe unknown failures, with Thai and English fallbacks.

### [x] API-08 — Pagination and filters (P1)
Review allowed sort fields, cursor stability, offsets, omitted filters and URL encoding across lists.
- Acceptance requires matching query and response types and no gaps or duplicates across page boundaries in a fixed dataset.

### [x] API-09 — Runtime response validation (P1)
Validate critical payloads at the network boundary, beginning with identity, checkout and inventory. Measure cost before widening scope.
- Acceptance requires malformed fixtures rejected before caching, sanitized diagnostics and a measured latency and bundle comparison.

### [x] API-10 — Breaking change detection (P0)
Compare the proposed spec with the base revision and classify removals, stricter input and changed response types.
- Acceptance requires blocking incompatible fixtures, allowing additive fixtures and documenting migration and review rules.

### [x] API-11 — Consumer contract tests (P1)
Exercise frontend consumers against captured sanitized API responses from an isolated database. Expand typed callers beyond the first journeys.
- Acceptance requires representative read, write, empty, failure and permission cases, plus a failing drift fixture.

### [x] API-12 — CI policy and onboarding (P1)
Consolidate drift, compatibility and consumer checks. Review residual handwritten calls and exceptions.
- Acceptance requires a clean checkout walkthrough, published CI coverage, no undocumented exceptions and a green browser and API run on the final revision.

## Technical Documentation & Visual Architecture (English)

- [x] DOC-01 [System architecture](docs/architecture/system-map.svg) — distinguish direct HTTP, optional proxy and worker routes, Redis and PostgreSQL.
- [x] DOC-02 [Frontend architecture](docs/architecture/frontend.svg) — trace lookup loading, cache reuse, mutation and refresh.
- [x] DOC-03 [Backend architecture](docs/architecture/sale-transaction.svg) — locate scope checks, replay handling, transaction boundaries and post-commit events.
- [x] DOC-04 [Database relationships](docs/architecture/model-index.md) — show core order and stock relationships and index all Prisma keys and owning relations.
- [x] DOC-05 [API contract flow](docs/architecture/contracts.svg) — connect the export and generated types to compatibility checks and consumer tests.
- [x] DOC-06 [Request lifecycle](docs/architecture/category-request.svg) — follow a category save through successful and denied paths.

- [x] DOC-07 [Authentication and RBAC](docs/architecture/auth-access.svg) — trace browser credentials, session verification, role and scope decisions.
- [x] DOC-08 [Sales and refunds](docs/architecture/refund-states.svg) — reconcile draft, completion, cancellation and partial or final returns with stock.
- [x] DOC-09 [Infrastructure and CI](docs/architecture/ci-recovery.svg) — separate runtime profiles, security checks, verification and the recovery drill.
- [x] DOC-10 [Observability](docs/architecture/observability.svg) — follow metrics, logs and traces from a slow request to the relevant dashboard and alerts.
- [x] DOC-11 [Performance comparison](docs/architecture/README.md#doc-11--performance-before-and-after) — compare overall and checkout P95 against recorded PERF-10 results.
- [x] DOC-12 [English screenshot gallery](docs/architecture/gallery.md) — document 12 native Playwright captures with scenarios, provenance and refresh instructions.

[English guide and source links](docs/architecture/README.md) · [Documentation change log](docs/architecture/changes.md)

## Checkout Performance & Transaction Reliability (CPR)

Use an isolated disposable PostgreSQL database. Run one test group at a time with host CPU and free-memory monitoring. Keep request mix, database configuration and basket sizes fixed for comparisons. Record failures and reconciliation outcomes alongside latency.

### [x] CPR-01 — Checkout baseline (P0)
Exercise authenticated HTTP checkout with controlled single and multi-line baskets. Include the HTTP round trip through commit and record the test revision, fixture and methodology.
- Acceptance requires P50/P95/P99, statements per checkout, CPU and RAM, with a reproducible run and reconciliation.

### [x] CPR-02 — Transaction profiling (P0)
Separate price calculation, payment processing, inventory changes and activity logging. Measure persistence and transaction duration independently of response transport.
- Acceptance requires timings for each phase and a ranked top five backed by samples, with overlapping timings identified.

### [x] CPR-03 — Lock contention (P0)
Observe a deliberately blocked balance and competing checkouts with opposite item order. Use bounded waits and collect PostgreSQL lock and deadlock evidence.
- Acceptance requires measured lock wait, no unhandled deadlocks, correct final balances and clear isolation from normal latency measurements.

### [x] CPR-04 — Query consolidation (P0)
Remove repeated checkout SQL where measured. Preserve access checks, availability validation, ordering, payment semantics and the API shape.
- Acceptance requires at least 25% fewer statements on the affected baseline workload, repeatable query counts and unchanged results.

### [x] CPR-05 — Shorter transaction scope (P0)
Move independent preparation outside the write transaction. Keep authoritative price, stock, payment, activity and durable effects atomic.
- Acceptance requires at least 20% shorter transaction duration against CPR-01 on the optimized workload with rollback and retry protection intact.

### [x] CPR-06 — Batch inventory (P0)
Validate stock deductions for 1, 10, 50 and 100 lines, repeated products and insufficient stock. Verify ledger granularity, batch failure and concurrency.
- Acceptance requires exact balance and movement reconciliation at each size, no negative stock and no partial write on failure.

### [x] CPR-07 — Pricing, discounts and loyalty (P1)
Review tax, promotions, point redemption and rounding for repeated work. Retain Decimal precision and store policy.
- Acceptance requires exact parity for all monetary fixtures, rounding boundaries and mixed discounts, with measured CPU cost.

### [x] CPR-08 — Concurrent last-unit sales (P0)
Race multiple cashiers for scarce inventory across branches, including bundles and retries.
- Acceptance requires no overselling, negative stock or lost updates and reconciliation of every accepted and rejected sale.

### [x] CPR-09 — Payment and idempotency (P0)
Test double submissions, ambiguous network timeouts, reused keys and payment retries, including split tender.
- Acceptance requires a single order, payment set and movement set per accepted intent, with conflicts for incompatible replays.

### [x] CPR-10 — Recovery and fault injection (P0)
Inject failures at persistence, payment, inventory, event and post-commit boundaries. Verify retry and recovery behavior.
- Acceptance requires atomic rollback before commit and recovery without lost committed transactions, duplicate effects or financial mismatch.

### [x] CPR-11 — Frontend checkout (P1)
Profile rendering, payloads, requests, pending state and cache invalidation. Test double clicks and failed submissions from a real browser.
- Acceptance requires fewer redundant requests, one submission per intent, preserved input after failure and refreshed data after success.

### [x] CPR-12 — Final load, stress and soak (P0)
Repeat the original mixed workloads with unchanged stages, traffic and sample accounting. Report checkout and aggregate latency separately.
- Acceptance requires checkout P95 below 300 ms per stage, a P99 target below 500 ms, zero unexpected HTTP errors and full financial and stock reconciliation. Document limits and publish a revision-specific CI result.

## Authentication & Session Reliability (ASR)

Use synthetic identities and disposable PostgreSQL only. Run one suite at a time, monitoring host CPU and RAM. Preserve password cost, MFA, ban, lockout and session revocation policies. Record before/after evidence in [ASR measurements](docs/performance/asr-01-05.md).

### [x] ASR-01 — Authentication baseline and profiling (P0, M)
Measure cold and warm login, refresh, authenticated validation and logout. Separate password verification, SQL, token signing and persistence, including pool and event-loop pressure.
- Acceptance: reproducible fixtures, per-endpoint P50/P95/P99 and SQL counts, CPU, RAM and a measured top five. Exclude credentials and tokens from reports.

### [x] ASR-02 — Login optimization (P0, L)
Profile native bcrypt, libuv, user projections and cleanup of expired sessions. Remove redundant round trips while retaining the sign-in controls.
- Acceptance: normal login P95 <500 ms and P99 <1,000 ms. Cut redundant SQL by at least 20% where identified. Retain hash cost, lockout, MFA and ban behavior.

### [x] ASR-03 — Refresh lookup and rotation cost (P0, L)
Review indexes, EXPLAIN ANALYZE, repeated reads and transaction duration on at least 100,000 token rows.
- Acceptance: indexed critical lookups, normal refresh P95 <150 ms and P99 <300 ms, expired and revoked tokens denied.

### [x] ASR-04 — Concurrent refresh and token rotation (P0, XL)
Coordinate requests from one client and serialize rotation within a family. Check simultaneous requests and delayed reuse.
- Acceptance: bursts of 10, 50 and 100 share one client refresh each. No duplicate active successor or unhandled deadlock. Preserve reuse detection and family revocation.

### [x] ASR-05 — Automatic client recovery (P0, L)
Handle an expired access token, queue concurrent requests, enforce method-specific replay policy and preserve in-progress forms.
- Acceptance: eligible reads resume after recovery, at most one retry per request, no infinite loop or duplicate checkout/payment. Retain entered data across recovery.

### [ ] ASR-06 — Multi-tab and multi-device sessions (P0, L)
Coordinate logout, expiration and refresh across tabs using browser primitives. Separate device sessions.
- Acceptance: five Chromium tabs, active tabs observe logout within two seconds, no spurious race logout or cross-device logout. Never broadcast refresh tokens.

### [ ] ASR-07 — Session expiration UX (P1, M)
Show reconnecting and expiration states, protect draft data and return to the authorized route after login.
- Acceptance: no blank or stuck views, Thai and English messages, authorized return only, no prior-user data. Verify mobile and desktop.

### [x] ASR-08 — Session storage lifecycle (P1, L)
Measure refresh and sign-in history growth, index size and bloat. Exercise bounded cleanup alongside traffic.
- Acceptance: one million isolated rows, bounded batches, active sessions and reuse evidence retained, login and refresh P95 regression ≤10%, storage before/after.

### [x] ASR-09 — Distributed sessions (P0, XL)
Exercise shared state, invalidation, revocation, restart and rolling deployment across replicas.
- Acceptance: at least three replicas, login on A works on B/C, revoked sessions cannot refresh elsewhere, valid sessions survive one restart without sticky routing.

### [ ] ASR-10 — Authentication observability (P1, M)
Add authentication Grafana panels for success, login and refresh latency, failure, active sessions, reuse, cleanup and database waits.
- Acceptance: distinguish 401/403/429/5xx, verify alerts, correlate failures by request ID, no identities or tokens in labels.

### [x] ASR-11 — Failure recovery (P0, XL)
Exercise database timeout, Redis loss, restart, disconnect, lost refresh response, revocation and password change in isolation.
- Acceptance: verify all seven scenarios, no unauthorized access, leaks, unhandled exceptions or retry loops. Recover within 30 seconds of dependency restoration where supported.

### [ ] ASR-12 — Authentication workload matrix (P0, XL)
Separate multi-user login and actual refresh traffic from the original checkout reference. Smoke 5 VUs/1 min, normal 50/5, load 100/10, stress 300/15, spike 500/2, soak 100/60.
- Acceptance: predeclare stage budgets. Normal P95 login <500 ms, refresh <150 ms, validation <100 ms and logout <200 ms. No unexpected HTTP errors, duplicate active rotations or unauthorized access. Checkout regression ≤10%. Reconcile database state, CPU, RAM and pool metrics. Publish before/after and revision-specific CI evidence.
