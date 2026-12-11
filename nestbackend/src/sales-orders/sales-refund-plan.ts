import { BadRequestException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';

type SoldItem = {
  id: string;
  productId: string;
  quantity: number;
  refundedQuantity: number;
  lineTotal: Decimal;
};

type RequestedItem = { salesOrderItemId: string; quantity: number };

export function remainingSaleItems<
  T extends { quantity: number; refundedQuantity: number },
>(items: T[]) {
  return items.flatMap((item) => {
    const quantity = item.quantity - item.refundedQuantity;
    return quantity > 0 ? [{ ...item, quantity }] : [];
  });
}

function allocatedAmount(item: SoldItem, quantity: number) {
  // Round the cumulative amount so split refunds add up to the original line total.
  if (quantity === item.quantity) return item.lineTotal;
  return item.lineTotal
    .times(quantity)
    .div(item.quantity)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function planSalesRefund(sold: SoldItem[], requested?: RequestedItem[]) {
  const remaining = remainingSaleItems(sold);
  const selection =
    requested ??
    remaining.map(({ id, quantity }) => ({ salesOrderItemId: id, quantity }));
  if (!selection.length)
    throw new BadRequestException('This sale has no items left to refund');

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
    const amount = allocatedAmount(
      item,
      item.refundedQuantity + quantity,
    ).minus(allocatedAmount(item, item.refundedQuantity));
    return { salesOrderItemId, productId: item.productId, quantity, amount };
  });
  const units = items.reduce((sum, item) => sum + item.quantity, 0);
  return {
    items,
    units,
    amount: items.reduce((sum, item) => sum.plus(item.amount), new Decimal(0)),
    closesOrder:
      units === remaining.reduce((sum, item) => sum + item.quantity, 0),
  };
}
