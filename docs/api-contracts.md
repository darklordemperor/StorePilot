# API contracts and change log

Use this guide when changing an HTTP handler or frontend transport. The baseline is the committed spec and source at f76d074.

## API-01 Baseline

Before, openapi:check compared Swagger output with the tracked JSON but did not identify missing schemas. Run `npm.cmd run api:audit` at the repository root. Inspect output/api/inventory.json for each method, path, controller id, DTO, parameter count, success status and media type. Reproduce the original counts from this task's commit.

| Metric | Before migration |
| --- | ---: |
| Paths / documented operations | 151 / 203 |
| Body parameters / corresponding JSON DTO refs | 81 / 81 |
| Path, query and header parameters | 438 |
| Component schemas | 91 |
| Success responses with content schema | 1 / 203 |
| Default error contracts | 0 / 203 |
| Explicit request type arguments in lib/api adapters | 166 |

The audit reads HTTP decorators in Nest controller files and checks the exported operation IDs and paths in both directions. MetricsController_record is deliberately excluded by ApiExcludeEndpoint. The frontend count measures explicit request generics outside client.ts, not unique endpoints. api:test passed negative cases for missing and repeated IDs, path variables, unresolved references and missing routes. Initial serial test and inventory took one host sample at 13.1% CPU and 33.70 GiB free.

## API-02 — Response coverage

Before, Nest reflection supplied just one success schema. The exporter now walks awaited controller return types with the TypeScript checker, retaining optional and nullable fields and representing dates and Prisma Decimal as wire strings. Recursive JsonValue, shared error body and reference header are explicit. The two immutable-ledger operations return 400 and have no fictitious 2xx. Streams (CSV and SSE), metrics and two image routes use separate media contracts.

After rebuilding, 151 paths, 203 operations, 438 parameters and 81 matching body refs remain. There are 93 component schemas, 196 JSON successes, five non-JSON successes, two rejection-only operations and 203 default errors. The generated inventory records two loose nested nodes: SupplyController_confirm (recursive JsonObject) and PurchaseOrdersController_generateLowStock.orders[].* (unknown). Consumers must narrow these. Types are inferred documentation, not proof of database serialization. API-06 and API-09 cover the next checks.

The enabled Swagger UI and runner image use the committed snapshot. openapi:check rebuilt the document and compared it to both the served /api/docs-json via Supertest and the on-disk bytes. Export and first repeat check passed (49 host samples, CPU mean 22.4%, peak 94.1% transient, free RAM minimum 30.74 GiB).
