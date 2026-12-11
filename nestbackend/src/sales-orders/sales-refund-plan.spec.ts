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

describe('Sales refund amounts', () => {
  it('allocates cents so any sequence of split refunds adds up to the paid amount', () => {
    const first = planSalesRefund([item], one);
    const second = planSalesRefund([{ ...item, refundedQuantity: 1 }], one);
    const last = planSalesRefund([{ ...item, refundedQuantity: 2 }], one);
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
    const refund = planSalesRefund([
      { ...item, refundedQuantity: 1 },
      { ...item, id: 'line-2', quantity: 1, refundedQuantity: 1 },
    ]);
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
      planSalesRefund(sold, [{ salesOrderItemId: item.id, quantity: 2 }]),
    ).toThrow('Refund quantities');
    expect(() =>
      planSalesRefund(sold, [{ salesOrderItemId: 'line-2', quantity: 1 }]),
    ).toThrow('Refund quantities');
  });
});
