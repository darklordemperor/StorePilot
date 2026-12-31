import { PurchaseDecimal } from './purchase-totals';
import { weightedCost } from './purchase-cost';
import { deliveryStatus } from './receive-delivery';

describe('purchase receipt rules', () => {
  it('rounds the weighted cost once, including the half cent boundary', () => {
    expect(
      weightedCost(1, new PurchaseDecimal('1'), new PurchaseDecimal('1.01'), 1),
    ).toBe('1.01');
    expect(
      weightedCost(
        0,
        new PurchaseDecimal('99'),
        new PurchaseDecimal('3.29'),
        4,
      ),
    ).toBe('3.29');
  });
  it('checks the remaining quantity across all submitted lines', () => {
    const order = {
      status: 'ORDERED' as const,
      items: [{ productId: 'a', quantity: 3, receivedQuantity: 1 }],
    };
    const one = { productId: 'a', quantity: 1 };
    expect(deliveryStatus(order, [one])).toBe('PARTIALLY_RECEIVED');
    expect(deliveryStatus(order, [one, one])).toBe('RECEIVED');
    expect(() => deliveryStatus(order, [one, one, one])).toThrow(
      'remaining quantities',
    );
  });
});
