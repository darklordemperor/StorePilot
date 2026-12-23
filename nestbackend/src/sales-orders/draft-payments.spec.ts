import { Decimal } from '@prisma/client/runtime/client';
import { splitPaymentAmounts } from './draft-payments';

describe('splitPaymentAmounts', () => {
  const pay = (
    id: string,
    method: 'CASH' | 'CARD' | 'GIFT_CARD',
    n: number,
  ) => ({
    id,
    method,
    amount: new Decimal(n),
  });
  const amounts = (total: number, main: 'CASH' | 'CARD' = 'CASH') =>
    splitPaymentAmounts(
      [pay('a', 'GIFT_CARD', 30), pay('b', 'CASH', 70), pay('c', 'CARD', 20)],
      main,
      new Decimal(total),
    ).map(({ amount }) => amount.toNumber());

  it('gives the difference to the main method', () => {
    expect(amounts(200)).toEqual([30, 150, 20]);
    expect(amounts(120.5, 'CARD')).toEqual([30, 70, 20.5]);
  });

  it('never charges more than the total', () => {
    expect(amounts(40)).toEqual([30, 0, 10]);
    expect(amounts(0)).toEqual([0, 0, 0]);
  });
});
