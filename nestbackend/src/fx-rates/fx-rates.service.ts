import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertCurrencyRateDto } from './dto/upsert-currency-rate.dto';

export function resolveFxRate(
  fromCurrency: string,
  toCurrency: string,
  rates: Array<{ baseCurrency: string; quoteCurrency: string; rate: unknown }>,
): { rate: number; missing: boolean } {
  const from = fromCurrency.trim().toUpperCase();
  const to = toCurrency.trim().toUpperCase();
  if (from === to) return { rate: 1, missing: false };
  const direct = rates.find(
    (r) => r.baseCurrency === from && r.quoteCurrency === to,
  );
  if (direct) return { rate: Number(direct.rate), missing: false };
  const inverse = rates.find(
    (r) => r.baseCurrency === to && r.quoteCurrency === from,
  );
  if (inverse && Number(inverse.rate) > 0) {
    return { rate: 1 / Number(inverse.rate), missing: false };
  }
  return { rate: 1, missing: true };
}

@Injectable()
export class FxRatesService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.currencyRate.findMany({
      orderBy: [{ baseCurrency: 'asc' }, { quoteCurrency: 'asc' }],
    });
  }

  upsert(dto: UpsertCurrencyRateDto) {
    const baseCurrency = dto.baseCurrency.trim().toUpperCase();
    const quoteCurrency = dto.quoteCurrency.trim().toUpperCase();
    if (baseCurrency === quoteCurrency) {
      throw new BadRequestException(
        'Base and quote currencies must be different',
      );
    }
    return this.prisma.currencyRate.upsert({
      where: {
        baseCurrency_quoteCurrency: { baseCurrency, quoteCurrency },
      },
      create: { baseCurrency, quoteCurrency, rate: dto.rate },
      update: { rate: dto.rate },
    });
  }
}
