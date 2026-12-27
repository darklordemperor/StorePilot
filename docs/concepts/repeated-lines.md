# What if the same SKU appears twice?

[README](../../README.md) · [Walkthrough](../concepts.md) · At the register

Two lines contain two and three units of the same SKU. The service test expects one product lookup and both quantities passed to inventory.

```mermaid
flowchart TD
    A["Fetch one product"] --> B["Combine quantities"] --> C["Order stock locks"]
```

## Follow the implementation

[sales-orders.service.spec.ts · L256–269](../../nestbackend/src/sales-orders/sales-orders.service.spec.ts#L256-L269)

```ts
    expect(tx.product.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['prod-1'] } },
    });
    expect(inventoryDomainService.deductStockBatch).toHaveBeenCalledWith(
      tx,
      expect.arrayContaining([
        expect.objectContaining({ productId: 'prod-1', quantity: 2 }),
        expect.objectContaining({ productId: 'prod-1', quantity: 3 }),
      ]),
      'branch-1',
      'so-dup',
      'user-1',
      'Sales order SO-1003',
    );
```

Inventory adds the quantities per product and sorts product IDs so overlapping sales acquire locks consistently. Five units must be available for this SKU.

[inventory-domain.service.ts · L548–561](../../nestbackend/src/inventory/inventory-domain.service.ts#L548-L561)

```ts
    const quantities = new Map<string, number>();
    for (const { productId, quantity } of items) {
      if (quantity <= 0) {
        throw new BadRequestException(
          'Movement quantity must be greater than zero',
        );
      }
      quantities.set(productId, (quantities.get(productId) ?? 0) + quantity);
    }

    // Take stock row locks in the same order for overlapping multi-product sales.
    return [...quantities].sort(([first], [second]) =>
      first.localeCompare(second),
    );
```

## Check the outcome

Run npm.cmd --workspace nestbackend run test -- sales-orders.service.spec.ts --runInBand from the root. The mock verifies delegation. The inventory helper explains the aggregation beyond that mock.

Related · [What if two tills sell the last box?](balances.md)

---

Previous · [Why does a printed code differ from the label?](barcodes.md) · Next · [Can a discontinued product come back?](archive.md)
