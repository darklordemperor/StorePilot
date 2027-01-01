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
