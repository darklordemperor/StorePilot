# StorePilot Frontend (`nextjsfrontend`)

Next.js 16 (App Router) + React 19 + TypeScript + Tailwind CSS v4 retail operations dashboard for StorePilot.

## Key Architecture

- **Global Contexts (`components/`)**:
  - `AuthProvider` — Session persistence, automatic token refresh, and role awareness (`OWNER`, `MANAGER`, `STAFF`)
  - `StoreContextProvider` — Active store switcher (`activeStoreId`), default user branch (`defaultBranchId`), and dynamic store currency/timezone synchronization
  - `AppPreferencesProvider` — Thai (`th`, default) & English (`en`) localization (`lib/i18n.ts`) and light/dark/system themes
- **Data & Caching (`lib/`)**:
  - `api.ts` — Typed REST client for all `/api/*` endpoints
  - `resource-cache.ts` & `use-api-resource.ts` — In-flight request deduplication, 30s TTL read cache, and `clearResourceCache(...)` invalidation on mutations
  - `csv.ts` — UTF-8 BOM formula-safe CSV encoder & browser downloader
  - `dashboard-data.ts` & `roles.ts` — Dynamic currency/timezone formatters, inventory/sales aggregation, and UI RBAC helpers
- **Dashboard Routes (`app/dashboard/`)**:
  - Overview (with Executive P&L & Payment Mix), Products (variants/multi-component bundles, CSV bulk import/template/export & printable shelf labels), Stores, Branch Performance (COGS, Operating Expenses, Net Profit & CSV export), Inventory (low-stock PO generator, stock counts, transfers & printable transfer slips), Purchases (CSV export & printable POs), Stock Movements, Customers (CSV export, segments & loyalty), Sales Orders (POS `F2`/`Ctrl+Enter` shortcuts, split payments, `GIFT_CARD`, VAT/discount, promo codes, loyalty points, printable receipts with Code 39 barcodes), Cash Shifts (drawer movements, reconciliation, printable Z-Report), Expenses (filters, KPIs, CRUD & CSV export), Gift Cards (issue & credit top-up), Activity (audit timeline & `X-Error-Id` lookup), and Settings (store profile, user admin, active sessions, outbound Webhooks & delivery logs). Header includes a `Ctrl+K` Command Palette and live Operational Alerts bell.

## Commands (Run from Repo Root on Windows)

```powershell
npm.cmd run dev:frontend
npm.cmd --workspace nextjsfrontend run lint
npm.cmd --workspace nextjsfrontend run build
npm.cmd run test:frontend
npm.cmd run test:frontend:cov      # Generates nextjsfrontend/coverage/lcov.info
npm.cmd run test:browser           # Playwright E2E against a seeded *_test DB
```
