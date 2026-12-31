import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import {
  resolveCursorOption,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
import type { RefundDayQueryDto } from './dto/refund-day-query.dto';
import { CacheService } from '../common/scale/cache.service';
import {
  resolveStoreTimezone,
  zonedCalendarDay,
  zonedDayStart,
  zonedNextDayStart,
} from '../common/timezone';
import { PrismaService } from '../prisma/prisma.service';
import { getBranchPerformance } from './branch-performance';
import type { BranchPerformanceQueryDto } from './dto/branch-performance-query.dto';
import { getTaxReport } from './tax-report';
import { getSalesTrends } from './sales-trends';
import { forecastReport } from './forecast-report';
import type { ForecastQuery } from './dto/forecast-query.dto';
import { operationalAlerts } from './operational-alerts';
import { executiveSummary } from './executive-summary';
import { consolidatedPnl } from './consolidated-pnl';
import { inventoryValuation } from './inventory-valuation';
import { staffPerformance } from './staff-performance';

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
    return this.cache.getOrSet(cacheKey, 30_000, () =>
      getBranchPerformance(this.prisma, query),
    );
  }

  taxReport(query: { year: number; storeId?: string }) {
    return getTaxReport(this.prisma, query);
  }

  operationalAlerts(storeId?: string) {
    return operationalAlerts(this.prisma, storeId);
  }

  executiveSummary(storeId?: string) {
    return executiveSummary(this.prisma, storeId);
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

  consolidatedPnl(baseCurrency = 'USD', storeId?: string) {
    return consolidatedPnl(this.prisma, baseCurrency, storeId);
  }

  inventoryValuation(storeId?: string, rawDays = 30) {
    return inventoryValuation(this.prisma, storeId, rawDays);
  }

  staffPerformance(
    storeId?: string,
    rawRate = 2,
    startDate?: string,
    endDate?: string,
  ) {
    return staffPerformance(this.prisma, storeId, rawRate, startDate, endDate);
  }
}
