# Can an operator compare daily totals without replacing them?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

An operator suspects the overview drifted from order history. The comparison runs inside a transaction and the apply flag controls locking and replacement.

```mermaid
flowchart TD
    A["Calculate differences"] --> B["Inspect apply flag"] --> C["Optional replacement"]
```

## Follow the implementation

[rebuild-statistics.ts · L94–99](../../nestbackend/src/statistics/rebuild-statistics.ts#L94-L99)

```ts
  return prisma.$transaction(
    async (tx) => {
      if (apply) {
        await tx.$executeRaw`LOCK TABLE "BusinessStatistic" IN SHARE ROW EXCLUSIVE MODE`;
      }
      const changes = await tx.$queryRaw<StatisticsChange[]>(comparison());
```

Applying the rebuild deletes and repopulates daily rows. The table lock can delay sales. The transaction timeout is ten minutes.

[rebuild-statistics.ts · L100–110](../../nestbackend/src/statistics/rebuild-statistics.ts#L100-L110)

```ts
      if (apply) {
        await tx.businessStatistic.deleteMany();
        await tx.$executeRaw`
          INSERT INTO "BusinessStatistic" ("id", "storeId", "date", ${columns})
          SELECT gen_random_uuid()::text, "storeId", "date", ${columns} FROM (${dailyTotals}) totals
        `;
      }
      return changes;
    },
    { timeout: 10 * 60_000 },
  );
```

## Check the outcome

Inspect both apply guards with false. Expect a change list without the replacement statements. Never use apply as a diagnostic shortcut.

Related · [Who changed this order?](activity.md)

---

Previous · [What goes into a downloaded sales file?](exports.md) · Next · [Does a supplier return reduce profit like damage?](losses.md)
