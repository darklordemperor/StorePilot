# Does a supplier return reduce profit like damage?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

A branch sends back a defective box and discards an expired one. The movement report groups reasons and values units at recorded cost. Missing cost contributes zero.

```mermaid
flowchart TD
    A["Reasoned movement"] --> B["Value at recorded cost"] --> C["Profit filter"]
```

## Follow the implementation

[stock-losses.ts · L29–40](../../nestbackend/src/stock-movements/stock-losses.ts#L29-L40)

```ts
    SELECT m."reason", p."id" AS "productId", p."name" AS product, p."sku",
      SUM(m."quantity")::int AS units,
      SUM(m."quantity" * COALESCE(m."unitCost", 0))::numeric(18, 2)::text AS value
    FROM "StockMovement" m
    JOIN "Branch" b ON b."id" = m."branchId"
    JOIN "Product" p ON p."id" = m."productId"
    WHERE m."reason" IS NOT NULL
      AND m."createdAt" >= ${start.toISOString()}::timestamptz AT TIME ZONE 'UTC'
      AND m."createdAt" < ${end.toISOString()}::timestamptz AT TIME ZONE 'UTC'
      AND (${query.storeId ?? null}::text IS NULL OR b."storeId" = ${query.storeId ?? null})
      AND (${query.branchId ?? null}::text IS NULL OR b."id" = ${query.branchId ?? null})
    GROUP BY m."reason", p."id"
```

The profit calculation distinguishes damage, expiry and loss from supplier returns. A creditable return can appear in movement history without being charged as shrinkage.

[branch-performance.ts · L13–17](../../nestbackend/src/statistics/branch-performance.ts#L13-L17)

```ts
export const writtenOffReasons: StockMovementReason[] = [
  'DAMAGED',
  'EXPIRED',
  'LOST',
];
```

## Check the outcome

Compare two units at 15 with a missing-cost row. Expect 30 for the priced pair. Investigate missing costs before treating a zero value as harmless.

Related · [What survives when a cart creator leaves?](schema.md)

---

Previous · [Can an operator compare daily totals without replacing them?](rebuild.md) · Next · [Who changed this order?](activity.md)
