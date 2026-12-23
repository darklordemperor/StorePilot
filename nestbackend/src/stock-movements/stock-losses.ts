import { resolveStoreTimezone } from '../common/timezone';
import type { StockMovementReason } from '../generated/prisma/enums';
import type { PrismaService } from '../prisma/prisma.service';
import { branchPerformanceRange } from '../statistics/branch-performance';
import type { StockLossesQueryDto } from './dto/stock-losses-query.dto';

const PRODUCT_LIMIT = 50;

export interface LossTotals {
  reason: StockMovementReason;
  units: number;
  /** What the units had cost, as a decimal string. */
  value: string;
}

/** Stock that was written off or sent back, by reason and by product. */
export async function findStockLosses(
  prisma: PrismaService,
  query: StockLossesQueryDto,
) {
  const { start, end } = branchPerformanceRange(
    query.startDate,
    query.endDate,
    await resolveStoreTimezone(prisma, query.storeId),
  );
  const rows = await prisma.$queryRaw<
    (LossTotals & { productId: string; product: string; sku: string })[]
  >`
    SELECT m."reason", p."id" AS "productId", p."name" AS product, p."sku",
      SUM(m."quantity")::int AS units,
      SUM(m."quantity" * COALESCE(m."unitCost", 0))::numeric(18, 2)::text AS value
    FROM "StockMovement" m
    JOIN "Branch" b ON b."id" = m."branchId"
    JOIN "Product" p ON p."id" = m."productId"
    WHERE m."reason" IS NOT NULL
      AND m."createdAt" >= ${start.toISOString()}::timestamptz AT TIME ZONE 'UTC'
      AND m."createdAt" < ${end.toISOString()}::timestamptz AT TIME ZONE 'UTC'
      AND (${query.storeId ?? null}::text IS NULL OR b."storeId" = ${query.storeId ?? null})
      AND (${query.branchId ?? null}::text IS NULL OR b."id" = ${query.branchId ?? null})
    GROUP BY m."reason", p."id"
    ORDER BY SUM(m."quantity" * COALESCE(m."unitCost", 0)) DESC, p."name", m."reason"
  `;

  const totals = new Map<
    StockMovementReason,
    { units: number; cents: number }
  >();
  for (const { reason, units, value } of rows) {
    const total = totals.get(reason) ?? { units: 0, cents: 0 };
    total.units += units;
    total.cents += Math.round(Number(value) * 100);
    totals.set(reason, total);
  }
  return {
    startDate: query.startDate,
    endDate: query.endDate,
    reasons: [...totals].map(
      ([reason, { units, cents }]): LossTotals => ({
        reason,
        units,
        value: (cents / 100).toFixed(2),
      }),
    ),
    /** The products that cost the most. */
    products: rows.slice(0, PRODUCT_LIMIT),
    productCount: rows.length,
  };
}
