import type { Reader, Window } from './forecast-data';

export const rfmDefaults = {
  idle: 14,
  dormant: 28,
  frequency: 3,
  monetary: 100,
};

export interface Segment {
  segment: 'CHAMPION' | 'ACTIVE' | 'AT_RISK' | 'DORMANT';
  customers: number;
  orders: number;
  retained: string;
  meanRecency: number;
}

// Fixed thresholds keep tied shoppers together. No identity leaves PostgreSQL.
export function segments(db: Reader, storeId: string, w: Window) {
  return db.$queryRaw<Segment[]>`
 WITH purchases AS (
 SELECT o."customerId",(${w.until}::date-max((o."completedAt" AT TIME ZONE ${w.timezone})::date)) AS recency,
 count(*) AS frequency,sum(o."totalAmount"-o."refundedAmount") AS monetary
 FROM "SalesOrder" o JOIN "Customer" c ON c.id=o."customerId" AND c."storeId"=o."storeId"
 WHERE o."storeId"=${storeId} AND o.status='COMPLETED' AND o."totalAmount">o."refundedAmount"
 AND o."completedAt">=${w.from} AND o."completedAt"<${w.end}
 GROUP BY o."customerId"
 ), scores AS (
 SELECT *,CASE WHEN recency>${rfmDefaults.dormant} THEN 'DORMANT' WHEN recency>${rfmDefaults.idle} THEN 'AT_RISK'
 WHEN frequency>=${rfmDefaults.frequency} AND monetary>=${rfmDefaults.monetary} THEN 'CHAMPION' ELSE 'ACTIVE' END AS segment
 FROM purchases
 )
 SELECT segment,count(*)::int AS customers,sum(frequency)::int AS orders,
 round(sum(monetary),2)::text AS retained,round(avg(recency),1)::float8 AS "meanRecency"
 FROM scores GROUP BY segment ORDER BY segment`;
}
