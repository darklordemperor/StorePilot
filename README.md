# StorePilot

StorePilot is a portfolio-ready fullstack retail operations dashboard. It pairs a role-aware Next.js operations console with a NestJS API, PostgreSQL, Prisma migrations, JWT auth, Swagger docs, seeded demo data, dashboard statistics, and Docker Compose.

## Screenshots

### Dashboard UI

![Dashboard UI](nextjsfrontend/public/screenshots/dashboardUI.png)

### Products

![Products UI](nextjsfrontend/public/screenshots/productsUI.png)

### Sales Orders

![Sales orders UI](nextjsfrontend/public/screenshots/salesOrdersUI.png)

### User Admin

![Settings admin UI](nextjsfrontend/public/screenshots/settingsAdminUI.png)

### Customers

![Customers UI](nextjsfrontend/public/screenshots/customersUI.png)

## Features

- Next.js App Router dashboard with responsive app chrome
- Thai/English language switching, defaulting to Thai
- Light, dark, and system theme modes persisted in `localStorage`
- Role-aware UI for `OWNER`, `MANAGER`, and `STAFF` with global store switcher (`StoreContextProvider`) and per-store dynamic ISO-4217 currency & IANA timezone formatting
- Backend RBAC as the source of truth for protected actions, tenant store scoping, owner self-lockout protection, refresh token family reuse revocation, active device session management (`GET/DELETE /api/auth/sessions`), and route-level rate limiting
- Every record opened or changed by its ID is checked against the user's store, not only the lists
- Sign-in protection: 10 wrong passwords or codes lock an email address for 15 minutes (a password reset opens it), new accounts confirm their email address when `SMTP_HOST` is set, and two-factor accounts get 10 one-time recovery codes. Browsers keep the refresh token in an `HttpOnly` cookie and the access token in memory only, and a content security policy blocks scripts that are not part of the app
- Owner user administration: create, promote, demote, assign store/branch, set a new password, ban, unban, and delete users. A ban or a new password ends the user's sessions
- Products & Catalog: SKU + store-unique `barcode`, product image upload, price & cost change audit history (`GET /api/products/:id/price-history`), preferred supplier linkage, product variants (`parentProductId` / `variantAttributes`), bundle kits (`isBundle` / `ProductBundleItem` with automatic component stock deduction), CSV bulk product & opening-stock import with dry-run preview (`POST /api/products/import`), CSV export, and printable shelf/barcode labels
- POS & Sales Orders: keyboard-first checkout (`F2` scanner focus, `Ctrl+Enter` submit), barcode/SKU quick-scan, product and customer search that loads results in pages, single & split-tender multi-payment methods (`CASH`, `CARD`, `QR`, `TRANSFER`, `GIFT_CARD` with live balance/expiry lookup), discounts, VAT/tax calculation, store-scoped Promo Codes (`PERCENTAGE` / `FIXED`), customer loyalty points redemption (up to the customer's balance and the order's worth) & automatic earning, printable receipts with Code 39 order barcodes, and shareable customer digital receipts (`/receipt/[token]`)
- Branch Cash Drawer Shifts (`/dashboard/cash-shifts`): open/close shifts, mid-shift `CASH_IN` / `CASH_OUT` / `SAFE_DROP` movements, automated expected-cash & variance reconciliation (cash portion on split tenders), and printable End-of-Day Z-Reports
- Operating Expenses & Net Profit P&L (`/dashboard/expenses`): track branch/store expenses (`RENT`, `UTILITIES`, `PAYROLL`, `SUPPLIES`, `MARKETING`, `OTHER`), surfaced alongside COGS and Gross Profit in Branch Performance
- Purchasing & Costing: supplier archival & `leadTimeDays` (with calculated PO ETA), PO cancellation/short-close, partial/full receipts with automatic Weighted Average Cost (WAC) recalculation, one-click low-stock PO generation, and printable Purchase Orders & Stock Transfer packing slips with Code 39 barcodes
- Analytics, Alerts & Reporting: live Operational Alerts bell (`GET /api/statistics/alerts` + real-time SSE stream `/api/events/stream`), Inventory Valuation & Dead-Stock Aging, Staff Sales & Commission Leaderboard, Multi-Currency FX Consolidated P&L (`/api/fx-rates`), Branch Performance with COGS, Gross Profit, Operating Expenses, and Net Profit (evaluated in each store's IANA `Store.timezone`), scheduled daily digest (`DAILY_DIGEST_INTERVAL_MS`), plus formula-safe UTF-8 CSV exports across dashboard views
- Observability & Quality Gates: structured JSON request logging with `X-Request-Id`, enriched `/api/health`, owner API error log lookup (`X-Error-Id`), OpenAPI schema contract check (`npm run openapi:check`), PostgreSQL backup/restore script (`scripts/backup-staging.ps1` with `-Staging`), non-root hardened Dockerfiles with `HEALTHCHECK`, Jest + Node LCOV coverage (`sonar-project.properties`), and `jscpd` duplication gate (`npm run lint:cpd`)
- The customer directory shows net spend and completed purchase counts after refunds. Each customer has paginated purchase history with items and refunded amounts. Owners and managers can save store-specific segments using minimum completed purchases and net spend. Segment membership updates with sales and refunds.
- The Sales Orders queue searches by order number or customer name and can filter by branch and status through `GET /api/sales-orders` (`search`, `branchId`, `status`)
- Long lists load one page at a time and search on the server (`GET /api/products`, `/api/inventory-stock/levels`, `/api/stock-movements`, `/api/stock-transfers`). CSV exports still include every match. While a page loads for the first time it shows a skeleton of its own layout, and a refresh keeps the old content on screen
- Each store sets how much a customer spends per loyalty point and what a point is worth (Settings → Business profile). An order keeps the value that it was made with
- Each store sets its default tax rate and whether its prices already include tax, in the same place. With included tax, the bill shows the tax as a part of the total. An order keeps the terms that it was made with
- Stock that leaves without a sale can have a reason: damaged, expired, lost, or returned to a supplier. Owners and managers see what it had cost, by reason and product, on the Stock movements page. Other reports do not subtract this from the profit
- Every user can turn on two-factor sign-in under Settings
- The queue loads 20 orders per page, and `GET /api/sales-orders/summary` supplies the overall sales cards independently of those filters.
- Sales CSV exports use the queue search, branch and status plus an inclusive Bangkok order-creation date range. They include all matching pages, original totals and cumulative amounts refunded on each sale.
- Refund and delete dialogs show the order number and inventory impact before submitting the action.
- Owners and managers can refund selected quantities from a completed sale. Refunds use the saved line totals and return exactly the selected units to branch stock. The sale remains completed until all units are refunded. Order details and stock movements show the refund reference.
- Completed sales have a printable receipt in order details. Use the receipt's print action to print it or save it as a PDF from the browser.
- Owners and managers can edit draft quantities and add items from the order details panel. Owners can remove saved items. `PATCH /api/sales-orders/:id/draft-items` saves the revised lines and total together, keeping the draft's discounts, promo code and tax rate, and stock moves when the draft is approved. Split payments follow the new total: the main payment method takes the difference. A draft paid by gift card can get its card code in the same panel. Cancelling or deleting a draft gives its promo code use and points back.
- Inventory balance changes write an adjustment to the stock movement ledger with the acting user
- Inventory shows low stock by product and branch. Owners and managers can set a minimum and a higher target, including for a product with no recorded balance. A balance at or below the minimum appears in the queue with the units needed to reach the target. Existing balances without a custom rule use a minimum of 10 and a target of 11.
- Inventory → Stock counts lets staff submit physical counts for selected branch products. Owners and managers review the differences and record a reason before reconciling stock or requesting a recount.
- Purchasing lets owners and managers maintain suppliers and place purchase orders. Staff can record deliveries in parts, see quantities still due, and use the delivery reference to look up stock movements.
- Request a stock transfer with one or more products between active branches of the same store from Inventory. Owners and managers approve or cancel before receipt, and signed-in staff can record receipt. Receipt updates all balances and writes linked OUT and IN entries in one transaction. Approval and receipt both check available stock.
- Stock movements use explicit product and branch selection. Owners and managers can approve orders and record refunds in the dashboard, with the acting user recorded in the ledger
- Owners can archive products and branches while keeping existing balances, movement history, and order refunds available
- Seeded business statistics from January of last year through today
- Dashboard graphs for KPI cards, category mix, stacked activity, donut share, and ranked days
- Branch performance compares completed order counts, gross and net sales, refunds, cancellations, and end-of-period stock for an inclusive Bangkok date range. Refunds and cancellations count on the day they were recorded. For legacy orders the report uses the available movement date or order timestamp. Incomplete stock history is shown with its known subtotal and the number of affected products.
- Activity history gives owners a searchable timeline of sales order changes, refunds, stock transfers, stock adjustments, and user role changes. Entries retain the actor, affected records, and timestamp after a user or order is removed. Filter by activity type and Bangkok dates. The migration backfills retained operational records with evidence of the action. Role and order edits enter the timeline from the date the migration is deployed.
- Standard API errors: `{ statusCode, code, message, path, timestamp }`
- Server-side API error history in a JSON Lines file
- Swagger API documentation
- Optional Nginx reverse proxy profile for production-style routing

## Architecture

```text
StorePilot/
  nextjsfrontend/       Next.js 16 dashboard UI + unit/Playwright tests
  nestbackend/          NestJS 11 API, Prisma 7.7.0 schema, migrations, seed, unit/E2E tests
  nginx/                Optional reverse proxy config
  scripts/              Setup and operational scripts (.env, PostgreSQL backup/restore)
  sonar-project.properties  SonarQube / SonarCloud configuration (backend + frontend LCOV)
  docker-compose.yml    PostgreSQL, backend, frontend, optional Nginx
```

```mermaid
flowchart LR
  Browser["Browser / Next.js UI"] --> API["NestJS API /api"]
  API --> Prisma["Prisma Client"]
  Prisma --> Postgres["PostgreSQL"]
  Browser -. optional .-> Nginx["Nginx proxy profile"]
  Nginx --> Browser
  Nginx --> API
```

## Tech Stack

- Frontend: Next.js 16, React 19, TypeScript, Tailwind CSS, lucide-react
- Backend: NestJS 11, TypeScript, Swagger, JWT, Passport
- Database: PostgreSQL 16, Prisma ORM 7.7.0
- Tooling: npm workspaces, Docker Compose, Jest

## Local Setup on Windows

Install dependencies:

```powershell
npm install
```

Create `.env` and `nestbackend/.env` with random passwords (existing files are kept):

```powershell
npm.cmd run setup:env
```

Start PostgreSQL. The local host port is `5433` to avoid conflicts with a Windows PostgreSQL install on `5432`.

```powershell
docker compose up -d postgres
```

Generate Prisma client, apply migrations, and seed demo data:

```powershell
npm.cmd run db:generate
npm.cmd run db:migrate
npm.cmd run db:seed
```

Start frontend and backend together:

```powershell
npm.cmd run dev
```

Open:

- Frontend: `http://localhost:3000`
- Backend health: `http://localhost:3001/api/health`
- Swagger docs: `http://localhost:3001/api/docs`

## Environment

`npm.cmd run setup:env` creates both files from their `.env.example` and fills in a random
database password, JWT secret, and Grafana password. There are no default passwords: a new
PostgreSQL database and Grafana do not start while theirs is empty.

A database that already exists keeps its password when `.env` changes. To change it too, run
`docker exec -it storepilot-postgres psql -U storepilot -c "\password"`, then update both files.

Important local values:

```env
POSTGRES_PORT=5433
BACKEND_PORT=3001
FRONTEND_PORT=3000
FRONTEND_ORIGIN=http://localhost:3000
NEXT_PUBLIC_API_URL=http://localhost:3001/api
ENABLE_SWAGGER=true
API_THROTTLE_LIMIT=120
AUTH_THROTTLE_LIMIT=15
REFRESH_THROTTLE_LIMIT=120
TRUST_PROXY_HOPS=0
API_ERROR_LOG_MAX_BYTES=5242880
```

The Nest backend outside Docker reads `nestbackend/.env`, where `DATABASE_URL` uses `localhost:5433`.

## Prisma Note

Prisma is pinned to `7.7.0` because Prisma `7.8.0` was quarantined by Windows Defender on this machine during local setup. Do not upgrade Prisma or run `npm audit fix --force` unless you intentionally re-test that environment issue.

## Demo Accounts

The default seed gives all demo users the password `password123`.

| Role | Email | Access |
| --- | --- | --- |
| OWNER | `owner@storepilot.local` | Full admin controls, settings, users, owner-only deletes |
| MANAGER | `manager@storepilot.local` | Catalog, stock, customer, and order management |
| STAFF | `staff@storepilot.local` | Sales workflow and read-only operational views |

The frontend hides unavailable controls for clarity, but backend RBAC remains the source of truth. Forbidden API responses return HTTP `403` with the standard error shape.

## Useful Commands

```powershell
npm.cmd run db:generate
npm.cmd run db:migrate
npm.cmd run db:seed
npm.cmd run db:seed:big
npm.cmd run stats:rebuild
npm.cmd run lint:cpd
npm.cmd run openapi:export
npm.cmd run openapi:check
npm.cmd run test:frontend:cov
npm.cmd --workspace nestbackend run test:cov
npm.cmd --workspace nestbackend run build
npm.cmd --workspace nextjsfrontend run build
```

### Backups

With the full stack running, the `backup` service saves the database to `backups/auto-*.dump.gpg`
every `BACKUP_INTERVAL_HOURS` (24), and the uploaded images next to it as `auto-*-images.tar.gpg`.
It restores each database backup into a temporary database before it counts as good, retries a
failure after 15 minutes, and deletes its files after `BACKUP_KEEP_DAYS` (14). Images kept in S3
are not included.

`BACKUP_PASSWORD` in `.env` encrypts the files (AES-256, readable with `gpg`). `npm run setup:env`
creates one for a new `.env`; add it yourself to an older one. **Keep a copy in a password manager:
without it, nobody can read the backups.** Files keep the password they were made with. Unencrypted
files from before stay until they are `BACKUP_KEEP_DAYS` old.

Set `BACKUP_COPY_DIR` to keep a second copy away from this computer, for example a network share or
a folder that OneDrive or Google Drive syncs. The service checks each copy, and sends the missing
ones later if the folder was not available. Without this setting, all backups are on the same disk
as the database, and the service warns about it in its log and with an alert.

Every `BACKUP_DRILL_DAYS` (7) the service restores the newest saved files, from the second folder if
there is one. The drill passes when the database restores with its data, no image that it shows is
missing, and the images equal the ones in use. It does not touch your data.

Make an extra backup, restore one, or run the drill now (add `-Staging` for `compose.staging.yml`).
Restoring replaces the current data:

```powershell
.\scripts\backup-staging.ps1 -Action backup
.\scripts\backup-staging.ps1 -Action backup -Staging
.\scripts\backup-staging.ps1 -Action restore -BackupFile .\backups\auto-storepilot-YYYYMMDD-HHMMSS.dump.gpg
.\scripts\verify-backup-restore.ps1
```

Put the images from a backup back, on this computer or in staging. Delete the decrypted `.tar` afterwards:

```powershell
.\scripts\backup-staging.ps1 -Action decrypt -BackupFile .\backups\auto-storepilot-YYYYMMDD-HHMMSS-images.tar.gpg
tar -xf .\backups\auto-storepilot-YYYYMMDD-HHMMSS-images.tar -C .\nestbackend\uploads
docker compose --env-file .env.staging -f compose.staging.yml cp .\backups\auto-storepilot_staging-YYYYMMDD-HHMMSS-images.tar backend:/tmp/images.tar
docker compose --env-file .env.staging -f compose.staging.yml exec backend tar -xf /tmp/images.tar -C /app/uploads
```

Run focused backend tests:

```powershell
npm.cmd --workspace nestbackend run test -- api-exception.filter.spec.ts --runInBand
```

Run the stock concurrency and inventory history tests against a disposable PostgreSQL database.
Create `storepilot_concurrency_test` in your local PostgreSQL instance, then run these commands
in a separate PowerShell session. The tests create their own fixtures and do not need demo data.

```powershell
$env:STOREPILOT_TEST_DATABASE_URL = 'postgresql://storepilot:<POSTGRES_PASSWORD>@localhost:5433/storepilot_concurrency_test?schema=public'
$env:DATABASE_URL = $env:STOREPILOT_TEST_DATABASE_URL
$env:JWT_SECRET = 'storepilot-local-e2e'
npm.cmd run db:generate
npm.cmd run db:deploy
npm.cmd --workspace nestbackend run test:e2e -- --runInBand
```

## Continuous Integration & Quality Gates

The [CI workflow](.github/workflows/ci.yml) runs on every push and pull request. It uses Node 22 and a disposable
PostgreSQL 16 service. It installs dependencies from the root lockfile, applies the
checked-in migrations, and runs `npm run verify`, backend coverage thresholds (`test:cov`),
frontend LCOV coverage (`test:frontend:cov`), code duplication check (`lint:cpd` `< 3%`),
the full PostgreSQL HTTP E2E suite, and Chromium browser scenarios for Owner, Manager, and Staff.
A second job builds the Docker images, starts the backend until it is healthy, checks the
monitoring configuration, and reports known vulnerabilities in production dependencies.
[sonar-project.properties](sonar-project.properties) wires both `nestbackend/coverage/lcov.info`
and `nextjsfrontend/coverage/lcov.info` for SonarQube / SonarCloud analysis.

To run the browser tests locally, point `STOREPILOT_BROWSER_DATABASE_URL` at a migrated,
demo-seeded database whose name ends in `_test`. Use `npm.cmd run verify` to build the app
and `npx.cmd playwright install chromium` to install the browser. Then run
`npm.cmd run test:browser` with ports 3001 and 3100 free. Set
`STOREPILOT_BROWSER_ARTIFACTS` to an output directory to save screenshots from the review.

Authenticated dashboard GET requests reuse successful results for 30 seconds within the
active access-token session and share identical in-flight requests. Sales order mutations
invalidate the order cache and also invalidate inventory, movement, and statistics reads
when stock changes.

## Docker Compose

Run only the database for local development:

```powershell
docker compose up -d postgres
```

The backend image runs in production mode and does not start while `JWT_SECRET` is empty or
still the example value, because anyone could sign in with tokens made from it. To replace it in
an existing `.env`, generate one:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

PostgreSQL, PgBouncer, Redis, Loki, Prometheus, Alertmanager, and Grafana only accept connections
from this computer. The frontend, backend, and Nginx ports are open to the network.

Run the full stack:

```powershell
docker compose up --build
```

Run with the optional Nginx proxy, scaling (Redis + PgBouncer + Worker), or observability (Alloy + Loki + Prometheus + Alertmanager + Grafana) profiles:

```powershell
docker compose --profile proxy up --build
docker compose --profile scale up -d
docker compose --profile logging up -d loki alloy prometheus alertmanager grafana
```

Background jobs (webhook deliveries and scheduled digests) are stored in the PostgreSQL
`BackgroundJob` table. The backend processes them by default, so the worker is optional.
To move that work to the worker, set `JOB_PROCESSING_ENABLED=false` in `.env` and start the
`scale` profile; with `false` and no worker, jobs wait in the table until one starts. Running
both with `true` is safe: each job is claimed by one process. A job interrupted by a crash
runs again, so webhook receivers should tolerate an occasional duplicate.

- Prometheus: `http://localhost:9090` (scrapes `/api/metrics`)
- Loki: `http://localhost:3100` (keeps logs for 7 days)
- Alertmanager: `http://localhost:9093`
- Grafana: `http://localhost:3005` (user `admin`, password `GRAFANA_ADMIN_PASSWORD`, Loki & Prometheus pre-provisioned)

To read logs, open the StorePilot dashboard in Grafana. Filter by service or level, or paste an
`X-Request-Id` or `X-Error-Id` into Search to follow one request. Alloy collects logs only from
the backend, worker, and frontend containers, so an API started with `npm.cmd run dev` does not
appear there. Alloy uses the Docker socket, which gives it control of Docker on that machine.

Alerts go to `ALERT_EMAIL_TO` (through the `SMTP_*` mail server) and to `ALERT_WEBHOOK_URL`
(Slack, Discord, or any other webhook). With neither set, they only show in Alertmanager. They
cover the backend being down, 5xx errors, slow responses, failed or waiting background jobs, a
stopped worker or backup service, failed or missing backups, backups without a password or a second
folder, copies that do not reach that folder, failed restore drills, and less than 10% free disk space.

### Email and webhooks

With `SMTP_HOST` set, each daily digest is also emailed to the store's owners. Failed emails are
retried through the job queue. See `.env.example` for the `SMTP_*` settings.

"Forgot password?" on the sign-in page also needs it. The emailed link opens `FRONTEND_ORIGIN`,
works once within 30 minutes, and signs the user out of every device. Two-factor accounts still
need their code to sign in. Without `SMTP_HOST`, the page says to ask an owner.

New accounts must open an emailed link within 24 hours before they can sign in. Without
`SMTP_HOST`, they can sign in at once. Accounts that owners create need no confirmation.

Webhook deliveries and daily digest logs are deleted after `HISTORY_RETENTION_DAYS` days (90 unless
you set it). Set it to `0` to keep them.

### More than one backend

Backends that share `REDIS_URL` pass live events to each other, so a browser connected to one
sees sales made through another. If Redis is down, each backend only shows its own events until
the connection returns.

Webhooks are only sent to public addresses, and redirects are not followed. Set
`WEBHOOK_ALLOW_PRIVATE_HOSTS=true` to test against a receiver on your own machine.

Nginx listens on `http://localhost:8080` by default:

- `/` routes to the frontend
- `/api` routes to the backend
- `/api/docs` routes to Swagger

Nginx is only a reverse proxy. It does not mask or rewrite API 400-series errors.

Request limits count each signed-in user separately, and everyone else by address. Behind Nginx,
set `TRUST_PROXY_HOPS=1` so that the address is the visitor's and not the one of Nginx. Do this
only when nobody can reach `BACKEND_PORT` directly, because such a visitor could fake an address.
Staging sets 2, for Nginx and Tailscale Serve.

### Private staging demo

The staging Compose project uses its own PostgreSQL volume. Its Nginx proxy listens on loopback and serves the app and API on the same origin.

Set `STAGING_DB_PASSWORD` to a random hex string, `STAGING_JWT_SECRET` to a separate random secret, and `STAGING_ORIGIN` to the preview's browser origin in the ignored `.env.staging` file. `SMTP_*`, `BACKUP_PASSWORD` and `BACKUP_COPY_DIR` work there too. Staging has its own daily backups in `backups/auto-storepilot_staging-*`. Set `STOREPILOT_DEMO_PASSWORD` in the current PowerShell session before seeding.

```powershell
docker compose --env-file .env.staging -f compose.staging.yml up -d --build --wait
docker compose --env-file .env.staging -f compose.staging.yml exec -T -e STOREPILOT_DEMO_PASSWORD backend node dist/prisma/seed.js
tailscale serve --bg http://127.0.0.1:3180
```

If the tailnet has HTTPS certificates disabled, use `tailscale serve --bg --http=80 http://127.0.0.1:3180` and set `STAGING_ORIGIN` to the resulting HTTP origin. Open the URL from a device signed in to the same tailnet. Seed only when initializing or intentionally resetting the demo database. Seeding replaces existing demo records.

## Rebuild the daily statistics

The Overview counts each sale and refund on the day it happened in the store's time zone. Versions
before this one used the UTC day and could drop a refund. To correct the days they saved, look at
the differences first, then save them:

```powershell
npm.cmd run stats:rebuild
npm.cmd run stats:rebuild -- --apply
```

In Docker, run `docker exec storepilot-backend node dist/src/rebuild-statistics.js` (with `--apply`
to save). Days without any orders are removed, which includes the sample history of the demo data.
Make a backup first.

## API error log

The API appends one JSON object per error handled by its global exception filter.
The `X-Error-Id` response header carries the same ID. Users can copy it from the error message so an admin can find the matching log entry.
Each entry contains a unique `id` (UUID), UTC `timestamp`, error `code`, `statusCode`,
HTTP `method`, matched `route`, and authenticated `userId`. Requests without an
authenticated user have a `null` user ID. Unmatched requests have a `null` route.
The log records route templates and omits query strings, request headers, and bodies.

Local development and Docker Compose both write to `nestbackend/logs/api-errors.jsonl`
on the host. For a backend run outside Compose, `API_ERROR_LOG_FILE` can set a different
path. The file is created on the first error and rotates automatically when its size exceeds
`API_ERROR_LOG_MAX_BYTES` (default `5242880` bytes / 5 MB). Read it from the server
filesystem or via `GET /api/activity/errors` as an Owner.

```powershell
Get-Content .\nestbackend\logs\api-errors.jsonl -Tail 25
```

## API Areas

- `/api/auth` (including `PATCH /api/auth/profile`, `POST /api/auth/avatar`, `GET /api/auth/avatars/:filename`, `PATCH /api/auth/password`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, `POST /api/auth/confirm-email`, `POST /api/auth/resend-confirmation`, `GET/POST /api/auth/2fa/recovery-codes`, `POST /api/auth/logout-all`, `GET /api/auth/sessions`, `DELETE /api/auth/sessions/:id`, multi-key `JWT_KEYS` / `kid` rotation, and `HttpOnly` refresh cookies). Browser requests do not get the refresh token in the response body; clients that send no `Origin` header do
- `/api/api-keys` (`GET`, `POST`, `POST /:id/rotate`, `DELETE /:id`) for owner-managed, store-scoped SHA-256 hashed API keys (`sp_live_...`)
- `/api/metrics` (Prometheus RED + Node.js runtime + cache/queue telemetry; optionally gated by `METRICS_TOKEN` and blocked externally in Nginx)
- `/api/users`
- `/api/stores`
- `/api/branches`
- `/api/categories`
- `/api/products/sellable` searches a store's active products for the order forms (`storeId`, `branchId` for stock, `search`, `ids`, `limit`) and returns `items` and `hasMore`
- `/api/products` (including `barcode` support, disk-backed `POST /api/products/:id/image` + `GET /api/products/images/:filename`, `GET /api/products/:id/price-history`, `POST /api/products/bulk-price`, and `POST /api/products/import` for CSV bulk import with dry-run preview)
- `/api/public/receipts/:token` (unauthenticated customer digital receipt lookup for completed/refunded orders)
- `/api/events/stream` (authenticated Server-Sent Events stream for `SALE_COMPLETED`, `CASH_SHIFT_CLOSED`, `LOW_STOCK`, and `TRANSFER_APPROVED`)
- `/api/fx-rates` (`GET`, `POST`, `DELETE /:id`) for multi-currency exchange rates used in consolidated P&L
- `/api/promo-codes` (`GET`, `POST`, `POST /api/promo-codes/validate`, `PATCH`, `DELETE`) for store-scoped percentage and fixed coupon rules
- `/api/cash-shifts` (`GET /api/cash-shifts`, `POST /api/cash-shifts/open`, `POST /api/cash-shifts/:id/movements`, `PATCH /api/cash-shifts/:id/close`, `GET /api/cash-shifts/:id/z-report`) for branch cash drawer shifts, safe drops, and End-of-Day Z-Reports
- `/api/expenses` (`GET`, `POST`, `PATCH /:id`, `DELETE /:id`) for store/branch operating expense tracking (with `startDate`/`endDate` store-timezone filtering and `ActivityEvent` audit logging)
- `/api/gift-cards` (`GET`, `GET /lookup`, `POST`, `POST /redeem`, `POST /:id/adjust`, `POST /:id/top-up`, `PATCH /:id/status`) for store gift cards, live POS balance lookup, top-ups, status toggles, and refund store-credit ledgers
- `/api/webhooks` (`GET`, `POST`, `PATCH /:id`, `DELETE /:id`, `POST /:id/rotate-secret` with 24h dual-secret grace period, `GET /:id/deliveries`, `POST /deliveries/:deliveryId/retry`) for owner-managed HMAC-SHA256 signed outbound webhooks dispatched asynchronously via `JobQueueService`
- `/api/notifications` (`GET /daily-digest`, `POST /daily-digest/send`, `GET/PATCH /daily-digest/config`, `GET /daily-digest/logs`) for owner daily P&L, persistent schedule config, and delivery history
- `/api/inventory-stock`
- `/api/inventory-stock/reorder-rules` for reading reorder rules and saving a rule via `PUT` as an Owner or Manager
- `/api/stock-counts` lists counts and opens a starting snapshot. Use `GET /api/stock-counts/:id` for details and `PATCH /api/stock-counts/:id/submit` for counted quantities. Owners and managers use `PATCH /api/stock-counts/:id/review` with `RECONCILE` or `RECOUNT` and a reason.
- `/api/stock-movements`: an `OUT` movement accepts a `reason` (`DAMAGED`, `EXPIRED`, `LOST`, or `SUPPLIER_RETURN`, which needs a `supplierId`). Owners and managers get the cost of these with `GET /api/stock-movements/losses?startDate=&endDate=`
- `/api/statistics`
- `/api/statistics/alerts` returns live operational alerts (low stock, pending transfers/stock counts, and non-zero cash shift variances).
- `/api/statistics/executive-summary` returns store Net Sales, COGS, Gross Profit, Operating Expenses, Net Profit, and payment-method mix.
- `/api/statistics/branch-performance` accepts `startDate`, `endDate`, and optional `storeId` (returns COGS, Gross Profit, Operating Expenses, and Net Profit in the store's timezone).
- `/api/statistics/consolidated-pnl` returns multi-store FX-converted consolidated P&L in a chosen base currency.
- `/api/statistics/inventory-valuation` returns total cost/retail value, potential margin, and dead-stock aging SKUs.
- `/api/statistics/staff-performance` returns staff net sales, average basket, refund rate, and estimated commission leaderboard.
- Owner-only `GET /api/activity` accepts `category` (`SALES`, `REFUNDS`, `TRANSFERS`, `ADJUSTMENTS`, `PURCHASES`, `COUNTS`, `CATALOG`, `ROLES`, or `SHIFTS`), `search`, optional `startDate` and `endDate` (evaluated in the store timezone), `storeId`, `branchId`, and pagination. It returns newest-first `events` and `hasMore`. `GET /api/activity/errors` lets owners look up rotated `api-errors.jsonl` records by `X-Error-Id`.
- `/api/customers` (including `GET/POST /api/customers/:id/points` for customer loyalty points ledger and `POST /api/customers/import` for dry-run/commit bulk CSV import)
- `/api/customers/directory` supports `search`, `storeId`, `segmentId`, and pagination. `/api/customers/:id/purchases` lists completed and refunded purchase history.
- `/api/customers/segments` lists saved segments. Owners and managers can create segments, replace their rules via `PUT /api/customers/segments/:id`, and delete segments.
- `/api/sales-orders` (`POST` accepts an `idempotencyKey` UUID: sending the same sale again with the same key returns the original order instead of recording it twice). `PATCH /:id` to `COMPLETED` charges the draft's gift card and awards loyalty points; send `giftCardCode` if the draft has none. Asking for more points than the order is worth returns `400 POINTS_EXCEED_ORDER`
- `/api/sales-orders/report` and `/api/sales-orders/report/stream` (chunked cursor-batched UTF-8 CSV stream, rate-limited at `10 req/min`) with required `startDate` and `endDate` and optional `branchId`, `status`, `search`, and `storeId`
- `POST /api/sales-orders/:id/refunds` records `{ refundId, items: [{ salesOrderItemId, quantity }] }` for an owner or manager. Reuse the same refund ID and quantities when retrying. The full-refund action refunds any remaining units. Refunds return what the customer paid after discounts and tax, give back redeemed points, and take back earned points in proportion.
- `/api/stock-transfers` for listing and requesting transfers, with `PATCH /api/stock-transfers/:id/approve`, `PATCH /api/stock-transfers/:id/receive`, and `PATCH /api/stock-transfers/:id/cancel`
- `/api/suppliers` for listing store suppliers. Owners and managers can add suppliers and update their contact details; owners can archive suppliers (`DELETE /api/suppliers/:id`) once open purchase orders are closed.
- `/api/purchase-orders` for listing and viewing purchases (plus `GET /api/purchase-orders/supplier-scorecard` for supplier spend, fulfillment %, and on-time delivery rate). Owners and managers can place orders with a supplier and products from the branch store, or cancel/short-close open orders via `PATCH /api/purchase-orders/:id/cancel`. Filter by `view=awaiting`, `view=received`, or `view=cancelled`, branch, or supplier/order search.
- `POST /api/purchase-orders/:id/receipts` records partial or full deliveries. Reuse the same `receiptId` and items when retrying a delivery. Each received quantity adds stock and creates an `IN` ledger entry linked to the receipt.
- `/api/sales-order-items`
- `/api/health` (returns DB status, latency, uptime, RSS memory MB, and Node version; every API response also sets `X-Request-Id`)

### Inventory history

- A reconciled stock count writes an absolute `ADJUSTMENT` with its reference and reason for each discrepancy. If any counted product has a stock movement after the starting snapshot, reconciliation returns `STALE_STOCK_COUNT` and the reviewer can request a recount.
- `POST`, `PATCH`, and `DELETE /api/inventory-stock` record an absolute `ADJUSTMENT` for the opening balance, new balance, or zero on removal.
- `DELETE /api/products/:id` and `DELETE /api/branches/:id` archive the record and return its `archivedAt` timestamp. Catalog and branch reads include archived records. Archived products and branches cannot receive new manual stock movements or be used to complete sales. Completed orders can still be refunded.
- Branches and products with outstanding purchase quantities must receive them before archival. A branch with purchase history stays linked to its store.
- A store with protected inventory or sales history returns `409` when deleted.
