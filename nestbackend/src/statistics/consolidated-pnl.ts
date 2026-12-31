import { Decimal } from '@prisma/client/runtime/client';
import { PrismaService } from '../prisma/prisma.service';
import { resolveFxRate } from '../fx-rates/fx-rates.service';
import { executiveSummary } from './executive-summary';

export async function consolidatedPnl(
  db: PrismaService,
  baseCurrency = 'USD',
  storeId?: string,
) {
  return mapConsolidatedPnl(
    await readConsolidatedPnl(db, baseCurrency, storeId),
  );
}

async function readConsolidatedPnl(
  db: PrismaService,
  baseCurrency = 'USD',
  storeId?: string,
) {
  const targetCurrency = (baseCurrency || 'USD').trim().toUpperCase();
  const [stores, rates] = await Promise.all([
    db.store.findMany({
      where: storeId ? { id: storeId } : undefined,
      select: { id: true, name: true, currency: true },
      orderBy: { name: 'asc' },
    }),
    db.currencyRate.findMany(),
  ]);

  const rows = await Promise.all(
    stores.map(async (store) => {
      const summary = await executiveSummary(db, store.id);
      const { rate, missing } = resolveFxRate(
        store.currency || 'USD',
        targetCurrency,
        rates,
      );
      const conv = (v: number) => Math.round(v * rate * 100) / 100;
      return {
        storeId: store.id,
        storeName: store.name,
        storeCurrency: store.currency || 'USD',
        rateApplied: Number(rate.toFixed(6)),
        missingRate: missing,
        netSales: conv(summary.netSales),
        totalCogs: conv(summary.totalCogs),
        grossProfit: conv(summary.grossProfit),
        stockLosses: conv(summary.stockLosses),
        operatingExpenses: conv(summary.operatingExpenses),
        netProfit: conv(summary.netProfit),
      };
    }),
  );
  return { rows, targetCurrency };
}

function mapConsolidatedPnl({
  rows,
  targetCurrency,
}: Awaited<ReturnType<typeof readConsolidatedPnl>>) {
  const sum = (
    field:
      | 'netSales'
      | 'totalCogs'
      | 'grossProfit'
      | 'stockLosses'
      | 'operatingExpenses'
      | 'netProfit',
  ) =>
    rows
      .reduce((total, row) => total.add(row[field]), new Decimal(0))
      .toDecimalPlaces(2)
      .toNumber();
  const totals = {
    netSales: sum('netSales'),
    totalCogs: sum('totalCogs'),
    grossProfit: sum('grossProfit'),
    stockLosses: sum('stockLosses'),
    operatingExpenses: sum('operatingExpenses'),
    netProfit: sum('netProfit'),
  };
  return { baseCurrency: targetCurrency, totals, stores: rows };
}
