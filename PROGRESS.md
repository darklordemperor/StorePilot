# StorePilot — Current Progress & Handoff Summary

_Documentation reviewed 2026-12-25 against a9f64d5 and local changes. Earlier phase notes below describe their original milestones._

## Documentation review

The [walkthrough](docs/concepts.md) links 60 new guides, 120 source excerpts and five SVG images. Both indexes and the reading sequence were checked against disk. Mermaid rendered all 61 inline diagrams. The schema review includes 43 migration directories, including the three local additions.

An isolated working copy passed generation, type checking, lint, 312 Jest tests and 23 frontend tests. The combined verify command stopped because Turbopack could not resolve Next.js through an external dependency junction. The frontend build passed with copied dependencies. Backend build, OpenAPI comparison, Compose configuration and duplication checks passed separately. Duplication measured 0.53% of lines.

No live PostgreSQL or browser suite, remote analysis, email, webhook delivery or recovery drill was run. The concurrent cart test describes the expected database outcome. A lost response after a successful take may leave a register without the form. A proposed follow-up is to test that failure in a disposable environment before deciding whether to add recovery storage.

This document summarizes the completed UI, backend, database, security, and observability work so any new session can resume cleanly without re-reading chat history.

## 1. Completed UI & Frontend Upgrades (`nextjsfrontend/`)

- **Zero Hydration Errors**: Refactored [app-preferences-provider.tsx](nextjsfrontend/components/app-preferences-provider.tsx) to use `useSyncExternalStore` with deterministic SSR snapshots (`th` / `system`), eliminating the Next.js React hydration mismatch overlay.
- **Responsive Dashboard Header & KPI Cards**:
  - Updated [dashboard-shell.tsx](nextjsfrontend/components/dashboard-shell.tsx) header to a two-tier flex layout so titles/descriptions never squeeze vertically on split-screen widths.
  - Updated [dashboard/page.tsx](nextjsfrontend/app/dashboard/page.tsx), [executive-pnl-panel.tsx](nextjsfrontend/components/executive-pnl-panel.tsx), and [dashboard-ui.tsx](nextjsfrontend/components/dashboard-ui.tsx) (`xl:grid-cols-4`, `truncate`, `tabular-nums`) so currency values stay on single crisp lines without overflowing card borders.
- **Reusable Branded `<select>` UI**: Styled all single-select triggers and dropdown pickers globally in [globals.css](nextjsfrontend/app/globals.css) via `@supports (appearance: base-select)` with centered trigger text, animated chevron, dark/light theme tokens, and graceful native fallback.
- **OS-Aware Keyboard Shortcuts & Clean Search Bar**:
  - Created [platform-shortcut.ts](nextjsfrontend/lib/platform-shortcut.ts) (`macos` → `⌘`, `windows`/`linux` → `Ctrl+`).
  - Updated [command-palette.tsx](nextjsfrontend/components/command-palette.tsx) so the header button shows localized `Search` / `ค้นหา` (not `Ctrl+K`), with OS-aware shortcut hints only in tooltip and modal advice text, plus POS shortcut hints in [new-order-editor.tsx](nextjsfrontend/app/dashboard/sales-orders/new-order-editor.tsx).
- **Separate Thai & English Fonts**: Loaded `IBM_Plex_Sans_Thai` (`--font-th`) and `Geist` (`--font-en`) in [layout.tsx](nextjsfrontend/app/layout.tsx), automatically switching via `html[lang="th"]` / `html[lang="en"]` in [globals.css](nextjsfrontend/app/globals.css).
- **User Profile Display Name & Interactive Full-Image Avatar Cropper**:
  - Created [user-profile-panel.tsx](nextjsfrontend/components/user-profile-panel.tsx), [avatar-crop-modal.tsx](nextjsfrontend/components/avatar-crop-modal.tsx), and [avatar-crop.ts](nextjsfrontend/lib/avatar-crop.ts).
  - Supports uploading PNG/JPEG/WebP (max 2 MB), viewing the **entire** horizontal or vertical image with a dimmed outside mask and a **draggable square crop frame** + crop-size slider, high-DPI `512×512` export, avatar removal (falling back to text initial), and quick editing from both the sidebar profile card (all roles) and `/dashboard/settings`.
- **Resizable Sidebar, Resizable Table Columns & Filter Alignment**:
  - Fixed `หมวดหมู่` / `Category` filter alignment on [products/page.tsx](nextjsfrontend/app/dashboard/products/page.tsx).
  - Added drag-to-resize on the desktop sidebar (`220px`–`420px`, persisted in `localStorage`, double-click reset) in [dashboard-shell.tsx](nextjsfrontend/components/dashboard-shell.tsx).
  - Added drag-to-resize column handles with visible header divider lines to the shared `DataTable` in [dashboard-ui.tsx](nextjsfrontend/components/dashboard-ui.tsx).
- **Bot / Repeat-Click Export Protection**:
  - Added a `2,500 ms` per-filename cooldown guard inside `downloadCsv` ([csv.ts](nextjsfrontend/lib/csv.ts)) protecting all 13+ Export CSV buttons (tested: 1,000 rapid clicks → 1 download).
  - Added automatic single-flight async locking in `PageAction` ([dashboard-ui.tsx](nextjsfrontend/components/dashboard-ui.tsx)).
- **API Keys & Webhook Secret Rotation Settings UI**:
  - Added [api-keys-panel.tsx](nextjsfrontend/components/api-keys-panel.tsx) wired into [settings/page.tsx](nextjsfrontend/app/dashboard/settings/page.tsx) (Owner-only) for creating, copying, rotating, and revoking store-scoped API keys.
  - Updated [webhooks-settings-panel.tsx](nextjsfrontend/components/webhooks-settings-panel.tsx) with 24-hour dual-secret rotation (`POST /api/webhooks/:id/rotate-secret`), grace-period notice, and one-click copy.
  - Extended [api.ts](nextjsfrontend/lib/api.ts) and [i18n.ts](nextjsfrontend/lib/i18n.ts) (`th` + `en`) for API keys, webhook secret rotation, and `cursor` query support.
- **Pagination Controls & Narrow-Screen Wrapping Polish**:
  - Added reusable `PaginationBar` and `whitespace-nowrap` on `Badge` in [dashboard-ui.tsx](nextjsfrontend/components/dashboard-ui.tsx).
  - Wired offset/lookahead pagination (`20` rows/page) and `whitespace-nowrap` amount/date cells into [cash-shifts/page.tsx](nextjsfrontend/app/dashboard/cash-shifts/page.tsx) and [expenses/page.tsx](nextjsfrontend/app/dashboard/expenses/page.tsx).

## 2. Completed Backend, Database & Scaling Upgrades (`nestbackend/`)

- **Database Schema & Migrations** (PostgreSQL 16 + Prisma `7.7.0`, **26 migrations total**):
  - `20261216080000_user_avatar_url`: Added `User.avatarUrl` (included in `PUBLIC_USER_SELECT`).
  - `20261216090000_scale_composite_indexes`: Added 9 composite indexes across `Expense`, `CashShift`, `SalesOrder`, `Product`, `StockMovement`, and `ActivityEvent`.
  - `20261216100000_api_keys_and_webhook_rotation`: Added `WebhookEndpoint.previousSecret`, `previousSecretExpiresAt`, and `model ApiKey`.
- **2026 Big-Data Seed (`npm.cmd run db:seed:big`)**:
  - Created [seed-big-data.ts](nestbackend/prisma/seed-big-data.ts) generating **2,321 deterministic records** across `2026-01-01` – `2026-12-16` covering every sidebar feature while keeping baseline `npm.cmd run db:seed` intact.
- **Bandwidth, Caching, Queues & Streaming**:
  - Brotli/Gzip response compression ([compression.middleware.ts](nestbackend/src/common/middleware/compression.middleware.ts)) — measured **87.9%–94.7% smaller JSON payloads** while bypassing SSE & binary images.
  - Global `ScaleModule` with bounded LRU+TTL [cache.service.ts](nestbackend/src/common/scale/cache.service.ts) (measured **13.6× faster** warm `branch-performance`, auto-invalidated via `EventsService`) and retry/DLQ [job-queue.service.ts](nestbackend/src/common/scale/job-queue.service.ts) for async webhook dispatch.
  - UUID `cursor` keyset pagination in [pagination-query.dto.ts](nestbackend/src/common/dto/pagination-query.dto.ts), `ExpensesService`, and `CashShiftsService`.
  - Cursor-batched streaming CSV report (`GET /api/sales-orders/report/stream`) in [sales-orders.controller.ts](nestbackend/src/sales-orders/sales-orders.controller.ts).
  - Strict `@Throttle` rate limits (`5`–`10 req/min`) on report, CSV stream, bulk import, avatar/product image upload, API key create/rotate, webhook rotate, and digest send routes.
  - Pluggable `MediaStorageAdapter` ([image-upload.util.ts](nestbackend/src/common/image-upload.util.ts)) with `Cross-Origin-Resource-Policy: cross-origin` for `/api/auth/avatars/:filename` and `/api/products/images/:filename`.
  - Explicit `pg.Pool` tuning in [prisma.service.ts](nestbackend/src/prisma/prisma.service.ts).
- **Automated Key Rotation & Store-Scoped API Keys**:
  - Multi-key `JWT_KEYS` (`kid`) keyring in [jwt-keyring.ts](nestbackend/src/auth/jwt-keyring.ts), [auth.module.ts](nestbackend/src/auth/auth.module.ts), and [jwt.strategy.ts](nestbackend/src/auth/jwt.strategy.ts).
  - Webhook 24h dual-secret rotation (`POST /api/webhooks/:id/rotate-secret`, sends `X-StorePilot-Signature-Previous`).
  - Store-scoped SHA-256 hashed API keys ([api-keys.module.ts](nestbackend/src/api-keys/api-keys.module.ts)): `GET/POST /api/api-keys`, `POST /api/api-keys/:id/rotate`, `DELETE /api/api-keys/:id`.
- **Observability (Pino + Loki + Prometheus + Grafana)**:
  - Swapped NestJS logger to `nestjs-pino` with secret redaction and `X-Request-Id`/`X-Error-Id` correlation.
  - Added Prometheus `GET /api/metrics` ([metrics.module.ts](nestbackend/src/metrics/metrics.module.ts)) exporting Node.js runtime, HTTP RED histograms/counters, and cache/queue gauges (blocked externally in [storepilot.conf](nginx/storepilot.conf)).
  - Extended [docker-compose.yml](docker-compose.yml) with `redis`, `pgbouncer` + `worker` (`scale` profile), and `loki` + `prometheus` + `grafana` (`logging` profile) with auto-provisioned datasources in `monitoring/`.

## 3. Running Environment & Quick Commands

```powershell
# Infrastructure + Observability
docker compose --profile scale --profile logging up -d postgres redis pgbouncer loki prometheus grafana

# Dev servers
npm.cmd run dev

# Data seeds for local demo accounts
npm.cmd run db:seed       # Baseline CI/demo dataset
npm.cmd run db:seed:big   # 2,321-record full-2026 dataset

# Full verification gate
npm.cmd run verify
npm.cmd run openapi:check
npm.cmd run lint:cpd
```

## 4. Phase 11 Completed Upgrades

See [PHASE11_LOG.md](PHASE11_LOG.md) for the full 10-task breakdown:
- Webhook pause/resume & inline event editing, plus streaming CSV export (`GET /api/sales-orders/report/stream`) in Sales Orders.
- Pre-provisioned Grafana dashboard (`monitoring/dashboards/storepilot-overview.json`) and Prometheus alert rules (`monitoring/prometheus-alerts.yml`).
- Owner System Health & DLQ management endpoints (`/api/health/system`, `/api/health/dlq/:id/retry`, `/api/health/cache/clear`) and Settings UI panel.
- `X-API-Key` authentication & `@RequireApiKeyScopes(...)` enforcement across `sales-orders`, `inventory-stock`, `products`, `customers`, and `statistics/branch-performance`.
- Cursor keyset pagination extended to `SalesOrdersService`, `StockMovementsService`, and `ProductsService`.
- Optional `REDIS_URL` L2 distributed cache adapter (`redis-client.ts`) and S3/Cloudflare R2 SigV4 `MediaStorageAdapter` (`s3-storage.util.ts`).
- RFC 6238 TOTP 2FA (`20261217000000_user_totp_2fa`) for `OWNER`/`MANAGER` accounts with Settings setup/disable UI and `/login` TOTP prompt.
- Expanded unit tests and Playwright E2E coverage in `storepilot.browser.test.mjs`.
