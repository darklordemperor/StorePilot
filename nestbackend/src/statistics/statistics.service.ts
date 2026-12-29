import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import {
  resolveCursorOption,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
import type { RefundDayQueryDto } from './dto/refund-day-query.dto';
import { Decimal } from '@prisma/client/runtime/client';
import {
  calculateShiftTotals,
  shiftOrderSelect,
  unreviewedVariance,
} from '../cash-shifts/shift-totals';
import { CacheService } from '../common/scale/cache.service';
import {
  resolveStoreTimezone,
  zonedCalendarDay,
  zonedDayStart,
  zonedNextDayStart,
} from '../common/timezone';
import { findStockLevels, summarizeStock } from '../inventory/stock-levels';
import { PrismaService } from '../prisma/prisma.service';
import { SalesOrderStatus } from '../generated/prisma/enums';
import { resolveFxRate } from '../fx-rates/fx-rates.service';
import { getBranchPerformance, writtenOffReasons } from './branch-performance';
import type { BranchPerformanceQueryDto } from './dto/branch-performance-query.dto';
import { getTaxReport } from './tax-report';
import { getSalesTrends } from './sales-trends';
import { forecastReport } from './forecast-report';
import type { ForecastQuery } from './dto/forecast-query.dto';
import { withoutTax } from './tax-share';

export type StatisticsPeriod = 'week' | 'month' | 'year';

export type StatisticsQuery = {
  storeId?: string;
  period?: StatisticsPeriod;
  month?: number;
  year?: number;
};

export type TransactionClient = Parameters<
  Parameters<PrismaService['$transaction']>[0]
>[0];

export type MetricSyncDelta = {
  storeId: string;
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
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly cache?: CacheService,
  ) {}

  async refundDay(query: RefundDayQueryDto) {
    const { storeId, date, limit = 20 } = query;
    if (!storeId) throw new BadRequestException('Select one store');
    const zone = await resolveStoreTimezone(this.prisma, storeId);
    const rows = await this.prisma.salesOrder.findMany({
      where: {
        storeId,
        branchId: query.branchId,
        completedAt: {
          gte: zonedDayStart(date, zone),
          lt: zonedNextDayStart(date, zone),
        },
        OR: [
          { status: 'REFUNDED' },
          { status: 'COMPLETED', refundedAmount: { gt: 0 } },
        ],
      },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        totalAmount: true,
        refundedAmount: true,
      },
      take: limit + 1,
      skip: resolvePaginationSkip({ ...query, limit }),
      cursor: resolveCursorOption(query),
    });
    return {
      hasMore: rows.length > limit,
      items: rows.slice(0, limit).map((row) => ({
        id: row.id,
        orderNumber: row.orderNumber,
        full: row.status === 'REFUNDED',
        amount: (row.status === 'REFUNDED'
          ? row.totalAmount
          : row.refundedAmount
        ).toFixed(2),
      })),
    };
  }

  forecast(query: ForecastQuery) {
    return forecastReport(this.prisma, query);
  }

  salesTrends(query: BranchPerformanceQueryDto) {
    return getSalesTrends(this.prisma, query);
  }

  branchPerformance(query: BranchPerformanceQueryDto) {
    if (!this.cache) {
      return getBranchPerformance(this.prisma, query);
    }
    const cacheKey = `stats:branch-performance:${query.storeId ?? 'all'}:${query.startDate}:${query.endDate}`;
    return this.cache.getOrSet(cacheKey, 15_000, () =>
      getBranchPerformance(this.prisma, query),
    );
  }

  taxReport(query: { year: number; storeId?: string }) {
    return getTaxReport(this.prisma, query);
  }

  async operationalAlerts(storeId?: string) {
    const branchScope = storeId
      ? { storeId, archivedAt: null }
      : { archivedAt: null };
    const [
      { items: lowStock },
      { lowCount },
      pendingTransfers,
      pendingCounts,
      varianceCount,
      varianceShifts,
    ] = await Promise.all([
      findStockLevels(this.prisma, { storeId, view: 'low', limit: 5 }),
      summarizeStock(this.prisma, { storeId }),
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
      this.prisma.cashShift.count({
        where: { ...unreviewedVariance, branch: branchScope },
      }),
      this.prisma.cashShift.findMany({
        where: { ...unreviewedVariance, branch: branchScope },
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
      /** The parts of the text, for clients that show it in another language. */
      branch?: string;
      quantity?: number;
      variance?: number;
    }> = [];

    for (const row of lowStock) {
      items.push({
        type: 'LOW_STOCK',
        severity: row.quantity <= 0 ? 'danger' : 'warning',
        title: `${row.product} (${row.sku})`,
        detail: `${row.branch}: ${row.quantity} in stock`,
        branch: row.branch,
        quantity: row.quantity,
        href: '/dashboard/inventory',
      });
    }
    if (pendingTransfers > 0) {
      items.push({
        type: 'TRANSFER_PENDING',
        severity: 'warning',
        title: `${pendingTransfers} stock transfer(s) awaiting approval`,
        detail: 'Review requested branch transfers',
        quantity: pendingTransfers,
        href: '/dashboard/inventory',
      });
    }
    if (pendingCounts > 0) {
      items.push({
        type: 'STOCK_COUNT_REVIEW',
        severity: 'warning',
        title: `${pendingCounts} stock count(s) awaiting review`,
        detail: 'Reconcile or request recount',
        quantity: pendingCounts,
        href: '/dashboard/inventory/counts',
      });
    }
    for (const shift of varianceShifts) {
      items.push({
        type: 'CASH_VARIANCE',
        severity: 'danger',
        title: `Cash shift variance (${shift.branch.name})`,
        detail: `Variance: ${Number(shift.variance ?? 0).toFixed(2)}`,
        branch: shift.branch.name,
        variance: Number(shift.variance ?? 0),
        href: '/dashboard/cash-shifts?review=1',
      });
    }

    return {
      total: lowCount + pendingTransfers + pendingCounts + varianceCount,
      lowStockCount: lowCount,
      pendingTransfers,
      pendingStockCounts: pendingCounts,
      cashVarianceShifts: varianceCount,
      items,
    };
  }

  /** Sales and profit without the sales tax, which belongs to the state. */
  async executiveSummary(storeId?: string) {
    const orderWhere = {
      ...(storeId ? { storeId } : {}),
      status: { in: ['COMPLETED' as const, 'REFUNDED' as const] },
    };
    const [orders, expensesAgg, [losses]] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where: orderWhere,
        select: {
          ...shiftOrderSelect,
          createdAt: true,
          items: {
            select: { quantity: true, refundedQuantity: true, unitCost: true },
          },
        },
      }),
      this.prisma.expense.aggregate({
        where: storeId ? { storeId } : undefined,
        _sum: { amount: true },
      }),
      this.prisma.$queryRaw<{ value: string }[]>`
        SELECT COALESCE(SUM(m."quantity" * COALESCE(m."unitCost", 0)), 0)::text AS value
        FROM "StockMovement" m JOIN "Branch" b ON b."id" = m."branchId"
        WHERE m."reason"::text = ANY(${writtenOffReasons}::text[])
          AND (${storeId ?? null}::text IS NULL OR b."storeId" = ${storeId ?? null}::text)
      `,
    ]);

    let received = new Decimal(0);
    let sales = new Decimal(0);
    let cogs = new Decimal(0);
    for (const order of orders) {
      const kept = new Decimal(order.totalAmount).sub(order.refundedAmount);
      received = received.add(kept);
      sales = sales.add(withoutTax(kept, order));
      for (const item of order.items) {
        const activeQty = Math.max(0, item.quantity - item.refundedQuantity);
        cogs = cogs.add(new Decimal(item.unitCost ?? 0).mul(activeQty));
      }
    }
    // Refunds leave the method that a cash shift takes them from, so the
    // methods add up to the net sales and their tax.
    const { byMethod } = calculateShiftTotals(
      orders.map((order) => ({
        ...order,
        completedAt: order.completedAt ?? order.createdAt,
      })),
      new Date(0),
      new Date(8.64e15),
    );

    const money = (value: Decimal) => value.toDecimalPlaces(2).toNumber();
    // Rounded first, so the shown figures add up.
    const netSales = sales.toDecimalPlaces(2);
    const totalCogs = cogs.toDecimalPlaces(2);
    const stockLosses = new Decimal(losses.value).toDecimalPlaces(2);
    const operatingExpenses = new Decimal(expensesAgg._sum.amount ?? 0);
    const grossProfit = netSales.sub(totalCogs);

    return {
      netSales: money(netSales),
      taxCollected: money(received.sub(netSales)),
      totalCogs: money(totalCogs),
      grossProfit: money(grossProfit),
      stockLosses: money(stockLosses),
      operatingExpenses: money(operatingExpenses),
      netProfit: money(grossProfit.sub(stockLosses).sub(operatingExpenses)),
      paymentMix: Object.fromEntries(
        Object.entries(byMethod).map(([method, amount]) => [
          method,
          money(amount),
        ]),
      ),
    };
  }

  async findAll(query: StatisticsQuery) {
    const latest = await this.prisma.businessStatistic.findFirst({
      where: { storeId: query.storeId },
      orderBy: { date: 'desc' },
    });
    const latestDate = latest?.date ?? new Date();
    const period = query.period ?? 'week';
    const range = this.getRange(period, latestDate, query.month, query.year);
    // Without a store, each day adds up every store.
    const rows = await this.prisma.businessStatistic.groupBy({
      by: ['date'],
      where: {
        storeId: query.storeId,
        date: {
          gte: range.start,
          lte: range.end,
        },
      },
      _sum: {
        revenue: true,
        orderCount: true,
        unitsSold: true,
        productBuyCount: true,
        productReturnCount: true,
        customerCount: true,
      },
      orderBy: { date: 'asc' },
    });

    const series = rows.map(({ date, _sum }) => ({
      date: date.toISOString().slice(0, 10),
      revenue: Number(_sum.revenue ?? 0),
      orderCount: _sum.orderCount ?? 0,
      unitsSold: _sum.unitsSold ?? 0,
      productBuyCount: _sum.productBuyCount ?? 0,
      productReturnCount: _sum.productReturnCount ?? 0,
      customerCount: _sum.customerCount ?? 0,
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

  /** Adds to the totals of the day it was in the store's own time zone. */
  async syncMetrics(tx: TransactionClient, delta: MetricSyncDelta) {
    const day = zonedCalendarDay(
      delta.date ?? new Date(),
      await resolveStoreTimezone(tx, delta.storeId),
    );

    const revenue = delta.revenue ?? 0;
    const orderCount = delta.orderCount ?? 0;
    const unitsSold = delta.unitsSold ?? 0;
    const productBuyCount = delta.productBuyCount ?? 0;
    const productReturnCount = delta.productReturnCount ?? 0;
    const customerCount = delta.customerCount ?? 0;

    await tx.businessStatistic.upsert({
      where: { storeId_date: { storeId: delta.storeId, date: day } },
      update: {
        revenue: { increment: revenue },
        orderCount: { increment: orderCount },
        unitsSold: { increment: unitsSold },
        productBuyCount: { increment: productBuyCount },
        productReturnCount: { increment: productReturnCount },
        customerCount: { increment: customerCount },
      },
      create: {
        storeId: delta.storeId,
        date: day,
        // A day can start with a refund, and is then below zero.
        revenue,
        orderCount,
        unitsSold,
        productBuyCount,
        productReturnCount,
        customerCount,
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
          stockLosses: conv(summary.stockLosses),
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
      stockLosses: round2(rows.reduce((s, r) => s + r.stockLosses, 0)),
      operatingExpenses: round2(
        rows.reduce((s, r) => s + r.operatingExpenses, 0),
      ),
      netProfit: round2(rows.reduce((s, r) => s + r.netProfit, 0)),
    };

    return { baseCurrency: targetCurrency, totals, stores: rows };
  }

  async inventoryValuation(storeId?: string, rawDays = 30) {
    const deadStockDays = Math.min(
      365,
      Math.max(1, Number.isFinite(rawDays) ? Math.floor(rawDays) : 30),
    );
    const cutoff = new Date(Date.now() - deadStockDays * 86_400_000);
    const [stocks, recentSales] = await Promise.all([
      this.prisma.inventoryStock.findMany({
        where: {
          branch: {
            archivedAt: null,
            ...(storeId ? { storeId } : {}),
          },
          product: { archivedAt: null },
        },
        include: {
          product: {
            select: {
              id: true,
              name: true,
              sku: true,
              cost: true,
              price: true,
            },
          },
        },
      }),
      this.prisma.salesOrderItem.findMany({
        where: {
          salesOrder: {
            status: SalesOrderStatus.COMPLETED,
            createdAt: { gte: cutoff },
            ...(storeId ? { storeId } : {}),
          },
        },
        select: { productId: true, quantity: true },
      }),
    ]);

    const soldSet = new Set(
      recentSales.filter((s) => s.quantity > 0).map((s) => s.productId),
    );
    const byProduct = new Map<
      string,
      {
        productId: string;
        sku: string;
        name: string;
        quantity: number;
        unitCost: number;
        unitPrice: number;
      }
    >();
    for (const row of stocks) {
      const existing = byProduct.get(row.productId);
      if (existing) {
        existing.quantity += row.quantity;
      } else {
        byProduct.set(row.productId, {
          productId: row.productId,
          sku: row.product.sku,
          name: row.product.name,
          quantity: row.quantity,
          unitCost: Number(row.product.cost ?? 0),
          unitPrice: Number(row.product.price ?? 0),
        });
      }
    }

    const round2 = (n: number) => Math.round(n * 100) / 100;
    const items = Array.from(byProduct.values())
      .map((item) => {
        const costValue = round2(item.quantity * item.unitCost);
        const retailValue = round2(item.quantity * item.unitPrice);
        const isDeadStock = item.quantity > 0 && !soldSet.has(item.productId);
        return {
          ...item,
          costValue,
          retailValue,
          potentialMargin: round2(retailValue - costValue),
          isDeadStock,
        };
      })
      .sort((a, b) => b.costValue - a.costValue);

    return {
      deadStockDays,
      totalUnits: items.reduce((sum, i) => sum + i.quantity, 0),
      totalCostValue: round2(items.reduce((sum, i) => sum + i.costValue, 0)),
      totalRetailValue: round2(
        items.reduce((sum, i) => sum + i.retailValue, 0),
      ),
      deadStockCount: items.filter((i) => i.isDeadStock).length,
      deadStockCostValue: round2(
        items
          .filter((i) => i.isDeadStock)
          .reduce((sum, i) => sum + i.costValue, 0),
      ),
      items,
    };
  }

  async staffPerformance(
    storeId?: string,
    rawRate = 2,
    startDate?: string,
    endDate?: string,
  ) {
    const commissionRate = Math.min(
      50,
      Math.max(0, Number.isFinite(rawRate) ? rawRate : 2),
    );
    const createdAt: { gte?: Date; lt?: Date } = {};
    if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      createdAt.gte = new Date(`${startDate}T00:00:00.000Z`);
    }
    if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      const nextDay = new Date(`${endDate}T00:00:00.000Z`);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      createdAt.lt = nextDay;
    }
    const orders = await this.prisma.salesOrder.findMany({
      where: {
        status: {
          in: [SalesOrderStatus.COMPLETED, SalesOrderStatus.REFUNDED],
        },
        userId: { not: null },
        ...(storeId ? { storeId } : {}),
        ...(createdAt.gte || createdAt.lt ? { createdAt } : {}),
      },
      select: {
        userId: true,
        taxAmount: true,
        totalAmount: true,
        refundedAmount: true,
        user: { select: { id: true, name: true, email: true, role: true } },
      },
    });

    const grouped = new Map<
      string,
      {
        userId: string;
        name: string;
        email: string;
        role: string;
        orderCount: number;
        grossSales: Decimal;
        refunds: Decimal;
      }
    >();
    for (const order of orders) {
      if (!order.userId || !order.user) continue;
      const entry = grouped.get(order.userId) ?? {
        userId: order.user.id,
        name: order.user.name || order.user.email,
        email: order.user.email,
        role: order.user.role,
        orderCount: 0,
        grossSales: new Decimal(0),
        refunds: new Decimal(0),
      };
      entry.orderCount += 1;
      // Commission is paid on sales, not on the tax.
      entry.grossSales = entry.grossSales.add(
        withoutTax(order.totalAmount, order),
      );
      entry.refunds = entry.refunds.add(
        withoutTax(order.refundedAmount, order),
      );
      grouped.set(order.userId, entry);
    }

    const round2 = (n: number) => Math.round(n * 100) / 100;
    const leaderboard = Array.from(grouped.values())
      .map((row) => {
        const grossSales = row.grossSales.toDecimalPlaces(2).toNumber();
        const refunds = row.refunds.toDecimalPlaces(2).toNumber();
        const netSales = round2(Math.max(0, grossSales - refunds));
        const averageBasket =
          row.orderCount > 0 ? round2(netSales / row.orderCount) : 0;
        const refundRatePct =
          grossSales > 0 ? round2((refunds / grossSales) * 100) : 0;
        const estimatedCommission = round2(netSales * (commissionRate / 100));
        return {
          ...row,
          grossSales,
          refunds,
          netSales,
          averageBasket,
          refundRatePct,
          estimatedCommission,
        };
      })
      .sort((a, b) => b.netSales - a.netSales);

    return { commissionRate, leaderboard };
  }
}
