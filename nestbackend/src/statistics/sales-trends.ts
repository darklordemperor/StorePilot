import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Decimal, sqltag } from '@prisma/client/runtime/client';
import {
  DEFAULT_TIMEZONE,
  isValidTimeZone,
  zonedDayStart,
  zonedNextDayStart,
} from '../common/timezone';
import type { PrismaService } from '../prisma/prisma.service';
import { breakdownSql, type Breakdown } from './sales-breakdown';
import type { BranchPerformanceQueryDto } from './dto/branch-performance-query.dto';

const dayMs = 86400000;
const dateKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function trendWindow({ startDate, endDate }: BranchPerformanceQueryDto) {
  const start = zonedDayStart(startDate, 'UTC').getTime();
  const days = (zonedDayStart(endDate, 'UTC').getTime() - start) / dayMs + 1;
  if (!Number.isInteger(days) || days < 1 || days > 90) {
    throw new BadRequestException('Choose between 1 and 90 calendar days');
  }
  return { start, days, previousStart: dateKey(start - days * dayMs) };
}

type Daily = {
  day: string;
  orders: number;
  gross: Decimal;
  refunds: Decimal;
  fullRefunds: number;
  partialRefunds: number;
};

function totals(rows: Daily[]) {
  let gross = new Decimal(0);
  let refunds = new Decimal(0);
  let orders = 0;
  let fullRefunds = 0;
  let partialRefunds = 0;
  for (const row of rows) {
    gross = gross.add(row.gross);
    refunds = refunds.add(row.refunds);
    orders += row.orders;
    fullRefunds += row.fullRefunds;
    partialRefunds += row.partialRefunds;
  }
  const net = gross.sub(refunds);
  return {
    orders,
    gross: gross.toFixed(2),
    refunds: refunds.toFixed(2),
    net: net.toFixed(2),
    fullRefunds,
    partialRefunds,
    netPerOrder: orders ? net.div(orders).toFixed(2) : null,
    refundPct: gross.isZero() ? null : refunds.mul(100).div(gross).toFixed(2),
  };
}

export function compareSales(query: BranchPerformanceQueryDto, rows: Daily[]) {
  const { start, days, previousStart } = trendWindow(query);
  const byDay = new Map(rows.map((row) => [row.day, row]));
  const current = totals(rows.filter((row) => row.day >= query.startDate));
  const previous = totals(rows.filter((row) => row.day < query.startDate));
  const delta = new Decimal(current.net).sub(previous.net);
  return {
    current: { startDate: query.startDate, endDate: query.endDate, ...current },
    previous: {
      startDate: previousStart,
      endDate: dateKey(start - dayMs),
      ...previous,
    },
    netChange: delta.toFixed(2),
    netChangePct:
      previous.net === '0.00'
        ? null
        : delta.mul(100).div(previous.net).toFixed(2),
    series: Array.from({ length: days }, (_, index) => {
      const date = dateKey(start + index * dayMs);
      const row = byDay.get(date);
      return { date, ...totals(row ? [row] : []) };
    }),
  };
}

export async function getSalesTrends(
  prisma: PrismaService,
  query: BranchPerformanceQueryDto,
) {
  const { storeId } = query;
  if (!storeId) throw new BadRequestException('Select one store');
  const { previousStart } = trendWindow(query);
  const store = await prisma.store.findUnique({
    where: { id: storeId },
    select: { timezone: true, currency: true },
  });
  if (!store) throw new NotFoundException('Store not found');
  const timezone = isValidTimeZone(store.timezone)
    ? store.timezone
    : DEFAULT_TIMEZONE;
  const from = zonedDayStart(previousStart, timezone);
  const until = zonedNextDayStart(query.endDate, timezone);
  // Assign all refunds to the original sale, including legacy full refunds.
  const start = zonedDayStart(query.startDate, timezone);
  const [rows, [breakdown]] = await prisma.$transaction(
    [
      prisma.$queryRaw<Daily[]>(dailySql(storeId, timezone, from, until)),
      prisma.$queryRaw<Breakdown[]>(breakdownSql(storeId, from, start, until)),
    ],
    { isolationLevel: 'RepeatableRead' },
  );
  const report = compareSales(query, rows);
  return {
    storeId,
    currency: store.currency,
    timezone,
    ...report,
    ...breakdown,
    unallocatedNet: new Decimal(report.current.net)
      .sub(breakdown.productNet)
      .toFixed(2),
  };
}

export function dailySql(
  storeId: string,
  timezone: string,
  from: Date,
  until: Date,
) {
  return sqltag`
    SELECT to_char("completedAt" AT TIME ZONE ${timezone}::text, 'YYYY-MM-DD') AS day,
      COUNT(*)::int AS orders, SUM("totalAmount") AS gross,
      SUM(CASE WHEN status = 'REFUNDED' THEN "totalAmount" ELSE "refundedAmount" END) AS refunds,
      COUNT(*) FILTER (WHERE status = 'REFUNDED')::int AS "fullRefunds",
      COUNT(*) FILTER (WHERE status = 'COMPLETED' AND "refundedAmount" > 0)::int AS "partialRefunds"
    FROM "SalesOrder"
    WHERE "storeId" = ${storeId} AND status IN ('COMPLETED', 'REFUNDED')
      AND "completedAt" >= ${from} AND "completedAt" < ${until}
    GROUP BY 1
  `;
}
