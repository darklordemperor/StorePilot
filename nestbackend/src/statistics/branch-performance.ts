import { BadRequestException } from '@nestjs/common';
import {
  DEFAULT_TIMEZONE,
  resolveStoreTimezone,
  zonedDayStart,
  zonedNextDayStart,
} from '../common/timezone';
import type { StockMovementReason } from '../generated/prisma/enums';
import type { PrismaService } from '../prisma/prisma.service';
import type { BranchPerformanceQueryDto } from './dto/branch-performance-query.dto';

/** Reasons that lose money. Goods sent back to a supplier are credited. */
export const writtenOffReasons: StockMovementReason[] = [
  'DAMAGED',
  'EXPIRED',
  'LOST',
];

type BranchPerformanceRow = {
  id: string;
  name: string;
  storeName: string;
  archivedAt: Date | null;
  grossSales: string;
  refunds: string;
  cancellations: string;
  netSales: string;
  /** Tax on the net sales. None of the other amounts includes it. */
  taxCollected: string;
  cogs: string;
  grossProfit: string;
  grossMarginPct: string;
  /** Cost of the stock that was damaged, expired or lost. */
  stockLosses: string;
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
  // This report's large estimated cost triggers expensive JIT compilation.
  // Scope the setting to this one transaction, never the pooled session.
  const [, branches] = await db.$transaction([
    db.$executeRaw`SET LOCAL jit = off`,
    db.$queryRaw<BranchPerformanceRow[]>`
    WITH bounds AS (
      SELECT ${start.toISOString()}::timestamptz AS "start", ${end.toISOString()}::timestamptz AS "end",
        ${start.toISOString()}::timestamptz AT TIME ZONE 'UTC' AS "startUtc",
        ${end.toISOString()}::timestamptz AT TIME ZONE 'UTC' AS "endUtc"
    ), branches AS (
      SELECT b."id", b."name", b."archivedAt", s."name" AS "storeName"
      FROM "Branch" b JOIN "Store" s ON s."id" = b."storeId"
      WHERE ${storeId}::text IS NULL OR b."storeId" = ${storeId}::text
    ), touched AS (
      -- Older drafts can complete in this window. Include both their sale
      -- movements and later refunds before looking up each full history.
      SELECT m."salesOrderId" FROM branches b CROSS JOIN bounds
      CROSS JOIN LATERAL (
        SELECT "salesOrderId" FROM "StockMovement"
        WHERE "branchId"=b.id AND "createdAt">=bounds."startUtc" AND "createdAt"<bounds."endUtc"
          AND "salesOrderId" IS NOT NULL OFFSET 0
      ) m
      UNION ALL
      SELECT r."salesOrderId" FROM "SalesRefund" r CROSS JOIN bounds
      WHERE r."createdAt">=bounds."start" AND r."createdAt"<bounds."end"
    ), orders AS (
      SELECT o."id", o."branchId", o."status", o."totalAmount", o."refundedAmount", o."updatedAt",
        CASE WHEN o."totalAmount" > 0 THEN o."taxAmount" / o."totalAmount" ELSE 0 END AS "taxShare",
        COALESCE(events."soldAt", o."createdAt") AS "soldAt", events."reversedAt"
      FROM "SalesOrder" o JOIN branches b ON b."id" = o."branchId" CROSS JOIN bounds
      CROSS JOIN LATERAL (
        SELECT MIN(m."createdAt") FILTER (WHERE m."type" = 'SALE') AS "soldAt",
          MIN(m."createdAt") FILTER (WHERE m."type" = 'RETURN' AND m."salesRefundId" IS NULL) AS "reversedAt"
        FROM "StockMovement" m WHERE m."salesOrderId" = o."id"
      ) events
      WHERE o."createdAt" < bounds."endUtc"
        AND (o."createdAt" >= bounds."startUtc" OR o.status IN ('REFUNDED','CANCELLED')
             OR o.id IN (SELECT "salesOrderId" FROM touched))
        AND (o."status" IN ('COMPLETED', 'REFUNDED') OR (o."status" = 'CANCELLED' AND events."soldAt" IS NOT NULL))
    ), sales AS (
      SELECT "branchId", COUNT(*)::integer AS "completedOrders", SUM("totalAmount" * (1 - "taxShare")) AS gross,
        SUM("totalAmount" * "taxShare") AS tax
      FROM orders CROSS JOIN bounds WHERE "soldAt" >= bounds."startUtc" AND "soldAt" < bounds."endUtc" GROUP BY "branchId"
    ), recorded_refunds AS (
      SELECT r."branchId", r.amount, o."taxShare" FROM "SalesRefund" r
      JOIN orders o ON o."id" = r."salesOrderId" CROSS JOIN bounds
      WHERE r."createdAt" >= bounds."start" AND r."createdAt" < bounds."end"
    ), refund_events AS (
      SELECT * FROM recorded_refunds
      UNION ALL
      SELECT o."branchId", o."totalAmount" AS amount, o."taxShare" FROM orders o CROSS JOIN bounds
      WHERE o."status" = 'REFUNDED' AND NOT EXISTS (SELECT 1 FROM "SalesRefund" r WHERE r."salesOrderId" = o."id")
        AND COALESCE(o."reversedAt", o."updatedAt") >= bounds."startUtc" AND COALESCE(o."reversedAt", o."updatedAt") < bounds."endUtc"
    ), refunds AS (
      SELECT "branchId", SUM(amount * (1 - "taxShare")) AS amount, SUM(amount * "taxShare") AS tax
      FROM refund_events GROUP BY "branchId"
    ), cancellations AS (
      SELECT "branchId", SUM(("totalAmount" - "refundedAmount") * (1 - "taxShare")) AS amount,
        SUM(("totalAmount" - "refundedAmount") * "taxShare") AS tax
      FROM orders CROSS JOIN bounds
      WHERE "status" = 'CANCELLED' AND COALESCE("reversedAt", "updatedAt") >= bounds."startUtc"
        AND COALESCE("reversedAt", "updatedAt") < bounds."endUtc" GROUP BY "branchId"
    ), activity AS (
      SELECT m."branchId", m."productId",
        BOOL_OR(m."createdAt" < bounds."endUtc") AS "recordedBeforeEnd",
        BOOL_OR(m."createdAt" >= bounds."endUtc" AND m."type" = 'ADJUSTMENT') AS "resetAfterEnd",
        SUM(CASE WHEN m."type" IN ('IN', 'RETURN') THEN m.quantity WHEN m."type" IN ('OUT', 'SALE') THEN -m.quantity ELSE 0 END)
          FILTER (WHERE m."createdAt" >= bounds."endUtc") AS "deltaAfterEnd"
      -- Keep the branch restriction inside the scan even when the planner
      -- overestimates the cardinality of the branches CTE.
      FROM branches b CROSS JOIN bounds CROSS JOIN LATERAL (
        SELECT "branchId","productId","createdAt",type,quantity
        FROM "StockMovement" WHERE "branchId"=b.id OFFSET 0
      ) m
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
      CROSS JOIN LATERAL (
        SELECT quantity,"refundedQuantity","unitCost"
        FROM "SalesOrderItem" WHERE "salesOrderId" = o.id OFFSET 0
      ) i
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
    ), losses AS (
      SELECT m."branchId", SUM(m."quantity" * COALESCE(m."unitCost", 0)) AS amount
      FROM "StockMovement" m
      JOIN branches b ON b."id" = m."branchId"
      CROSS JOIN bounds
      WHERE m."reason"::text = ANY(${writtenOffReasons}::text[])
        AND m."createdAt" >= bounds."startUtc" AND m."createdAt" < bounds."endUtc"
      GROUP BY m."branchId"
    ), rounded AS (
      SELECT b.*, ROUND(COALESCE(sales.gross, 0), 2) AS gross, ROUND(COALESCE(refunds.amount, 0), 2) AS refunded,
        ROUND(COALESCE(cancellations.amount, 0), 2) AS cancelled,
        ROUND(COALESCE(sales.tax, 0) - COALESCE(refunds.tax, 0) - COALESCE(cancellations.tax, 0), 2) AS tax,
        ROUND(COALESCE(cogs.amount, 0), 2) AS cost, ROUND(COALESCE(losses.amount, 0), 2) AS lost,
        ROUND(COALESCE(expenses.amount, 0), 2) AS spent,
        COALESCE(sales."completedOrders", 0) AS "completedOrders", COALESCE(stock.units, 0) AS "knownStockUnits", COALESCE(stock.unknown, 0) AS "unknownStockProducts"
      FROM branches b LEFT JOIN sales ON sales."branchId" = b."id" LEFT JOIN refunds ON refunds."branchId" = b."id"
      LEFT JOIN cancellations ON cancellations."branchId" = b."id" LEFT JOIN stock ON stock."branchId" = b."id"
      LEFT JOIN cogs ON cogs."branchId" = b."id" LEFT JOIN expenses ON expenses."branchId" = b."id"
      LEFT JOIN losses ON losses."branchId" = b."id"
    ), figures AS (
      SELECT *, gross - refunded - cancelled AS net FROM rounded
    )
    SELECT "id", "name", "archivedAt", "storeName", gross::text AS "grossSales", refunded::text AS refunds,
      cancelled::text AS cancellations, net::text AS "netSales", tax::text AS "taxCollected",
      cost::text AS cogs, (net - cost)::text AS "grossProfit",
      CASE WHEN net > 0 THEN ROUND((net - cost) / net * 100, 1)::text ELSE '0.0' END AS "grossMarginPct",
      lost::text AS "stockLosses", spent::text AS "operatingExpenses",
      (net - cost - lost - spent)::text AS "netProfit",
      "completedOrders", "knownStockUnits", "unknownStockProducts"
    FROM figures ORDER BY net DESC, "name", "id"
  `,
  ]);
  return { startDate: query.startDate, endDate: query.endDate, branches };
}
