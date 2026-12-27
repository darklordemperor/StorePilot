# What if someone sells during a count?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

A team counts ten units just before checkout sells one. Applying ten unconditionally would recreate sold stock.

```mermaid
flowchart TD
    A["Snapshot"] --> B["Check later movements"] --> C["Recount or adjust"]
```

## Follow the implementation

[inventory-domain.service.ts · L381–389](../../nestbackend/src/inventory/inventory-domain.service.ts#L381-L389)

```ts
    // A brief branch lock waits for pending stock writes and prevents new writes until the snapshot commits.
    const [branch] = await tx.$queryRaw<Array<{ storeId: string }>>`
      SELECT "storeId" FROM "Branch" WHERE "id" = ${branchId} AND "archivedAt" IS NULL FOR NO KEY UPDATE
    `;
    if (!branch) throw new BadRequestException('Choose an active branch');

    const products = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Product"
      WHERE "id" = ANY(${productIds}::text[]) AND "storeId" = ${branch.storeId} AND "archivedAt" IS NULL
```

The reconciliation path checks for activity since the snapshot and can reject the count with STALE_STOCK_COUNT.

[inventory-domain.service.ts · L437–451](../../nestbackend/src/inventory/inventory-domain.service.ts#L437-L451)

```ts
    const current = new Map(snapshot.map((line) => [line.productId, line]));
    if (
      items.some(({ productId, expected, movementCount }) => {
        const now = current.get(productId);
        return (
          now?.expected !== expected || now.movementCount !== movementCount
        );
      })
    ) {
      throw new ConflictException({
        code: 'STALE_STOCK_COUNT',
        message:
          'Stock changed after this count started. Request a recount before adjusting stock.',
      });
    }
```

## Check the outcome

Follow the conflict before adjustment writes. Request a fresh count instead of resubmitting the same stale snapshot.

Related · [What if a delivery arrives in two vans?](receiving.md)

---

Previous · [Why keep movements beside stock balances?](ledger.md) · Next · [Does approval move stock?](transfers.md)
