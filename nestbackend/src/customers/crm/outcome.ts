import { Decimal } from '@prisma/client/runtime/client';
import type { TransactionClient } from '../../inventory/inventory-domain.service';
interface Arm {
  members: number;
  buyers: number;
  revenue: string;
  profit: string;
  discount: string;
}
interface Result extends Arm {
  id: string;
  treated: boolean;
}
function stats(a: Arm) {
  const p = a.buyers / a.members;
  const z = 1.96,
    d = 1 + (z * z) / a.members;
  const center = (p + (z * z) / (2 * a.members)) / d;
  const radius =
    (z *
      Math.sqrt((p * (1 - p)) / a.members + (z * z) / (4 * a.members ** 2))) /
    d;
  return { p, lower: center - radius, upper: center + radius };
}
const pct = (n: number) => Number((n * 100).toFixed(2));
export function compareArms(t: Arm, c: Arm, cost: Decimal) {
  if (!t.members || !c.members) return null;
  const a = stats(t),
    b = stats(c),
    diff = a.p - b.p;
  const lift = (field: 'revenue' | 'profit') =>
    new Decimal(t[field]).sub(
      new Decimal(c[field]).mul(t.members).div(c.members),
    );
  // Net profit already reflects the discounted selling price.
  const net = lift('profit').sub(cost),
    spend = cost.add(t.discount);
  return {
    treatment: { ...t, conversion: pct(a.p) },
    control: { ...c, conversion: pct(b.p) },
    delta: pct(diff),
    low: pct(diff - Math.hypot(a.p - a.lower, b.upper - b.p)),
    high: pct(diff + Math.hypot(a.upper - a.p, b.p - b.lower)),
    revenueLift: lift('revenue').toFixed(2),
    profitLift: net.toFixed(2),
    spend: spend.toFixed(2),
    roi: spend.gt(0)
      ? net.div(spend).mul(100).toDecimalPlaces(2).toNumber()
      : null,
  };
}
export async function outcomes(
  tx: TransactionClient,
  storeId: string,
  offset: number,
  limit: number,
) {
  const rows = await tx.crmCampaign.findMany({
    where: { storeId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: offset,
    take: limit + 1,
  });
  const page = rows.slice(0, limit);
  if (!page.length) return { items: [], hasNext: false };
  const groups = await tx.$queryRaw<Result[]>`
 WITH purchases AS (
 SELECT m."campaignId" id,m."promoId" IS NOT NULL treated,m."customerId" buyer,o.id sale,
 o."totalAmount"-o."refundedAmount" kept,
 (o."totalAmount"-o."refundedAmount")*(1-o."taxAmount"/nullif(o."totalAmount",0))
 -coalesce((SELECT sum(i."unitCost"*(i.quantity-i."refundedQuantity")) FROM "SalesOrderItem" i WHERE i."salesOrderId"=o.id),0) profit,
 CASE WHEN o."promoCodeId"=m."promoId" THEN greatest(0,o."discountAmount"-o."manualDiscount"-o."pointValue"*o."pointsRedeemed")
 *(o."totalAmount"-o."refundedAmount")/nullif(o."totalAmount",0) ELSE 0 END discount
 FROM "CrmMember" m JOIN "CrmCampaign" c ON c.id=m."campaignId"
 LEFT JOIN "SalesOrder" o ON o."storeId"=c."storeId" AND o."customerId"=m."customerId"
 AND o."completedAt">=c."startsAt" AND o."completedAt"<c."endsAt" AND o."completedAt"<=now()
 AND o.status='COMPLETED' AND o."totalAmount">o."refundedAmount"
 WHERE c."storeId"=${storeId} AND c.id=ANY(${page.map((p) => p.id)}::text[]))
 SELECT id,treated,count(DISTINCT buyer)::int members,count(DISTINCT buyer) FILTER(WHERE sale IS NOT NULL)::int buyers,
 round(coalesce(sum(kept),0),2)::text revenue,round(coalesce(sum(profit),0),2)::text profit,
 round(sum(discount),2)::text discount FROM purchases GROUP BY id,treated`;
  return {
    hasNext: rows.length > limit,
    items: page.map((row) => {
      const t = groups.find((g) => g.id === row.id && g.treated),
        c = groups.find((g) => g.id === row.id && !g.treated);
      return {
        ...row,
        metrics: t && c ? compareArms(t, c, new Decimal(row.cost)) : null,
      };
    }),
  };
}
