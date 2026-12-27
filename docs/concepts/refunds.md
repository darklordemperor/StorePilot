# Can a cashier return the same item twice?

[README](../../README.md) · [Walkthrough](../concepts.md) · At the register

A customer brings back one of two units. The refund endpoint requires a manager or owner even when a cashier made the original sale.

```mermaid
flowchart TD
    A["Manager request"] --> B["Remaining units"] --> C["Refund plan"]
```

## Follow the implementation

[sales-orders.controller.ts · L141–147](../../nestbackend/src/sales-orders/sales-orders.controller.ts#L141-L147)

```ts
  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Post(':id/refunds')
  @ApiOperation({
    summary:
      'Refund selected sale line quantities and return them to branch stock',
  })
```

The plan considers remaining items before accepting quantities. A partial return leaves fewer refundable units for the next request.

[sales-refund-plan.ts · L64–81](../../nestbackend/src/sales-orders/sales-refund-plan.ts#L64-L81)

```ts
    remaining.map(({ id, quantity }) => ({ salesOrderItemId: id, quantity }));
  if (!selection.length)
    throw new BadRequestException('This sale has no items left to refund');

  const total = new Decimal(sale.totalAmount);
  const gross = sold.reduce((sum, item) => sum.plus(item.lineTotal), ZERO);
  const soldById = new Map(sold.map((item) => [item.id, item]));
  const items = selection.map(({ salesOrderItemId, quantity }) => {
    const item = soldById.get(salesOrderItemId);
    if (!item || quantity > item.quantity - item.refundedQuantity) {
      throw new BadRequestException({
        code: 'REFUND_QUANTITY_UNAVAILABLE',
        message:
          'Refund quantities must be within the unrefunded quantities on this sale.',
      });
    }
    const amount = paidAmount(
      item,
```

## Check the outcome

Trace an empty remainder and expect rejection. After a timeout inspect existing refund lines before trying again.

Related · [What can someone with a receipt link see?](digital-receipts.md)

---

Previous · [What part of a split payment uses stored value?](gift-cards.md) · Next · [What happens to split payments after a draft edit?](draft-payments.md)
