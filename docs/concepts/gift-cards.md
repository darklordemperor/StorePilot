# What part of a split payment uses stored value?

[README](../../README.md) · [Walkthrough](../concepts.md) · At the register

A customer pays 40 by gift card and 60 in cash. Only the gift portion belongs against the card balance.

```mermaid
flowchart TD
    A["Payment rows"] --> B["Gift portion"] --> C["Locked balance check"]
```

## Follow the implementation

[sales-orders.service.ts · L523–530](../../nestbackend/src/sales-orders/sales-orders.service.ts#L523-L530)

```ts
    const giftCardTender = sale.payments
      .filter((payment) => payment.method === PaymentMethod.GIFT_CARD)
      .reduce((sum, payment) => sum.plus(payment.amount), new Decimal(0));
    const giftCardAmount = sale.payments.length
      ? Decimal.min(giftCardTender, total)
      : sale.paymentMethod === PaymentMethod.GIFT_CARD
        ? total
        : new Decimal(0);
```

The redemption path checks the current card state, expiry and available funds inside checkout. A balance displayed earlier can change.

[sales-orders.service.ts · L999–1013](../../nestbackend/src/sales-orders/sales-orders.service.ts#L999-L1013)

```ts
    const card = await tx.giftCard.findUnique({ where: { id: giftCardId } });
    if (!card?.isActive) {
      throw new NotFoundException('The gift card for this sale is not active');
    }
    if (card.expiresAt && card.expiresAt < new Date()) {
      throw new BadRequestException(`Gift card ${card.code} has expired`);
    }
    const balance = new Decimal(card.balance);
    const charge = amount.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    if (balance.lessThan(charge)) {
      throw new BadRequestException(
        `Insufficient gift card balance (available: ${balance.toFixed(2)})`,
      );
    }
    await tx.giftCard.update({
```

## Check the outcome

Follow the amount into redemption and compare against a balance of 39. Expect rejection and transaction rollback.

Related · [What happens to split payments after a draft edit?](draft-payments.md)

---

Previous · [How much can points reduce the bill?](discounts.md) · Next · [Can a cashier return the same item twice?](refunds.md)
