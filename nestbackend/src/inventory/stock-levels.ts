import { empty, join, Sql, sqltag as sql } from '@prisma/client/runtime/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { StockLevelsQueryDto } from './dto/stock-levels-query.dto';

/** Levels of a product at a branch that has no rule of its own. */
export const DEFAULT_MINIMUM = 10;
const DEFAULT_TARGET = 11;

export interface StockLevel {
  productId: string;
  branchId: string;
  product: string;
  sku: string;
  branch: string;
  price: string;
  quantity: number;
  minimum: number;
  target: number;
  /** How many units bring a low product back to its target. */
  needed: number;
  isLow: boolean;
  isActive: boolean;
  isArchived: boolean;
}

/** Every product that a branch stocks or has a reorder rule for. */
function stockLevels(query: StockLevelsQueryDto) {
  const search = query.search?.trim();
  const pattern = `%${search?.replace(/[\\%_]/g, '\\$&')}%`;
  const filters = [
    query.storeId && sql`p."storeId" = ${query.storeId}`,
    query.branchId && sql`b."id" = ${query.branchId}`,
    query.productId && sql`p."id" = ${query.productId}`,
    search &&
      sql`(p."name" ILIKE ${pattern} OR p."sku" ILIKE ${pattern} OR p."barcode" ILIKE ${pattern})`,
  ].filter((filter) => filter instanceof Sql);
  return sql`
    SELECT level.*, CASE WHEN "isLow" THEN target - quantity ELSE 0 END AS needed
    FROM (
      SELECT stock.*, "isActive" AND NOT "isArchived" AND quantity <= minimum AS "isLow"
      FROM (
        SELECT p."id" AS "productId", b."id" AS "branchId", p."name" AS product,
          p."sku", b."name" AS branch, trim_scale(p."price")::text AS price,
          COALESCE(s."quantity", 0) AS quantity,
          COALESCE(r."minimum", ${DEFAULT_MINIMUM}::int) AS minimum,
          COALESCE(r."target", ${DEFAULT_TARGET}::int) AS target,
          p."isActive", (p."archivedAt" IS NOT NULL OR b."archivedAt" IS NOT NULL) AS "isArchived"
        FROM "InventoryStock" s
        FULL JOIN "InventoryReorderRule" r
          ON r."productId" = s."productId" AND r."branchId" = s."branchId"
        JOIN "Product" p ON p."id" = COALESCE(s."productId", r."productId")
        JOIN "Branch" b ON b."id" = COALESCE(s."branchId", r."branchId")
        ${filters.length ? sql`WHERE ${join(filters, ' AND ')}` : empty}
      ) stock
    ) level
  `;
}

const FILTER = {
  all: empty,
  low: sql`WHERE "isLow"`,
  attention: sql`WHERE "isActive" AND NOT "isArchived"`,
};
const ORDER = {
  all: sql`product, branch`,
  low: sql`needed DESC, product, branch`,
  attention: sql`"isLow" DESC, quantity, product, branch`,
};

export async function findStockLevels(
  prisma: Pick<PrismaService, '$queryRaw'>,
  query: StockLevelsQueryDto,
) {
  const view = query.view ?? 'all';
  const { limit } = query;
  const rows = await prisma.$queryRaw<StockLevel[]>`
    SELECT * FROM (${stockLevels(query)}) levels
    ${FILTER[view]}
    ORDER BY ${ORDER[view]}, "productId", "branchId"
    ${limit ? sql`LIMIT ${limit + 1}` : empty}
    OFFSET ${query.offset ?? 0}
  `;
  return {
    items: limit ? rows.slice(0, limit) : rows,
    hasMore: limit !== undefined && rows.length > limit,
  };
}

export async function summarizeStock(
  prisma: Pick<PrismaService, '$queryRaw'>,
  query: StockLevelsQueryDto,
) {
  const [summary] = await prisma.$queryRaw<
    { value: string; units: number; lowCount: number }[]
  >`
    SELECT COALESCE(SUM(quantity * price::numeric), 0)::numeric(18, 2)::text AS value,
      COALESCE(SUM(quantity), 0)::float8 AS units,
      (COUNT(*) FILTER (WHERE "isLow"))::int AS "lowCount"
    FROM (${stockLevels(query)}) levels
  `;
  return summary;
}
