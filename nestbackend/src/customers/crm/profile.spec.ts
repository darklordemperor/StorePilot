import { Decimal } from '@prisma/client/runtime/client';
import { summarize } from './profile';
it('nets discounts already included in totals, tax, refunds and returned units once', () => {
  const order = {
    status: 'COMPLETED',
    totalAmount: new Decimal(214),
    taxAmount: new Decimal(14),
    refundedAmount: new Decimal(107),
    items: [
      {
        quantity: 2,
        refundedQuantity: 1,
        unitCost: new Decimal('60.05'),
        product: { sku: 'T', category: { name: 'Tea' } },
      },
    ],
  };
  expect(summarize([order, { ...order, status: 'REFUNDED' }], 90)).toEqual({
    count: 1,
    average: '107.00',
    per30: 0.33,
    profit: '39.95',
    retained: '107.00',
    products: [{ name: 'T', units: 1 }],
    categories: [{ name: 'Tea', units: 1 }],
  });
  expect(summarize([], 30).average).toBeNull();
});
