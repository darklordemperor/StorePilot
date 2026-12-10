# StorePilot — Agent Instructions

StorePilot is a retail operations dashboard: a Next.js console (`nextjsfrontend/`) and a
NestJS API (`nestbackend/`) on PostgreSQL via Prisma, in one npm-workspaces monorepo.
`README.md` covers setup and features; `TASKS.md` is the completed refactor backlog and
explains why the rules below exist.

## Layout

```text
nestbackend/             NestJS 11 API (global prefix /api)
  prisma/                schema.prisma, migrations/, seed.ts
  src/<module>/          one folder per resource: controller, service, dto/, *.spec.ts
  src/common/            shared DTOs, constants (prisma-selects.ts), filters
  src/generated/prisma/  generated Prisma client (gitignored; run db:generate)
nextjsfrontend/          Next.js 16 App Router, React 19, Tailwind
  app/dashboard/         dashboard pages per resource (incl. cash-shifts, expenses, print routes)
  components/            shared UI chrome, AlertsBell, Code39Barcode, AuthProvider, StoreContextProvider
  lib/                   api.ts, auth.ts, barcode.ts, csv.ts, dashboard-data.ts, i18n.ts, resource-cache.ts, roles.ts, use-api-resource.ts
  AGENTS.md              Next.js version rules: read them before frontend work
nginx/                   optional reverse proxy (docker compose --profile proxy)
scripts/                 operational helpers (backup-staging.ps1)
sonar-project.properties SonarQube config (backend + frontend LCOV)
```

## Hard rules

- **Prisma stays at `7.7.0`** (`prisma`, `@prisma/client`, `@prisma/adapter-pg`). 7.8.0 was
  quarantined by Windows Defender on this machine. Never upgrade it and never run
  `npm audit fix --force`.
- **Error envelope.** Every API error keeps the shape
  `{ statusCode, code, message, path, timestamp }`, produced by
  `nestbackend/src/common/filters/api-exception.filter.ts`. Throw Nest HTTP exceptions;
  do not build error bodies by hand.
- **Backend RBAC is the source of truth.** Roles are `OWNER`, `MANAGER`, `STAFF`. Guard
  endpoints with the backend roles guard; the frontend only hides controls
  (`nextjsfrontend/lib/roles.ts`). Public registration always creates `STAFF`.
- **Never return `passwordHash`.** Any user data that reaches an API response must be
  selected with `PUBLIC_USER_SELECT` from
  `nestbackend/src/common/constants/prisma-selects.ts`, not `user: true`. A full user
  include is only acceptable for internal checks that never leave the service (for example
  the refresh-token lookup in `auth.service.ts`).
- **Stock changes go through `InventoryDomainService`**
  (`nestbackend/src/inventory/inventory-domain.service.ts`) inside a Prisma transaction.
  Stock may not go negative, and `StockMovement` is an append-only ledger.
- **Sales order lifecycle.** `DRAFT -> COMPLETED` deducts stock (`SALE` movements);
  `COMPLETED -> CANCELLED/REFUNDED` restores it (`RETURN` movements); other transitions are
  rejected. Order items can only change while the order is `DRAFT`.
- **List endpoints** take the shared `PaginationQueryDto`
  (`nestbackend/src/common/dto/pagination-query.dto.ts`); keep `nextjsfrontend/lib/api.ts`
  in step with any response-shape change.
- **Frontend cache.** After a successful mutation, invalidate related keys with
  `clearResourceCache(...)` from `nextjsfrontend/lib/use-api-resource.ts`.
- **i18n.** UI text goes through `t(...)` with both `th` (default) and `en` entries in
  `nextjsfrontend/lib/i18n.ts`; do not hardcode English strings.
- Schema changes need a Prisma migration (`npm.cmd run db:migrate`), and the seed in
  `nestbackend/prisma/seed.ts` must still run.

## Commands (Windows: use `npm.cmd`)

```powershell
docker compose up -d postgres     # PostgreSQL on host port 5433
npm.cmd run db:generate           # Prisma client
npm.cmd run db:migrate            # apply migrations (dev)
npm.cmd run db:seed               # demo data; all demo users use password123
npm.cmd run dev                   # frontend :3000 + backend :3001
npm.cmd --workspace nestbackend run test -- <file>.spec.ts --runInBand
npm.cmd --workspace nestbackend run test:cov
npm.cmd run test:frontend:cov     # frontend unit tests + LCOV report
npm.cmd run lint:cpd              # code duplication gate (< 3%)
npm.cmd run openapi:check         # OpenAPI contract sync gate
npm.cmd run verify                # generate + lint + test + build + docker compose config
```

Run `npm.cmd run verify` before calling a change done. Swagger is at
`http://localhost:3001/api/docs`.

## Conventions

- Backend: one Nest module per resource; validate input with `class-validator` DTOs (the
  global `ValidationPipe` whitelists fields); add or update the module's `*.spec.ts` with any
  behaviour change.
- Money uses Prisma `Decimal` or rounding to 2 decimal places; never accumulate raw floats.
- Keep `README.md` in sync when setup, commands, API areas, or demo accounts change.
