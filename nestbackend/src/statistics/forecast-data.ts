import type { PrismaService } from '../prisma/prisma.service';
import type { DailySales, observationWindow } from './forecast';

export type Window = ReturnType<typeof observationWindow>;
export type Reader = Pick<PrismaService, '$queryRaw'>;

export function dailySales(
  db: Reader,
  storeId: string,
  branchId: string,
  window: Window,
) {
  return db.$queryRaw<DailySales[]>`
    SELECT ("completedAt" AT TIME ZONE ${window.timezone})::date::text AS day,
      SUM("totalAmount"-"refundedAmount")::text AS net,
      COUNT(*) FILTER (WHERE "completedAt" IS NULL OR "totalAmount"<0
        OR "refundedAmount"<0 OR "refundedAmount">"totalAmount")::int AS invalid
    FROM "SalesOrder" WHERE "storeId"=${storeId} AND "branchId"=${branchId}
      AND status='COMPLETED'
      AND (("completedAt">=${window.from} AND "completedAt"<${window.end})
        OR ("completedAt" IS NULL AND "createdAt">=(${window.from}::timestamptz AT TIME ZONE 'UTC')
          AND "createdAt"<(${window.end}::timestamptz AT TIME ZONE 'UTC')))
    GROUP BY 1`;
}

export interface StockRow {
  productId: string;
  sku: string;
  quantity: number;
  cost: string;
  stocked: string;
  lastSale: string | null;
  units: number;
  invalidUnits: number;
  minimum: number;
  target: number;
  incoming: number;
}

export function stockHistory(
  db: Reader,
  storeId: string,
  branchId: string,
  window: Window,
  limit: number,
  skip: number,
) {
  return db.$queryRaw<StockRow[]>`
 WITH page AS (
  SELECT p.id AS "productId",p.sku,p.cost::text AS cost,s.quantity,
   ((s."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${window.timezone})::date::text AS stocked,
   COALESCE(r.minimum,10) AS minimum,COALESCE(r.target,11) AS target
  FROM "InventoryStock" s JOIN "Product" p ON p.id=s."productId"
  LEFT JOIN "InventoryReorderRule" r ON r."branchId"=s."branchId" AND r."productId"=p.id
  WHERE s."branchId"=${branchId} AND p."storeId"=${storeId} AND p."isActive"
    AND p."archivedAt" IS NULL AND NOT p."isBundle"
  ORDER BY p.sku,p.id LIMIT ${limit + 1} OFFSET ${skip}
 ), history AS (
  SELECT i."productId",
   MAX((o."completedAt" AT TIME ZONE ${window.timezone})::date)
     FILTER (WHERE i.quantity>i."refundedQuantity")::text AS "lastSale",
   SUM(i.quantity-i."refundedQuantity") FILTER (WHERE o."completedAt">=${window.from}) AS units,
   COUNT(*) FILTER (WHERE o."completedAt">=${window.from} AND
    (i.quantity<1 OR i."refundedQuantity" NOT BETWEEN 0 AND i.quantity))::int AS invalid
  FROM page JOIN "SalesOrderItem" i USING ("productId")
  JOIN "SalesOrder" o ON o.id=i."salesOrderId"
  WHERE o."branchId"=${branchId} AND o."storeId"=${storeId}
   AND o.status='COMPLETED' AND o."completedAt"<${window.end}
  GROUP BY i."productId"
 )
 , pending AS (
  SELECT l."productId", SUM(GREATEST(l.quantity-l."receivedQuantity",0)) AS incoming
  FROM page JOIN "PurchaseOrderLine" l USING ("productId")
  JOIN "PurchaseOrder" po ON po.id=l."purchaseOrderId"
  WHERE po."branchId"=${branchId} AND po.status IN ('ORDERED','PARTIALLY_RECEIVED')
  GROUP BY l."productId"
 )
 SELECT page.*,h."lastSale",COALESCE(h.units,0)::float8 AS units,COALESCE(h.invalid,0) AS "invalidUnits",
  COALESCE(pending.incoming,0)::float8 AS incoming
 FROM page LEFT JOIN history h USING ("productId") LEFT JOIN pending USING ("productId")
 ORDER BY sku,"productId"`;
}
