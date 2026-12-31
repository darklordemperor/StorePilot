import { SalesOrderStatus } from '../generated/prisma/enums';
import { saleAction } from './sale-transition';

const states = ['DRAFT', 'COMPLETED', 'CANCELLED', 'REFUNDED'] as const;
const matrix = [
  ['edit', 'complete', 'discard', 'reject'],
  ['reject', 'edit', 'cancel', 'refund'],
  ['reject', 'reject', 'edit', 'reject'],
  ['reject', 'reject', 'reject', 'edit'],
];

describe('sale lifecycle', () => {
  it('covers all persisted states', () => {
    expect(Object.values(SalesOrderStatus).sort()).toEqual([...states].sort());
  });
  states.forEach((from, row) => {
    states.forEach((to, col) => {
      it(from + ' to ' + to, () => {
        const expected = matrix[row][col];
        if (expected === 'reject')
          expect(() => saleAction(from, to)).toThrow(
            'Invalid status transition',
          );
        else expect(saleAction(from, to)).toBe(expected);
      });
    });
  });
});
