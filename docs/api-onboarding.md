# StorePilot API contracts

[How contracts reach the UI](architecture/contracts.svg) · [Trace a category request](architecture/category-request.svg) · [Architecture guide](architecture/README.md)

## From a clean checkout

Use Git with full history, Node 22 (current patch), npm, Docker Compose and a disposable PostgreSQL 16 database. Run from the monorepo root in PowerShell. Keep Prisma at 7.7.0. Supply STOREPILOT_TEST_DATABASE_URL through your local environment, using a dedicated database whose name ends in _test. Tests and seeding write data. Never point them at a development or shared store.

```powershell
git clone --branch feat/phase8-operations-insights https://github.com/darklordemperor/StorePilot.git
Set-Location StorePilot
npm.cmd ci --include=dev
npm.cmd run setup:env
if (!$env:STOREPILOT_TEST_DATABASE_URL -or ([uri]$env:STOREPILOT_TEST_DATABASE_URL).AbsolutePath -notmatch '_test$') { throw 'Set the disposable test database URL' }
$env:DATABASE_URL = $env:STOREPILOT_TEST_DATABASE_URL
$env:API_BASE_SHA = git rev-parse HEAD
npm.cmd run db:deploy
npm.cmd run verify
npm.cmd run api:ci
```

Record HEAD **before** making local changes. On an existing branch set API_BASE_SHA to the reviewed pre-change commit or PR merge base instead. Comparing HEAD to itself is a checkout smoke test only. Stop on any failed command. verify generates Prisma, runs type checks, lint, tests, builds both workspaces and checks Compose. The Nest build must precede schema export and comparison. For the consumer regression alone after setup, run `npm.cmd --workspace nestbackend run test:e2e -- phase4 --runInBand`.

For the separate browser stage use a freshly migrated, disposable test database, ports 3000 and 3001 available and the same build. Follow CI in order.

```powershell
npx.cmd playwright install chromium
$env:STOREPILOT_BROWSER_DATABASE_URL = $env:DATABASE_URL
npm.cmd run db:seed
npm.cmd run test:browser
```

## Review and release

1. Change DTOs and controllers, then rebuild Nest and run `npm.cmd run openapi:export`. Check the schema and generated declaration diff together. Never import generated declarations as browser values.
2. Prefer contractRequest for new JSON adapters. Keep role enforcement on the API. Preserve credentials, cache invalidation, cancellation, validation and error references. Test empty, success and failure results.
3. Run `npm.cmd run api:check` for static inventory, declaration drift and fixtures. Run verify and api:ci on the final changes. The latter compares served and committed schemas, regenerates declarations in memory, checks the reviewed inventory, compares against the Git base and executes PostgreSQL E2E including the consumer replay. A failing step stops the chain.
4. CI uses the PR base or previous push SHA, and the default-branch merge base for new branches. Review incompatible changes using the [migration rules](api-contracts.md#api-10--compatibility-review). The GitHub job summary and api-contract-coverage artifact publish structural coverage and the inventory after the gate succeeds. Browser checks run separately. Never upload replay bodies, tokens or environment files.

## Reviewed exceptions

The [machine-readable register](api-exceptions.json) records method names within each adapter, raw fetch expressions, excluded operations, non-JSON and rejection-only responses and unresolved fields. The audit checks the exact lists, including removals and same-count substitutions. Review output/api/inventory.json against this file. Remove entries in the same PR as a migration. Document a reason here before admitting a new exception. Never replace the register automatically with audit output.

| Adapter | Manual calls | Review focus before migration |
|---|---:|---|
| auth | 22 | Cookie refresh, explicit empty bodies, session decoders and account recovery |
| catalog | 14 | Image uploads, sellable product batching and archive/restore behavior |
| customers | 19 | CRM projections, segment filters, import and loyalty actions |
| finance | 24 | Monetary strings, reconciliation, cash-shift and gift-card actions |
| operations | 22 | Administrative actions, keys, retries and restricted diagnostics |
| reports | 8 | Date scope, aggregated response models and report filters |
| sales | 16 | Receipt access, checkout validation, refunds and held carts |
| stock | 17 | Balance and level validation, counts, movement and transfer transitions |
| supply | 13 | Quotes, supplier updates and flexible generated purchase orders |

These 155 direct request calls retain legacy signatures pending individual consumer tests. The 11 generated calls are listed separately. The audit scans direct request, contractRequest and fetch expressions in app, components and lib. The transport delegation inside contract-client is counted at its callers. Aliases and other HTTP libraries require manual review.

Four direct fetch sites are intentional. The JSON transport handles auth and cache, the live events provider reads SSE, sales reports stream CSV, and browser metrics use a best-effort transport to the excluded MetricsController_record route. The five non-JSON operations cover SSE, CSV, metrics text and two binary image endpoints. Immutable stock movement update/delete only return errors. Two nested response fields still require narrowing: generated low-stock order metadata (unknown) and supply confirmation JSON (recursive JsonObject). See the register for exact schema locations.
