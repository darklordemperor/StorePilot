import type { PrismaService } from '../prisma/prisma.service';

export interface TaxReportMonth {
  /** Such as `2026-12`. */
  month: string;
  /** Sales that were completed in the month. */
  sales: number;
  salesAmount: string;
  salesTax: string;
  /** Refunds and cancellations of the month, also of older sales. */
  returnsAmount: string;
  returnsTax: string;
  netAmount: string;
  /** The part of `netAmount` from sales that had no tax. */
  untaxedAmount: string;
  netTax: string;
}

/**
 * Sales tax of each month of a year. Amounts do not include the tax. Every
 * event counts in the month it happened in the time zone of its store.
 */
export async function getTaxReport(
  db: Pick<PrismaService, '$queryRaw'>,
  { year, storeId = null }: { year: number; storeId?: string | null },
) {
  const months = await db.$queryRaw<TaxReportMonth[]>`
    WITH sale AS (
      SELECT o."id", o."status", o."totalAmount", o."refundedAmount", o."taxAmount" = 0 AS untaxed,
        o."completedAt", o."cancelledAt", o."updatedAt" AT TIME ZONE 'UTC' AS "updatedAt", s."timezone",
        CASE WHEN o."totalAmount" > 0 THEN o."taxAmount" / o."totalAmount" ELSE 0 END AS share
      FROM "SalesOrder" o JOIN "Store" s ON s."id" = o."storeId"
      WHERE o."completedAt" IS NOT NULL AND (${storeId}::text IS NULL OR o."storeId" = ${storeId}::text)
    ), event AS (
      SELECT "completedAt" AT TIME ZONE "timezone" AS at, 1 AS sold, "totalAmount" AS amount, 0 AS returned, share, untaxed
      FROM sale
      UNION ALL
      SELECT r."createdAt" AT TIME ZONE sale."timezone", 0, 0, r."amount", sale.share, sale.untaxed
      FROM "SalesRefund" r JOIN sale ON sale."id" = r."salesOrderId"
      UNION ALL
      -- Sales refunded before refunds were recorded on their own.
      SELECT COALESCE((
          SELECT MIN(m."createdAt") AT TIME ZONE 'UTC' FROM "StockMovement" m
          WHERE m."salesOrderId" = sale."id" AND m."type" = 'RETURN'
        ), "updatedAt") AT TIME ZONE "timezone", 0, 0, "totalAmount", share, untaxed
      FROM sale
      WHERE "status" = 'REFUNDED' AND NOT EXISTS (SELECT 1 FROM "SalesRefund" r WHERE r."salesOrderId" = sale."id")
      UNION ALL
      SELECT "cancelledAt" AT TIME ZONE "timezone", 0, 0, "totalAmount" - "refundedAmount", share, untaxed
      FROM sale WHERE "cancelledAt" IS NOT NULL
    ), total AS (
      SELECT to_char(at, 'YYYY-MM') AS month, SUM(sold)::int AS sales,
        ROUND(SUM(amount * (1 - share)), 2) AS "salesAmount", ROUND(SUM(amount * share), 2) AS "salesTax",
        ROUND(SUM(returned * (1 - share)), 2) AS "returnsAmount", ROUND(SUM(returned * share), 2) AS "returnsTax",
        ROUND(COALESCE(SUM(amount - returned) FILTER (WHERE untaxed), 0), 2) AS "untaxedAmount"
      FROM event
      WHERE at >= make_date(${year}::int, 1, 1) AND at < make_date(${year}::int + 1, 1, 1)
      GROUP BY 1
    )
    SELECT month, sales, "salesAmount"::text, "salesTax"::text, "returnsAmount"::text, "returnsTax"::text,
      ("salesAmount" - "returnsAmount")::text AS "netAmount", "untaxedAmount"::text,
      ("salesTax" - "returnsTax")::text AS "netTax"
    FROM total ORDER BY month
  `;
  return { year, months };
}
