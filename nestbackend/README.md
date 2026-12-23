# StorePilot Backend (`nestbackend`)

NestJS 11 + Prisma `7.7.0` + PostgreSQL 16 REST API for StorePilot. All routes are served under the global `/api` prefix with Swagger documentation at `/api/docs`.

> **Prisma Pin:** Keep `prisma`, `@prisma/client`, and `@prisma/adapter-pg` pinned to `7.7.0`. Do not upgrade to `7.8.0` or run `npm audit fix --force`.

## Modules

- `auth/` — JWT access tokens, `HttpOnly` refresh cookies with family reuse detection, password change, `logout-all`, and active session management (`GET/DELETE /api/auth/sessions`)
- `users/` — Owner user administration with self-lockout protection and `PUBLIC_USER_SELECT`
- `stores/`, `branches/`, `categories/`, `products/` — Multi-tenant catalog, `barcode` support, archival rules, and transactional CSV bulk import (`POST /api/products/import`)
- `inventory/`, `stock-movements/`, `stock-counts/`, `stock-transfers/` — Append-only stock ledger managed through `InventoryDomainService`
- `purchasing/` — Suppliers, Purchase Orders, cancellation, and partial/full receipts with Weighted Average Cost (WAC) updates
- `customers/` — Customer directory, purchase history, segments, and append-only loyalty points ledger (`GET/POST /api/customers/:id/points`)
- `promo-codes/` — Store-scoped percentage and fixed coupon rules (`GET/POST/PATCH/DELETE /api/promo-codes`, `POST /api/promo-codes/validate`)
- `sales-orders/`, `sales-order-items/` — Order lifecycle (`DRAFT` / `COMPLETED` / `CANCELLED` / `REFUNDED`), partial/full refunds, payment methods, discounts, VAT, promo codes, and loyalty point redemption
- `cash-shifts/` — Branch cash drawer shifts, `CASH_IN`/`CASH_OUT`/`SAFE_DROP` movements, split-payment cash reconciliation, variance, and End-of-Day Z-Reports
- `expenses/` — Store and branch operating expenses (`RENT`, `UTILITIES`, `PAYROLL`, `SUPPLIES`, `MARKETING`, `OTHER`) with audit logging, feeding Net Profit P&L
- `gift-cards/` — Store gift cards & refund store-credit ledger (`GET/POST /api/gift-cards`, `/redeem`, `/:id/adjust`)
- `webhooks/` — Owner-managed HMAC-SHA256 signed outbound webhooks with delivery logs, manual retry, and live domain event dispatching
- `notifications/` — Daily P&L and operational alert digest preview & dispatch (`GET /api/notifications/daily-digest`, `POST /api/notifications/daily-digest/send`)
- `statistics/`, `activity/`, `health/` — Dashboard metrics, operational alerts (`GET /api/statistics/alerts`), branch performance (COGS, Gross Profit, Operating Expenses, Net Profit in store timezone), owner activity timeline, `X-Error-Id` log lookup, structured JSON request logging (`X-Request-Id`), and enriched `/api/health`

## Commands (Run from Repo Root on Windows)

```powershell
npm.cmd run db:generate
npm.cmd run db:deploy
npm.cmd run db:seed
npm.cmd --workspace nestbackend run start:dev
npm.cmd --workspace nestbackend run test
npm.cmd --workspace nestbackend run test:cov
npm.cmd --workspace nestbackend run build
npm.cmd run openapi:export
npm.cmd run openapi:check
```

Run PostgreSQL HTTP E2E tests against a disposable database (`storepilot_concurrency_test`):

```powershell
$env:STOREPILOT_TEST_DATABASE_URL = 'postgresql://storepilot:<POSTGRES_PASSWORD>@localhost:5433/storepilot_concurrency_test?schema=public'
$env:DATABASE_URL = $env:STOREPILOT_TEST_DATABASE_URL
$env:JWT_SECRET = 'storepilot-local-e2e'
npm.cmd run db:deploy
npm.cmd --workspace nestbackend run test:e2e -- --runInBand
```
