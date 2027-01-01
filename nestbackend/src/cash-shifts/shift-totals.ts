import { Decimal } from '@prisma/client/runtime/client';
import type { Prisma } from '../generated/prisma/client';
import { CashShiftStatus, PaymentMethod } from '../generated/prisma/enums';

type Money = Prisma.Decimal | string | number;

export interface ShiftOrder {
  paymentMethod: PaymentMethod;
  discountAmount: Money;
  taxAmount: Money;
  totalAmount: Money;
  refundedAmount: Money;
  completedAt: Date | null;
  cancelledAt: Date | null;
  payments: { method: PaymentMethod; amount: Money }[];
  refunds: { amount: Money; toGiftCard: boolean; createdAt: Date }[];
}

/** Closed shifts whose cash did not match and that no one has looked into. */
export const unreviewedVariance = {
  status: CashShiftStatus.CLOSED,
  variance: { not: 0 },
  reviewedAt: null,
} satisfies Prisma.CashShiftWhereInput;

export const shiftOrderSelect = {
  paymentMethod: true,
  discountAmount: true,
  taxAmount: true,
  totalAmount: true,
  refundedAmount: true,
  completedAt: true,
  cancelledAt: true,
  payments: { select: { method: true, amount: true } },
  refunds: {
    select: { amount: true, toGiftCard: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.SalesOrderSelect;

/** Orders that brought in or gave back money during the shift. */
export function shiftOrdersWhere(
  branchId: string,
  start: Date,
  end: Date,
): Prisma.SalesOrderWhereInput {
  const during = { gte: start, lte: end };
  return {
    branchId,
    completedAt: { not: null },
    OR: [
      { completedAt: during },
      { cancelledAt: during },
      { refunds: { some: { createdAt: during } } },
    ],
  };
}

const zero = new Decimal(0);

function paymentsByMethod(order: ShiftOrder, total: Decimal) {
  const paid = new Map<PaymentMethod, Decimal>();
  for (const { method, amount } of order.payments.length
    ? order.payments
    : [{ method: order.paymentMethod, amount: total }]) {
    paid.set(method, (paid.get(method) ?? zero).add(amount));
  }
  return paid;
}

/**
 * Sales, refunds and cancellations count in the shift in which they happened.
 * Money goes back in cash first, as far as the customer paid in cash.
 */
export function calculateShiftTotals(
  orders: ShiftOrder[],
  start: Date,
  end: Date,
) {
  const isDuring = (time: Date | null) =>
    time !== null && time >= start && time <= end;
  const byMethod: Record<PaymentMethod, Decimal> = {
    CASH: zero,
    CARD: zero,
    QR: zero,
    TRANSFER: zero,
    GIFT_CARD: zero,
  };
  let orderCount = 0;
  let grossSales = zero;
  let totalDiscounts = zero;
  let totalTax = zero;
  let totalRefunds = zero;

  for (const order of orders) {
    const total = new Decimal(order.totalAmount);
    const isSale = isDuring(order.completedAt);
    const isCancelled = isDuring(order.cancelledAt);
    // A sale made and cancelled in the same shift is as if it never happened.
    const isReported = !(isSale && isCancelled);

    const paid = paymentsByMethod(order, total);
    if (isSale) {
      for (const [method, amount] of paid) {
        byMethod[method] = byMethod[method].add(amount);
      }
      if (isReported) {
        orderCount += 1;
        grossSales = grossSales.add(total);
        totalDiscounts = totalDiscounts.add(order.discountAmount);
        totalTax = totalTax.add(order.taxAmount);
      }
    }

    const giveBack = (
      amount: Decimal,
      first: PaymentMethod,
      last: PaymentMethod | null,
      counts: boolean,
    ) => {
      const rank = (method: PaymentMethod) =>
        method === first ? 0 : method === last ? 2 : 1;
      const methods = [...paid.keys()].sort((a, b) => rank(a) - rank(b));
      let left = amount;
      for (const method of methods) {
        const part = Decimal.min(left, paid.get(method)!);
        left = left.sub(part);
        paid.set(method, paid.get(method)!.sub(part));
        if (counts) byMethod[method] = byMethod[method].sub(part);
      }
      if (counts && isReported) totalRefunds = totalRefunds.add(amount);
    };

    let unrefunded = total;
    // Sales refunded before refunds were recorded have no time of their own.
    const recorded = order.refunds.reduce(
      (sum, refund) => sum.add(refund.amount),
      zero,
    );
    const unrecorded = new Decimal(order.refundedAmount).sub(recorded);
    if (unrecorded.gt(0)) {
      unrefunded = unrefunded.sub(unrecorded);
      giveBack(unrecorded, 'CASH', 'GIFT_CARD', isSale);
    }
    for (const refund of order.refunds) {
      const amount = new Decimal(refund.amount);
      const counts = isDuring(refund.createdAt);
      unrefunded = unrefunded.sub(amount);
      if (!refund.toGiftCard) {
        giveBack(amount, 'CASH', 'GIFT_CARD', counts);
        continue;
      }
      if (!counts) continue;
      byMethod.GIFT_CARD = byMethod.GIFT_CARD.sub(amount);
      if (isReported) totalRefunds = totalRefunds.add(amount);
    }
    // Cancelling puts the gift card part back on the card first.
    if (isCancelled) giveBack(unrefunded, 'GIFT_CARD', null, true);
  }

  return {
    orderCount,
    grossSales,
    totalDiscounts,
    totalTax,
    totalRefunds,
    byMethod,
  };
}
