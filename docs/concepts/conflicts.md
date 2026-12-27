# Will a deadlock repeat the checkout callback?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

PostgreSQL may abort one of two competing writers. The Prisma wrapper retries callback transactions while other transaction forms pass through.

```mermaid
flowchart TD
    A["Transaction conflict"] --> B["Bounded delay"] --> C["Retry or throw"]
```

## Follow the implementation

[prisma.service.ts · L39–54](../../nestbackend/src/prisma/prisma.service.ts#L39-L54)

```ts
    // Callers must keep outside effects, such as HTTP calls, out of the callback:
    // it runs again when PostgreSQL rolls it back because of a deadlock.
    const runTransaction = this.$transaction.bind(this) as (
      ...args: unknown[]
    ) => Promise<unknown>;
    this.$transaction = ((...args: unknown[]) =>
      typeof args[0] === 'function'
        ? retryTransaction(
            () => runTransaction(...args),
            (attempt) =>
              this.logger.warn(
                `Transaction conflict, retrying (attempt ${attempt})`,
              ),
          )
        : runTransaction(...args)) as typeof this.$transaction;
  }
```

Recognized conflicts allow up to four total attempts with randomized exponential delays. Keep external calls outside the callback because database rollback cannot recall an email.

[transaction-retry.ts · L26–39](../../nestbackend/src/prisma/transaction-retry.ts#L26-L39)

```ts
export async function retryTransaction<T>(
  run: () => Promise<T>,
  onRetry?: (attempt: number) => void,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS || !isTransactionConflict(error)) throw error;
      onRetry?.(attempt);
      // The random part stops the same transactions from colliding again.
      await delay(20 * 2 ** attempt * (0.5 + Math.random()));
    }
  }
```

## Check the outcome

Run npm.cmd --workspace nestbackend run test -- transaction-retry.spec.ts --runInBand at the root. Expect bounded retries and immediate failure for unrelated errors. The test simulates conflicts.

Related · [Will Redis downtime stop branch reports?](report-cache.md)

---

Previous · [How many database connections can a replica use?](connections.md) · Next · [Why did the product list change after checkout?](browser-cache.md)
