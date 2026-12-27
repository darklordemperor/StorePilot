# Which month gets a late refund?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

A December sale refunded in January contributes separate events. Store timezone determines the month at the boundary.

```mermaid
flowchart TD
    A["Store local time"] --> B["Sale and return events"] --> C["Monthly tax"]
```

## Follow the implementation

[tax-report.ts · L34–40](../../nestbackend/src/statistics/tax-report.ts#L34-L40)

```ts
    ), event AS (
      SELECT "completedAt" AT TIME ZONE "timezone" AS at, 1 AS sold, "totalAmount" AS amount, 0 AS returned, share, untaxed
      FROM sale
      UNION ALL
      SELECT r."createdAt" AT TIME ZONE sale."timezone", 0, 0, r."amount", sale.share, sale.untaxed
      FROM "SalesRefund" r JOIN sale ON sale."id" = r."salesOrderId"
      UNION ALL
```

The query allocates tax using the original share and rounds monthly sums. Historical full refunds without rows use a fallback earlier in the query.

[tax-report.ts · L51–59](../../nestbackend/src/statistics/tax-report.ts#L51-L59)

```ts
    ), total AS (
      SELECT to_char(at, 'YYYY-MM') AS month, SUM(sold)::int AS sales,
        ROUND(SUM(amount * (1 - share)), 2) AS "salesAmount", ROUND(SUM(amount * share), 2) AS "salesTax",
        ROUND(SUM(returned * (1 - share)), 2) AS "returnsAmount", ROUND(SUM(returned * share), 2) AS "returnsTax",
        ROUND(COALESCE(SUM(amount - returned) FILTER (WHERE untaxed), 0), 2) AS "untaxedAmount"
      FROM event
      WHERE at >= make_date(${year}::int, 1, 1) AND at < make_date(${year}::int + 1, 1, 1)
      GROUP BY 1
    )
```

## Check the outcome

Trace a 110 sale containing 10 tax and a later 55 return. Expect 5 returned tax in the return month. Confirm the report year before reconciling.

Related · [Can two stores share a reporting currency?](currency.md)

---

Previous · [Why did the drawer close short?](drawer.md) · Next · [Why is profit below sales less cost?](profit.md)
