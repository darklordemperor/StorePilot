# StorePilot architecture guide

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
