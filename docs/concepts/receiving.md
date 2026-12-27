# What if a delivery arrives in two vans?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

Each physical delivery needs its own receipt ID. A network retry should keep the same ID and lines so an existing receipt can be recognized.

```mermaid
flowchart TD
    A["Receipt identity"] --> B["Quantity validation"] --> C["Weighted cost"]
```

## Follow the implementation

[purchase-orders.service.ts · L193–210](../../nestbackend/src/purchasing/purchase-orders.service.ts#L193-L210)

```ts
          items.map((item) => [item.productId, item.quantity]),
        );
        if (
          prior.purchaseOrderId !== id ||
          prior.items.length !== items.length ||
          prior.items.some(
            (item) => requested.get(item.productId) !== item.quantity,
          )
        ) {
          throw new ConflictException(
            'This receipt reference belongs to a different delivery',
          );
        }
        return this.findOne(id, tx);
      }

      const order = await tx.purchaseOrder.findUniqueOrThrow({
        where: { id },
```

Weighted average cost combines existing inventory value with received value. Ten units at 4 plus five at 7 give a new unit cost of 5.

[purchase-orders.service.ts · L385–395](../../nestbackend/src/purchasing/purchase-orders.service.ts#L385-L395)

```ts
      const currentOnHand = Math.max(stockSum._sum.quantity ?? 0, 0);
      const currentCost = new PurchaseTotal(product?.cost ?? 0);
      const nextCost =
        currentOnHand <= 0
          ? unitCost.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
          : currentCost
              .times(currentOnHand)
              .plus(unitCost.times(quantity))
              .dividedBy(currentOnHand + quantity)
              .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      await tx.product.update({
```

## Check the outcome

Compare the existing receipt branch with the cost formula. A changed retry can conflict. Check remaining units before entering the second van.

Related · [Why did the drawer close short?](drawer.md)

---

Previous · [Does approval move stock?](transfers.md) · Next · [When should the store hear about low stock?](reorder.md)
