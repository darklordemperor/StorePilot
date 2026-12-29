# How many database connections can a replica use?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

A new API process needs its own pool. DATABASE_URL is required. The default maximum is 15 with 30-second idle and five-second connection timeouts.

```mermaid
flowchart TD
    A["Read configuration"] --> B["Create pool"] --> C["Disconnect on shutdown"]
```

## Follow the implementation

[Pool settings](../../nestbackend/src/prisma/pool-budget.ts) select a per-process limit using DB_POOL_ROLE. The API defaults to 15 connections, the worker to 10 and scheduled Nest processes to 2. Set the same replica counts and limits in every process. Include rolling deployment overlap and any additional clients using the same database.

| Role | Replicas | Per-process limit |
| --- | --- | --- |
| api | DB_API_REPLICAS | DB_POOL_MAX |
| worker | DB_WORKER_REPLICAS | WORKER_DB_POOL_MAX |
| scheduled | DB_SCHEDULED_REPLICAS | SCHEDULED_DB_POOL_MAX |

Three APIs, one worker and one scheduled process at the limits in .env.example need 57 slots. Allowing 10 for administration, monitoring and maintenance requires at least 67. Reserve more for direct scripts and unrelated applications. Use zero replicas for absent roles. This check relies on declared process counts and does not discover additional clients automatically.

[PrismaService](../../nestbackend/src/prisma/prisma.service.ts) checks the plan plus DB_RESERVED_CONNECTIONS against DB_CONNECTION_CAPACITY and the server limits on startup. It rejects impossible plans. A saturated pool waits up to DB_POOL_CONNECT_TIMEOUT_MS. DB_STATEMENT_TIMEOUT_MS bounds server statements and idle transactions. DB_POOL_IDLE_MS retires unused clients. Shutdown disconnects Prisma and drains its external pool.

## Check the outcome

Compare storepilot_db_pool_wait_seconds with the checked-out, idle, waiting, reserved and planned connection gauges. Acquisition includes connection setup. In a migrated, dedicated loopback test database with both test URLs set, run node scripts/arch-pool.cjs --budget and node scripts/arch-pool.cjs --soak separately. The first opens six pools. The second holds all four clients to check rejection, then runs four paced readers for 30 minutes and checks that the pool empties after cooldown.

The optional node scripts/arch-pgbouncer.mjs comparison uses temporary Docker containers and disposable credentials. Migrations go to PostgreSQL directly. Transaction pooling requires compatible startup parameters and database-side timezone and timeout settings. Keep the direct connection for deployments until that configuration has been verified for the target environment.

Related · [Why did the product list change after checkout?](browser-cache.md)

---

Previous · [What survives when a cart creator leaves?](schema.md) · Next · [Will a deadlock repeat the checkout callback?](conflicts.md)
