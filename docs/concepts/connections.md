# How many database connections can a replica use?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

A new API process needs its own pool. DATABASE_URL is required. The default maximum is 15 with 30-second idle and five-second connection timeouts.

```mermaid
flowchart TD
    A["Read configuration"] --> B["Create pool"] --> C["Disconnect on shutdown"]
```

## Follow the implementation

[prisma.service.ts · L19–32](../../nestbackend/src/prisma/prisma.service.ts#L19-L32)

```ts
    const connectionString = process.env.DATABASE_URL;

    if (!connectionString) {
      throw new Error('DATABASE_URL is required');
    }

    const max = Math.max(2, Number(process.env.DB_POOL_MAX) || 15);
    const idleTimeoutMillis = Number(process.env.DB_POOL_IDLE_MS) || 30_000;
    const connectionTimeoutMillis =
      Number(process.env.DB_POOL_CONNECT_TIMEOUT_MS) || 5_000;

    super({
      adapter: new PrismaPg({
        connectionString,
```

Nest lifecycle callbacks connect and disconnect the client. A worker with its own pool adds capacity demand even if browser traffic stays flat.

[prisma.service.ts · L56–65](../../nestbackend/src/prisma/prisma.service.ts#L56-L65)

```ts
  async onModuleInit() {
    await this.$connect();
    this.logger.log(
      `PostgreSQL pool connected (max=${Number(process.env.DB_POOL_MAX) || 15})`,
    );
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
```

## Check the outcome

Compare two default pools against a 30-connection budget before adding administrative clients. A configured ceiling does not establish actual concurrent usage.

Related · [Why did the product list change after checkout?](browser-cache.md)

---

Previous · [What survives when a cart creator leaves?](schema.md) · Next · [Will a deadlock repeat the checkout callback?](conflicts.md)
