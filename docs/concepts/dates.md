# Why does midnight change the report?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

The last hour of trading can fall on another UTC date. Branch performance resolves the store timezone and includes the requested last day by stopping at the next day boundary.

```mermaid
flowchart TD
    A["Store timezone"] --> B["Local day start"] --> C["Exclusive next day"]
```

## Follow the implementation

[branch-performance.ts · L58–70](../../nestbackend/src/statistics/branch-performance.ts#L58-L70)

```ts
  return { start, end: zonedNextDayStart(endDate, timeZone) };
}

export async function getBranchPerformance(
  db: PrismaService,
  query: BranchPerformanceQueryDto,
) {
  const timeZone = await resolveStoreTimezone(db, query.storeId);
  const { start, end } = branchPerformanceRange(
    query.startDate,
    query.endDate,
    timeZone,
  );
```

Sales reporting also converts dates before filtering. The common fallback is Asia/Bangkok. Order creation and refund events can still fall in different periods.

[sales-orders.service.ts · L606–617](../../nestbackend/src/sales-orders/sales-orders.service.ts#L606-L617)

```ts
  async report(query: SalesOrderReportQueryDto) {
    const timeZone = await resolveStoreTimezone(this.prisma, query.storeId);
    const start = zonedDayStart(query.startDate, timeZone);
    const end = zonedDayStart(query.endDate, timeZone);
    if (
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) ||
      end < start
    ) {
      throw new BadRequestException('Choose a valid order date range');
    }
    const endExclusive = zonedNextDayStart(query.endDate, timeZone);
```

## Check the outcome

Compare a one-day range with the following midnight. Expect that midnight only in the next period. Check the store selection before comparing exports.

Related · [Can an operator compare daily totals without replacing them?](rebuild.md)

---

Previous · [Can two stores share a reporting currency?](currency.md) · Next · [What goes into a downloaded sales file?](exports.md)
