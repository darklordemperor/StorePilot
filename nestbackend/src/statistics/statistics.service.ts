import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { resolveFxRate } from '../fx-rates/fx-rates.service';
import { getBranchPerformance } from './branch-performance';
import type { BranchPerformanceQueryDto } from './dto/branch-performance-query.dto';

export type StatisticsPeriod = 'week' | 'month' | 'year';

export type StatisticsQuery = {
  period?: StatisticsPeriod;
  month?: number;
  year?: number;
};

export type TransactionClient = Parameters<
  Parameters<PrismaService['$transaction']>[0]
>[0];

export type MetricSyncDelta = {
  revenue?: number;
  orderCount?: number;
  unitsSold?: number;
  productBuyCount?: number;
  productReturnCount?: number;
  customerCount?: number;
  date?: Date;
};

@Injectable()
export class StatisticsService {
  constructor(private readonly prisma: PrismaService) {}

  branchPerformance(query: BranchPerformanceQueryDto) {
    return getBranchPerformance(this.prisma, query);
  }

  async operationalAlerts(storeId?: string) {
    const branchScope = storeId
      ? { storeId, archivedAt: null }
      : { archivedAt: null };
    const [lowStockRows, pendingTransfers, pendingCounts, varianceShifts] =
      await Promise.all([
        this.prisma.inventoryStock.findMany({
          where: {
            quantity: { lte: 10 },
            branch: branchScope,
            product: { archivedAt: null, isActive: true },
          },
          select: {
            quantity: true,
            product: { select: { name: true, sku: true } },
            branch: { select: { name: true } },
          },
          orderBy: { quantity: 'asc' },
          take: 5,
        }),
        this.prisma.stockTransfer.count({
          where: {
            status: 'REQUESTED',
            sourceBranch: branchScope,
          },
        }),
        this.prisma.stockCount.count({
          where: {
            status: { in: ['PENDING_REVIEW', 'RECOUNT_REQUIRED'] },
            branch: branchScope,
          },
        }),
        this.prisma.cashShift.findMany({
          where: {
            status: 'CLOSED',
            variance: { not: 0 },
            branch: branchScope,
          },
          select: {
            id: true,
            variance: true,
            branch: { select: { name: true } },
          },
          orderBy: { closedAt: 'desc' },
          take: 3,
        }),
      ]);

    const items: Array<{
      type:
        | 'LOW_STOCK'
        | 'TRANSFER_PENDING'
        | 'STOCK_COUNT_REVIEW'
        | 'CASH_VARIANCE';
      severity: 'warning' | 'danger';
      title: string;
      detail: string;
      href: string;
    }> = [];

    for (const row of lowStockRows) {
      items.push({
        type: 'LOW_STOCK',
        severity: row.quantity <= 0 ? 'danger' : 'warning',
        title: `${row.product.name} (${row.product.sku})`,
        detail: `${row.branch.name}: ${row.quantity} in stock`,
        href: '/dashboard/inventory',
      });
    }
    if (pendingTransfers > 0) {
      items.push({
        type: 'TRANSFER_PENDING',
        severity: 'warning',
        title: `${pendingTransfers} stock transfer(s) awaiting approval`,
        detail: 'Review requested branch transfers',
        href: '/dashboard/inventory',
      });
    }
    if (pendingCounts > 0) {
      items.push({
        type: 'STOCK_COUNT_REVIEW',
        severity: 'warning',
        title: `${pendingCounts} stock count(s) awaiting review`,
        detail: 'Reconcile or request recount',
        href: '/dashboard/inventory/counts',
      });
    }
    for (const shift of varianceShifts) {
      items.push({
        type: 'CASH_VARIANCE',
        severity: 'danger',
        title: `Cash shift variance (${shift.branch.name})`,
        detail: `Variance: ${Number(shift.variance ?? 0).toFixed(2)}`,
        href: '/dashboard/cash-shifts',
      });
    }

    return {
      total:
        lowStockRows.length +
        pendingTransfers +
        pendingCounts +
        varianceShifts.length,
      lowStockCount: lowStockRows.length,
      pendingTransfers,
      pendingStockCounts: pendingCounts,
      cashVarianceShifts: varianceShifts.length,
      items,
    };
  }

  async executiveSummary(storeId?: string) {
    const orderWhere = {
      ...(storeId ? { storeId } : {}),
      status: { in: ['COMPLETED' as const, 'REFUNDED' as const] },
    };
    const [orders, expensesAgg] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where: orderWhere,
        select: {
          paymentMethod: true,
          totalAmount: true,
          refundedAmount: true,
          payments: { select: { method: true, amount: true } },
          items: {
            select: { quantity: true, refundedQuantity: true, unitCost: true },
          },
        },
      }),
      this.prisma.expense.aggregate({
        where: storeId ? { storeId } : undefined,
        _sum: { amount: true },
      }),
    ]);

    let netSales = 0;
    let totalCogs = 0;
    const paymentMix: Record<string, number> = {
      CASH: 0,
      CARD: 0,
      QR: 0,
      TRANSFER: 0,
      GIFT_CARD: 0,
    };

    for (const order of orders) {
      const net = Number(order.totalAmount) - Number(order.refundedAmount);
      netSales += net;
      for (const item of order.items) {
        const activeQty = Math.max(0, item.quantity - item.refundedQuantity);
        totalCogs += activeQty * Number(item.unitCost ?? 0);
      }
      if (order.payments?.length) {
        for (const p of order.payments) {
          paymentMix[p.method] = (paymentMix[p.method] ?? 0) + Number(p.amount);
        }
      } else {
        paymentMix[order.paymentMethod] =
          (paymentMix[order.paymentMethod] ?? 0) + net;
      }
    }

    const operatingExpenses = Number(expensesAgg._sum.amount ?? 0);
    const grossProfit = netSales - totalCogs;
    const netProfit = grossProfit - operatingExpenses;
    const round2 = (n: number) => Math.round(n * 100) / 100;

    return {
      netSales: round2(netSales),
      totalCogs: round2(totalCogs),
      grossProfit: round2(grossProfit),
      operatingExpenses: round2(operatingExpenses),
      netProfit: round2(netProfit),
      paymentMix: Object.fromEntries(
        Object.entries(paymentMix).map(([k, v]) => [k, round2(v)]),
      ),
    };
  }

  async findAll(query: StatisticsQuery) {
    const latest = await this.prisma.businessStatistic.findFirst({
      orderBy: { date: 'desc' },
    });
    const latestDate = latest?.date ?? new Date(Date.UTC(2026, 5, 30));
    const period = query.period ?? 'week';
    const range = this.getRange(period, latestDate, query.month, query.year);
    const rows = await this.prisma.businessStatistic.findMany({
      where: {
        date: {
          gte: range.start,
          lte: range.end,
        },
      },
      orderBy: { date: 'asc' },
    });

    const series = rows.map((row) => ({
      date: row.date.toISOString().slice(0, 10),
      revenue: Number(row.revenue),
      orderCount: row.orderCount,
      unitsSold: row.unitsSold,
      productBuyCount: row.productBuyCount,
      productReturnCount: row.productReturnCount,
      customerCount: row.customerCount,
    }));
    const totals = series.reduce(
      (total, row) => ({
        revenue: total.revenue + row.revenue,
        orderCount: total.orderCount + row.orderCount,
        unitsSold: total.unitsSold + row.unitsSold,
        productBuyCount: total.productBuyCount + row.productBuyCount,
        productReturnCount: total.productReturnCount + row.productReturnCount,
        customerCount: total.customerCount + row.customerCount,
      }),
      {
        revenue: 0,
        orderCount: 0,
        unitsSold: 0,
        productBuyCount: 0,
        productReturnCount: 0,
        customerCount: 0,
      },
    );

    return {
      period,
      month: range.month,
      year: range.year,
      startDate: range.start.toISOString().slice(0, 10),
      endDate: range.end.toISOString().slice(0, 10),
      totals: {
        ...totals,
        revenue: Number(totals.revenue.toFixed(2)),
      },
      mix: [
        { label: 'Orders', value: totals.orderCount },
        { label: 'Product buys', value: totals.productBuyCount },
        { label: 'Returns', value: totals.productReturnCount },
      ],
      series,
    };
  }

  async syncMetrics(tx: TransactionClient, delta: MetricSyncDelta) {
    const targetDate = delta.date ?? new Date();
    const dayStart = new Date(
      Date.UTC(
        targetDate.getUTCFullYear(),
        targetDate.getUTCMonth(),
        targetDate.getUTCDate(),
      ),
    );

    const revenue = delta.revenue ?? 0;
    const orderCount = delta.orderCount ?? 0;
    const unitsSold = delta.unitsSold ?? 0;
    const productBuyCount = delta.productBuyCount ?? 0;
    const productReturnCount = delta.productReturnCount ?? 0;
    const customerCount = delta.customerCount ?? 0;

    await tx.businessStatistic.upsert({
      where: { date: dayStart },
      update: {
        revenue: { increment: revenue },
        orderCount: { increment: orderCount },
        unitsSold: { increment: unitsSold },
        productBuyCount: { increment: productBuyCount },
        productReturnCount: { increment: productReturnCount },
        customerCount: { increment: customerCount },
      },
      create: {
        date: dayStart,
        revenue: Math.max(0, revenue),
        orderCount: Math.max(0, orderCount),
        unitsSold: Math.max(0, unitsSold),
        productBuyCount: Math.max(0, productBuyCount),
        productReturnCount: Math.max(0, productReturnCount),
        customerCount: Math.max(0, customerCount),
      },
    });
  }

  private getRange(
    period: StatisticsPeriod,
    latestDate: Date,
    requestedMonth?: number,
    requestedYear?: number,
  ) {
    const year = requestedYear ?? latestDate.getUTCFullYear();
    const month = requestedMonth ?? latestDate.getUTCMonth() + 1;

    if (period === 'year') {
      return {
        start: new Date(Date.UTC(year, 0, 1)),
        end: new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999)),
        month,
        year,
      };
    }

    if (period === 'month') {
      return {
        start: new Date(Date.UTC(year, month - 1, 1)),
        end: new Date(Date.UTC(year, month, 0, 23, 59, 59, 999)),
        month,
        year,
      };
    }

    const end = new Date(
      Date.UTC(
        latestDate.getUTCFullYear(),
        latestDate.getUTCMonth(),
        latestDate.getUTCDate(),
        23,
        59,
        59,
        999,
      ),
    );
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - 6);
    start.setUTCHours(0, 0, 0, 0);

    return {
      start,
      end,
      month: end.getUTCMonth() + 1,
      year: end.getUTCFullYear(),
    };
  }

  async consolidatedPnl(baseCurrency = 'USD', storeId?: string) {
    const targetCurrency = (baseCurrency || 'USD').trim().toUpperCase();
    const [stores, rates] = await Promise.all([
      this.prisma.store.findMany({
        where: storeId ? { id: storeId } : undefined,
        select: { id: true, name: true, currency: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.currencyRate.findMany(),
    ]);

    const rows = await Promise.all(
      stores.map(async (store) => {
        const summary = await this.executiveSummary(store.id);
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
          operatingExpenses: conv(summary.operatingExpenses),
          netProfit: conv(summary.netProfit),
        };
      }),
    );

    const round2 = (n: number) => Math.round(n * 100) / 100;
    const totals = {
      netSales: round2(rows.reduce((s, r) => s + r.netSales, 0)),
      totalCogs: round2(rows.reduce((s, r) => s + r.totalCogs, 0)),
      grossProfit: round2(rows.reduce((s, r) => s + r.grossProfit, 0)),
      operatingExpenses: round2(
        rows.reduce((s, r) => s + r.operatingExpenses, 0),
      ),
      netProfit: round2(rows.reduce((s, r) => s + r.netProfit, 0)),
    };

    return { baseCurrency: targetCurrency, totals, stores: rows };
  }
}
