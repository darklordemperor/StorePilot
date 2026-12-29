-- A single snapshot, scoped before joining any child rows. Keep amounts as decimal strings in JSON.
WITH branches AS (
  SELECT id FROM "Branch" WHERE "storeId" = $1 AND ($2::text IS NULL OR id = $2)
), orders AS (
  SELECT o.* FROM "SalesOrder" o JOIN branches b ON b.id = o."branchId"
  WHERE o."storeId" = $1 AND o.status IN ('COMPLETED','REFUNDED')
), items AS (
  SELECT i.*, o."branchId" FROM "SalesOrderItem" i JOIN orders o ON o.id = i."salesOrderId"
), findings(code, branch, subject, expected, actual) AS (
  SELECT 'LINE_AMOUNT', "branchId", id, round("unitPrice" * quantity, 2), "lineTotal"
  FROM items WHERE round("unitPrice" * quantity, 2) <> "lineTotal"
  UNION ALL
  SELECT 'SUBTOTAL', o."branchId", o.id, coalesce(sum(i."lineTotal"),0), o.subtotal
  FROM orders o LEFT JOIN items i ON i."salesOrderId" = o.id
  GROUP BY o.id, o."branchId", o.subtotal
  HAVING count(i.id) = 0 OR sum(i."lineTotal") <> o.subtotal
  UNION ALL
  SELECT 'ORDER_TOTAL', "branchId", id, due, "totalAmount"
  FROM orders CROSS JOIN LATERAL (
    SELECT subtotal - "discountAmount" + CASE WHEN "taxInclusive" THEN 0 ELSE "taxAmount" END AS due
  ) d WHERE due <> "totalAmount" OR "totalAmount" < 0
  UNION ALL
  SELECT 'PAYMENT_TOTAL', o."branchId", o.id, o."totalAmount", sum(p.amount)
  FROM orders o JOIN "SalesOrderPayment" p ON p."salesOrderId" = o.id
  GROUP BY o.id, o."branchId", o."totalAmount"
  HAVING sum(p.amount) <> o."totalAmount" OR min(p.amount) < 0
), sample AS (
  SELECT code, branch, subject, expected::text, actual::text
  FROM findings ORDER BY code, branch, subject LIMIT $3
)
SELECT (SELECT count(*)::int FROM branches) branches, (SELECT count(*)::int FROM orders) orders,
       (SELECT count(*)::int FROM findings) count,
       coalesce(json_agg(sample ORDER BY code, branch, subject), '[]') findings FROM sample;
