# How much can points reduce the bill?

[README](../../README.md) · [Walkthrough](../concepts.md) · At the register

A shopper cannot spend more points than the remaining merchandise value permits. Converting to cents before flooring avoids fractional points.

```mermaid
flowchart TD
    A["Subtotal"] --> B["Discount cap"] --> C["Tax calculation"]
```

## Follow the implementation

[sale-totals.ts · L16–17](../../nestbackend/src/sales-orders/sale-totals.ts#L16-L17)

```ts
  const cents = Math.round((subtotal - manualDiscount - promoDiscount) * 100);
  return Math.max(0, Math.floor(cents / Math.round(pointValue * 100)));
```

The calculator caps discounts and uses the store tax mode. Inclusive prices already contain tax. Exclusive prices add tax to the discounted base.

[sale-totals.ts · L31–47](../../nestbackend/src/sales-orders/sale-totals.ts#L31-L47)

```ts
  const discountAmount = Math.min(
    sale.subtotal,
    round(
      sale.manualDiscount +
        sale.promoDiscount +
        sale.pointsRedeemed * sale.pointValue,
    ),
  );
  const taxable = Math.max(0, round(sale.subtotal - discountAmount));
  const taxAmount = sale.taxInclusive
    ? round((taxable * sale.taxRate) / (100 + sale.taxRate))
    : round(taxable * (sale.taxRate / 100));
  return {
    subtotal: sale.subtotal,
    discountAmount,
    taxAmount,
    totalAmount: sale.taxInclusive ? taxable : round(taxable + taxAmount),
```

## Check the outcome

Trace 100 less 10 at an exclusive 10 percent rate. Expect 9 tax and 99 total. Do not add that tax twice for inclusive prices.

Related · [Can a cashier return the same item twice?](refunds.md)

---

Previous · [Did a double click sell twice?](retries.md) · Next · [What part of a split payment uses stored value?](gift-cards.md)
