import { BadRequestException } from '@nestjs/common';
import {
  DEFAULT_TIMEZONE,
  resolveStoreTimezone,
  zonedDayStart,
  zonedNextDayStart,
} from '../common/timezone';
import type { PrismaService } from '../prisma/prisma.service';
import type { BranchPerformanceQueryDto } from './dto/branch-performance-query.dto';

type BranchPerformanceRow = {
  id: string;
  name: string;
  storeName: string;
  archivedAt: Date | null;
  grossSales: string;
  refunds: string;
  cancellations: string;
  netSales: string;
  cogs: string;
  grossProfit: string;
  grossMarginPct: string;
  operatingExpenses: string;
  netProfit: string;
  completedOrders: number;
  knownStockUnits: number;
  unknownStockProducts: number;
};

export function branchPerformanceRange(
  startDate: string,
  endDate: string,
  timeZone = DEFAULT_TIMEZONE,
) {
  const start = zonedDayStart(startDate, timeZone);
  const last = zonedDayStart(endDate, timeZone);
  if (
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(last.getTime()) ||
    last < start
  ) {
    throw new BadRequestException(
      'Choose a valid branch performance date range',
    );
  }
  return { start, end: zonedNextDayStart(endDate, timeZone) };
}

export async function getBranchPerformance(
  db: PrismaService,
  query: BranchPerformanceQueryDto,
) {
  const timeZone = await resolveStoreTimezone(db, query.storeId);
  const { start, end } = branchPerformanceRange(
    query.startDate,
    query.endDate,
    timeZone,
  );
  const storeId = query.storeId ?? null;
  const branches = await db.$queryRaw<BranchPerformanceRow[]>`
    WITH bounds AS (
      SELECT ${start.toISOString()}::timestamptz AS "start", ${end.toISOString()}::timestamptz AS "end",
        ${start.toISOString()}::timestamptz AT TIME ZONE 'UTC' AS "startUtc",
        ${end.toISOString()}::timestamptz AT TIME ZONE 'UTC' AS "endUtc"
    ), branches AS (
      SELECT b."id", b."name", b."archivedAt", s."name" AS "storeName"
      FROM "Branch" b JOIN "Store" s ON s."id" = b."storeId"
      WHERE ${storeId}::text IS NULL OR b."storeId" = ${storeId}::text
    ), orders AS (
      SELECT o."id", o."branchId", o."status", o."totalAmount", o."refundedAmount", o."updatedAt",
        COALESCE(events."soldAt", o."createdAt") AS "soldAt", events."reversedAt"
      FROM "SalesOrder" o JOIN branches b ON b."id" = o."branchId" CROSS JOIN bounds
      CROSS JOIN LATERAL (
        SELECT MIN(m."createdAt") FILTER (WHERE m."type" = 'SALE') AS "soldAt",
          MIN(m."createdAt") FILTER (WHERE m."type" = 'RETURN' AND m."salesRefundId" IS NULL) AS "reversedAt"
        FROM "StockMovement" m WHERE m."salesOrderId" = o."id"
      ) events
      WHERE o."createdAt" < bounds."endUtc"
        AND (o."status" IN ('COMPLETED', 'REFUNDED') OR (o."status" = 'CANCELLED' AND events."soldAt" IS NOT NULL))
    ), sales AS (
      SELECT "branchId", COUNT(*)::integer AS "completedOrders", SUM("totalAmount") AS gross
      FROM orders CROSS JOIN bounds WHERE "soldAt" >= bounds."startUtc" AND "soldAt" < bounds."endUtc" GROUP BY "branchId"
    ), recorded_refunds AS (
      SELECT r."branchId", r.amount FROM "SalesRefund" r
      JOIN orders o ON o."id" = r."salesOrderId" CROSS JOIN bounds
      WHERE r."createdAt" >= bounds."start" AND r."createdAt" < bounds."end"
    ), refund_events AS (
      SELECT * FROM recorded_refunds
      UNION ALL
      SELECT o."branchId", o."totalAmount" AS amount FROM orders o CROSS JOIN bounds
      WHERE o."status" = 'REFUNDED' AND NOT EXISTS (SELECT 1 FROM "SalesRefund" r WHERE r."salesOrderId" = o."id")
        AND COALESCE(o."reversedAt", o."updatedAt") >= bounds."startUtc" AND COALESCE(o."reversedAt", o."updatedAt") < bounds."endUtc"
    ), refunds AS (
      SELECT "branchId", SUM(amount) AS amount FROM refund_events GROUP BY "branchId"
    ), cancellations AS (
      SELECT "branchId", SUM("totalAmount" - "refundedAmount") AS amount FROM orders CROSS JOIN bounds
      WHERE "status" = 'CANCELLED' AND COALESCE("reversedAt", "updatedAt") >= bounds."startUtc"
        AND COALESCE("reversedAt", "updatedAt") < bounds."endUtc" GROUP BY "branchId"
    ), activity AS (
      SELECT m."branchId", m."productId",
        BOOL_OR(m."createdAt" < bounds."endUtc") AS "recordedBeforeEnd",
        BOOL_OR(m."createdAt" >= bounds."endUtc" AND m."type" = 'ADJUSTMENT') AS "resetAfterEnd",
        SUM(CASE WHEN m."type" IN ('IN', 'RETURN') THEN m.quantity WHEN m."type" IN ('OUT', 'SALE') THEN -m.quantity ELSE 0 END)
          FILTER (WHERE m."createdAt" >= bounds."endUtc") AS "deltaAfterEnd"
      FROM "StockMovement" m JOIN branches b ON b."id" = m."branchId" CROSS JOIN bounds
      GROUP BY m."branchId", m."productId"
    ), balances AS (
      SELECT COALESCE(s."branchId", a."branchId") AS "branchId", COALESCE(s."productId", a."productId") AS "productId",
        COALESCE(s.quantity, 0) AS current, COALESCE(a."resetAfterEnd", false) AS "resetAfterEnd", COALESCE(a."deltaAfterEnd", 0) AS "deltaAfterEnd"
      FROM (SELECT s.* FROM "InventoryStock" s JOIN branches b ON b."id" = s."branchId") s
      FULL JOIN activity a ON s."branchId" = a."branchId" AND s."productId" = a."productId" CROSS JOIN bounds
      WHERE s."createdAt" < bounds."endUtc" OR a."recordedBeforeEnd"
    ), historical_balances AS (
      SELECT p."branchId", CASE WHEN p."resetAfterEnd" AND forward."uncertainOrder" THEN NULL
        WHEN p."resetAfterEnd" THEN checkpoint.quantity + COALESCE(forward.delta, 0)
        ELSE p.current - p."deltaAfterEnd" END AS quantity
      FROM balances p CROSS JOIN bounds
      LEFT JOIN LATERAL (
        SELECT m."id", m."createdAt", m.quantity FROM "StockMovement" m
        WHERE p."resetAfterEnd" AND m."branchId" = p."branchId" AND m."productId" = p."productId"
          AND m."type" = 'ADJUSTMENT' AND m."createdAt" < bounds."endUtc"
        ORDER BY m."createdAt" DESC, m."id" DESC LIMIT 1
      ) checkpoint ON true
      LEFT JOIN LATERAL (
        SELECT SUM(CASE WHEN m."type" IN ('IN', 'RETURN') THEN m.quantity WHEN m."type" IN ('OUT', 'SALE') THEN -m.quantity ELSE 0 END) AS delta,
          BOOL_OR(m."createdAt" = checkpoint."createdAt") AS "uncertainOrder"
        FROM "StockMovement" m WHERE checkpoint."id" IS NOT NULL AND m."branchId" = p."branchId" AND m."productId" = p."productId"
          AND m."id" <> checkpoint."id" AND m."createdAt" >= checkpoint."createdAt" AND m."createdAt" < bounds."endUtc"
      ) forward ON true
    ), stock AS (
      SELECT "branchId", COALESCE(SUM(quantity) FILTER (WHERE quantity >= 0), 0)::double precision AS units,
        COUNT(*) FILTER (WHERE quantity IS NULL OR quantity < 0)::integer AS unknown
      FROM historical_balances GROUP BY "branchId"
    ), cogs AS (
      SELECT o."branchId",
        COALESCE(SUM(GREATEST(i."quantity" - i."refundedQuantity", 0) * COALESCE(i."unitCost", 0)), 0) AS amount
      FROM orders o
      JOIN "SalesOrderItem" i ON i."salesOrderId" = o."id"
      CROSS JOIN bounds
      WHERE o."status" <> 'CANCELLED'
        AND o."soldAt" >= bounds."startUtc"
        AND o."soldAt" < bounds."endUtc"
      GROUP BY o."branchId"
    ), expenses AS (
      SELECT e."branchId", COALESCE(SUM(e."amount"), 0) AS amount
      FROM "Expense" e
      JOIN branches b ON b."id" = e."branchId"
      CROSS JOIN bounds
      WHERE e."incurredAt" >= bounds."start" AND e."incurredAt" < bounds."end"
      GROUP BY e."branchId"
    )
    SELECT b.*, COALESCE(sales.gross, 0)::text AS "grossSales", COALESCE(refunds.amount, 0)::text AS refunds,
      COALESCE(cancellations.amount, 0)::text AS cancellations,
      (COALESCE(sales.gross, 0) - COALESCE(refunds.amount, 0) - COALESCE(cancellations.amount, 0))::text AS "netSales",
      ROUND(COALESCE(cogs.amount, 0), 2)::text AS cogs,
      ROUND((COALESCE(sales.gross, 0) - COALESCE(refunds.amount, 0) - COALESCE(cancellations.amount, 0)) - COALESCE(cogs.amount, 0), 2)::text AS "grossProfit",
      CASE
        WHEN (COALESCE(sales.gross, 0) - COALESCE(refunds.amount, 0) - COALESCE(cancellations.amount, 0)) > 0
        THEN ROUND((((COALESCE(sales.gross, 0) - COALESCE(refunds.amount, 0) - COALESCE(cancellations.amount, 0)) - COALESCE(cogs.amount, 0)) / (COALESCE(sales.gross, 0) - COALESCE(refunds.amount, 0) - COALESCE(cancellations.amount, 0))) * 100, 1)::text
        ELSE '0.0'
      END AS "grossMarginPct",
      ROUND(COALESCE(expenses.amount, 0), 2)::text AS "operatingExpenses",
      ROUND((COALESCE(sales.gross, 0) - COALESCE(refunds.amount, 0) - COALESCE(cancellations.amount, 0)) - COALESCE(cogs.amount, 0) - COALESCE(expenses.amount, 0), 2)::text AS "netProfit",
      COALESCE(sales."completedOrders", 0) AS "completedOrders", COALESCE(stock.units, 0) AS "knownStockUnits", COALESCE(stock.unknown, 0) AS "unknownStockProducts"
    FROM branches b LEFT JOIN sales ON sales."branchId" = b."id" LEFT JOIN refunds ON refunds."branchId" = b."id"
    LEFT JOIN cancellations ON cancellations."branchId" = b."id" LEFT JOIN stock ON stock."branchId" = b."id"
    LEFT JOIN cogs ON cogs."branchId" = b."id" LEFT JOIN expenses ON expenses."branchId" = b."id"
    ORDER BY (COALESCE(sales.gross, 0) - COALESCE(refunds.amount, 0) - COALESCE(cancellations.amount, 0)) DESC, b."name", b."id"
  `;
  return { startDate: query.startDate, endDate: query.endDate, branches };
}
