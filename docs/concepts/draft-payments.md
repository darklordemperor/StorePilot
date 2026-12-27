# What happens to split payments after a draft edit?

[README](../../README.md) · [Walkthrough](../concepts.md) · At the register

A manager removes an item after entering two tenders. Secondary payments consume up to the remaining total and the main tender absorbs the balance.

```mermaid
flowchart TD
    A["Reprice draft"] --> B["Rebalance tender"] --> C["Update changed rows"]
```

## Follow the implementation

[draft-payments.ts · L21–35](../../nestbackend/src/sales-orders/draft-payments.ts#L21-L35)

```ts
  const main =
    payments.find((payment) => payment.method === mainMethod) ?? payments[0];
  let remaining = total;
  const others = new Map<string, Decimal>();
  for (const payment of payments) {
    if (payment === main) continue;
    const amount = Decimal.min(payment.amount, remaining);
    others.set(payment.id, amount);
    remaining = remaining.minus(amount);
  }
  return payments.map((payment) => ({
    ...payment,
    amount: others.get(payment.id) ?? remaining,
  }));
}
```

The transaction reads the saved split and updates changed amounts. Editing a draft is separate from redeeming a gift card at completion.

[draft-payments.ts · L43–56](../../nestbackend/src/sales-orders/draft-payments.ts#L43-L56)

```ts
  const payments = await tx.salesOrderPayment.findMany({
    where: { salesOrderId: draft.id },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const balanced = splitPaymentAmounts(
    payments,
    draft.paymentMethod,
    new Decimal(total),
  );
  for (const [index, { id, amount }] of balanced.entries()) {
    if (amount.equals(payments[index].amount)) continue;
    await tx.salesOrderPayment.update({ where: { id }, data: { amount } });
  }
  return balanced;
```

## Check the outcome

Trace a revised total below the secondary payment. Expect the secondary amount to be capped and the main remainder to reach zero. Verify payment details before approval.

Related · [Where does a product picture go?](media.md)

---

Previous · [Can a cashier return the same item twice?](refunds.md) · Next · [What can someone with a receipt link see?](digital-receipts.md)
