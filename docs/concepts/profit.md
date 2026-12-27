# Why is profit below sales less cost?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

A branch can sell well and still spend heavily on rent. The expense query supplies another input to branch results.

```mermaid
flowchart TD
    A["Net sales"] --> B["Deduct cost"] --> C["Subtract losses and spending"]
```

## Follow the implementation

[branch-performance.ts · L161–168](../../nestbackend/src/statistics/branch-performance.ts#L161-L168)

```ts
    ), expenses AS (
      SELECT e."branchId", COALESCE(SUM(e."amount"), 0) AS amount
      FROM "Expense" e
      JOIN branches b ON b."id" = e."branchId"
      CROSS JOIN bounds
      WHERE e."incurredAt" >= bounds."start" AND e."incurredAt" < bounds."end"
      GROUP BY e."branchId"
    ), losses AS (
```

Gross profit deducts cost of goods sold. Net profit also subtracts losses and expenses. Both depend on the chosen reporting window.

[branch-performance.ts · L190–197](../../nestbackend/src/statistics/branch-performance.ts#L190-L197)

```ts
    SELECT "id", "name", "archivedAt", "storeName", gross::text AS "grossSales", refunded::text AS refunds,
      cancelled::text AS cancellations, net::text AS "netSales", tax::text AS "taxCollected",
      cost::text AS cogs, (net - cost)::text AS "grossProfit",
      CASE WHEN net > 0 THEN ROUND((net - cost) / net * 100, 1)::text ELSE '0.0' END AS "grossMarginPct",
      lost::text AS "stockLosses", spent::text AS "operatingExpenses",
      (net - cost - lost - spent)::text AS "netProfit",
      "completedOrders", "knownStockUnits", "unknownStockProducts"
    FROM figures ORDER BY net DESC, "name", "id"
```

## Check the outcome

Compare net sales 500, cost 300, losses 10 and spending 50. Expect 140 net. Check branch assignments before comparing stores.

Related · [Why does midnight change the report?](dates.md)

---

Previous · [Which month gets a late refund?](tax.md) · Next · [Can two stores share a reporting currency?](currency.md)
