import { BadRequestException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { compareSales, trendWindow } from './sales-trends';

describe('sales trends', () => {
  const startDate = '2024-01-01';
  it.each(['2023-12-31', '2024-02-30', '2024-03-31'])(
    'rejects end %s',
    (endDate) => {
      expect(() => trendWindow({ startDate, endDate })).toThrow(
        BadRequestException,
      );
    },
  );
  it('accepts exactly 90 days including leap day', () => {
    expect(trendWindow({ startDate, endDate: '2024-03-30' }).days).toBe(90);
  });
  it('keeps cents above safe integer precision and leaves growth undefined on zero', () => {
    const result = compareSales({ startDate, endDate: startDate }, [
      {
        day: startDate,
        orders: 2,
        gross: new Decimal('9007199254740992.10'),
        refunds: new Decimal('0.01'),
        fullRefunds: 0,
        partialRefunds: 1,
      },
    ]);
    expect(result.netChange).toBe('9007199254740992.09');
    expect(result.current.netPerOrder).toBe('4503599627370496.05');
    expect(result.netChangePct).toBeNull();
    expect(result.previous.refundPct).toBeNull();
  });
});
