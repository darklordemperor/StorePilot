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
