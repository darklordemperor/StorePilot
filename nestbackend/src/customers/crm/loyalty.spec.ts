import { Decimal } from '@prisma/client/runtime/client';
import { tier, benefits } from './loyalty';
it('uses retained spend thresholds and no negative point liabilities', () => {
  expect(['999.99', '1000', '5000', '10000'].map(tier)).toEqual([
    'BRONZE',
    'SILVER',
    'GOLD',
    'PLATINUM',
  ]);
  expect(benefits(-2, 0, 0, new Decimal(1), null)).toMatchObject({
    redemption: null,
    expirable: 0,
    liability: '0.00',
  });
});
it('requires 365 full days and values points at current terms', () => {
  const day = 86400000;
  const check = (now: number) =>
    benefits(75, 100, 25, new Decimal('0.15'), new Date(0), now);
  expect(check(day * 365 - 1).expirable).toBe(0);
  expect(check(day * 365)).toMatchObject({
    liability: '11.25',
    redemption: 25,
    expirable: 75,
  });
});
