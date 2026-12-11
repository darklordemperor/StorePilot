# Changelog

All notable changes to **StorePilot** are documented in this file.

## [1.0.0] — 2026-12-11

### Phase 1 — Multi-Tenant Hardening, Purchasing Lifecycle & Costing
- Added ISO-4217 `Store.currency` and IANA `Store.timezone`, owner self-lockout guard, and strict tenant store isolation.
- Added PO cancellation/short-close (`PATCH /api/purchase-orders/:id/cancel`) and supplier archival (`DELETE /api/suppliers/:id`).
- Added refresh token family rotation & reuse revocation, `HttpOnly` refresh cookies, `PATCH /api/auth/password`, and `POST /api/auth/logout-all`.
- Added `SalesOrderItem.unitCost` snapshots, COGS / Gross Profit / Gross Margin % in Branch Performance, and Owner API error log lookup (`GET /api/activity/errors`).

### Phase 2 — POS Checkout, WAC Costing, CSV Import, Cash Shifts & CI Gates
- Added dynamic store formatting (`StoreContextProvider`), Weighted Average Cost (WAC) updates on PO receipt, POS SKU/barcode quick-scan, discounts, VAT, and payment methods (`CASH`, `CARD`, `QR`, `TRANSFER`).
- Added transactional CSV bulk product & opening-stock import (`POST /api/products/import`) and Branch Cash Drawer Shifts (`/dashboard/cash-shifts`).
- Added SonarCloud/LCOV config, Jest coverage thresholds, `jscpd` duplication gate (`npm run lint:cpd`), structured JSON request logging (`X-Request-Id`), and `scripts/backup-staging.ps1`.

### Phase 3 — Promo Codes, Loyalty Ledger, Z-Report, Labels & Active Sessions
- Added store-scoped `PromoCode` engine, append-only `CustomerPointEntry` loyalty ledger, mid-shift `CashShiftMovement` (`CASH_IN`/`CASH_OUT`/`SAFE_DROP`), and printable End-of-Day Z-Reports.
- Added one-click low-stock PO generation, store-unique `Product.barcode`, printable shelf labels, active session management (`GET/DELETE /api/auth/sessions`), and frontend LCOV coverage.

### Phase 4 — Store Timezone Reports, OpenAPI Gate, Alerts, Split Payments, Expenses P&L & Variants/Bundles
- Replaced hardcoded `+07:00` bounds with store IANA `Store.timezone` (`nestbackend/src/common/timezone.ts`), expanded `ActivityAction` audit trail, and added `F2`/`Ctrl+Enter` POS shortcuts & Code 39 barcodes.
- Hardened Dockerfiles (non-root `USER node` + `HEALTHCHECK`), added `nestbackend/openapi.json` contract sync check (`npm run openapi:check`), and wired CI coverage + Playwright artifact uploads.
- Added Operational Alerts (`GET /api/statistics/alerts`) + header bell, split-tender `SalesOrderPayment`, `ExpensesModule` + Branch Performance Net Profit P&L, printable PO & Stock Transfer slips, and Product Variants + Bundle Kits.

### Phase 5 & 6 — Gift Cards, Signed Webhooks, Executive P&L, Daily Digest & Command Palette
- Added `GiftCardsModule` + `/dashboard/gift-cards` UI, `WebhooksModule` (HMAC-SHA256 signed deliveries, retry, Settings UI, and live dispatch on `SALE_COMPLETED`, `CASH_SHIFT_CLOSED`, `LOW_STOCK`), and `NotificationsModule` daily digest.
- Added Executive P&L & Payment Mix overview panel (`GET /api/statistics/executive-summary`), configurable `STAFF` branch isolation (`ENFORCE_STAFF_BRANCH_ISOLATION`), Customer bulk CSV import (`POST /api/customers/import`), `Ctrl+K` Command Palette, and `scripts/verify-backup-restore.ps1`.

### Release Checklist (`v1.0.0`)
1. Ensure `npm.cmd run verify`, `npm.cmd run lint:cpd`, `npm.cmd run openapi:check`, backend/frontend coverage, PostgreSQL HTTP E2E, and Playwright browser E2E all pass.
2. Verify SonarCloud Quality Gate is green (`Rating A` on Security, Reliability, Maintainability, `< 3%` duplication).
3. Tag the merged `master` commit: `git tag -a v1.0.0 -m "StorePilot v1.0.0" && git push origin v1.0.0`.
