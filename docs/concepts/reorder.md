# When should the store hear about low stock?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

A sale drops stock from six to five at a minimum of five. The threshold crossing matters because subsequent sales below five should not repeat the same warning.

```mermaid
flowchart TD
    A["Cross minimum"] --> B["Queue with stock write"] --> C["Notify store"]
```

## Follow the implementation

[low-stock.service.ts · L66–73](../../nestbackend/src/inventory/low-stock.service.ts#L66-L73)

```ts
    );
    for (const { productId, quantity, product } of balances) {
      const minimum = rules.get(productId) ?? DEFAULT_MINIMUM;
      const before = quantity + units.get(productId)!;
      if (quantity > minimum || before <= minimum) continue;
      const job: LowStockJob = {
        storeId: product.storeId,
        branchId,
```

The queue receives the transaction client. The handler later dispatches webhooks and a live event. A delayed worker can leave the shelf low before anyone hears.

[low-stock.service.ts · L80–92](../../nestbackend/src/inventory/low-stock.service.ts#L80-L92)

```ts
      await this.jobQueue.enqueue(
        LOW_STOCK_JOB,
        job,
        { name: `low-stock:${product.sku}` },
        tx,
      );
    }
  }

  private async announce({ storeId, ...payload }: LowStockJob) {
    await this.webhooks.dispatch(storeId, 'LOW_STOCK', payload);
    this.events.emit(storeId, 'LOW_STOCK', payload);
  }
```

## Check the outcome

Compare six to five with five to four. Only the first qualifies. Check current balances before generating a purchase order.

Related · [Which month gets a late refund?](tax.md)

---

Previous · [What if a delivery arrives in two vans?](receiving.md) · Next · [Why did the drawer close short?](drawer.md)
