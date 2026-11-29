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
- Inventory balance changes write an adjustment to the stock movement ledger with the acting user
- Stock movements use explicit product and branch selection. Owners and managers can approve orders and record refunds in the dashboard, with the acting user recorded in the ledger
- Owners can archive products and branches while keeping existing balances, movement history, and order refunds available
- Seeded business statistics from January 2025 through June 2026
- Dashboard graphs for KPI cards, category mix, stacked activity, donut share, and ranked days
- Standard API errors: `{ statusCode, code, message, path, timestamp }`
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

After seeding, all demo users use password `password123`.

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
checked-in migrations, and runs `npm run verify` and the full HTTP test suite.
The tests create their own fixtures, so CI does not run the demo seed.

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

## API Areas

- `/api/auth`
- `/api/users`
- `/api/stores`
- `/api/branches`
- `/api/categories`
- `/api/products`
- `/api/inventory-stock`
- `/api/stock-movements`
- `/api/statistics`
- `/api/customers`
- `/api/sales-orders`
- `/api/sales-order-items`
- `/api/health`

### Inventory history

- `POST`, `PATCH`, and `DELETE /api/inventory-stock` record an absolute `ADJUSTMENT` for the opening balance, new balance, or zero on removal.
- `DELETE /api/products/:id` and `DELETE /api/branches/:id` archive the record and return its `archivedAt` timestamp. Catalog and branch reads include archived records. Archived products and branches cannot receive new manual stock movements or be used to complete sales. Completed orders can still be refunded.
- A store with protected inventory or sales history returns `409` when deleted.
