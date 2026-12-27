import { Decimal } from '@prisma/client/runtime/client';
import type { Prisma } from '../generated/prisma/client';

type Money = Prisma.Decimal | string | number;

/**
 * The part of an amount from this sale that is not tax. A refund gives back
 * the same share of tax as the sale had. Round only the final total.
 */
export function withoutTax(
  amount: Money,
  sale: { totalAmount: Money; taxAmount: Money },
): Decimal {
  const total = new Decimal(sale.totalAmount);
  if (total.lte(0)) return new Decimal(amount);
  return new Decimal(amount).mul(total.sub(sale.taxAmount)).div(total);
}
