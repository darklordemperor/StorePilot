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

type SaleTotals = { totalAmount: Decimal; refundedAmount: Decimal };

const ZERO = new Decimal(0);

export function remainingSaleItems<
  T extends { quantity: number; refundedQuantity: number },
>(items: T[]) {
  return items.flatMap((item) => {
    const quantity = item.quantity - item.refundedQuantity;
    return quantity > 0 ? [{ ...item, quantity }] : [];
  });
}

/** What the customer paid for `quantity` units, after the order's discount and tax. */
function paidAmount(
  item: SoldItem,
  quantity: number,
  gross: Decimal,
  total: Decimal,
) {
  if (gross.lte(0)) return ZERO;
  // Round the cumulative amount so split refunds add up to the original line total.
  return new Decimal(item.lineTotal)
    .times(quantity)
    .times(total)
    .div(gross.times(item.quantity))
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Moves the rounding difference onto the last lines without making any negative. */
function settleTo<T extends { amount: Decimal }>(items: T[], target: Decimal) {
  let difference = target.minus(
    items.reduce((sum, item) => sum.plus(item.amount), ZERO),
  );
  for (const item of [...items].reverse()) {
    if (difference.isZero()) return;
    const amount = Decimal.max(0, item.amount.plus(difference));
    difference = difference.minus(amount.minus(item.amount));
    item.amount = amount;
  }
}

export function planSalesRefund(
  sold: SoldItem[],
  sale: SaleTotals,
  requested?: RequestedItem[],
) {
  const remaining = remainingSaleItems(sold);
  const selection =
    requested ??
    remaining.map(({ id, quantity }) => ({ salesOrderItemId: id, quantity }));
  if (!selection.length)
    throw new BadRequestException('This sale has no items left to refund');

  const total = new Decimal(sale.totalAmount);
  if (total.lt(0) || new Decimal(sale.refundedAmount).lt(0)) {
    throw new BadRequestException('Invalid sale or refund balance');
  }
  const gross = sold.reduce((sum, item) => sum.plus(item.lineTotal), ZERO);
  const soldById = new Map(sold.map((item) => [item.id, item]));
  const seen = new Set<string>();
  const items = selection.map(({ salesOrderItemId, quantity }) => {
    const item = soldById.get(salesOrderItemId);
    if (
      !item ||
      seen.has(salesOrderItemId) ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      item.refundedQuantity < 0 ||
      quantity > item.quantity - item.refundedQuantity
    ) {
      throw new BadRequestException({
        code: 'REFUND_QUANTITY_UNAVAILABLE',
        message:
          'Refund quantities must be within the unrefunded quantities on this sale.',
      });
    }
    seen.add(salesOrderItemId);
    const amount = paidAmount(
      item,
      item.refundedQuantity + quantity,
      gross,
      total,
    ).minus(paidAmount(item, item.refundedQuantity, gross, total));
    return { salesOrderItemId, productId: item.productId, quantity, amount };
  });
  const units = items.reduce((sum, item) => sum + item.quantity, 0);
  const closesOrder =
    units === remaining.reduce((sum, item) => sum + item.quantity, 0);

  const unrefunded = Decimal.max(0, total.minus(sale.refundedAmount));
  const planned = items.reduce((sum, item) => sum.plus(item.amount), ZERO);
  settleTo(items, closesOrder ? unrefunded : Decimal.min(planned, unrefunded));

  const refundedNow = new Map(
    items.map((item) => [item.salesOrderItemId, item.quantity]),
  );
  const keptValue = sold.reduce(
    (sum, item) =>
      sum.plus(
        new Decimal(item.lineTotal)
          .times(
            item.quantity -
              item.refundedQuantity -
              (refundedNow.get(item.id) ?? 0),
          )
          .div(item.quantity),
      ),
    ZERO,
  );

  return {
    items,
    units,
    amount: items.reduce((sum, item) => sum.plus(item.amount), ZERO),
    closesOrder,
    /** Share of the sale's value (0 to 1) the customer still keeps. */
    keptShare: closesOrder || gross.lte(0) ? ZERO : keptValue.div(gross),
  };
}
