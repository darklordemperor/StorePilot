// A single read-only snapshot, independent of HTTP retries. All money stays numeric in PostgreSQL.
export const businessQuery = `
WITH cutoff AS (SELECT date_trunc('hour', now()) AS stop),
recent AS (
 SELECT date_trunc('hour',"completedAt") AS bucket,count(*) AS sales
 FROM "SalesOrder", cutoff
 WHERE "completedAt">=stop-interval '57 days' AND "completedAt"<stop GROUP BY 1
), hours AS (
 SELECT h, coalesce(sales,0) AS sales,extract(day FROM h AT TIME ZONE 'Asia/Bangkok') BETWEEN 9 AND 11 AS campaign
 FROM cutoff CROSS JOIN LATERAL generate_series(stop-interval '1 hour',stop-interval '57 days',interval '-7 days') h
 LEFT JOIN recent ON bucket=h
), current_hour AS (SELECT * FROM hours ORDER BY h DESC LIMIT 1),
baseline AS (
 SELECT avg(sales * CASE WHEN campaign THEN 1.0/2.2 ELSE 1 END) AS expected,
 count(*) FILTER(WHERE sales>0) AS history FROM hours WHERE h < (SELECT h FROM current_hour)
), last_count AS (
 SELECT DISTINCT ON ("branchId","productId") "branchId","productId","createdAt" AS at_time,quantity
 FROM "StockMovement" WHERE type='ADJUSTMENT' ORDER BY 1,2,"createdAt" DESC,id DESC
), ledger AS (
 SELECT m."branchId",m."productId",coalesce(c.quantity,0)+sum(CASE
 WHEN m.type='ADJUSTMENT' OR m."createdAt"<=c.at_time THEN 0
 WHEN m.type IN ('SALE','OUT') THEN -m.quantity ELSE m.quantity END) AS units
 FROM "StockMovement" m LEFT JOIN last_count c USING("branchId","productId")
 GROUP BY 1,2,c.quantity
)
SELECT (SELECT count(DISTINCT "familyId")::int FROM "RefreshToken"
 WHERE "revokedAt" IS NULL AND "expiresAt">now()) AS active_sessions,
 a.sales::int AS sales_hour, a.campaign::int AS campaign,
 (b.expected * CASE WHEN a.campaign THEN 2.2 ELSE 1 END)::float8 AS expected_hour,
 b.history::int AS history_weeks,
 (SELECT count(*)::int FROM "SalesOrder" WHERE "cancelledAt">=a.h AND "cancelledAt"<a.h+interval '1 hour') AS cancellations_hour,
 (SELECT count(*)::int FROM "SalesRefund" WHERE "createdAt">=a.h AND "createdAt"<a.h+interval '1 hour') AS refunds_hour,
 (SELECT count(*)::int FROM "InventoryReorderRule" r LEFT JOIN "InventoryStock" s USING("branchId","productId")
 WHERE coalesce(s.quantity,0)<=r.minimum) AS shortages,
 (SELECT count(*)::int FROM ledger FULL JOIN "InventoryStock" s USING("branchId","productId")
 WHERE coalesce(units,0)<>coalesce(s.quantity,0) OR s.quantity<0) AS discrepancies
FROM current_hour a CROSS JOIN baseline b`;

export function anomalous(sales: number, expected: number, weeks: number) {
  return (
    weeks >= 4 &&
    expected >= 10 &&
    (sales < expected * 0.4 || sales > expected * 2)
  );
}
