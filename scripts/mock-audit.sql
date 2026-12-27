WITH lines AS (
  SELECT i."salesOrderId", sum(round(i."lineTotal",2)) AS amount,
         bool_and(p."storeId" = o."storeId" AND i."quantity" > 0
          AND round(i."lineTotal",2) = round(i."unitPrice",2)*i.quantity) AS valid
  FROM "SalesOrderItem" i JOIN "Product" p ON p.id=i."productId"
  JOIN "SalesOrder" o ON o.id=i."salesOrderId" GROUP BY 1
), invalid_orders AS (
  SELECT o.id FROM "SalesOrder" o LEFT JOIN lines l ON l."salesOrderId"=o.id
  JOIN "Branch" b ON b.id=o."branchId" LEFT JOIN "User" u ON u.id=o."userId"
  LEFT JOIN "Customer" c ON c.id=o."customerId"
  WHERE l.valid IS NOT TRUE OR l.amount <> round(o."totalAmount",2)
    OR b."storeId"<>o."storeId" OR u."storeId" IS DISTINCT FROM o."storeId" OR u."branchId" IS DISTINCT FROM o."branchId" OR c."storeId"<>o."storeId"
    OR (o.status='DRAFT') <> (o."completedAt" IS NULL)
    OR (o.status='REFUNDED' AND round(o."refundedAmount",2)<>round(o."totalAmount",2))
), ledger AS (
  SELECT "productId","branchId",sum(CASE WHEN type='SALE' THEN -quantity ELSE quantity END) AS qty
  FROM "StockMovement" GROUP BY 1,2
), bad_stock AS (
  SELECT 1 FROM ledger FULL JOIN "InventoryStock" USING ("productId","branchId")
  WHERE quantity IS DISTINCT FROM qty OR quantity < 0
), bad_lines AS (
  SELECT i.id FROM "SalesOrderItem" i JOIN "SalesOrder" o ON o.id=i."salesOrderId"
  LEFT JOIN "StockMovement" m ON m."salesOrderId"=o.id AND m."productId"=i."productId" AND m."branchId"=o."branchId"
  GROUP BY i.id,o.status
  HAVING coalesce(sum(m.quantity) FILTER(WHERE m.type='SALE'),0) <> CASE WHEN o.status='DRAFT' THEN 0 ELSE i.quantity END
      OR coalesce(sum(m.quantity) FILTER(WHERE m.type='RETURN'),0) <> CASE WHEN o.status IN ('CANCELLED','REFUNDED') THEN i.quantity ELSE 0 END
)
SELECT (SELECT count(*)::int FROM "Product") AS products,
 (SELECT count(*)::int FROM "Customer") AS customers,
 (SELECT count(*)::int FROM "User") AS users,
 (SELECT count(*)::int FROM "InventoryStock") AS balances,
 count(*)::int AS orders, count(distinct "storeId")::int AS stores,
 count(distinct "branchId")::int AS branches,
 count(*) FILTER(WHERE status='COMPLETED')::int AS completed,
 count(*) FILTER(WHERE status='REFUNDED')::int AS refunded,
 count(*) FILTER(WHERE status='CANCELLED')::int AS cancelled,
 count(*) FILTER(WHERE status='DRAFT')::int AS drafts,
 count(*) FILTER(WHERE "customerId" IS NULL)::int AS guests,
 count(distinct "customerId")::int AS buyers,
 count(distinct "paymentMethod")::int AS tenders,
 count(distinct ("createdAt"+interval '7 hours')::date)::int AS days,
 (sum(round("totalAmount",2)) FILTER(WHERE status='COMPLETED'))::text AS "netTHB",
 (SELECT count(*)::int FROM "SalesOrderItem") AS lines,
 (SELECT count(*)::int FROM "StockMovement") AS movements,
 (SELECT count(*)::int FROM "BusinessStatistic") AS "dailyRows",
 pg_database_size(current_database())::float8 AS "databaseBytes",
 ((SELECT count(*) FROM invalid_orders)+(SELECT count(*) FROM bad_stock)+(SELECT count(*) FROM bad_lines)
   + CASE WHEN (SELECT sum(round(revenue,2)) FROM "BusinessStatistic") IS DISTINCT FROM
      sum(round("totalAmount",2)) FILTER(WHERE status='COMPLETED') THEN 1 ELSE 0 END)::int AS violations
FROM "SalesOrder"
