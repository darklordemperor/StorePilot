# StorePilot architecture guide

[Access](#doc-07--authentication-and-permissions) · [Refunds](#doc-08--sales-inventory-and-refunds) · [CI](#doc-09--infrastructure-and-ci) · [Observability](#doc-10--observability) · [Performance](#doc-11--performance-before-and-after) · [Gallery](gallery.md)

Start with the [system map](system-map.svg). To trace a catalog change, read DOC-02, DOC-05 and DOC-06 together. For a stock discrepancy, start with DOC-03 and DOC-04. Each diagram opens at full size.

## DOC-01 · System architecture

[![The browser reaches Nest directly or through NGINX. Nest uses PostgreSQL and Redis. The optional worker reads queued jobs.](system-map.svg)](system-map.svg)

The Next.js server delivers the UI. The browser sends requests to the configured API base, which defaults to `http://localhost:3001/api`. The local console uses port 3000. If the page loads but an API request fails, check the browser's request URL and HTTP status before investigating the database.

| Boundary | What to inspect |
| --- | --- |
| HTTP ingress | [NGINX routes](../../nginx/storepilot.conf) split console and API traffic. The event stream needs a persistent connection. The proxy profile is optional. |
| API process | [Nest bootstrap](../../nestbackend/src/main.ts) sets the global prefix, request budget, read cache, validation, error filter and optional Swagger UI. |
| Persistence | [Prisma](../../nestbackend/src/prisma/prisma.service.ts) connects to PostgreSQL. Redis holds eligible cached reads. A stale response and a missing database record have different causes. |
| Background processing | The [worker](../../nestbackend/src/worker.ts) starts an application context for job processing. Check [Compose](../../docker-compose.yml) for the scale profile, PgBouncer and the separate logging profile. |

## DOC-02 · Frontend architecture

[![The products page loads category lookups through a scoped cache. Saving a category invalidates affected entries and reloads the list.](frontend.svg)](frontend.svg)

[useProductsModel](../../nextjsfrontend/app/dashboard/products/use-products-model.ts) loads stores, branches, suppliers and categories together. The category request uses the authenticated store context on the server. [useApiResource](../../nextjsfrontend/lib/use-api-resource.ts) manages loading, errors and the refresh attempt after an unauthorized response.

The [client](../../nextjsfrontend/lib/api/client.ts) shares eligible authenticated GETs by token and path. The [resource cache](../../nextjsfrontend/lib/resource-cache.ts) coalesces pending loads, retains category results for five minutes and evicts rejected loads. A signal or `cacheRead: false` bypasses sharing.

**If a saved category is missing**, check the POST result first. Then check [mutation dependencies](../../nextjsfrontend/lib/live-events.ts) and the [catalog editor](../../nextjsfrontend/app/dashboard/products/product-catalog.tsx). The editor clears the category entry and reloads the lookups. A stale dropdown alone is not a reason to repeat the POST.

## DOC-03 · Backend architecture

[![Sale creation proceeds from scope checks to a transaction, optional fulfillment, activity logging and a post-commit event.](sale-transaction.svg)](sale-transaction.svg)

The [controller](../../nestbackend/src/sales-orders/sales-orders.controller.ts) checks store and branch access. The [service](../../nestbackend/src/sales-orders/sales-orders.service.ts) rejects an empty cart or nonpositive quantity. Inside the mutation, [sale creation](../../nestbackend/src/sales-orders/create-sale.ts) checks a supplied idempotency key against the actor and request before inserting a new order.

| Case | Observable result |
| --- | --- |
| New draft | The order and items persist. Stock is unchanged. |
| New completed sale | [Fulfillment](../../nestbackend/src/sales-orders/sale-fulfillment.ts) calls [InventoryDomainService](../../nestbackend/src/inventory/inventory-domain.service.ts) inside the transaction. Balance changes, SALE movements and activity commit together. |
| Insufficient stock | The transaction rolls back. No partial deduction should remain. |
| Matching retry | The original sale is returned. Fulfillment and the completion event do not repeat. Reusing a key for a different request can raise a conflict. |

The completion event follows commit for a new, completed order outside replay. For an event delivery problem, verify the durable order first, then follow [event delivery](../concepts/events.md).

## DOC-04 · Database relationships

[![One branch and one product identify a balance. An order line connects an order to a product. Movements record changes.](stock-er.svg)](stock-er.svg)

The diagram shows selected edges. **PK** identifies a row, **FK** points to a parent and **?** means optional. The [full relationship index](model-index.md) covers 59 models and 105 owning relations from [schema.prisma](../../nestbackend/prisma/schema.prisma).

For example, a branch starts with eight units and completes a sale of two ordinary units. The balance becomes six. To explain why, find the order lines by `salesOrderId`, then inspect movements for that order, product and branch. The current balance alone cannot identify the sale. A return adds a new movement and preserves the original history.

```mermaid
erDiagram
  Store ||--o{ Branch : operates
  Store ||--o{ Product : lists
  Branch ||--o{ InventoryStock : holds
  Product ||--o{ InventoryStock : identifies
  Branch ||--o{ SalesOrder : fulfills
  SalesOrder ||--o{ SalesOrderItem : contains
  Product ||--o{ SalesOrderItem : describes
  SalesOrder |o--o{ StockMovement : explains
  Branch ||--o{ StockMovement : records
  Product ||--o{ StockMovement : affects
```

## DOC-05 · API contract flow

[![Nest metadata becomes an OpenAPI snapshot and generated TypeScript declarations. CI verifies freshness, compatibility and consumers.](contracts.svg)](contracts.svg)

From the repository root, use the [clean checkout guide](../api-onboarding.md) to configure a disposable database and the base revision. After a DTO or controller change, run these commands in order.

```powershell
npm.cmd --workspace nestbackend run build
npm.cmd run openapi:export
npm.cmd run openapi:check
npm.cmd run api:ci
```

Review [openapi.json](../../nestbackend/openapi.json) and [storepilot.d.ts](../../nextjsfrontend/contracts/storepilot.d.ts) together. The [typed client](../../nextjsfrontend/lib/api/contract-client.ts) binds the method, route, parameters, body and JSON result. The declarations vanish at runtime. [Runtime checks](../../nextjsfrontend/lib/api/validate-response.ts) cover selected critical payloads.

A fresh export can still break an older consumer. The [compatibility check](../../scripts/api-compat.mjs) compares against the Git base. The [consumer test](../../scripts/api-consumer.mjs) separately checks actual captured category responses and a deliberately incompatible ID. See [reviewed exceptions](../api-exceptions.json) before migrating a legacy call.

## DOC-06 · Request lifecycle

[![Creating a category crosses the UI, client, Nest and database. A validation or permission failure stops before insertion.](category-request.svg)](category-request.svg)

Follow one save from [the editor](../../nextjsfrontend/app/dashboard/products/product-catalog.tsx) through [catalogApi](../../nextjsfrontend/lib/api/catalog.ts) to the [controller](../../nestbackend/src/categories/categories.controller.ts) and [service](../../nestbackend/src/categories/categories.service.ts). The client adds the bearer header and serializes the body once. The API base already includes `/api`.

| Result | Where to look | Next action |
| --- | --- | --- |
| 201 | Prisma created the category. | Check that the subsequent list includes the new ID. |
| 400 | The [DTO](../../nestbackend/src/categories/dto/create-category.dto.ts) requires a string name and UUID store ID. | Correct the input before resubmitting. |
| 401 | Authentication failed. | Check session state. Do not log bearer tokens. |
| 403 | Only OWNER and MANAGER may create. A store-bound user must also have access to the supplied store. | Check role and store assignment. |
| Unexpected failure | The [exception filter](../../nestbackend/src/common/filters/api-exception.filter.ts) returns a public error envelope and a separate X-Error-Id header. | Give support the reference. Confirm the write outcome before retrying. |

The [frontend decoder](../../nextjsfrontend/lib/api-error.ts) handles string and array messages. [RequestErrorNotice](../../nextjsfrontend/components/request-error-notice.tsx) shows localized guidance and the reference when available. The [PostgreSQL test](../../nestbackend/test/phase4.e2e-spec.ts) exercises the empty list, create, populated list, invalid input, cross-store denial, update and delete.

## DOC-07 · Authentication and permissions

[![How an authenticated refund request passes through session, role and scope checks](auth-access.svg)](auth-access.svg)

**Can a signed-in cashier issue a refund?** A STAFF account can create a draft in its assigned scope. The refund route requires MANAGER or OWNER. Changing the visible controls cannot change that decision.

1. The [auth controller](../../nestbackend/src/auth/auth.controller.ts) sets the seven-day `storepilot_rt` cookie with HttpOnly, SameSite=Lax and path `/api/auth`. For requests with an Origin header, it omits the refresh token from the JSON response.
2. The [client](../../nextjsfrontend/lib/api/client.ts) sends a bearer access token for protected calls. The [JWT strategy](../../nestbackend/src/auth/jwt.strategy.ts) loads the current account, assignment and active session count. A banned or missing user or ended session fails authentication.
3. The [role guard](../../nestbackend/src/auth/roles.guard.ts) and [tenant checks](../../nestbackend/src/common/tenant-scope.ts) constrain operations. A store-bound owner remains scoped. Recheck assignment before changing a role.

| Operation | STAFF | MANAGER | OWNER |
| --- | --- | --- | --- |
| Create a sale in scope | Yes | Yes | Yes |
| Update draft items or complete a sale | No | Yes | Yes |
| Record a line refund | No | Yes | Yes |
| Delete an order, subject to business rules | No | No | Yes |

This matrix covers the [sales controller](../../nestbackend/src/sales-orders/sales-orders.controller.ts) for interactive users. For **401**, check the session and [refresh rotation](../../nestbackend/src/auth/auth-sessions.ts). For **403**, inspect role and scope. Never copy tokens into a ticket. See the [sign-in and recovery screenshots](gallery.md#account-access).

## DOC-08 · Sales, inventory and refunds

[![A three-unit order moves stock from eight to five, a partial refund restores one and a final refund restores the remaining two](refund-states.svg)](refund-states.svg)

Read each downward arrow as an alternative outcome. A discarded draft has no stock to return. A cancelled completed order restores only outstanding quantities. The [transition rules](../../nestbackend/src/sales-orders/sale-transition.ts) reject unsupported status changes.

| Example action | Sold | Returned so far | Still refundable | Stock |
| --- | ---: | ---: | ---: | ---: |
| Save draft | 0 | 0 | 0 | 8 |
| Complete | 3 | 0 | 3 | 5 |
| Return one | 3 | 1 | 2 | 6 |
| Return the last two | 3 | 3 | 0 | 8 |

The [order service](../../nestbackend/src/sales-orders/sales-orders.service.ts) records refund lines, restores stock through [InventoryDomainService](../../nestbackend/src/inventory/inventory-domain.service.ts) and closes the order when the refund covers the remaining items. A partially refunded order stays COMPLETED. Check individual line quantities before trusting the status badge.

**A customer reports a duplicate refund.** Match the sale and refund IDs to the branch and product. Compare sold and refunded quantities, then reconcile RETURN movements with the balance. Preserve the original movements. The selected-line route accepts an idempotency key. Reuse it only for the same submission.

[![Full refund confirmation displays the order, remaining refund amount and stock effect](screenshots/manager-refund-dialog.png)](screenshots/manager-refund-dialog.png)

This separate test order shows the full-refund confirmation before submission. Compare it with [a selected-line refund on mobile](gallery.md#sales-and-returns).

## DOC-09 · Infrastructure and CI

[![GitHub Actions runs security, verification, API and browser tests before building images, rehearsing recovery and checking monitoring](ci-recovery.svg)](ci-recovery.svg)

[Compose](../../docker-compose.yml) defines the runtime. [GitHub Actions](../../.github/workflows/ci.yml) exercises an isolated copy. A green recovery drill proves that the runner exercised the procedure with its own data. It does not verify the most recent production backup.

| Boundary | Configuration | First check |
| --- | --- | --- |
| Browser and API | Next.js, Nest and the optional proxy profile | Confirm the configured API origin, then check [NGINX routes](../../nginx/storepilot.conf). |
| Storage and cache | PostgreSQL and Redis | Check container health before checking application retries. |
| Background work | The scale profile supplies PgBouncer and a worker. | Check the actual database URL and JOB_PROCESSING_ENABLED on each process. Enabling a profile alone does not reroute connections. |
| Recovery | [Backup script](../../scripts/backup.sh) and the backup container | Verify the encrypted database and image archives together. Run drills only against an isolated target. |
| Telemetry | The logging profile supplies the monitoring services. | Check targets, ingestion and dashboard time range separately. |

For an API failure, inspect the first failing step and the [contract gate](../api-onboarding.md). For a browser failure, inspect the Playwright artifact. If an upstream job fails, downstream jobs can be skipped. A skipped recovery drill gives no recovery evidence.

**Evidence:** [Run 46](https://github.com/darklordemperor/StorePilot/actions/runs/53124265952) is the source of the gallery. Its application and browser suite are the baseline for this guide.

## DOC-10 · Observability

[![Prometheus collects metrics, Alloy sends Docker logs to Loki, and the OpenTelemetry collector sends sampled traces to Tempo](observability.svg)](observability.svg)

**A manager reports a slow sale.** Record the affected time range and the response's X-Request-Id. Keep X-Error-Id for a failed request and X-Trace-Id when available. These identify different records. Do not paste the Authorization header, cookies or a customer payload.

1. **Measure the impact.** In Grafana, check [Prometheus targets](../../monitoring/prometheus.yml). The Docker API uses port 3001, the worker uses 3002 and the backup exporter uses 9102. Missing samples can indicate a target problem.
2. **Find the request.** Narrow Loki by service and project, then search the time window for the request ID. [Alloy](../../monitoring/alloy-config.alloy) collects containers labeled `storepilot.logs=true`. Check the [request logger](../../nestbackend/src/common/middleware/request-logger.middleware.ts) for the fields attached to the request.
3. **Locate the delay.** Look up an available trace in Tempo. The [tracing configuration](../../nestbackend/src/metrics/tracing.ts) reads OTEL_EXPORTER_OTLP_TRACES_ENDPOINT and TRACE_SAMPLE_RATIO. The [collector](../../monitoring/collector.yml) receives OTLP HTTP on 4318 and exports to Tempo on 4317. A missing trace can reflect sampling.
4. **Verify recovery.** Compare the same route and time window after the fix. Inspect queue age if checkout succeeded but downstream work has not completed.

| Alert from the [rule file](../../monitoring/prometheus-alerts.yml) | Trigger | Sustained for |
| --- | --- | --- |
| StorePilotAccessDeniedBurst | At least 20 responses with 401 or 403 in five minutes | 1 minute |
| StorePilotHighP95Latency | Five-minute aggregate HTTP P95 above one second | 3 minutes |
| StorePilotJobQueueStuck | Oldest waiting time above 300 seconds | 2 minutes |
| StorePilotJobQueueGrowing | Queue depth above 100 | 10 minutes |

The application [activity history](gallery.md#operations-and-finance) shows business actions. Use telemetry to diagnose network and processing delays. The performance experiment below uses a different threshold from the operational latency alert.

## DOC-11 · Performance before and after

[![Overall HTTP P95 before and after optimization in the load, stress and soak stages](perf-overall.svg)](perf-overall.svg)

**All three aggregate P95 values finished below 300 ms.** Checkout still exceeded that reference during load and stress. The charts use different horizontal scales, with numeric values in milliseconds. The dashed line marks the same reference in each.

[![Checkout P95 improved under load and soak but increased from 601.51 to 621.02 milliseconds under stress](perf-checkout.svg)](perf-checkout.svg)

| Stage | Requests before → after | Overall P95 (ms) | Checkout P95 (ms) | Dashboard P95 (ms) | HTTP errors |
| --- | ---: | ---: | ---: | ---: | ---: |
| Load | 33,320 → 34,488 | 529.06 → 107.98 | 1,340.00 → 435.16 | 411.55 → 73.62 | 0 → 0 |
| Stress | 56,527 → 57,384 | 429.13 → 177.65 | 601.51 → 621.02 | 362.10 → 111.35 | 7 → 0 |
| Soak | 195,361 → 210,184 | 742.24 → 27.29 | 1,310.00 → 55.46 | 642.24 → 7.52 | 0 → 0 |

**How to read this result.** P95 is the latency at or below which 95% of the measured requests completed. The aggregate includes login and other operations. It cannot be calculated by averaging the per-route percentiles. Stress checkout increased by 19.51 ms, even as overall P95 fell by 251.48 ms. Investigate that path separately before setting a checkout guarantee.

Source: [recorded PERF-10 measurements](../performance/measurements-10-latency.json). These are historical results, not a new load run. The [ARCH-10 experiment](../performance/arch-10.md) used a different setup. Its results should be compared within that experiment.

## DOC-12 · English screenshot gallery

[![Branch performance filters and sales comparison on a desktop](screenshots/branch-performance-desktop.png)](gallery.md)

[Open the 12-image gallery](gallery.md) for account access, sales, stock counts, purchasing, reconciliation, activity and reporting. Each caption identifies the decision shown and distinguishes an editable form from a completed action. Select an image to inspect the original PNG.
