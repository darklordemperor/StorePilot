jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { BadRequestException } from '@nestjs/common';
import { FxRatesService, resolveFxRate } from './fx-rates.service';

describe('FxRatesService', () => {
  it('lists and upserts rates and rejects identical base/quote currencies', async () => {
    const prisma = {
      currencyRate: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { baseCurrency: 'USD', quoteCurrency: 'THB', rate: '34.500000' },
          ]),
        upsert: jest.fn().mockResolvedValue({
          baseCurrency: 'USD',
          quoteCurrency: 'THB',
          rate: '35.000000',
        }),
      },
    };
    const service = new FxRatesService(prisma as never);

    expect(await service.findAll()).toHaveLength(1);
    expect(() =>
      service.upsert({ baseCurrency: 'USD', quoteCurrency: 'usd', rate: 1 }),
    ).toThrow(BadRequestException);

    const saved = await service.upsert({
      baseCurrency: 'usd',
      quoteCurrency: 'thb',
      rate: 35,
    });
    expect(saved.rate).toBe('35.000000');
  });

  it('resolves direct, inverse, identity, and missing FX rates', () => {
    const rates = [{ baseCurrency: 'USD', quoteCurrency: 'THB', rate: 35 }];
    expect(resolveFxRate('USD', 'USD', rates)).toEqual({
      rate: 1,
      missing: false,
    });
    expect(resolveFxRate('USD', 'THB', rates)).toEqual({
      rate: 35,
      missing: false,
    });
    const inv = resolveFxRate('THB', 'USD', rates);
    expect(inv.missing).toBe(false);
    expect(inv.rate).toBeCloseTo(1 / 35, 6);
    expect(resolveFxRate('JPY', 'USD', rates)).toEqual({
      rate: 1,
      missing: true,
    });
  });
});
