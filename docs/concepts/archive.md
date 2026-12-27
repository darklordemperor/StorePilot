# Can a discontinued product come back?

[README](../../README.md) · [Walkthrough](../concepts.md) · At the register

A buyer tries to archive a seasonal product with stock still due. Outstanding purchase lines can prevent archival so the delivery can still be received.

```mermaid
flowchart TD
    A["Check open deliveries"] --> B["Archive"] --> C["Restore active product"]
```

## Follow the implementation

[products.service.ts · L351–364](../../nestbackend/src/products/products.service.ts#L351-L364)

```ts
            receivedQuantity: { lt: tx.purchaseOrderLine.fields.quantity },
          },
          select: { productId: true },
        });
        if (outstanding) {
          throw new ConflictException(
            'Receive outstanding purchase quantities before archiving this product',
          );
        }
      }
      const product = await tx.product.findUniqueOrThrow({ where: { id } });
      if (archived.count) {
        await recordCatalogArchiveActivity(
          tx,
```

Restoring sets archivedAt to null and activates the existing record. The activity write depends on an actual change.

[products.service.ts · L378–387](../../nestbackend/src/products/products.service.ts#L378-L387)

```ts
  restore(id: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const restored = await tx.product.updateMany({
        where: { id, archivedAt: { not: null } },
        data: { archivedAt: null, isActive: true },
      });
      const product = await tx.product.findUniqueOrThrow({ where: { id } });
      if (restored.count) {
        await recordCatalogArchiveActivity(tx, 'PRODUCT_RESTORED', actorId, {
          id: product.id,
```

## Check the outcome

Compare the conditional update with a second restore. Expect no second restoration activity when nothing changed. Recheck selling price before putting it back on display.

Related · [Why keep movements beside stock balances?](ledger.md)

---

Previous · [What if the same SKU appears twice?](repeated-lines.md) · Next · [What if two tills sell the last box?](balances.md)
