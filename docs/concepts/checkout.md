# When is a sale final?

[README](../../README.md) · [Walkthrough](../concepts.md) · At the register

Omitting status requests a completed sale. Choosing DRAFT postpones completion, so a saved draft does not guarantee that stock will still be available.

```mermaid
flowchart TD
    A["Submit items"] --> B["Complete in transaction"] --> C["Publish after commit"]
```

## Follow the implementation

[sales-orders.service.ts · L182–186](../../nestbackend/src/sales-orders/sales-orders.service.ts#L182-L186)

```ts
        const status = dto.status ?? SalesOrderStatus.COMPLETED;
        const completedAt =
          status === SalesOrderStatus.COMPLETED
            ? await joinCashShift(tx, dto.branchId)
            : undefined;
```

Completion runs with the transaction client. Only a new completed sale takes the post-transaction notification branch.

[sales-orders.service.ts · L390–406](../../nestbackend/src/sales-orders/sales-orders.service.ts#L390-L406)

```ts
        await recordSaleActivity(
          tx,
          status === SalesOrderStatus.COMPLETED
            ? 'SALE_COMPLETED'
            : 'SALE_CREATED',
          userId,
          salesOrder,
          salesOrder.createdAt,
        );
        return { salesOrder, isNew: true };
      })
      .then(({ salesOrder, isNew }) => {
        if (isNew && salesOrder.status === SalesOrderStatus.COMPLETED) {
          this.emitSaleCompleted(dto.storeId, dto.branchId, salesOrder);
        }
        return salesOrder;
      });
```

## Check the outcome

Compare the two status checks. On a stock error reload quantities. On a network error reconcile by order before submitting again.

Related · [How much can points reduce the bill?](discounts.md)

---

Previous · [Can two registers resume one basket?](held-carts.md) · Next · [Did a double click sell twice?](retries.md)
