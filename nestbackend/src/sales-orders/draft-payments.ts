import { Decimal } from '@prisma/client/runtime/client';
import type { Prisma } from '../generated/prisma/client';
import type { PaymentMethod } from '../generated/prisma/enums';

interface DraftPayment {
  id: string;
  method: PaymentMethod;
  amount: Decimal;
}

/**
 * Makes split payments add up to `total`. Like on the order form, the main
 * method pays whatever the others leave over, and the others keep their amount
 * unless it is more than the whole order.
 */
export function splitPaymentAmounts<T extends DraftPayment>(
  payments: T[],
  mainMethod: PaymentMethod,
  total: Decimal,
): T[] {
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

/** Saves new split payment amounts after a draft's total changed. */
export async function rebalanceDraftPayments(
  tx: Prisma.TransactionClient,
  draft: { id: string; paymentMethod: PaymentMethod },
  total: Decimal | number,
) {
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
}
