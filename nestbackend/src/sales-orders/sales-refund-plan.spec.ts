import { Decimal } from '@prisma/client/runtime/client';
import { planSalesRefund } from './sales-refund-plan';

const item = {
  id: 'line-1',
  productId: 'product-1',
  quantity: 3,
  refundedQuantity: 0,
  lineTotal: new Decimal('10.00'),
};
const one = [{ salesOrderItemId: item.id, quantity: 1 }];
const sale = (total: string, refunded = '0') => ({
  totalAmount: new Decimal(total),
  refundedAmount: new Decimal(refunded),
});

describe('Sales refund amounts', () => {
  it('allocates cents so any sequence of split refunds adds up to the paid amount', () => {
    const first = planSalesRefund([item], sale('10'), one);
    const second = planSalesRefund(
      [{ ...item, refundedQuantity: 1 }],
      sale('10', '3.33'),
      one,
    );
    const last = planSalesRefund(
      [{ ...item, refundedQuantity: 2 }],
      sale('10', '6.67'),
      one,
    );
    expect([
      first.amount.toFixed(2),
      second.amount.toFixed(2),
      last.amount.toFixed(2),
    ]).toEqual(['3.33', '3.34', '3.33']);
    expect(first.closesOrder).toBe(false);
    expect(last.closesOrder).toBe(true);
    expect(
      first.amount.plus(second.amount).plus(last.amount).eq(item.lineTotal),
    ).toBe(true);
  });

  it('only plans remaining lines for a full refund', () => {
    const refund = planSalesRefund(
      [
        { ...item, refundedQuantity: 1 },
        { ...item, id: 'line-2', quantity: 1, refundedQuantity: 1 },
      ],
      sale('20', '13.33'),
    );
    expect(refund.closesOrder).toBe(true);
    expect(refund.amount.toFixed(2)).toBe('6.67');
    expect(
      refund.items.map(({ salesOrderItemId, quantity }) => ({
        salesOrderItemId,
        quantity,
      })),
    ).toEqual([{ salesOrderItemId: item.id, quantity: 2 }]);
  });

  it('rejects quantities exceeding the remaining units and unknown sale line IDs', () => {
    const sold = [{ ...item, refundedQuantity: 2 }];
    expect(() =>
      planSalesRefund(sold, sale('10'), [
        { salesOrderItemId: item.id, quantity: 2 },
      ]),
    ).toThrow('Refund quantities');
    expect(() =>
      planSalesRefund(sold, sale('10'), [
        { salesOrderItemId: 'line-2', quantity: 1 },
      ]),
    ).toThrow('Refund quantities');
  });

  it('refunds what the customer paid after a discount, not the list price', () => {
    const first = planSalesRefund([item], sale('5.00'), one);
    expect(first.amount.toFixed(2)).toBe('1.67');
    expect(first.keptShare.toFixed(4)).toBe('0.6667');
    const rest = planSalesRefund(
      [{ ...item, refundedQuantity: 1 }],
      sale('5.00', '1.67'),
    );
    expect(rest.amount.toFixed(2)).toBe('3.33');
    expect(rest.keptShare.toNumber()).toBe(0);
  });

  it('never refunds more than is left when an older refund paid the list price', () => {
    const sold = [
      { ...item, quantity: 2, refundedQuantity: 1 },
      { ...item, id: 'line-2', quantity: 1 },
    ];
    const plan = planSalesRefund(sold, sale('10', '8'));
    expect(plan.amount.toFixed(2)).toBe('2.00');
    expect(plan.items.every(({ amount }) => amount.gte(0))).toBe(true);
    expect(planSalesRefund(sold, sale('10', '12')).amount.toNumber()).toBe(0);
  });

  it('plans a free sale without dividing by zero', () => {
    const free = [{ ...item, lineTotal: new Decimal(0) }];
    expect(planSalesRefund(free, sale('0'), one).amount.toNumber()).toBe(0);
  });
});

it('rejects duplicate lines, zero, fractional and negative quantities inside the planner', () => {
  for (const lines of [
    [...one, ...one],
    ...[0, -1, 1.5].map((quantity) => [{ ...one[0], quantity }]),
  ]) {
    expect(() => planSalesRefund([item], sale('10'), lines)).toThrow();
  }
});
