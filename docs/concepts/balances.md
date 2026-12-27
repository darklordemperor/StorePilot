# What if two tills sell the last box?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

A kit can consume several component SKUs. The order service expands the kit and passes its transaction to inventory.

```mermaid
flowchart TD
    A["Expand bundles"] --> B["Conditional decrement"] --> C["Commit or roll back"]
```

## Follow the implementation

[sales-orders.service.ts · L499–507](../../nestbackend/src/sales-orders/sales-orders.service.ts#L499-L507)

```ts
    const stockItems = await this.expandBundleStockItems(tx, sale.items);
    await this.inventoryDomainService.deductStockBatch(
      tx,
      stockItems,
      sale.branchId,
      sale.id,
      actorId,
      stockNote,
    );
```

The update requires stock at least equal to the requested quantity. If another sale consumed the last box, zero matching rows triggers an exception.

[inventory-domain.service.ts · L533–542](../../nestbackend/src/inventory/inventory-domain.service.ts#L533-L542)

```ts
    const { count } = await tx.inventoryStock.updateMany({
      where: { productId, branchId, quantity: { gte: quantity } },
      data: { quantity: { decrement: quantity } },
    });

    if (count === 0) {
      throw new BadRequestException(
        'Insufficient stock to complete operation. Stock may have been modified concurrently.',
      );
    }
```

## Check the outcome

Compare one unit on hand against two requested. Expect failure before the transaction commits. This predicate alone does not measure lock contention.

Related · [What if someone sells during a count?](counts.md)

---

Previous · [Can a discontinued product come back?](archive.md) · Next · [Why keep movements beside stock balances?](ledger.md)
