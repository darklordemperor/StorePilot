import { Decimal } from '@prisma/client/runtime/client';
import type { TransactionClient } from '../inventory/inventory-domain.service';
import type { Level } from './health';

export interface Flow {
  branchId: string;
  productId: string;
  inbound: number;
  outbound: number;
  ordered: number;
  late: number;
  eta: Date | null;
}
export function flowKey(branchId: string, productId: string) {
  return [branchId, productId].join('/');
}
export async function commitments(
  tx: TransactionClient,
  storeId: string,
  branches: string[],
) {
  const rows = await tx.$queryRaw<Flow[]>`
 WITH movements AS (
 SELECT b.id branch,l."productId",CASE WHEN b.id=t."destinationBranchId" THEN l.quantity ELSE 0 END inbound,
 CASE WHEN b.id=t."sourceBranchId" THEN l.quantity ELSE 0 END outbound,0 ordered,NULL::timestamptz eta
 FROM "StockTransfer" t JOIN "StockTransferLine" l ON t.id=l."stockTransferId"
 JOIN "Branch" b ON b.id IN (t."sourceBranchId",t."destinationBranchId")
 WHERE b."storeId"=${storeId} AND b.id=ANY(${branches}::text[]) AND t.status IN ('REQUESTED','APPROVED')
 UNION ALL
 SELECT o."branchId",l."productId",0,0,greatest(0,l.quantity-l."receivedQuantity"),
 o."createdAt"+coalesce(o."promisedDays",s."leadTimeDays")*interval '24 hours'
 FROM "PurchaseOrder" o JOIN "PurchaseOrderLine" l ON l."purchaseOrderId"=o.id
 JOIN "Supplier" s ON s.id=o."supplierId"
 WHERE o."branchId"=ANY(${branches}::text[]) AND s."storeId"=${storeId}
 AND o.status IN ('ORDERED','PARTIALLY_RECEIVED') AND l.quantity>l."receivedQuantity"
 )
 SELECT branch "branchId","productId",sum(inbound)::float8 inbound,sum(outbound)::float8 outbound,
 sum(ordered)::float8 ordered,coalesce(sum(ordered) FILTER(WHERE eta<now()),0)::float8 late,min(eta) eta
 FROM movements GROUP BY branch,"productId"`;
  return new Map(rows.map((r) => [flowKey(r.branchId, r.productId), r]));
}
export function position(row: Level, flow?: Flow) {
  return (
    row.quantity +
    (flow?.ordered ?? 0) +
    (flow?.inbound ?? 0) -
    (flow?.outbound ?? 0)
  );
}
export function route(
  source: Level | undefined,
  reserved: number,
  floor: number,
  need: number,
  unitCost: string,
  leadDays: number,
  days: number,
  fee: number,
) {
  const surplus = Math.max(0, (source?.quantity ?? 0) - reserved - floor);
  const cheaper = new Decimal(unitCost).gt(fee);
  const faster = days <= leadDays;
  const quantity = cheaper && faster ? Math.min(surplus, need) : 0;
  return {
    quantity,
    surplus,
    floor,
    days,
    cheaper,
    faster,
    fee: new Decimal(fee).times(quantity).toFixed(2),
    avoidedPurchase: new Decimal(unitCost).times(quantity).toFixed(2),
  };
}
