import type { PaymentMethod } from '../generated/prisma/enums';
import { calculateShiftTotals, type ShiftOrder } from './shift-totals';

describe('calculateShiftTotals', () => {
  const at = (hour: number) => new Date(Date.UTC(2026, 11, 6, hour));
  const [yesterday, start, during, later, end, tomorrow] = [
    -10, 8, 10, 12, 18, 30,
  ].map(at);

  const order = (extra: Partial<ShiftOrder> = {}): ShiftOrder => ({
    paymentMethod: 'CASH',
    discountAmount: 0,
    taxAmount: 0,
    totalAmount: 100,
    refundedAmount: 0,
    completedAt: during,
    cancelledAt: null,
    payments: [],
    refunds: [],
    ...extra,
  });
  const refund = (amount: number, createdAt: Date, toGiftCard = false) => ({
    amount,
    createdAt,
    toGiftCard,
  });
  const split = (...parts: [PaymentMethod, number][]) =>
    parts.map(([method, amount]) => ({ method, amount }));

  function totals(sale: ShiftOrder) {
    const { byMethod, grossSales, totalRefunds, orderCount } =
      calculateShiftTotals([sale], start, end);
    const methods = Object.entries(byMethod)
      .filter(([, amount]) => !amount.isZero())
      .map(([method, amount]) => [method, amount.toNumber()]);
    const paid = methods.reduce((sum, [, amount]) => sum + Number(amount), 0);
    // What came in per payment method always adds up to the net sales.
    expect(paid).toBe(grossSales.sub(totalRefunds).toNumber());
    return {
      orderCount,
      gross: grossSales.toNumber(),
      refunds: totalRefunds.toNumber(),
      ...(Object.fromEntries(methods) as Record<string, number>),
    };
  }

  it('takes a refund out of the shift that paid it, not the one that sold', () => {
    const sold = { completedAt: yesterday, refundedAmount: 30 };
    expect(totals(order({ ...sold, refunds: [refund(30, during)] }))).toEqual({
      orderCount: 0,
      gross: 0,
      refunds: 30,
      CASH: -30,
    });
    const refundedTomorrow = order({
      refundedAmount: 30,
      refunds: [refund(30, tomorrow)],
    });
    expect(totals(refundedTomorrow)).toMatchObject({ gross: 100, CASH: 100 });
  });

  it('leaves the cash in the drawer when a refund goes to a gift card', () => {
    const sale = order({
      refundedAmount: 40,
      refunds: [refund(40, later, true)],
    });
    expect(totals(sale)).toMatchObject({
      refunds: 40,
      CASH: 100,
      GIFT_CARD: -40,
    });
  });

  it('gives back cash first, up to what was paid in cash over all refunds', () => {
    const sale = order({
      paymentMethod: 'CARD',
      payments: split(['CARD', 60], ['CASH', 40]),
      completedAt: yesterday,
      refundedAmount: 70,
      refunds: [refund(30, yesterday), refund(40, during)],
    });
    expect(totals(sale)).toMatchObject({ refunds: 40, CASH: -10, CARD: -30 });
  });

  it('counts a cancelled sale once, or not at all in one shift', () => {
    expect(totals(order({ cancelledAt: later }))).toEqual({
      orderCount: 0,
      gross: 0,
      refunds: 0,
    });
    // The gift card part goes back to the card, and the rest in cash.
    const sale = order({
      payments: split(['CASH', 70], ['GIFT_CARD', 30]),
      completedAt: yesterday,
      cancelledAt: during,
      refundedAmount: 20,
      refunds: [refund(20, yesterday)],
    });
    expect(totals(sale)).toMatchObject({
      refunds: 80,
      CASH: -50,
      GIFT_CARD: -30,
    });
    expect(totals(order({ cancelledAt: tomorrow }))).toMatchObject({
      orderCount: 1,
      CASH: 100,
    });
  });

  it('keeps old refunds without a record in the shift of the sale', () => {
    expect(totals(order({ refundedAmount: 100 }))).toEqual({
      orderCount: 1,
      gross: 100,
      refunds: 100,
    });
    const old = order({ refundedAmount: 100, completedAt: yesterday });
    expect(totals({ ...old, refunds: [] })).toMatchObject({ refunds: 0 });
  });
});
