# StorePilot — Phase 11 Execution Log

This log records all 10 Phase 11 tasks executed in order from smallest to largest.

## Ordered Task Index (Smallest → Largest)

1. **(XS)** Webhook Active/Inactive Toggle & Inline Event Editing in Settings UI
2. **(S)** Streaming CSV Sales Report Export (`GET /api/sales-orders/report/stream`)
3. **(S)** Pre-Provisioned Grafana Dashboard & Prometheus Alert Rules
4. **(S-M)** Owner System Health & Job Queue DLQ Panel in Settings
5. **(M)** `X-API-Key` Guard & Scope Enforcement (`@RequireApiKeyScopes`)
6. **(M)** Cursor Pagination Extended to `SalesOrdersService`, `StockMovementsService`, and `ProductsService`
7. **(M)** Optional Redis-Backed L2 Distributed Cache Adapter (`REDIS_URL` with In-Memory Fallback)
8. **(M-L)** S3 / Cloudflare R2 SigV4 `MediaStorageAdapter` for Avatars & Product Images
9. **(M-L)** Two-Factor Authentication (RFC 6238 TOTP 2FA) for `OWNER` / `MANAGER` Accounts
10. **(L)** Expanded Playwright E2E Coverage, OpenAPI Sync & Full Quality Gates

---

## Summary of Deliverables

- **Task 1 (XS)**: Added pause/resume toggle and inline event editor in `nextjsfrontend/components/webhooks-settings-panel.tsx` with `th`/`en` i18n keys.
- **Task 2 (S)**: Added `api.salesOrderReportStream()` in `nextjsfrontend/lib/api.ts` and a "Stream CSV" action in `nextjsfrontend/app/dashboard/sales-orders/sales-report-export.tsx`.
- **Task 3 (S)**: Added `monitoring/prometheus-alerts.yml`, `monitoring/grafana-dashboards.yml`, and `monitoring/dashboards/storepilot-overview.json`, mounted via `docker-compose.yml` and `monitoring/prometheus.yml`.
- **Task 4 (S-M)**: Added DLQ job IDs, `retryDeadLetter`, and `clearDeadLetters` to `JobQueueService`; added `OWNER`-only `/api/health/system`, `/api/health/dlq/:id/retry`, `/api/health/dlq`, and `/api/health/cache/clear` endpoints in `HealthController`; built `SystemHealthPanel` in Settings.
- **Task 5 (M)**: Made `ApiKeysModule` `@Global()`, added `@RequireApiKeyScopes(...)` decorator, extended `JwtAuthGuard` to authenticate `X-API-Key` headers with strict scope enforcement, annotated read endpoints (`sales-orders`, `inventory-stock`, `products`, `customers`, `statistics/branch-performance`), and documented `x-api-key` in Swagger/OpenAPI.
- **Task 6 (M)**: Wired `resolveCursorOption(query)` + `resolvePaginationSkip(query)` into `SalesOrdersService.findAll`, `StockMovementsService.findAll`, and `ProductsService.findAll`.
- **Task 7 (M)**: Built a zero-dependency RESP2 `RedisMiniClient` (`nestbackend/src/common/scale/redis-client.ts`) and wired optional `REDIS_URL` L2 write-through caching into `CacheService` with automatic in-memory fallback.
- **Task 8 (M-L)**: Implemented AWS SigV4 S3/R2 PUT upload signing (`nestbackend/src/common/s3-storage.util.ts`) behind `S3MediaStorage` in `image-upload.util.ts`, and documented `REDIS_URL` and `S3_*` env vars in `.env.example`.
- **Task 9 (M-L)**: Added `User.totpSecret` and `User.totpEnabled` (`20261217000000_user_totp_2fa`), zero-dependency RFC 6238 `totp.util.ts`, `POST /api/auth/2fa/{setup,enable,disable}` (`OWNER`/`MANAGER`), login TOTP verification, `TotpSecurityPanel` in Settings, and conditional 6-digit TOTP input on `/login`.
- **Task 10 (L)**: Added unit tests (`jwt-auth.guard.spec.ts`, `totp.util.spec.ts`, `health.controller.spec.ts`, expanded `auth.service.spec.ts` & `scale.spec.ts`), expanded Playwright E2E tests in `nextjsfrontend/test/storepilot.browser.test.mjs`, synced `nestbackend/openapi.json`, and verified all CI gates.
