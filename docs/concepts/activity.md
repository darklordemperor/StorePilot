# Who changed this order?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

An owner needs the original order reference when investigating a refund. The transaction records an actor, subject, human-readable label and amount.

```mermaid
flowchart TD
    A["Transaction writes activity"] --> B["Owner filters"] --> C["Newest first"]
```

## Follow the implementation

[record-activity.ts · L68–78](../../nestbackend/src/activity/record-activity.ts#L68-L78)

```ts
  return tx.activityEvent.create({
    data: {
      action,
      actorId,
      subjectId: sale.id,
      subjectLabel: sale.orderNumber,
      branchId: sale.branchId,
      amount: sale.totalAmount,
      createdAt,
    },
  });
```

The timeline sorts by timestamp and ID and asks for one extra record to calculate whether another page exists.

[activity.service.ts · L82–90](../../nestbackend/src/activity/activity.service.ts#L82-L90)

```ts
    const offset = query.offset ?? ((query.page ?? 1) - 1) * limit;
    const results = await this.prisma.activityEvent.findMany({
      where,
      skip: offset,
      take: limit + 1,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    return { events: results.slice(0, limit), hasMore: results.length > limit };
```

## Check the outcome

Trace a limit of 20 with 21 results. Expect 20 events and hasMore true. Check the order ledger separately because a timeline row cannot reconstruct every line.

Related · [How many database connections can a replica use?](connections.md)

---

Previous · [Does a supplier return reduce profit like damage?](losses.md) · Next · [What survives when a cart creator leaves?](schema.md)
