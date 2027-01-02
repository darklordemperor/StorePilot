# StorePilot

For backend changes see the [backend maintenance guide](docs/backend-maintainability.md). Run `npm.cmd run quality:backend` for a fresh inventory, duplication and coverage report.

To compare report and catalog preview workloads, point both `STOREPILOT_TEST_DATABASE_URL` and `DATABASE_URL` to the same isolated, seeded PostgreSQL database ending in `_test`. Build the baseline with `npm.cmd --workspace nestbackend run build` and run `node scripts/backend-workload.cjs before`. Rebuild the candidate and run `node scripts/backend-workload.cjs after` on the unchanged seed. Keep the harness available in both revisions. Results go to `output/beq/workload-{before,after}.json`. The comparison checks hashes, query counts and local service P95. See the maintenance guide for sample sizes and limits.

StorePilot is a portfolio-ready fullstack retail operations dashboard. It pairs a role-aware Next.js operations console with a NestJS API, PostgreSQL, Prisma migrations, JWT auth, Swagger docs, seeded demo data, dashboard statistics, and Docker Compose.

For frontend changes, see the [route, API and testing guide](docs/frontend-maintainability.md). Run `node scripts/frontend-readability.mjs` to review the largest modules and functions. Run `npm.cmd run quality:frontend` to enforce reviewed size limits before pushing.

## Single-host production rehearsal

### Security regression checks

After installing the workspace dependencies, run `npm.cmd run security:check` from the root with Docker available. The [security gate](scripts/security-check.mjs) runs checks sequentially, starts an isolated loopback PostgreSQL container, checks Prometheus rules, generates Prisma, applies migrations, runs Jest and database tests, builds the API and checks OpenAPI. It writes a sanitized summary to `output/security/results.json`. Use `npm.cmd run security:check -- --fail-fixture` to exercise the expected nonzero configuration failure and inspect `output/security/negative.json`. These commands use a temporary database and may pull the pinned images. See [SEC-06–10 changes, approval boundaries and triage](docs/performance/sec-06-10.md).

Write requests for sale creation, draft lines, purchase creation and receiving, and inventory creation and updates reject extra fields. Error paths use route templates and omit query strings. Staff and scoped API keys receive a blank customer cell in sales CSV exports. Only owners can read the activity log. Store owners see error records for their own store, and unscoped owners retain global visibility.

### Deployment

Use [the INFRA-01–05 runbook](docs/performance/infra-01-05.md) for pinned release images, isolated PostgreSQL roles, one-shot migrations, a loopback gateway and encrypted local backup drills. The new stack is separate from development and staging. Build the drill images before running `node scripts/infra-drill.mjs`. Run `node --test scripts/production.test.mjs` to check the configuration rules without Docker.

Use `GET /api/health/live` to check that Nest responds and `GET /api/health/ready` for database readiness. A failed or timed-out database probe returns 503. Existing diagnostics remain at `GET /api/health`. The production stack expects an external HTTPS terminator and a dedicated release environment file.

For [INFRA-06–10 recovery, scaling and rollout drills](docs/performance/infra-06-10.md), also pull `redis:7-alpine` and run `node scripts/reliability-drill.mjs` from the repository root. The optional `compose.reliability.yml` overlay adds WAL archiving, shared Redis and switchable gateway routes. The local drill destroys only its temporary source and recovery projects. Independent host recovery and external traffic cutover still require a separate environment.

## Sales trends

Under **Dashboard → Branch performance**, apply a store and dates to compare sales, expand branch and daily figures, and rank retained products. Sales trends include unique new and returning buyers, guest orders and any unallocated net sales. Run `npm.cmd run build` then `pwsh -File scripts/perf-run.ps1 bi` to regenerate the [local benchmark and SQL plans](docs/performance/bi-06-10.md) in an isolated database.

Owners and managers can request `GET /api/statistics/sales-trends?startDate=2025-03-09&endDate=2025-03-10` with a bearer token. Owners without an assigned store must append `&storeId=<uuid>`. Choose 1–90 local calendar days. Later refunds revise the original sale day. See [metric definitions and verification](docs/performance/bi-01-05.md).

For a read-only branch projection, call `GET /api/statistics/forecast?branchId=<uuid>&leadDays=7&safetyDays=3&idleDays=90` as an owner or manager. Unassigned owners must supply `storeId`. The response includes a readiness audit, 7/30/90-day net sales, SKU demand, suggested purchases and dormant inventory cost. A null estimate means insufficient or invalid evidence. Use `page` and `limit` (default 50, maximum 100) for products. See [forecast definitions, examples and limits](docs/performance/bi2-01-05.md).

Open `/dashboard/executive` as owner or manager for branch margin, replenishment, sales anomalies and store-wide customer segments. The existing forecast endpoint adds `margins`, `storeSegments` and `anomalies`. Run `npm.cmd run bi:backtest` to verify rolling 7/30/90-day benchmarks. See [scope, assumptions and results](docs/performance/bi2-06-10.md).

Supply planning is available to owners and managers at `/dashboard/supply`. Run `npm.cmd run db:deploy` and `npm.cmd run db:generate` before using the new API. Configure supplier lead days, minimum units per SKU and pack size under Purchasing. Set preferred suppliers and unit costs on products. Review a branch with `GET /api/supply/plan?branchId=<uuid>&days=60&serviceLevel=95`. An owner without an assigned store must also pass `storeId`. Only an explicit `POST /api/supply/confirm` with the same query and the returned quote creates orders or transfer requests from this plan. See [planning rules, API and evidence](docs/performance/scm-01-05.md).

On the supply page, use the [scenario controls, review queue and CSV](docs/performance/scm-06-10.md) to inspect one page of a quote. Scenario changes are local estimates. Approval always uses the original quantities and costs.

Owners and managers can open `/dashboard/crm` after `npm.cmd run db:deploy` and `npm.cmd run db:generate`. Use `GET /api/crm/profile`, `GET /api/crm/report` and `POST /api/crm/snapshots` for individual profiles, retention analysis and manually saved segment history. See [CRM definitions, backtests and limits](docs/performance/crm-01-05.md) before using model estimates.

CRM also supports product suggestions, loyalty tiers, manual expiry and consent-based campaigns with budget previews and A/B reports under `/api/crm`. Apply the migration and regenerate with Prisma 7.7.0 before use. Creating a campaign assigns personal codes without sending messages. See [campaign policies, scale scripts and validation](docs/performance/crm-06-10.md).

Managers and owners can select **Refunds** and inspect orders by their original sale day using `GET /api/statistics/refund-day?date=2025-03-09&page=1&limit=20`. Owners without an assignment must include `storeId`. Report URLs retain applied dates, store and metric. The dashboard overview charts have keyboard selectors and equivalent tables.

After building both workspaces and installing Playwright Chromium, run `pwsh -File scripts/perf-run.ps1 ux` with Docker running. This checks local screenshots, labels, overflow, bundle size, requests and interaction timings against the [UX budgets and baselines](docs/performance/ux-06-10.md).

## Observability

[OBS-01 to OBS-05 setup, smoke test and rollback](docs/performance/obs-01-05.md) cover request correlation, optional OpenTelemetry export, API payload sizes, PostgreSQL and Redis metrics. Use the Grafana dashboard **StorePilot · API and dependencies**. Trace export is off unless an OTLP endpoint is set. Existing PostgreSQL volumes require a separate extension setup to enable statement aggregates.

[Session reliability checks and performance results](docs/performance/asr-06-12.md) describe the isolated Session reliability workflow. A push with `[asr-lab]` on the operations branch runs the short rehearsal. Use `[asr-matrix]` for the full hosted k6 sequence and separate checkout reference. The **StorePilot authentication** dashboard reads active families from the optional business snapshot. The daily history worker now prunes expired session history and stale login attempts in bounded batches. Setting `HISTORY_RETENTION_DAYS=0` disables that scheduled cleanup.

[OBS-06 to OBS-10 runbook and drill results](docs/performance/obs-06-10.md) cover optional browser samples, business anomalies, rolling 24-hour service levels and incident handling. Browser sampling and business snapshots default to off. For a local rollout set `RUM_SAMPLE_RATE=0.1` on the frontend and `OBS_BUSINESS_ENABLED=true` on one backend instance. The Grafana dashboard is **StorePilot · Reliability and customer experience**. Test in isolation with `node scripts/obs-rum.mjs`, `node scripts/obs-alerts.mjs` and `node scripts/obs-smoke.mjs --drills` after the builds described in the runbook.

## Performance checks

[Realistic retail data](docs/performance/mock-data.md) covers 90 days in a disposable PostgreSQL database. After building the API, run `pwsh -File scripts/perf-run.ps1 mock` for the 1,200-order pilot. Preview the [100,000-order Small import](docs/performance/mock-small.md) with `pwsh -File scripts/perf-run.ps1 mock -Profile small -DryRun` and omit `-DryRun` to generate it. The database is removed after validation. The summary and daily analytics stay in `output/performance/`.

[Seasonal demand, receipt/refund checks, query plans and capacity trials](docs/performance/data-06-10.md) extend the same disposable workflow. Set `MOCK_SEASONAL=1` for seasonal Small. Medium, Large and Enterprise use seasonal demand automatically. Preview with `pwsh -File scripts/perf-run.ps1 mock -Profile medium -DryRun`. Actual imports check available space before migrations and include a restore test for seasonal profiles. Use sized dedicated runners for large datasets. For the separate six-user k6 check, build `docker build -t storepilot-perf:api nestbackend` and run `pwsh -File scripts/perf-run.ps1 mock -Scenarios` after building the local backend. Run generator tests with `node --test scripts/mock-plan.test.mjs`.

[Rendering, infrastructure and performance CI](docs/performance/perf-08-10.md) covers browser traces, standalone images, rollback and the isolated k6 matrix. PRs run payload, bundle, Lighthouse and smoke budgets. The extended run is weekly or manual. See **StorePilot performance trends** in Grafana.

[Product media and cache checks](docs/performance/perf-06-07.md) cover the disposable browser and Redis tests. Run `pwsh -File scripts/perf-run.ps1 media` and `node --experimental-strip-types scripts/perf-cache.mjs` after building. New product uploads use Sharp to store three WebP sizes, avatars use one. Keep the original separately if needed. Only still images up to 2 MiB and 24 megapixels are accepted for file uploads. Existing and third-party images load on demand from the product list.

See [repeatable local measurements and change log](docs/performance/perf-01-05.md) for the disposable PostgreSQL, k6, proxy and Chromium checks. GET lists for products, customers and sales orders default to 50 rows (maximum 100). To retrieve all matches, pass the last ID as the next cursor until a short page. Product and customer list stores expose id, name and code. Product list categories expose id and name. Fetch details for additional fields.

## Developer guide

[Follow Mali through checkout and closing](docs/concepts.md) · [Windows setup](#local-setup-on-windows) · [API areas](#api-areas) · [Backups](#backups)

[**Architecture guide**](docs/architecture/README.md) · [Frontend](docs/architecture/frontend.svg) · [Backend](docs/architecture/sale-transaction.svg) · [Data model](docs/architecture/model-index.md) · [API contracts](docs/architecture/contracts.svg) · [Request lifecycle](docs/architecture/category-request.svg)

[![Browser, NestJS, PostgreSQL and optional processing paths](docs/architecture/system-map.svg)](docs/architecture/README.md)

[Authentication](docs/architecture/auth-access.svg) · [Refunds](docs/architecture/refund-states.svg) · [CI and recovery](docs/architecture/ci-recovery.svg) · [Observability](docs/architecture/observability.svg) · [Performance](docs/architecture/README.md#doc-11--performance-before-and-after) · [12 English screenshots](docs/architecture/gallery.md)

[Open the system map](docs/architecture/system-map.svg) · [Original processing overview](docs/architecture/system.svg)

| Area | Questions |
| --- | --- |
| Application | [How does a checkout reach Nest?](docs/concepts/startup.md) · [Why does a register start in Thai?](docs/concepts/preferences.md) |
| Authentication | [Why can a correct password still fail?](docs/concepts/login.md) · [What happens when two tabs refresh?](docs/concepts/sessions.md) |
| Permissions and queries | [Can a manager refund another store’s order?](docs/concepts/ownership.md) · [Can an importer read orders?](docs/concepts/integration-keys.md) · [Why did a customer disappear on page two?](docs/concepts/pagination.md) |
| Dashboard state | [How does a keyboard user find the active screen?](docs/concepts/navigation.md) · [Can an old response replace the next screen?](docs/concepts/resource-state.md) |
| Request security | [Why does a busy terminal get HTTP 429?](docs/concepts/throttling.md) · [How are existing sessions checked during key rotation?](docs/concepts/keyring.md) |
| Account and browser protection | [How long must a locked cashier wait?](docs/concepts/lockout.md) · [Can two tabs use one reset link?](docs/concepts/account-recovery.md) · [What if the authenticator is unavailable?](docs/concepts/second-factor.md) · [Can an owner lock themselves out through user management?](docs/concepts/administration.md) · [Why might the browser block an API connection?](docs/concepts/browser-policy.md) |
| Basket and checkout | [Will a preview create duplicate products?](docs/concepts/catalog.md) · [Can two registers resume one basket?](docs/concepts/held-carts.md) · [When is a sale final?](docs/concepts/checkout.md) · [Did a double click sell twice?](docs/concepts/retries.md) |
| Prices and payments | [How much can points reduce the bill?](docs/concepts/discounts.md) · [What part of a split payment uses stored value?](docs/concepts/gift-cards.md) · [Can a cashier return the same item twice?](docs/concepts/refunds.md) |
| Drafts and receipts | [What happens to split payments after a draft edit?](docs/concepts/draft-payments.md) · [What can someone with a receipt link see?](docs/concepts/digital-receipts.md) |
| Catalog operations | [Where does a product picture go?](docs/concepts/media.md) · [Why does a printed code differ from the label?](docs/concepts/barcodes.md) · [What if the same SKU appears twice?](docs/concepts/repeated-lines.md) · [Can a discontinued product come back?](docs/concepts/archive.md) |
| Stock integrity | [What if two tills sell the last box?](docs/concepts/balances.md) · [Why keep movements beside stock balances?](docs/concepts/ledger.md) · [What if someone sells during a count?](docs/concepts/counts.md) |
| Supply chain | [Does approval move stock?](docs/concepts/transfers.md) · [What if a delivery arrives in two vans?](docs/concepts/receiving.md) · [When should the store hear about low stock?](docs/concepts/reorder.md) |
| Shift and results | [Why did the drawer close short?](docs/concepts/drawer.md) · [Which month gets a late refund?](docs/concepts/tax.md) · [Why is profit below sales less cost?](docs/concepts/profit.md) |
| Reporting | [Can two stores share a reporting currency?](docs/concepts/currency.md) · [Why does midnight change the report?](docs/concepts/dates.md) · [What goes into a downloaded sales file?](docs/concepts/exports.md) |
| Reconciliation and history | [Can an operator compare daily totals without replacing them?](docs/concepts/rebuild.md) · [Does a supplier return reduce profit like damage?](docs/concepts/losses.md) · [Who changed this order?](docs/concepts/activity.md) · [What survives when a cart creator leaves?](docs/concepts/schema.md) |
| PostgreSQL | [How many database connections can a replica use?](docs/concepts/connections.md) · [Will a deadlock repeat the checkout callback?](docs/concepts/conflicts.md) |
| Caches and updates | [Why did the product list change after checkout?](docs/concepts/browser-cache.md) · [Will Redis downtime stop branch reports?](docs/concepts/report-cache.md) · [How does another register learn about a sale?](docs/concepts/events.md) |
| Background delivery | [What happens if a worker crashes?](docs/concepts/workers.md) · [How can a receiver recognize a delivery?](docs/concepts/webhooks.md) · [Why did the owner miss an email?](docs/concepts/digest.md) · [Where did old delivery history go?](docs/concepts/retention.md) |
| Operations | [Which reference should support collect?](docs/concepts/errors.md) · [What does a slow API warning measure?](docs/concepts/alerts.md) · [Which services are optional?](docs/concepts/containers.md) · [How recent is a recoverable copy?](docs/concepts/backups.md) |
| Testing | [How do we check competing registers?](docs/concepts/race-tests.md) · [What does a green build establish?](docs/concepts/quality.md) |

## Screenshots

### Dashboard UI

[Open the English desktop and mobile gallery](docs/architecture/gallery.md) for annotated sales, inventory, finance and reporting examples.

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
- Light, dark, and system theme modes persisted in `localStorage`, and a font choice under Settings that works the same way
- Role-aware UI for `OWNER`, `MANAGER`, and `STAFF` with global store switcher (`StoreContextProvider`) and per-store dynamic ISO-4217 currency & IANA timezone formatting
- Backend RBAC as the source of truth for protected actions, tenant store scoping, owner self-lockout protection, refresh token family reuse revocation, active device session management (`GET/DELETE /api/auth/sessions`), and route-level rate limiting
- Every record opened or changed by its ID is checked against the user's store, not only the lists
- Sign-in protection: 10 wrong passwords or codes lock an email address for 15 minutes (a password reset opens it), new accounts confirm their email address when `SMTP_HOST` is set, and two-factor accounts get 10 one-time recovery codes. Browsers keep the refresh token in an `HttpOnly` cookie and the access token in memory only, and a content security policy blocks scripts that are not part of the app
- Owner user administration: create, promote, demote, assign store/branch, set a new password, ban, unban, and delete users. A ban or a new password ends the user's sessions
- Products & Catalog: SKU + store-unique `barcode`, product image upload, price & cost change audit history (`GET /api/products/:id/price-history`), preferred supplier linkage, product variants (`parentProductId` / `variantAttributes`), bundle kits (`isBundle` / `ProductBundleItem` with automatic component stock deduction), CSV bulk product & opening-stock import with dry-run preview (`POST /api/products/import`), CSV export, and printable shelf/barcode labels
- POS & Sales Orders: keyboard-first checkout (`F2` scanner focus, `Ctrl+Enter` submit), barcode/SKU quick-scan, product and customer search that loads results in pages, single & split-tender multi-payment methods (`CASH`, `CARD`, `QR`, `TRANSFER`, `GIFT_CARD` with live balance/expiry lookup), discounts, VAT/tax calculation, store-scoped Promo Codes (`PERCENTAGE` / `FIXED`), customer loyalty points redemption (up to the customer's balance and the order's worth) & automatic earning, printable receipts with Code 39 order barcodes, and shareable customer digital receipts (`/receipt/[token]`)
- Held carts are kept on the server, up to 30 for each branch, so any register of the store can resume one. Only one register gets it. Carts that an older version kept in a browser move to the server when that browser opens Sales orders
- Branch Cash Drawer Shifts (`/dashboard/cash-shifts`): open/close shifts, mid-shift `CASH_IN` / `CASH_OUT` / `SAFE_DROP` movements, automated expected-cash & variance reconciliation (cash portion on split tenders), and printable End-of-Day Z-Reports. A closed shift whose cash did not match stays in the alerts until an owner or manager marks it as reviewed
- Operating Expenses & Net Profit P&L (`/dashboard/expenses`): track branch/store expenses (`RENT`, `UTILITIES`, `PAYROLL`, `SUPPLIES`, `MARKETING`, `OTHER`), surfaced alongside COGS and Gross Profit in Branch Performance
- Purchasing & Costing: supplier archival & `leadTimeDays` (with calculated PO ETA), PO cancellation/short-close, partial/full receipts with automatic Weighted Average Cost (WAC) recalculation, one-click low-stock PO generation, and printable Purchase Orders & Stock Transfer packing slips with Code 39 barcodes
- Analytics, Alerts & Reporting: live Operational Alerts bell (`GET /api/statistics/alerts` + real-time SSE stream `/api/events/stream`), Inventory Valuation & Dead-Stock Aging, Staff Sales & Commission Leaderboard, Multi-Currency FX Consolidated P&L (`/api/fx-rates`), Branch Performance with COGS, Gross Profit, Operating Expenses, and Net Profit (evaluated in each store's IANA `Store.timezone`), scheduled daily digest (`DAILY_DIGEST_INTERVAL_MS`), plus formula-safe UTF-8 CSV exports across dashboard views
- [API contract guide and migration results](docs/api-contracts.md) · [Clean checkout and CI policy](docs/api-onboarding.md) — Swagger serves the committed schema when enabled. Rebuild and export after changing DTOs or controller results. Commit both the OpenAPI file and the generated frontend declaration.
- Observability & Quality Gates: structured JSON request logging with `X-Request-Id`, enriched `/api/health`, owner API error log lookup (`X-Error-Id`), OpenAPI schema contract check (`npm run openapi:check`), PostgreSQL backup/restore script (`scripts/backup-staging.ps1` with `-Staging`), non-root hardened Dockerfiles with `HEALTHCHECK`, Jest + Node LCOV coverage (`sonar-project.properties`), and `jscpd` duplication gate (`npm run lint:cpd`)
- The customer directory shows net spend and completed purchase counts after refunds. Each customer has paginated purchase history with items and refunded amounts. Owners and managers can save store-specific segments using minimum completed purchases and net spend. Segment membership updates with sales and refunds.
- The Sales Orders queue searches by order number or customer name and can filter by branch and status through `GET /api/sales-orders` (`search`, `branchId`, `status`)
- Long lists load one page at a time and search on the server (`GET /api/products`, `/api/inventory-stock/levels`, `/api/stock-movements`, `/api/stock-transfers`). CSV exports still include every match. While a page loads for the first time it shows a skeleton of its own layout, and a refresh keeps the old content on screen
- Each store sets how much a customer spends per loyalty point and what a point is worth (Settings → Business profile). An order keeps the value that it was made with
- Each store sets its default tax rate and whether its prices already include tax, in the same place. With included tax, the bill shows the tax as a part of the total. An order keeps the terms that it was made with
- Stock that leaves without a sale can have a reason: damaged, expired, lost, or returned to a supplier. Owners and managers see what it had cost, by reason and product, on the Stock movements page. Damaged, expired, and lost stock is subtracted from the profit; goods returned to a supplier are not, because the supplier credits them
- Sales, refunds, profit, and staff commission in the reports do not include sales tax. Payment-method totals and the revenue chart on the overview do. Owners and managers get the sales tax of each month, with a CSV file, on the Branch performance page
- Every user can turn on two-factor sign-in under Settings
- The queue loads 20 orders per page, and `GET /api/sales-orders/summary` supplies the overall sales cards independently of those filters.
- Sales CSV exports use the queue search, branch and status plus an inclusive store-timezone order-creation date range. They include all matching pages, original totals and cumulative amounts refunded on each sale.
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
- Owners can archive products, branches, and suppliers while keeping existing balances, movement history, and order refunds available, and can restore them later
- Seeded business statistics from January of last year through today
- Dashboard graphs for KPI cards, category mix, stacked activity, donut share, and ranked days
- Branch performance compares completed order counts, gross and net sales, refunds, cancellations, and end-of-period stock for an inclusive store-timezone date range. Refunds and cancellations count on the day they were recorded. For legacy orders the report uses the available movement date or order timestamp. Incomplete stock history is shown with its known subtotal and the number of affected products.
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
  docs/                 Walkthrough, concept guides and architecture images
  monitoring/           Prometheus, Grafana and log collection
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
  Nginx --> Frontend["Next.js pages"]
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

| Setting | Host behavior | Container or deployment check |
| --- | --- | --- |
| `DATABASE_URL` | Required by Prisma, local PostgreSQL on port 5433 | Use the configured database service address inside the network. |
| `JWT_KEYS` or `JWT_SECRET` | Provide signing material outside source control | Every production key must be at least 32 UTF-8 bytes. Keep active and accepted keys consistent across API instances. |
| `ENABLE_SWAGGER` | Enabled outside production unless explicitly disabled | Production requires explicit enablement. Check exposure through the proxy. |
| `FRONTEND_ORIGIN` | Defaults to `http://localhost:3000` | Match the browser origin, including scheme and port. |
| `REDIS_URL` | Optional for shared cache and events | Check connectivity from each process. In-memory entries remain local. |
| `JOB_PROCESSING_ENABLED` | Defaults on outside tests | Check which processes poll before diagnosing stalled jobs. |

## Prisma Note

Prisma is pinned to `7.7.0` because Prisma `7.8.0` was quarantined by Windows Defender on this machine during local setup. Do not upgrade Prisma or run `npm audit fix --force`.

## Demo Accounts

See the [local seed](nestbackend/prisma/seed.ts) for demo sign-in setup. Keep demo accounts off public deployments.

| Role | Email | Access |
| --- | --- | --- |
| OWNER | `owner@storepilot.local` | Full admin controls, settings, users, owner-only deletes |
| MANAGER | `manager@storepilot.local` | Catalog, stock, customer, and order management |
| STAFF | `staff@storepilot.local` | Sales, shift operations, stock counts and delivery receipt |

The frontend hides unavailable controls for clarity, but backend RBAC remains the source of truth. Forbidden API responses return HTTP `403` with the standard error shape.

## Useful Commands

```powershell
npm.cmd run db:generate
npm.cmd run db:migrate
npm.cmd run db:seed
npm.cmd run db:seed:big
npm.cmd run stats:rebuild
npm.cmd run lint:cpd
# API contracts — first build Nest, then refresh both tracked outputs
npm.cmd --workspace nestbackend run build
npm.cmd run openapi:export
npm.cmd run api:audit
npm.cmd run api:generate
npm.cmd run api:check
# Full PostgreSQL and API gate with an isolated test URL and API_BASE_SHA
npm.cmd run api:ci
# Compare against the SHA of the branch tip before the change
npm.cmd run api:compare -- 00504e6  # example base for API-06 through API-10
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

## Retrying writes

For supported writes send a fresh UUID in the optional `Idempotency-Key` header. Retry the same target and payload with that key and account for up to 24 hours. Preserve endpoint-specific references. A changed payload can return 409. Check the ledger before retrying outside the window. Apply the MutationReceipt migration on every deployment and retain prior key IDs during rotation. See [supported operations, rollout and recovery](docs/performance/arch-04.md).

## Financial integrity

With an authorized DATABASE_URL run `npm.cmd run finance:audit -- --store STORE_ID [--branch BRANCH_ID] [--limit 50]` (omit brackets). A read-only PostgreSQL snapshot uses a 60-second statement timeout. Exit 0 means clean, 1 means discrepancies and 2 means invalid scope or execution failure. The sample limit is 1–500 and never caps the total count. Keep internal identifiers private. Use a migrated disposable STOREPILOT_TEST_DATABASE_URL ending in _test for `npm.cmd run finance:test`. See [audit notes](docs/performance/fin-01-05.md).

## Continuous Integration & Quality Gates

The [CI workflow](.github/workflows/ci.yml) runs on every push and pull request. It uses Node 22 and a disposable
PostgreSQL 16 service. It installs dependencies from the root lockfile, applies the
checked-in migrations, and runs `npm run verify`, backend coverage thresholds (`test:cov`),
frontend LCOV coverage (`test:frontend:cov`), code duplication check (`lint:cpd` at most 0.5%),
the full PostgreSQL HTTP E2E suite, and Chromium browser scenarios for Owner, Manager, and Staff.
A second job builds the Docker images, starts the backend until it is healthy, checks the
monitoring configuration, and verifies recovery.

After installation the verify job runs `npm.cmd run quality:check`. Run it locally with a current Node 22 LTS patch or Node 24 and npm registry access. Each step blocks on failure.

- `quality:boundaries` checks TypeScript imports between application layers and runs `quality:budgets` for backend size, constructor parameters, complexity and nesting. `quality:mutations` runs the client and backend mutation checks serially. See [three backend walkthroughs](docs/backend-maintainability.md#backend-walkthroughs) for safe change paths. Health and event-stream controllers use Prisma directly. The resource hook imports the auth provider. These exceptions are listed in [the checker](scripts/check-boundaries.mjs).
- `quality:coverage` requires 90% each for lines, branches and functions across the modules exercised by [the focused suite](nextjsfrontend/test/quality.test.mjs). This covers product updates, order lines, payments, authentication responses and API errors.
- `quality:mutations` runs that suite against ten intentional changes in temporary copies, one at a time. Update the targeted expressions when those rules change.
- Production audits check the workspace and the separate backend lockfile. High and critical findings fail the job. Keep Prisma pinned and review dependency overrides after every lockfile change.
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

The backend image runs in production mode. It requires a signing key and rejects the example value and any accepted key shorter than 32 UTF-8 bytes. Generate a fresh random secret for each environment. If using `JWT_KEYS`, supply comma-separated `kid:secret` pairs with unique nonempty IDs, active first. Remove trailing commas. An additional `JWT_SECRET` supplies the default key unless the ring already defines it. Check old verification keys before deployment. Retiring one early can require another sign-in. Generate a secret for the ignored environment file with this command.

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

See [SEC-01–05 rollout and test results](docs/performance/sec-01-05.md). Public authentication routes count requests by client IP per route per API process. Configure trusted proxy hops to match the deployment. Keep `THROTTLE_DISABLED` unset outside controlled tests. When `ENFORCE_STAFF_BRANCH_ISOLATION=true`, branch and inventory references checked by StoreRecordGuard also respect the staff member's assigned branch. SSE rechecks the session every 30 seconds and closes on changed scope or a failed database check.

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
docker compose --profile logging up -d loki alloy prometheus alertmanager grafana collector tempo
```

Background jobs (webhook deliveries and scheduled digests) are stored in the PostgreSQL
`BackgroundJob` table. The backend processes them by default, so the worker is optional.
To move that work to the worker, set `JOB_PROCESSING_ENABLED=false` in `.env` and start the
`scale` profile; with `false` and no worker, jobs wait in the table until one starts. Running
both with `true` is safe: each job is claimed by one process. A job interrupted by a crash
runs again, so webhook receivers should tolerate an occasional duplicate.

For the optional multi-process layout, validate with
`docker compose -f docker-compose.yml -f compose.scale.yml --profile scale config --quiet`.
Use the same flags with `up -d --build` on a separate deployment. The gateway replaces the
API host port. Do not combine it with the proxy profile. Keep JWT keys and Redis configuration
identical across replicas. The migration service runs once before three API containers start.
GET requests for statistics, CRM, analytics and finance go to a separate reporting process.
Three workers run the queue and durable outbox. The declared pool budget is 62 plus 10 reserved
connections. Change both replica declarations and database budgets together, including any
rollout overlap. Remove an instance from routing before sending SIGTERM. The HTTP server
allows 15 seconds for in-flight requests within the 30-second container grace period.
See [ARCH operational notes](docs/performance/arch-05-10.md) for monitoring and recovery.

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
folder, copies that do not reach that folder, failed restore drills, repeated 401/403 responses, and less than 10% free disk space.

### Email and webhooks

With `SMTP_HOST` set, each daily digest is also emailed to the store's owners. Failed emails are
retried through the job queue. See `.env.example` for the `SMTP_*` settings.

"Forgot password?" on the sign-in page also needs it. The emailed link opens `FRONTEND_ORIGIN`,
works once within 30 minutes, and signs the user out of every device. Two-factor accounts still
need their code to sign in. Without `SMTP_HOST`, the page says to ask an owner.

New accounts must open an emailed link within 24 hours before they can sign in. Without
`SMTP_HOST`, they can sign in at once. Accounts that owners create need no confirmation.

The `LOW_STOCK` webhook is sent when a sale, stock movement, transfer, or stock count takes a product
to its reorder minimum or below. It is sent once, until the stock has been above the minimum again.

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
- `/api/events/stream` (authenticated Server-Sent Events stream for `SALE_COMPLETED`, `CASH_SHIFT_CLOSED`, `CASH_SHIFT_REVIEWED`, `HELD_CARTS_CHANGED`, `LOW_STOCK`, and `TRANSFER_APPROVED`)
- `/api/fx-rates` (`GET`, `POST`, `DELETE /:id`) for multi-currency exchange rates used in consolidated P&L
- `/api/promo-codes` (`GET`, `POST`, `POST /api/promo-codes/validate`, `PATCH`, `DELETE`) for store-scoped percentage and fixed coupon rules
- `/api/cash-shifts` (`GET /api/cash-shifts`, `POST /api/cash-shifts/open`, `POST /api/cash-shifts/:id/movements`, `PATCH /api/cash-shifts/:id/close`, `PATCH /api/cash-shifts/:id/review`, `GET /api/cash-shifts/:id/z-report`) for branch cash drawer shifts, safe drops, and End-of-Day Z-Reports. `needsReview=true` lists only shifts with a variance that no one reviewed
- `/api/held-carts` (`GET`, `POST`, `DELETE /:id`) for carts put aside at a register. `DELETE` returns the cart that it removed, both to resume and to discard it; a second request gets `404`
- `/api/expenses` (`GET`, `POST`, `PATCH /:id`, `DELETE /:id`) for store/branch operating expense tracking (with `startDate`/`endDate` store-timezone filtering and `ActivityEvent` audit logging)
- `/api/gift-cards` (`GET`, `GET /lookup`, `POST`, `POST /redeem`, `POST /:id/adjust`, `POST /:id/top-up`, `PATCH /:id/status`) for store gift cards, live POS balance lookup, top-ups, status toggles, and refund store-credit ledgers
- `/api/webhooks` (`GET`, `POST`, `PATCH /:id`, `DELETE /:id`, `POST /:id/rotate-secret` with 24h dual-secret grace period, `GET /:id/deliveries`, `POST /deliveries/:deliveryId/retry`) for owner-managed HMAC-SHA256 signed outbound webhooks dispatched asynchronously via `JobQueueService`
- `/api/notifications` (`GET /daily-digest`, `POST /daily-digest/send`, `GET/PATCH /daily-digest/config`, `GET /daily-digest/logs`) for owner daily P&L, persistent schedule config, and delivery history
- `/api/inventory-stock`
- `/api/inventory-stock/reorder-rules` for reading reorder rules and saving a rule via `PUT` as an Owner or Manager
- `/api/stock-counts` lists counts and opens a starting snapshot. Use `GET /api/stock-counts/:id` for details and `PATCH /api/stock-counts/:id/submit` for counted quantities. Owners and managers use `PATCH /api/stock-counts/:id/review` with `RECONCILE` or `RECOUNT` and a reason.
- `/api/stock-movements`: an `OUT` movement accepts a `reason` (`DAMAGED`, `EXPIRED`, `LOST`, or `SUPPLIER_RETURN`, which needs a `supplierId`). Owners and managers get the cost of these with `GET /api/stock-movements/losses?startDate=&endDate=`
- `/api/statistics`
- `/api/statistics/alerts` returns live operational alerts (low stock, pending transfers/stock counts, and cash shift variances that no one reviewed).
- `/api/statistics/executive-summary` returns store Net Sales, tax collected, COGS, Gross Profit, stock losses, Operating Expenses, Net Profit, and payment-method mix. Only the payment-method mix includes sales tax.
- `/api/statistics/branch-performance` accepts `startDate`, `endDate`, and optional `storeId` (returns COGS, Gross Profit, stock losses, Operating Expenses, and Net Profit in the store's timezone, without sales tax).
- `/api/statistics/tax-report` accepts `year` and optional `storeId`, and returns the sales tax of each month for owners and managers. Refunds and cancellations count in the month they happened.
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
- `/api/suppliers` for listing store suppliers. Owners and managers can add suppliers and update their contact details; owners can archive suppliers (`DELETE /api/suppliers/:id`) once open purchase orders are closed, and restore them (`PATCH /api/suppliers/:id/restore`).
- `/api/purchase-orders` for listing and viewing purchases (plus `GET /api/purchase-orders/supplier-scorecard` for supplier spend, fulfillment %, and on-time delivery rate). Owners and managers can place orders with a supplier and products from the branch store, or cancel/short-close open orders via `PATCH /api/purchase-orders/:id/cancel`. Filter by `view=awaiting`, `view=received`, or `view=cancelled`, branch, or supplier/order search.
- `POST /api/purchase-orders/:id/receipts` records partial or full deliveries. Reuse the same `receiptId` and items when retrying a delivery. Each received quantity adds stock and creates an `IN` ledger entry linked to the receipt.
- `/api/sales-order-items`
- `/api/health` (returns DB status, latency, uptime, RSS memory MB, and Node version; every API response also sets `X-Request-Id`)

### Inventory history

- A reconciled stock count writes an absolute `ADJUSTMENT` with its reference and reason for each discrepancy. If any counted product has a stock movement after the starting snapshot, reconciliation returns `STALE_STOCK_COUNT` and the reviewer can request a recount.
- `POST`, `PATCH`, and `DELETE /api/inventory-stock` record an absolute `ADJUSTMENT` for the opening balance, new balance, or zero on removal.
- `DELETE /api/products/:id` and `DELETE /api/branches/:id` archive the record and return its `archivedAt` timestamp. Catalog and branch reads include archived records. Archived products and branches cannot receive new manual stock movements or be used to complete sales. Completed orders can still be refunded. `PATCH /api/products/:id/restore` and `PATCH /api/branches/:id/restore` bring a record back; only owners can use them.
- Branches and products with outstanding purchase quantities must receive them before archival. A branch with purchase history stays linked to its store.
- A store with protected inventory or sales history returns `409` when deleted.

### Scheduled financial checks

Deploy the Prisma migration first. Run `npm.cmd run finance:scan` from the installed workspace with DATABASE_URL on a trusted host. [The sample cron](scripts/reliability.cron) uses Node 22, a protected environment file and a 15-minute interval. Install only on the application host with database access. Each invocation scans up to ten stores, oldest successful check first, with a 60-second statement timeout and one transaction per store. New alerts emit counts on stderr for cron mail. The dashboard reports the latest success and full drift count, including when only the first 500 findings were saved. A truncated scan cannot clear unseen findings. Increase frequency for larger installations and investigate stale timestamps. A review records a decision, never a financial adjustment.

Gift card redemption clients may send a new UUID v4 `redemptionId` and reuse it on retries of the same operation. Replays return the current card balance. Issuing a new ID begins another redemption.

### Finance investigations and failure drills

Use **Reconciliation** at `/dashboard/finance` as a manager or owner. The total is store-wide. Branch and date filters apply to the list, including cleared history, using the last observed date in the store timezone. Branch filters exclude shared cards. Open a row to compare values and record a review. A concurrent decision or changed version requires a refresh.

After applying migrations to a disposable database named with the `_test` suffix, set STOREPILOT_TEST_DATABASE_URL and run `npm.cmd run finance:ci`. The job deliberately aborts an in-progress publication and simulates a lost acknowledgement after commit. Only numeric test counts, fixed suite names and pass flags go into the `finance-summary` artifact. Run `npm.cmd run finance:test` locally for detailed diagnostics. [Results and deployment scope](docs/performance/fin-06-10.md).

### Isolated checkout benchmark

Point both `DATABASE_URL` and `STOREPILOT_TEST_DATABASE_URL` at the same disposable PostgreSQL database named `pilot_cpr_test` on `127.0.0.1` (no URL options). Run `npm run db:deploy`, `npm --workspace nestbackend run build`, then `npm run cpr -- baseline` from the root. Each invocation adds a synthetic store and retains its data. Use a dedicated local cluster and dispose of it after testing. See [checkout measurements](docs/performance/cpr-01-06.md) for the protocol and results.
