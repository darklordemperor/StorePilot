import { sqltag } from '@prisma/client/runtime/client';

type Ranking = {
  id: string;
  name: string;
  units: number;
  net: string;
  sharePct: string | null;
};
export type Breakdown = {
  bySales: Ranking[];
  byUnits: Ranking[];
  productNet: string;
  customers: {
    newBuyers: number;
    returningBuyers: number;
    guestOrders: number;
    guestNet: string;
    identifiedNet: string;
  };
  branches: {
    id: string;
    name: string;
    current: string;
    previous: string;
    orders: number;
    previousOrders: number;
  }[];
};

// All sections use the same store-local boundaries. No buyer identifiers leave SQL.
export function breakdownSql(
  storeId: string,
  from: Date,
  start: Date,
  until: Date,
) {
  return sqltag`
    WITH sales AS (
      SELECT id, "branchId", "customerId", "completedAt" >= ${start} AS recent,
        CASE WHEN status='REFUNDED' THEN 0 ELSE "totalAmount" - "refundedAmount" END AS net,
        status='COMPLETED' AS retained
      FROM "SalesOrder"
      WHERE "storeId"=${storeId} AND status IN ('COMPLETED','REFUNDED')
        AND "completedAt" >= ${from} AND "completedAt" < ${until}
    ), period AS (
      SELECT * FROM sales WHERE recent
    ), buyers AS (
      SELECT DISTINCT "customerId" FROM period WHERE "customerId" IS NOT NULL AND net>0
    ), classified AS (
      SELECT EXISTS (
        SELECT 1 FROM "SalesOrder" p WHERE p."storeId"=${storeId}
          AND p."customerId"=b."customerId" AND p."completedAt"<${start}
          AND p.status='COMPLETED' AND p."totalAmount">p."refundedAmount"
      ) AS prior_purchase FROM buyers b
    ), lines AS (
      SELECT s.id AS sale, s.net, i.id, i."productId",
        i.quantity-i."refundedQuantity" AS units,
        (i.quantity-i."refundedQuantity")*i."unitPrice" AS weight
      FROM period s JOIN "SalesOrderItem" i ON i."salesOrderId"=s.id
      WHERE s.retained AND i.quantity>i."refundedQuantity"
    ), weights AS (
      SELECT *, SUM(weight) OVER w AS running,
        SUM(weight) OVER (PARTITION BY sale) AS total
      FROM lines WINDOW w AS (PARTITION BY sale ORDER BY "productId",id)
    ), products AS (
      SELECT p.id, p.name, SUM(w.units) AS units,
        SUM(CASE WHEN w.total=0 THEN 0 ELSE
          ROUND(w.net*w.running/w.total,2)-ROUND(w.net*(w.running-w.weight)/w.total,2)
        END) AS amount
      FROM weights w JOIN "Product" p ON p.id=w."productId" AND p."storeId"=${storeId}
      GROUP BY p.id
    ), ranked AS (
      SELECT id,name,units,ROUND(amount,2)::text AS net,
        ROUND(amount*100/NULLIF((SELECT SUM(net) FROM period),0),2)::text AS "sharePct",
        ROW_NUMBER() OVER (ORDER BY amount DESC,units DESC,id) AS sr,
        ROW_NUMBER() OVER (ORDER BY units DESC,amount DESC,id) AS ur FROM products
    ), totals AS (
      SELECT "branchId", SUM(net) FILTER(WHERE recent) AS current_net,
        SUM(net) FILTER(WHERE NOT recent) AS previous_net,
        COUNT(*) FILTER(WHERE recent) AS orders, COUNT(*) FILTER(WHERE NOT recent) AS previous_orders
      FROM sales GROUP BY "branchId"
    ), branches AS (
      SELECT b.id,b.name,ROUND(COALESCE(t.current_net,0),2)::text AS current,
        ROUND(COALESCE(t.previous_net,0),2)::text AS previous,
        COALESCE(t.orders,0) AS orders,COALESCE(t.previous_orders,0) AS "previousOrders"
      FROM "Branch" b LEFT JOIN totals t ON t."branchId"=b.id WHERE b."storeId"=${storeId}
    )
    SELECT
      COALESCE((SELECT jsonb_agg(to_jsonb(r)-'sr'-'ur' ORDER BY sr) FROM ranked r WHERE sr<=10),'[]') AS "bySales",
      COALESCE((SELECT jsonb_agg(to_jsonb(r)-'sr'-'ur' ORDER BY ur) FROM ranked r WHERE ur<=10),'[]') AS "byUnits",
      (SELECT ROUND(COALESCE(SUM(amount),0),2)::text FROM products) AS "productNet",
      COALESCE((SELECT jsonb_agg(b ORDER BY name,id) FROM branches b),'[]') AS branches,
      jsonb_build_object(
        'newBuyers',(SELECT COUNT(*) FROM classified WHERE NOT prior_purchase),
        'returningBuyers',(SELECT COUNT(*) FROM classified WHERE prior_purchase),
        'guestOrders',COUNT(*) FILTER(WHERE "customerId" IS NULL),
        'guestNet',ROUND(COALESCE(SUM(net) FILTER(WHERE "customerId" IS NULL),0),2)::text,
        'identifiedNet',ROUND(COALESCE(SUM(net) FILTER(WHERE "customerId" IS NOT NULL),0),2)::text
      ) AS customers FROM period
  `;
}
