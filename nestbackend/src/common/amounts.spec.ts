import { Decimal } from '@prisma/client/runtime/client';
import { roundMoney, percentageOf, cappedDiscount, saleTax } from './amounts';
import { businessRange } from './timezone';

describe('business boundaries', () => {
  it.each([
    ['1.005', '1.01'],
    ['-1.005', '-1.01'],
    ['0', '0.00'],
  ])('rounds %s half up', (value, expected) => {
    expect(roundMoney(new Decimal(value)).toFixed(2)).toBe(expected);
  });
  it('caps discounts and separates inclusive from exclusive tax', () => {
    const amount = new Decimal(107);
    expect(cappedDiscount(amount, percentageOf(amount, 120)).toNumber()).toBe(
      107,
    );
    expect(saleTax(amount, 7, true).toNumber()).toBe(7);
    expect(saleTax(amount, 7, false).toNumber()).toBe(7.49);
    expect(saleTax(amount, 0, true).toNumber()).toBe(0);
  });
  it('includes February 29 in Bangkok and rejects a non-leap day', () => {
    expect(businessRange('2024-02-29', '2024-02-29', 'Asia/Bangkok')).toEqual({
      start: new Date('2024-02-28T17:00:00Z'),
      end: new Date('2024-02-29T17:00:00Z'),
    });
    expect(businessRange('2025-02-29', '2025-02-29', 'UTC')).toBeNull();
  });
});
