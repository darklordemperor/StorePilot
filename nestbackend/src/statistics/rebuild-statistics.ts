import { type Sql, sqltag as sql } from '@prisma/client/runtime/client';
import type { PrismaClient } from '../generated/prisma/client';

export interface StatisticsChange {
  storeId: string | null;
  store: string | null;
  daysBefore: number;
  daysAfter: number;
  /** Days that get other totals, appear or go away. */
  changedDays: number;
  revenueBefore: string;
  revenueAfter: string;
}

/**
 * Daily totals of each store, from its orders. Every event counts on the day it
 * happened in the store's time zone, the same as StatisticsService.syncMetrics.
 */
const dailyTotals = sql`
  WITH sale AS (
    SELECT o."id", o."storeId", o."status", o."totalAmount", o."refundedAmount",
      o."customerId", o."completedAt", o."cancelledAt", s."timezone",
      COALESCE(returned."at", o."updatedAt") AT TIME ZONE 'UTC' AS "returnedAt",
      COALESCE(items.units, 0) AS units, COALESCE(items.kept, 0) AS kept
    FROM "SalesOrder" o JOIN "Store" s ON s."id" = o."storeId"
    LEFT JOIN LATERAL (
      SELECT SUM(i."quantity") AS units, SUM(i."quantity" - i."refundedQuantity") AS kept
      FROM "SalesOrderItem" i WHERE i."salesOrderId" = o."id"
    ) items ON true
    LEFT JOIN LATERAL (
      SELECT MIN(m."createdAt") AS "at" FROM "StockMovement" m
      WHERE m."salesOrderId" = o."id" AND m."type" = 'RETURN' AND m."salesRefundId" IS NULL
    ) returned ON true
    WHERE o."completedAt" IS NOT NULL
  ), refund AS (
    SELECT r."id", r."salesOrderId", r."amount", r."createdAt",
      (SELECT COALESCE(SUM(l."quantity"), 0) FROM "SalesRefundLine" l WHERE l."salesRefundId" = r."id") AS units,
      ROW_NUMBER() OVER (PARTITION BY r."salesOrderId" ORDER BY r."createdAt" DESC, r."id" DESC) = 1 AS "isLast"
    FROM "SalesRefund" r WHERE r."salesOrderId" IS NOT NULL
  ), event AS (
    SELECT "storeId", ("completedAt" AT TIME ZONE "timezone")::date AS day, "totalAmount" AS revenue,
      1 AS orders, units AS sold, units AS bought, 0 AS returned,
      CASE WHEN "customerId" IS NULL THEN 0 ELSE 1 END AS customers
    FROM sale
    UNION ALL
    SELECT sale."storeId", (refund."createdAt" AT TIME ZONE sale."timezone")::date, -refund."amount",
      CASE WHEN refund."isLast" AND sale."status" = 'REFUNDED' THEN -1 ELSE 0 END, -refund.units, 0, refund.units, 0
    FROM refund JOIN sale ON sale."id" = refund."salesOrderId"
    UNION ALL
    -- Sales refunded before refunds were recorded on their own.
    SELECT "storeId", ("returnedAt" AT TIME ZONE "timezone")::date, -"totalAmount", -1, -units, 0, units, 0
    FROM sale
    WHERE "status" = 'REFUNDED' AND NOT EXISTS (SELECT 1 FROM refund WHERE refund."salesOrderId" = sale."id")
    UNION ALL
    SELECT "storeId", ("cancelledAt" AT TIME ZONE "timezone")::date, "refundedAmount" - "totalAmount", -1, -kept, 0, kept, 0
    FROM sale WHERE "cancelledAt" IS NOT NULL
  )
  SELECT "storeId", day::timestamp AS "date", SUM(revenue) AS "revenue", SUM(orders)::int AS "orderCount",
    SUM(sold)::int AS "unitsSold", SUM(bought)::int AS "productBuyCount",
    SUM(returned)::int AS "productReturnCount", SUM(customers)::int AS "customerCount"
  FROM event GROUP BY "storeId", day
`;

const columns = sql`"revenue", "orderCount", "unitsSold", "productBuyCount", "productReturnCount", "customerCount"`;

function comparison(): Sql {
  return sql`
    WITH rebuilt AS (${dailyTotals}),
    before AS (SELECT "storeId", "date", ${columns} FROM "BusinessStatistic"),
    day AS (
      SELECT COALESCE(b."storeId", r."storeId") AS "storeId", b."revenue" AS before, r."revenue" AS after,
        (b."revenue", b."orderCount", b."unitsSold", b."productBuyCount", b."productReturnCount", b."customerCount")
        IS DISTINCT FROM
        (r."revenue", r."orderCount", r."unitsSold", r."productBuyCount", r."productReturnCount", r."customerCount") AS changed
      FROM before b FULL JOIN rebuilt r ON r."storeId" = b."storeId" AND r."date" = b."date"
    )
    SELECT day."storeId", s."name" AS store, COUNT(before)::int AS "daysBefore", COUNT(after)::int AS "daysAfter",
      (COUNT(*) FILTER (WHERE changed))::int AS "changedDays",
      COALESCE(SUM(before), 0)::numeric(18, 2)::text AS "revenueBefore",
      COALESCE(SUM(after), 0)::numeric(18, 2)::text AS "revenueAfter"
    FROM day LEFT JOIN "Store" s ON s."id" = day."storeId"
    GROUP BY day."storeId", s."name" ORDER BY s."name", day."storeId"
  `;
}

/**
 * Compares the saved daily totals with the orders and, when `apply` is set,
 * replaces them. Sales wait while they are replaced, so none is lost.
 */
export function rebuildStatistics(
  prisma: PrismaClient,
  { apply }: { apply: boolean },
): Promise<StatisticsChange[]> {
  return prisma.$transaction(
    async (tx) => {
      if (apply) {
        await tx.$executeRaw`LOCK TABLE "BusinessStatistic" IN SHARE ROW EXCLUSIVE MODE`;
      }
      const changes = await tx.$queryRaw<StatisticsChange[]>(comparison());
      if (apply) {
        await tx.businessStatistic.deleteMany();
        await tx.$executeRaw`
          INSERT INTO "BusinessStatistic" ("id", "storeId", "date", ${columns})
          SELECT gen_random_uuid()::text, "storeId", "date", ${columns} FROM (${dailyTotals}) totals
        `;
      }
      return changes;
    },
    { timeout: 10 * 60_000 },
  );
}
