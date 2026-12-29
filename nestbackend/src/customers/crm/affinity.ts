import type { TransactionClient } from '../../inventory/inventory-domain.service';
interface Pair {
  anchor: string;
  sku: string;
  baskets: number;
  base: number;
  other: number;
  together: number;
}
export function association(p: Pair) {
  const { baskets, base, other, together } = p;
  if (!baskets || !base || !other || together < 2) return null;
  const round = (n: number) => Number(n.toFixed(4));
  return {
    ...p,
    support: round(together / baskets),
    confidence: round(together / base),
    lift: round((together * baskets) / base / other),
  };
}
export async function recommend(
  tx: TransactionClient,
  storeId: string,
  customerId: string,
) {
  const pairs = await tx.$queryRaw<Pair[]>`
 WITH lines AS MATERIALIZED (
 SELECT DISTINCT o.id basket,o."customerId" buyer,i."productId" id
 FROM "SalesOrder" o JOIN "SalesOrderItem" i ON i."salesOrderId"=o.id
 JOIN "Product" p ON p.id=i."productId" AND p."storeId"=o."storeId"
 WHERE o."storeId"=${storeId} AND o.status='COMPLETED' AND o."totalAmount">o."refundedAmount"
 AND o."completedAt">=now()-interval '365 days' AND o."completedAt"<=now() AND i.quantity>i."refundedQuantity"
 ), owned AS (SELECT DISTINCT id FROM lines WHERE buyer=${customerId}),
 counts AS (SELECT id,count(*)::int n FROM lines GROUP BY id),
 matches AS (SELECT a.id anchor,b.id target,count(*)::int n FROM lines a JOIN owned USING(id)
 JOIN lines b ON b.basket=a.basket WHERE NOT EXISTS(SELECT 1 FROM owned WHERE id=b.id)
 GROUP BY a.id,b.id HAVING count(*)>=2)
 SELECT x.sku anchor,y.sku,(SELECT count(DISTINCT basket)::int FROM lines) baskets,
 a.n base,b.n other,m.n together FROM matches m JOIN counts a ON a.id=m.anchor JOIN counts b ON b.id=m.target
 JOIN "Product" x ON x.id=m.anchor JOIN "Product" y ON y.id=m.target
 WHERE y."isActive" AND y."archivedAt" IS NULL
 ORDER BY m.n::numeric/a.n/b.n DESC,m.n DESC,y.sku,x.sku LIMIT 30`;
  const alternatives = await tx.$queryRaw<
    { anchor: string; sku: string; price: string }[]
  >`
 WITH owned AS (SELECT DISTINCT p.id,p.sku,p.price,p."categoryId" FROM "SalesOrder" o
 JOIN "SalesOrderItem" i ON i."salesOrderId"=o.id JOIN "Product" p ON p.id=i."productId" AND p."storeId"=o."storeId"
 WHERE o."storeId"=${storeId} AND o."customerId"=${customerId} AND o.status='COMPLETED'
 AND o."totalAmount">o."refundedAmount" AND i.quantity>i."refundedQuantity"
 AND o."completedAt" BETWEEN now()-interval '365 days' AND now())
 SELECT x.sku anchor,y.sku,y.price::text price FROM owned x
 JOIN "Product" y ON y."categoryId"=x."categoryId" AND y."storeId"=${storeId}
 WHERE y.price>x.price AND y."isActive" AND y."archivedAt" IS NULL AND NOT EXISTS(SELECT 1 FROM owned WHERE id=y.id)
 ORDER BY y.price-x.price,y.sku,x.sku LIMIT 3`;
  const seen = new Set<string>();
  const complements = pairs
    .map(association)
    .filter((p) => {
      if (!p || p.lift <= 1 || seen.has(p.sku)) return false;
      seen.add(p.sku);
      return true;
    })
    .slice(0, 5);
  return { complements, alternatives };
}
