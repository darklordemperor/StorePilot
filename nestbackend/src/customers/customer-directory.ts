import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { CustomerDirectoryQueryDto } from './dto/customer-segment.dto';

type DirectoryRule = {
  storeId: string;
  minimumPurchases: number;
  minimumNetSpend: Prisma.Decimal;
};

type DirectoryCustomer = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  storeId: string;
  storeName: string;
  purchases: number;
  netSpend: string;
};

type DirectoryResult = {
  items: DirectoryCustomer[];
  total: number;
  purchases: number;
  topCustomer: { name: string; netSpend: string } | null;
};

export async function findCustomerDirectory(
  db: PrismaService,
  query: CustomerDirectoryQueryDto,
  segment?: DirectoryRule,
) {
  const storeId = segment?.storeId ?? query.storeId;
  const search = query.search?.trim();
  const pattern = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null;
  const store = storeId
    ? Prisma.sql`AND c."storeId" = ${storeId}`
    : Prisma.empty;
  const matches = pattern
    ? Prisma.sql`AND (c."name" ILIKE ${pattern} OR c."email" ILIKE ${pattern} OR c."phone" ILIKE ${pattern})`
    : Prisma.empty;
  const minimumPurchases = segment?.minimumPurchases ?? 0;
  const minimumNetSpend = segment?.minimumNetSpend ?? 0;
  const limit = query.limit ?? 20;
  const offset = query.offset ?? ((query.page ?? 1) - 1) * limit;

  const [directory] = await db.$queryRaw<DirectoryResult[]>`
    WITH metrics AS (
      SELECT c."id", c."name", c."email", c."phone", c."address", c."storeId", s."name" AS "storeName", c."createdAt", p.purchases, p."netSpend"
      FROM "Customer" c
      JOIN "Store" s ON s."id" = c."storeId"
      CROSS JOIN LATERAL (
        SELECT COUNT(*)::integer AS purchases, COALESCE(SUM(o."totalAmount" - o."refundedAmount"), 0) AS "netSpend"
        FROM "SalesOrder" o
        WHERE o."customerId" = c."id" AND o."status" = 'COMPLETED'
      ) p
      WHERE TRUE ${store} ${matches}
    ), matched AS (
      SELECT * FROM metrics WHERE purchases >= ${minimumPurchases} AND "netSpend" >= ${minimumNetSpend}
    ), page AS (
      SELECT "id", "name", "email", "phone", "address", "storeId", "storeName", purchases, "netSpend"::text AS "netSpend", "createdAt"
      FROM matched ORDER BY "createdAt" DESC, "id" DESC LIMIT ${limit} OFFSET ${offset}
    )
    SELECT COUNT(*)::integer AS total,
      COALESCE(SUM(purchases), 0)::integer AS purchases,
      COALESCE((SELECT jsonb_agg(to_jsonb(page) - 'createdAt' ORDER BY "createdAt" DESC, "id" DESC) FROM page), '[]'::jsonb) AS items,
      (SELECT jsonb_build_object('name', "name", 'netSpend', "netSpend"::text) FROM matched ORDER BY "netSpend" DESC, "id" LIMIT 1) AS "topCustomer"
    FROM matched
  `;
  return directory;
}
