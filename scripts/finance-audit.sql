-- A single snapshot, scoped before joining any child rows. Keep amounts as decimal strings in JSON.
WITH branches AS (
  SELECT id FROM "Branch" WHERE "storeId" = $1 AND ($2::text IS NULL OR id = $2)
), orders AS (
  SELECT o.* FROM "SalesOrder" o JOIN branches b ON b.id = o."branchId"
  WHERE o."storeId" = $1 AND o.status IN ('COMPLETED','REFUNDED')
), items AS (
  SELECT i.*, o."branchId" FROM "SalesOrderItem" i JOIN orders o ON o.id = i."salesOrderId"
), refunds AS (
  SELECT r.*, o."branchId" AS sale_branch FROM "SalesRefund" r
  JOIN orders o ON o.id = r."salesOrderId"
), returned AS (
  SELECT l.*, r."salesOrderId", r.sale_branch FROM "SalesRefundLine" l
  JOIN refunds r ON r.id = l."salesRefundId"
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
  UNION ALL
  SELECT 'REFUND_TOTAL', o."branchId", o.id, coalesce(sum(r.amount),0), o."refundedAmount"
  FROM orders o LEFT JOIN refunds r ON r."salesOrderId" = o.id
  GROUP BY o."branchId", o.id, o."refundedAmount"
  HAVING o."refundedAmount" <> coalesce(sum(r.amount),0)
  UNION ALL
  SELECT 'OVER_REFUND', o."branchId", o.id, o."totalAmount", greatest(o."refundedAmount", coalesce(sum(r.amount),0))
  FROM orders o LEFT JOIN refunds r ON r."salesOrderId" = o.id
  GROUP BY o.id, o."branchId", o."totalAmount", o."refundedAmount"
  HAVING greatest(o."refundedAmount", coalesce(sum(r.amount),0)) > o."totalAmount"
  UNION ALL
  SELECT 'REFUND_LINES', r.sale_branch, r.id, r.amount, sum(l.amount)
  FROM refunds r LEFT JOIN returned l ON l."salesRefundId" = r.id
  GROUP BY r.sale_branch, r.id, r.amount, r."branchId"
  HAVING sum(l.amount) IS DISTINCT FROM r.amount OR min(l.amount) < 0 OR r."branchId" <> r.sale_branch
  UNION ALL
  SELECT 'REFUND_LINK', l.sale_branch, l.id, NULL, l.quantity
  FROM returned l LEFT JOIN items i ON i.id = l."salesOrderItemId"
    AND i."salesOrderId" = l."salesOrderId" AND i."productId" = l."productId"
  WHERE i.id IS NULL OR l.quantity <= 0
  UNION ALL
  SELECT 'REFUND_UNITS', i."branchId", i.id, coalesce(sum(l.quantity),0), i."refundedQuantity"
  FROM items i LEFT JOIN returned l ON l."salesOrderItemId" = i.id
  GROUP BY i.id, i."branchId", i.quantity, i."refundedQuantity"
  HAVING coalesce(sum(l.quantity),0) <> i."refundedQuantity"
     OR i."refundedQuantity" NOT BETWEEN 0 AND i.quantity
), sample AS (
  SELECT code, branch, subject, expected::text, actual::text
  FROM findings ORDER BY code, branch, subject LIMIT $3
)
SELECT (SELECT count(*)::int FROM branches) branches, (SELECT count(*)::int FROM orders) orders,
       (SELECT count(*)::int FROM findings) count,
       coalesce(json_agg(sample ORDER BY code, branch, subject), '[]') findings FROM sample;
