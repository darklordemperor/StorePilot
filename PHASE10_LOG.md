# StorePilot — Phase 10 Execution Log

This log records each of the 10 Phase 10 tasks in execution order (smallest to largest), including goal, files changed, implementation details, and verification results.

## Ordered Task Index (Smallest → Largest)

1. **(XS)** Persist Product Image Uploads in Docker Compose & `.env.example`
2. **(XS)** Surface Issued Store-Credit Gift Card Code After Refund
3. **(S)** Enable Graceful Shutdown Hooks & 4 MB JSON Body Limit in `main.ts`
4. **(S)** Wire Live SSE Auto-Refresh into `sales-orders`, `inventory`, and `cash-shifts`
5. **(S-M)** Gift Card Transaction Ledger View & Active/Inactive Toggle
6. **(M)** Promo Codes Management UI
7. **(M)** Category Management UI & Category Filter (Catalog + Bulk Pricing)
8. **(M)** Quick "Park / Resume Cart" Workflow in POS
9. **(M-L)** Customer Loyalty Points Ledger & Manual Adjustment UI
10. **(L)** Supplier Performance Scorecard + OpenAPI Sync + Full Quality Gates

---

## Task 1 (XS): Persist Product Image Uploads in Docker Compose & `.env.example`

- **Goal:** Ensure disk-backed product images survive backend container restarts in Docker and document `PRODUCT_UPLOAD_DIR`.
- **Changes Made:**
  - `docker-compose.yml`: Added `PRODUCT_UPLOAD_DIR: /app/uploads` and bind mount `./nestbackend/uploads:/app/uploads`.
  - `compose.staging.yml`: Added `PRODUCT_UPLOAD_DIR: /app/uploads` and named `backend_uploads` volume mount (if staging compose exists).
  - `.env.example`: Documented `PRODUCT_UPLOAD_DIR=./uploads`.
- **Status:** Completed.

---

## Task 2 (XS): Surface Issued Store-Credit Gift Card Code After Refund

- **Goal:** Display the newly minted or credited gift card code (`SC-...`) immediately after a store-credit refund with one-click copy.
- **Changes Made:**
  - `nextjsfrontend/lib/i18n.ts`: Added `issuedStoreCreditCode` (`th`/`en`).
  - `nextjsfrontend/app/dashboard/sales-orders/refund-items-editor.tsx`: Widened `onSaved` callback type to include `issuedGiftCardCode?: string`.
  - `nextjsfrontend/app/dashboard/sales-orders/order-details-panel.tsx`: Stored `issuedGiftCardCode` on refund completion and rendered a status banner with one-click clipboard copy.
- **Status:** Completed.

---

## Task 3 (S): Enable Graceful Shutdown Hooks & 4 MB JSON Body Limit in `main.ts`

- **Goal:** Allow 2 MB base64 image uploads (~2.7 MB JSON) without hitting Express's 100 KB default body limit, and ensure NestJS `onModuleDestroy()` hooks (digest scheduler timer, Prisma disconnect) execute cleanly on Docker `SIGTERM`.
- **Changes Made:**
  - `nestbackend/src/main.ts`: Added `app.enableShutdownHooks()`, `app.use(json({ limit: '4mb' }))`, and `app.use(urlencoded({ extended: true, limit: '4mb' }))`.
- **Status:** Completed.

---

## Task 4 (S): Wire Live SSE Auto-Refresh into `sales-orders`, `inventory`, and `cash-shifts`

- **Goal:** Automatically reload active dashboard pages when matching SSE events arrive, without `useEffect` cascading renders.
- **Changes Made:**
  - `nextjsfrontend/components/live-events-provider.tsx`: Added per-event-type `revisions` map (`SALE_COMPLETED`, `CASH_SHIFT_CLOSED`, `LOW_STOCK`, `TRANSFER_APPROVED`) updated directly in the SSE reader loop.
  - `nextjsfrontend/app/dashboard/sales-orders/page.tsx`: Wired `revisions.SALE_COMPLETED` / `revisions.TRANSFER_APPROVED` into `useApiResource` revision keys.
  - `nextjsfrontend/app/dashboard/inventory/page.tsx`: Wired `revisions.SALE_COMPLETED` / `revisions.LOW_STOCK` / `revisions.TRANSFER_APPROVED`.
  - `nextjsfrontend/app/dashboard/cash-shifts/page.tsx`: Wired `revisions.CASH_SHIFT_CLOSED` / `revisions.SALE_COMPLETED`.
- **Status:** Completed.

---

## Task 5 (S-M): Gift Card Transaction Ledger View & Active/Inactive Toggle

- **Goal:** Allow managers/owners to inspect a gift card's transaction ledger and deactivate/reactivate cards.
- **Changes Made:**
  - `nestbackend/src/gift-cards/dto/gift-card.dto.ts`, `gift-cards.controller.ts`, `gift-cards.service.ts`: Added `UpdateGiftCardStatusDto` and `PATCH /api/gift-cards/:id/status` (`OWNER`/`MANAGER`, store-scoped).
  - `nestbackend/src/gift-cards/gift-cards.service.spec.ts`: Added unit test for `setStatus()`.
  - `nextjsfrontend/lib/api.ts`, `nextjsfrontend/lib/i18n.ts`, `nextjsfrontend/app/dashboard/gift-cards/page.tsx`: Added `api.setGiftCardStatus()`, Activate/Deactivate button, and expandable card transaction history table (`th`/`en`).
- **Verification:** `gift-cards.service.spec.ts` passed.
- **Status:** Completed.

---

## Task 6 (M): Promo Codes Management UI

- **Goal:** Provide owners and managers a full UI to create, toggle active/inactive, delete, and inspect usage limits on store promo codes.
- **Changes Made:**
  - `nextjsfrontend/lib/api.ts`: Added `api.updatePromoCode()`.
  - `nextjsfrontend/lib/i18n.ts`: Added `promoCodesTitle`, `createPromoCode`, `minOrderAmount`, `maxUses` (`th`/`en`).
  - `nextjsfrontend/components/promo-codes-panel.tsx` *(new)*: Built `PromoCodesPanel` with create form, usage progress (`usedCount / maxUses`), activate/deactivate toggle, and owner-only delete.
  - `nextjsfrontend/app/dashboard/settings/page.tsx`: Mounted `<PromoCodesPanel />` for `OWNER`/`MANAGER`.
- **Status:** Completed.

---

## Task 7 (M): Category Management UI & Category Filter (Catalog + Bulk Pricing)

- **Goal:** Enable category CRUD, catalog filtering by category, product category assignment, and category-scoped bulk price updates.
- **Changes Made:**
  - `nextjsfrontend/lib/api.ts`: Added `api.categories()`, `api.createCategory()`, `api.deleteCategory()`, and included `categoryId` in `UpdateProductInput`.
  - `nextjsfrontend/lib/i18n.ts`: Added `allCategories`, `addCategory`, `categoryName` (`th`/`en`).
  - `nextjsfrontend/app/dashboard/products/page.tsx`: Loaded categories, added catalog category filter dropdown, inline category create/delete bar, product category selector on create/edit, and category dropdown in `BulkPriceAdjustmentCard`.
- **Status:** Completed.

---

## Task 8 (M): Quick "Park / Resume Cart" Workflow in POS

- **Goal:** Let cashiers park an in-progress POS cart while serving another customer and resume or discard it in one click.
- **Changes Made:**
  - `nextjsfrontend/lib/i18n.ts`: Added `parkCart`, `heldCarts`, `resumeCart` (`th`/`en`).
  - `nextjsfrontend/app/dashboard/sales-orders/new-order-editor.tsx`: Added `localStorage`-backed parked cart persistence (up to 5 carts), a "Park cart" button next to "Create order", and a "Held carts" strip with one-click Resume and Discard actions.
- **Status:** Completed.

---

## Task 9 (M-L): Customer Loyalty Points Ledger & Manual Adjustment UI

- **Goal:** Display customer loyalty point balance and transaction history inside the customer detail drawer and allow `OWNER`/`MANAGER` to award or adjust points.
- **Changes Made:**
  - `nextjsfrontend/lib/i18n.ts`: Added `loyaltyLedgerTitle`, `adjustPoints`, `pointsDelta` (`th`/`en`).
  - `nextjsfrontend/app/dashboard/customers/customer-purchase-panel.tsx`: Loaded `api.customerPoints()`, added loyalty balance to the summary grid, rendered the points ledger table, and added a manual points adjustment form for `OWNER`/`MANAGER`.
- **Status:** Completed.

---

## Task 10 (L): Supplier Performance Scorecard + OpenAPI Sync + Full Quality Gates

- **Goal:** Provide managers/owners a Supplier Performance Scorecard measuring spend, fulfillment %, and on-time delivery rate against `leadTimeDays`, sync OpenAPI & docs, and pass every repository quality gate.
- **Changes Made:**
  - `nestbackend/src/purchasing/purchasing.controller.ts` & `purchase-orders.service.ts`: Added `GET /api/purchase-orders/supplier-scorecard` (`OWNER`/`MANAGER`, store-scoped) aggregating order count, open/cancelled counts, total spend, fulfillment %, and on-time rate % vs. `supplier.leadTimeDays`.
  - `nestbackend/src/purchasing/purchase-orders.service.spec.ts` & `nestbackend/src/common/phase8-9-controllers.spec.ts`: Added unit and controller tests for `supplierScorecard` and `GiftCardsController.setStatus`.
  - `nextjsfrontend/lib/api.ts`, `nextjsfrontend/lib/i18n.ts`, `nextjsfrontend/components/supplier-scorecard-panel.tsx` *(new)*, `nextjsfrontend/app/dashboard/purchases/page.tsx`: Built `SupplierScorecardPanel` with CSV export (`storepilot-supplier-scorecard.csv`) mounted under Purchasing → Suppliers (`th`/`en`).
  - `nestbackend/openapi.json` & `README.md`: Exported updated OpenAPI contract and documented Phase 10 endpoints.
- **Full Verification Results:**
  - `npm.cmd run verify`: **PASS** (exit 0)
    - `db:generate`: Prisma Client `7.7.0`
    - `lint`: 0 errors, 0 warnings (`nextjsfrontend` + `nestbackend`)
    - `test`: **43 suites passed / 200 tests passed**
    - `test:frontend`: **15/15 tests passed**
    - `build`: Next.js 16.2.9 + NestJS production builds passed
    - `docker compose config`: valid
  - `npm.cmd run openapi:export` + `npm.cmd run openapi:check`: **PASS** (`OpenAPI schema is up to date.`)
  - `npm.cmd run lint:cpd`: **PASS** (`1.13%` duplicated lines, threshold `< 3%`)
- **Status:** Completed.
