import {
  aggregateStockItems,
  requireCurrentSnapshot,
  requireMovementQuantity,
} from './stock-rules';

describe('inventory rules without persistence', () => {
  it('combines repeated rows in stable lock order', () => {
    const a = { productId: 'a', quantity: 2 };
    const b = { productId: 'b', quantity: 1 };
    expect(aggregateStockItems([b, a, a])).toEqual([
      ['a', 4],
      ['b', 1],
    ]);
    expect(() => aggregateStockItems([a, { ...b, quantity: 0 }])).toThrow();
  });
  it('allows an adjustment to zero but never a negative target or zero sale', () => {
    expect(() => requireMovementQuantity('ADJUSTMENT', 0)).not.toThrow();
    expect(() => requireMovementQuantity('ADJUSTMENT', -1)).toThrow();
    expect(() => requireMovementQuantity('SALE', 0)).toThrow();
  });
  it('detects intervening movements even if the balance returns to the same value', () => {
    const line = { productId: 'a', expected: 3, movementCount: 1 };
    expect(() => requireCurrentSnapshot([line], [line])).not.toThrow();
    expect(() => requireCurrentSnapshot([line], [])).toThrow();
    expect(() =>
      requireCurrentSnapshot([line], [{ ...line, movementCount: 3 }]),
    ).toThrow();
  });
});
