import type { TransactionClient } from '../inventory/inventory-domain.service';
import type { Level, Period } from './health';

export function levels(
  tx: TransactionClient,
  storeId: string,
  branches: string[],
  w: Period,
) {
  return tx.$queryRaw<Level[]>`
 WITH daily AS (
 SELECT m."branchId",m."productId",
 ${w.until}::date-((m."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${w.timezone})::date AS ago,
 sum(CASE WHEN m.type IN ('SALE','OUT') THEN -m.quantity::bigint ELSE m.quantity END) AS delta
 FROM "StockMovement" m WHERE m."branchId"=ANY(${branches}::text[]) GROUP BY 1,2,3
 ), movements AS (
 SELECT "branchId","productId",sum(delta)::float8 ledger,
 coalesce(sum(delta) FILTER(WHERE ago<=0),0)::float8 today,
 jsonb_object_agg(ago,delta) FILTER(WHERE ago BETWEEN 1 AND ${w.days}) changes
 FROM daily GROUP BY 1,2
 ), retained AS (
 SELECT o."branchId",i."productId",${w.until}::date-(o."completedAt" AT TIME ZONE ${w.timezone})::date ago,
 sum(i.quantity-i."refundedQuantity") units,sum(i."unitPrice"*(i.quantity-i."refundedQuantity")) revenue
 FROM "SalesOrder" o JOIN "SalesOrderItem" i ON i."salesOrderId"=o.id
 WHERE o."storeId"=${storeId} AND o."branchId"=ANY(${branches}::text[]) AND o.status='COMPLETED'
 AND o."completedAt">=${w.from} AND o."completedAt"<${w.end}
 GROUP BY 1,2,3
 ), sold AS (
 SELECT "branchId","productId",sum(revenue) revenue,jsonb_object_agg(ago,units) sales FROM retained GROUP BY 1,2
 )
 SELECT s."branchId",p.id "productId",p.sku,s.quantity,p.cost::text cost,
 greatest(0,${w.until}::date-((s."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${w.timezone})::date) age,
 coalesce(r.minimum,10) minimum,coalesce(r.target,11) target,
 v.id "supplierId",coalesce(m.ledger,0) ledger,coalesce(m.today,0) today,m.changes,d.sales,coalesce(d.revenue,0)::text value
 FROM "InventoryStock" s JOIN "Product" p ON p.id=s."productId"
 LEFT JOIN "Supplier" v ON v.id=p."preferredSupplierId" AND v."storeId"=p."storeId" AND v."archivedAt" IS NULL
 LEFT JOIN "InventoryReorderRule" r ON r."productId"=p.id AND r."branchId"=s."branchId"
 LEFT JOIN movements m ON m."productId"=p.id AND m."branchId"=s."branchId"
 LEFT JOIN sold d ON d."productId"=p.id AND d."branchId"=s."branchId"
 WHERE s."branchId"=ANY(${branches}::text[]) AND p."storeId"=${storeId}
 AND p."isActive" AND p."archivedAt" IS NULL AND NOT p."isBundle"
 ORDER BY p.sku,p.id`;
}
