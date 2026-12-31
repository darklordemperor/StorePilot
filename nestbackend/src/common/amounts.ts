import { Decimal } from '@prisma/client/runtime/client';

export function roundMoney(value: Decimal) {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

// Keep precision until the caller reaches the business rounding boundary.
export function percentageOf(base: Decimal, rate: Decimal | number) {
  return base.mul(rate).div(100);
}

export function cappedDiscount(subtotal: Decimal, discount: Decimal) {
  return Decimal.min(roundMoney(subtotal), roundMoney(discount));
}

export function saleTax(taxable: Decimal, rate: number, inclusive: boolean) {
  const tax = inclusive
    ? taxable.mul(rate).div(new Decimal(100).plus(rate))
    : percentageOf(taxable, rate);
  return roundMoney(tax);
}
