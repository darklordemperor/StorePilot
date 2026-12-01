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
- Role-aware UI for `OWNER`, `MANAGER`, and `STAFF`
- Backend RBAC as the source of truth for protected actions
- Owner user administration: promote, demote, ban, unban, and delete users
- Products, stores, branches, inventory, stock movements, customers, and sales orders
- The customer directory shows net spend and completed purchase counts after refunds. Each customer has paginated purchase history with items and refunded amounts. Owners and managers can save store-specific segments using minimum completed purchases and net spend. Segment membership updates with sales and refunds.
- The Sales Orders queue searches by order number or customer name and can filter by branch and status through `GET /api/sales-orders` (`search`, `branchId`, `status`)
- The queue loads 20 orders per page, and `GET /api/sales-orders/summary` supplies the overall sales cards independently of those filters.
- Sales CSV exports use the queue search, branch and status plus an inclusive Bangkok order-creation date range. They include all matching pages, original totals and cumulative amounts refunded on each sale.
- Refund and delete dialogs show the order number and inventory impact before submitting the action.
- Owners and managers can refund selected quantities from a completed sale. Refunds use the saved line totals and return exactly the selected units to branch stock. The sale remains completed until all units are refunded. Order details and stock movements show the refund reference.
- Completed sales have a printable receipt in order details. Use the receipt's print action to print it or save it as a PDF from the browser.
- Owners and managers can edit draft quantities and add items from the order details panel. Owners can remove saved items. `PATCH /api/sales-orders/:id/draft-items` saves the revised lines and total together, and stock moves when the draft is approved.
- Inventory balance changes write an adjustment to the stock movement ledger with the acting user
- Inventory shows low stock by product and branch. Owners and managers can set a minimum and a higher target, including for a product with no recorded balance. A balance at or below the minimum appears in the queue with the units needed to reach the target. Existing balances without a custom rule use a minimum of 10 and a target of 11.
- Inventory → Stock counts lets staff submit physical counts for selected branch products. Owners and managers review the differences and record a reason before reconciling stock or requesting a recount.
- Purchasing lets owners and managers maintain suppliers and place purchase orders. Staff can record deliveries in parts, see quantities still due, and use the delivery reference to look up stock movements.
- Request a stock transfer with one or more products between active branches of the same store from Inventory. Owners and managers approve or cancel before receipt, and signed-in staff can record receipt. Receipt updates all balances and writes linked OUT and IN entries in one transaction. Approval and receipt both check available stock.
- Stock movements use explicit product and branch selection. Owners and managers can approve orders and record refunds in the dashboard, with the acting user recorded in the ledger
- Owners can archive products and branches while keeping existing balances, movement history, and order refunds available
- Seeded business statistics from January 2025 through June 2026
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
  nextjsfrontend/       Next.js dashboard UI
  nestbackend/          NestJS API, Prisma schema, migrations, seed data
  nginx/                Optional reverse proxy config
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

Copy the root example file:

```powershell
Copy-Item .env.example .env
```

Important local values:

```env
POSTGRES_PORT=5433
BACKEND_PORT=3001
FRONTEND_PORT=3000
NEXT_PUBLIC_API_URL=http://localhost:3001/api
```

For running the Nest backend outside Docker, use `nestbackend/.env` with:

```env
DATABASE_URL=postgresql://storepilot:storepilot@localhost:5433/storepilot?schema=public
```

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
npm.cmd --workspace nestbackend run build
npm.cmd --workspace nextjsfrontend run build
```

Run focused backend tests:

```powershell
npm.cmd --workspace nestbackend run test -- api-exception.filter.spec.ts --runInBand
```

Run the stock concurrency and inventory history tests against a disposable PostgreSQL database.
Create `storepilot_concurrency_test` in your local PostgreSQL instance, then run these commands
in a separate PowerShell session. The tests create their own fixtures and do not need demo data.

```powershell
$env:STOREPILOT_TEST_DATABASE_URL = 'postgresql://storepilot:storepilot@localhost:5433/storepilot_concurrency_test?schema=public'
$env:DATABASE_URL = $env:STOREPILOT_TEST_DATABASE_URL
$env:JWT_SECRET = 'storepilot-local-e2e'
npm.cmd run db:generate
npm.cmd run db:deploy
npm.cmd --workspace nestbackend run test:e2e -- --runInBand
```

## Continuous Integration

The [pull request workflow](.github/workflows/ci.yml) uses Node 22 and a disposable
PostgreSQL 16 service. It installs dependencies from the root lockfile, applies the
checked-in migrations, and runs `npm run verify`, the full HTTP test suite, and Chromium
browser scenarios for Owner, Manager, and Staff. The browser step seeds its disposable
database after the HTTP suite finishes.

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

Run the full stack:

```powershell
docker compose up --build
```

Run with the optional Nginx proxy:

```powershell
docker compose --profile proxy up --build
```

Nginx listens on `http://localhost:8080` by default:

- `/` routes to the frontend
- `/api` routes to the backend
- `/api/docs` routes to Swagger

Nginx is only a reverse proxy. It does not mask or rewrite API 400-series errors.

### Private staging demo

The staging Compose project uses its own PostgreSQL volume. Its Nginx proxy listens on loopback and serves the app and API on the same origin.

Set `STAGING_DB_PASSWORD` to a random hex string, `STAGING_JWT_SECRET` to a separate random secret, and `STAGING_ORIGIN` to the preview's browser origin in the ignored `.env.staging` file. Set `STOREPILOT_DEMO_PASSWORD` in the current PowerShell session before seeding.

```powershell
docker compose --env-file .env.staging -f compose.staging.yml up -d --build --wait
docker compose --env-file .env.staging -f compose.staging.yml exec -T -e STOREPILOT_DEMO_PASSWORD backend node dist/prisma/seed.js
tailscale serve --bg http://127.0.0.1:3180
```

If the tailnet has HTTPS certificates disabled, use `tailscale serve --bg --http=80 http://127.0.0.1:3180` and set `STAGING_ORIGIN` to the resulting HTTP origin. Open the URL from a device signed in to the same tailnet. Seed only when initializing or intentionally resetting the demo database. Seeding replaces existing demo records.

## API error log

The API appends one JSON object per error handled by its global exception filter.
The `X-Error-Id` response header carries the same ID. Users can copy it from the error message so an admin can find the matching log entry.
Each entry contains a unique `id` (UUID), UTC `timestamp`, error `code`, `statusCode`,
HTTP `method`, matched `route`, and authenticated `userId`. Requests without an
authenticated user have a `null` user ID. Unmatched requests have a `null` route.
The log records route templates and omits query strings, request headers, and bodies.

Local development and Docker Compose both write to `nestbackend/logs/api-errors.jsonl`
on the host. For a backend run outside Compose, `API_ERROR_LOG_FILE` can set a different
path. The file is created on the first error. Read it from the server filesystem and
rotate it as needed.

```powershell
Get-Content .\nestbackend\logs\api-errors.jsonl -Tail 25
```

## API Areas

- `/api/auth`
- `/api/users`
- `/api/stores`
- `/api/branches`
- `/api/categories`
- `/api/products`
- `/api/inventory-stock`
- `/api/inventory-stock/reorder-rules` for reading reorder rules and saving a rule via `PUT` as an Owner or Manager
- `/api/stock-counts` lists counts and opens a starting snapshot. Use `GET /api/stock-counts/:id` for details and `PATCH /api/stock-counts/:id/submit` for counted quantities. Owners and managers use `PATCH /api/stock-counts/:id/review` with `RECONCILE` or `RECOUNT` and a reason.
- `/api/stock-movements`
- `/api/statistics`
- `/api/statistics/branch-performance` accepts `startDate`, `endDate`, and optional `storeId`.
- Owner-only `GET /api/activity` accepts `category` (`SALES`, `REFUNDS`, `TRANSFERS`, `ADJUSTMENTS`, or `ROLES`), `search`, optional Bangkok `startDate` and `endDate`, `storeId`, `branchId`, and pagination. It returns newest-first `events` and `hasMore`.
- `/api/customers`
- `/api/customers/directory` supports `search`, `storeId`, `segmentId`, and pagination. `/api/customers/:id/purchases` lists completed and refunded purchase history.
- `/api/customers/segments` lists saved segments. Owners and managers can create segments, replace their rules via `PUT /api/customers/segments/:id`, and delete segments.
- `/api/sales-orders`
- `/api/sales-orders/report` with required `startDate` and `endDate` and optional `branchId`, `status`, `search`, and `storeId`
- `POST /api/sales-orders/:id/refunds` records `{ refundId, items: [{ salesOrderItemId, quantity }] }` for an owner or manager. Reuse the same refund ID and quantities when retrying. The full-refund action refunds any remaining units.
- `/api/stock-transfers` for listing and requesting transfers, with `PATCH /api/stock-transfers/:id/approve`, `PATCH /api/stock-transfers/:id/receive`, and `PATCH /api/stock-transfers/:id/cancel`
- `/api/suppliers` for listing store suppliers. Owners and managers can add suppliers and update their contact details.
- `/api/purchase-orders` for listing and viewing purchases. Owners and managers can place orders with a supplier and products from the branch store. Filter by `view=awaiting` or `view=received`, branch, or supplier/order search.
- `POST /api/purchase-orders/:id/receipts` records partial or full deliveries. Reuse the same `receiptId` and items when retrying a delivery. Each received quantity adds stock and creates an `IN` ledger entry linked to the receipt.
- `/api/sales-order-items`
- `/api/health`

### Inventory history

- A reconciled stock count writes an absolute `ADJUSTMENT` with its reference and reason for each discrepancy. If any counted product has a stock movement after the starting snapshot, reconciliation returns `STALE_STOCK_COUNT` and the reviewer can request a recount.
- `POST`, `PATCH`, and `DELETE /api/inventory-stock` record an absolute `ADJUSTMENT` for the opening balance, new balance, or zero on removal.
- `DELETE /api/products/:id` and `DELETE /api/branches/:id` archive the record and return its `archivedAt` timestamp. Catalog and branch reads include archived records. Archived products and branches cannot receive new manual stock movements or be used to complete sales. Completed orders can still be refunded.
- Branches and products with outstanding purchase quantities must receive them before archival. A branch with purchase history stays linked to its store.
- A store with protected inventory or sales history returns `409` when deleted.
