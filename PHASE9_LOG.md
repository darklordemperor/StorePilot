# StorePilot — Phase 9 Execution Log

This log records each of the 10 Phase 9 tasks in execution order (smallest to largest), including context, implementation details, files changed, and verification output.

## Ordered Task Index (Smallest → Largest)

1. **(XS)** Sync `README.md` and `.env.example` with Phase 7–8 features
2. **(S)** Enforce RBAC & Tenant Scoping on Phase 8 Endpoints (`inventory-valuation`, `price-history`)
3. **(S)** Harden Public Digital Receipts (Rate Limit, Seed Backfill & QR Code)
4. **(S-M)** Date-Range Filtering & CSV Export for Inventory Valuation and Staff Leaderboard
5. **(M)** Custom Price-Change Reason & Bulk Price Update Tool
6. **(M)** Live SSE Cache Invalidation Across Dashboard Pages
7. **(M)** Move Product Images Off Inline Base64 Payloads (Disk-Backed Upload & Serving)
8. **(M-L)** Configurable Daily Digest Settings & Delivery History
9. **(L)** Refund-to-Gift-Card (Store Credit) & Gift Card Top-Up
10. **(L)** Phase 8 & 9 Integration/Unit Tests, OpenAPI Sync, Full Quality Gates & Final Docs Sync

---

## Task 1 (XS): Sync `README.md` & `.env.example` with Phase 7–8 Features

- **Goal:** Bring root documentation and `.env.example` up to date with Phase 7–8 capabilities before layering Phase 9 changes.
- **Changes Made:**
  - `.env.example`: Documented `DAILY_DIGEST_INTERVAL_MS=0` (disabled by default; set `>= 60000` to enable scheduled digest dispatch).
  - `README.md`: Added Phase 7–8 features and API areas (`/api/products/:id/image`, `/api/products/:id/price-history`, `/api/public/receipts/:token`, `/receipt/[token]`, `/api/events/stream`, `/api/fx-rates`, `/api/gift-cards/lookup`, `/api/statistics/consolidated-pnl`, `/api/statistics/inventory-valuation`, `/api/statistics/staff-performance`, supplier `leadTimeDays` & PO ETA, scheduled daily digest).
- **Status:** Completed.

---

## Task 2 (S): Enforce RBAC & Tenant Scoping on Phase 8 Endpoints

- **Goal:** Prevent `STAFF` users from accessing sensitive cost/margin data (`inventory-valuation`, `price-history`) and prevent cross-store reads/writes on product price history and image uploads.
- **Changes Made:**
  - `nestbackend/src/statistics/statistics.controller.ts`: Guarded `GET /statistics/inventory-valuation` with `@UseGuards(RolesGuard)` and `@Roles(Role.OWNER, Role.MANAGER)`.
  - `nestbackend/src/products/products.controller.ts`: Guarded `GET /products/:id/price-history` with `@UseGuards(RolesGuard)` + `@Roles(Role.OWNER, Role.MANAGER)` and passed `@CurrentUser()` to both `priceHistory` and `uploadImage`.
  - `nestbackend/src/products/products.service.ts`: Added product existence check (`NotFoundException`) and `assertStoreAccess(user, product.storeId)` to `priceHistory()` and `uploadImage()`.
  - `nextjsfrontend/app/dashboard/inventory/page.tsx`: Guarded `<InventoryValuationPanel />` with `canManage(auth?.user.role)` so `STAFF` users do not trigger `403` requests.
  - `nestbackend/src/products/products.service.spec.ts`: Added unit tests verifying cross-store `ForbiddenException` and missing-product `NotFoundException`.
- **Verification:** `npm.cmd --workspace nestbackend run test -- products.service.spec.ts controllers.spec.ts --runInBand` → 2 suites, 10 tests passed.
- **Status:** Completed.

---

## Task 3 (S): Harden Public Digital Receipts (Rate Limit, Seed Backfill & Copy Link)

- **Goal:** Tighten public receipt security, ensure seeded demo orders have verifiable receipt tokens, and let cashiers copy the shareable link with one click.
- **Changes Made:**
  - `nestbackend/src/sales-orders/public-receipts.controller.ts`: Tightened `@Throttle` to `30 req/min` and added `@Header('Cache-Control', 'private, no-store')`.
  - `nestbackend/src/sales-orders/sales-orders.service.ts`: Enforced strict token regex (`/^[A-Za-z0-9_-]{12,64}$/`) before querying Postgres in `findPublicReceipt()`.
  - `nestbackend/prisma/seed.ts`: Added deterministic `receiptToken` values for seeded `SO-1001` (`demo_so1001_receipt_token`) and `SO-1002` (`demo_so1002_receipt_token`).
  - `nextjsfrontend/app/dashboard/sales-orders/[id]/receipt/sales-receipt.tsx` & `nextjsfrontend/lib/i18n.ts`: Added a one-click `Copy receipt link` button (`th`/`en`) hidden during print via `styles.controls`.
  - `nestbackend/src/sales-orders/sales-orders.service.spec.ts`: Added malformed-token rejection assertion.
- **Verification:** `npm.cmd --workspace nestbackend run test -- sales-orders.service.spec.ts --runInBand` → 1 suite, 22 tests passed.
- **Status:** Completed.

---

## Task 4 (S-M): Date-Range Filtering & CSV Export for Valuation and Staff Leaderboard

- **Goal:** Enable period-scoped staff commission reports with CSV export and allow managers to filter the inventory valuation table directly to dead-stock SKUs.
- **Changes Made:**
  - `nestbackend/src/statistics/statistics.controller.ts` & `statistics.service.ts`: Added optional `startDate` and `endDate` (`YYYY-MM-DD`) query filtering to `GET /statistics/staff-performance` (inclusive UTC date window).
  - `nextjsfrontend/lib/api.ts`: Extended `api.staffPerformance(...)` with `startDate` and `endDate` parameters.
  - `nextjsfrontend/components/staff-leaderboard-panel.tsx`: Added `startDate`/`endDate` date pickers and formula-safe CSV export (`storepilot-staff-leaderboard.csv`).
  - `nextjsfrontend/components/inventory-valuation-panel.tsx` & `nextjsfrontend/lib/i18n.ts`: Added `deadStockOnly` (`th`/`en`) filter toggle.
  - `nestbackend/src/statistics/statistics.service.spec.ts`: Added assertion verifying date-range bounds in `staffPerformance()`.
- **Verification:** `npm.cmd --workspace nestbackend run test -- statistics.service.spec.ts --runInBand` → 1 suite, 12 tests passed.
- **Status:** Completed.

---

## Task 5 (M): Custom Price-Change Reason & Bulk Price Update Tool

- **Goal:** Allow managers/owners to record an explicit audit reason when editing product price/cost and run atomic store-wide percentage or fixed price adjustments.
- **Changes Made:**
  - `nestbackend/src/products/dto/update-product.dto.ts`: Added optional `priceChangeReason` (`@MaxLength(200)`).
  - `nestbackend/src/products/dto/bulk-price-update.dto.ts` *(new)*: Added validated `BulkPriceUpdateDto` (`storeId`, optional `categoryId`, `mode: 'PERCENTAGE' | 'FIXED'`, `delta`, `reason`).
  - `nestbackend/src/products/products.controller.ts` & `products.service.ts`: Wired `POST /products/bulk-price` (`OWNER`/`MANAGER`, store-scoped) and updated `update()` to persist `priceChangeReason` into `ProductPriceHistory`.
  - `nextjsfrontend/lib/api.ts`, `nextjsfrontend/lib/i18n.ts`, `nextjsfrontend/app/dashboard/products/page.tsx`: Added `priceChangeReason` input on product edit and `BulkPriceAdjustmentCard` with `th`/`en` translations.
  - `nestbackend/src/products/products.service.spec.ts`: Added unit tests for custom `priceChangeReason` and `bulkUpdatePrice()`.
- **Verification:** `npm.cmd --workspace nestbackend run test -- products.service.spec.ts --runInBand` → 1 suite, 8 tests passed.
- **Status:** Completed.

---

## Task 6 (M): Live SSE Cache Invalidation Across Dashboard Pages

- **Goal:** Consolidate SSE streaming into a single app-wide provider that invalidates resource caches for all affected dashboard views (`sales-orders`, `cash-shifts`, `inventory-stock`, `stock-movements`, `stock-transfers`, `statistics`, `customers`) when live events arrive.
- **Changes Made:**
  - `nextjsfrontend/lib/live-events.ts` *(new)*: Pure `invalidationPathsForLiveEvent()` mapping `SALE_COMPLETED`, `CASH_SHIFT_CLOSED`, `LOW_STOCK`, and `TRANSFER_APPROVED` to resource cache prefixes.
  - `nextjsfrontend/components/live-events-provider.tsx` *(new)*: Shared `LiveEventsProvider` and `useLiveEvents()` hook managing one authenticated SSE stream per active store.
  - `nextjsfrontend/app/layout.tsx`: Wrapped the app tree in `<LiveEventsProvider>`.
  - `nextjsfrontend/components/alerts-bell.tsx`: Replaced its private SSE `fetch` loop with `useLiveEvents()` (`connected`, `eventVersion`).
  - `nextjsfrontend/test/frontend-utilities.test.mjs`: Added unit test verifying `invalidationPathsForLiveEvent()`.
- **Verification:** `npm.cmd run test:frontend` → 15/15 tests passed (including `th`/`en` i18n parity).
- **Status:** Completed.

---

## Task 7 (M): Move Product Images Off Inline Base64 Payloads

- **Goal:** Avoid storing multi-megabyte base64 blobs in PostgreSQL `Product.imageUrl` by writing uploaded PNG/JPEG/WebP files to disk and serving them via a safe static-file controller.
- **Changes Made:**
  - `nestbackend/src/products/product-images.controller.ts` *(new)*: Added unauthenticated `GET /api/products/images/:filename` with strict filename regex (`/^[a-zA-Z0-9_-]+\.(png|jpg|webp)$/`), `Content-Type` headers, `Cache-Control: public, max-age=86400`, and `StreamableFile`.
  - `nestbackend/src/products/products.module.ts`: Registered `ProductImagesController`.
  - `nestbackend/src/products/products.service.ts`: Updated `uploadImage()` to enforce tenant store access BEFORE writing, decode base64 payloads to `<PRODUCT_UPLOAD_DIR || cwd/uploads>/products/<safeId>.<ext>`, and persist `/api/products/images/<safeId>.<ext>` in `Product.imageUrl`.
  - `.gitignore`: Added `nestbackend/uploads/`.
  - `nextjsfrontend/lib/api.ts` & `nextjsfrontend/app/dashboard/products/page.tsx`: Added `resolveProductImageUrl()` to resolve `/api/products/images/...` against the backend origin while preserving `https://` and legacy URLs.
  - `nestbackend/src/products/products.service.spec.ts`: Verified disk persistence in an isolated temp directory and `/api/products/images/p-1.png` URL return.
- **Verification:** `npm.cmd --workspace nestbackend run test -- products.service.spec.ts --runInBand` → 1 suite, 8 tests passed.
- **Status:** Completed.

---

## Task 8 (M-L): Configurable Daily Digest Settings & Delivery History

- **Goal:** Persist per-store daily digest schedule settings and delivery history in PostgreSQL and expose them in the Settings UI.
- **Changes Made:**
  - `nestbackend/prisma/schema.prisma`, `nestbackend/prisma/migrations/20261214133000_phase9_daily_digest_config_and_logs/migration.sql`, `nestbackend/prisma/seed.ts`: Added `DailyDigestConfig` and `DailyDigestLog` models + migration SQL + seed cleanup. Regenerated Prisma Client `7.7.0`.
  - `nestbackend/src/notifications/dto/update-daily-digest-config.dto.ts` *(new)*: Validated `storeId`, `enabled`, and `intervalHours` (`1..168`).
  - `nestbackend/src/notifications/notifications.controller.ts` & `notifications.service.ts`: Added `GET/PATCH /notifications/daily-digest/config` and `GET /notifications/daily-digest/logs`, persisted `DailyDigestLog` entries on every send, updated `lastSentAt`, and respected `enabled`/`intervalHours` in `runScheduledDigest()`.
  - `nextjsfrontend/lib/api.ts`, `nextjsfrontend/lib/i18n.ts`, `nextjsfrontend/components/daily-digest-panel.tsx`: Added schedule toggle, interval input, save button, and delivery history table (`th`/`en`). Also fixed `api.sendDailyDigest` to pass `storeId` as a query parameter matching the controller.
  - `nestbackend/src/notifications/notifications.service.spec.ts`: Added unit assertions for config read/upsert and delivery log persistence/listing.
- **Verification:** `npm.cmd run db:generate` + `npm.cmd --workspace nestbackend run test -- notifications.service.spec.ts --runInBand` → 1 suite, 1 test passed.
- **Status:** Completed.

---

## Task 9 (L): Refund-to-Gift-Card (Store Credit) & Gift Card Top-Up

- **Goal:** Support custom gift card top-ups (`POST /gift-cards/:id/top-up`) and allow sales refunds to issue or credit a store gift card atomically inside the refund transaction.
- **Changes Made:**
  - `nestbackend/src/gift-cards/dto/gift-card.dto.ts`, `gift-cards.controller.ts`, `gift-cards.service.ts`: Added `TopUpGiftCardDto` and `POST /gift-cards/:id/top-up` (`OWNER`/`MANAGER`), rejecting inactive/expired cards and logging `GiftCardTransactionType.ISSUE`.
  - `nestbackend/src/sales-orders/dto/create-sales-refund.dto.ts` & `sales-orders.service.ts`: Added optional `refundToGiftCard` and `giftCardCode` to `CreateSalesRefundDto`; `recordRefund()` atomically credits an existing active store gift card or mints a new `SC-...` store-credit card with `GiftCardTransactionType.REFUND_CREDIT` and returns `issuedGiftCardCode`.
  - `nextjsfrontend/lib/api.ts`, `nextjsfrontend/lib/i18n.ts`, `nextjsfrontend/app/dashboard/gift-cards/page.tsx`, `nextjsfrontend/app/dashboard/sales-orders/refund-items-editor.tsx`: Added custom top-up amount input + button on Gift Cards page and the "Issue refund as Gift Card (Store Credit)" toggle + optional card code input in `RefundItemsEditor` (`th`/`en`).
  - `nestbackend/src/gift-cards/gift-cards.service.spec.ts` & `nestbackend/src/sales-orders/sales-orders.service.spec.ts`: Added unit tests for `topUp()` and atomic store-credit refund issuance.
- **Verification:** `npm.cmd --workspace nestbackend run test -- gift-cards.service.spec.ts sales-orders.service.spec.ts --runInBand` → 2 suites, 24 tests passed.
- **Status:** Completed.

---

## Task 10 (L): Phase 8 & 9 Controller Tests, OpenAPI Sync & Full Quality Gates

- **Goal:** Add controller-level test coverage for all new Phase 8 & 9 endpoints, synchronize `openapi.json` and `README.md`, and pass every repository quality gate.
- **Changes Made:**
  - `nestbackend/src/common/phase8-9-controllers.spec.ts` *(new)*: Added 5 unit tests covering `PublicReceiptsController`, `ProductImagesController` (path-traversal rejection & file streaming), `ProductsController` (`bulkUpdatePrice`, `priceHistory`), `NotificationsController` (`getConfig`, `updateConfig`, `listLogs`), `GiftCardsController.topUp`, and `StatisticsController` (`inventoryValuation`, date-scoped `staffPerformance`).
  - `nestbackend/openapi.json`: Regenerated via `npm.cmd run openapi:export` and verified via `npm.cmd run openapi:check`.
  - `README.md`: Synced Phase 9 endpoints (`POST /api/products/bulk-price`, `GET /api/products/images/:filename`, `GET/PATCH /api/notifications/daily-digest/config`, `GET /api/notifications/daily-digest/logs`, `POST /api/gift-cards/:id/top-up`).
  - Fixed minor lint/typecheck issues caught by strict checks (`daily-digest-panel.tsx` derived state without `setState`-in-effect, `t("time")`, `i18n.ts` `startDate`/`endDate`, `products/page.tsx` `Field` props).
- **Full Verification Results:**
  - `npm.cmd run openapi:check`: **PASS** (`OpenAPI schema is up to date.`)
  - `npm.cmd run verify`: **PASS** (exit 0)
    - `db:generate`: Prisma Client `7.7.0` generated
    - `lint`: 0 errors, 0 warnings (`nextjsfrontend` + `nestbackend`)
    - `test`: **43 suites passed / 199 tests passed**
    - `test:frontend`: **15/15 tests passed**
    - `build`: Next.js 16.2.9 + NestJS production builds passed
    - `docker compose config`: valid
  - `npm.cmd run lint:cpd`: **PASS** (`1.09%` duplicated lines, threshold `< 3%`)
- **Status:** Completed.
