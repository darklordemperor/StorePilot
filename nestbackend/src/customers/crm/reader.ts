import type { TransactionClient } from '../../inventory/inventory-domain.service';
import { resolveStoreTimezone } from '../../common/timezone';
import { observationWindow } from '../../statistics/forecast';
import { report, type Options, type Buyer } from './report';

export async function readReport(
  tx: TransactionClient,
  storeId: string,
  q: Options,
) {
  const w = observationWindow(
    new Date(),
    await resolveStoreTimezone(tx, storeId),
  );
  const data = report(w.until, q);
  let cursor = '';
  // Keyset batches bound the number of customers whose order histories are in memory.
  for (;;) {
    const rows = await tx.$queryRaw<Buyer[]>`
 WITH buyers AS (
 SELECT id,name FROM "Customer" WHERE "storeId"=${storeId} AND id>${cursor}
 ORDER BY id LIMIT 500
 )
 SELECT b.id,b.name,coalesce(json_agg(json_build_object(
 'age',${w.until}::date-(o."completedAt" AT TIME ZONE ${w.timezone})::date,
 'cancelled',${w.until}::date-(o."cancelledAt" AT TIME ZONE ${w.timezone})::date,
 'totalAmount',o."totalAmount"::text,'taxAmount',o."taxAmount"::text,
 'refund',CASE WHEN o.status='REFUNDED' THEN o."totalAmount" ELSE o."refundedAmount" END::text,
 'cost',coalesce((SELECT sum(i."unitCost"*(i.quantity-i."refundedQuantity")) FROM "SalesOrderItem" i WHERE i."salesOrderId"=o.id),0)::text,
 'reversals',CASE WHEN o."refundedAmount"=0 AND o.status<>'REFUNDED' THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object(
 'age',${w.until}::date-(r."createdAt" AT TIME ZONE ${w.timezone})::date,
 'amount',r.amount::text,'cost',coalesce((SELECT sum(l.quantity*i."unitCost")
 FROM "SalesRefundLine" l JOIN "SalesOrderItem" i ON i.id=l."salesOrderItemId" AND i."salesOrderId"=o.id
 WHERE l."salesRefundId"=r.id),0)::text)) FROM "SalesRefund" r
 WHERE r."salesOrderId"=o.id AND (r."createdAt" AT TIME ZONE ${w.timezone})::date>=${w.until}::date-90),'[]'::jsonb) END
 )) FILTER (WHERE o.id IS NOT NULL),'[]'::json) sales
 FROM buyers b LEFT JOIN "SalesOrder" o ON o."customerId"=b.id AND o."storeId"=${storeId}
 AND o."completedAt"<${w.end} AND (o.status IN ('COMPLETED','REFUNDED') OR (o.status='CANCELLED' AND o."cancelledAt" IS NOT NULL))
 GROUP BY b.id,b.name ORDER BY b.id`;
    for (const buyer of rows) data.add(buyer);
    if (rows.length < 500) break;
    cursor = rows[rows.length - 1].id;
  }
  return data.result();
}
