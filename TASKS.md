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
