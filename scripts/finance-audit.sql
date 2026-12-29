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
), movements AS (
  SELECT m."branchId", m."productId", m."createdAt", m.type, m.quantity,
    max(m."createdAt") FILTER (WHERE m.type = 'ADJUSTMENT')
      OVER (PARTITION BY m."branchId", m."productId") AS reset_at
  FROM "StockMovement" m JOIN branches b ON b.id = m."branchId"
), ledger AS (
  SELECT "branchId", "productId",
    count(*) FILTER (WHERE "createdAt" = reset_at) > 1 AS ambiguous,
    sum(CASE WHEN type IN ('SALE','OUT') THEN -quantity::bigint ELSE quantity END) AS balance
  FROM movements WHERE reset_at IS NULL OR "createdAt" >= reset_at
  GROUP BY "branchId", "productId"
), stock AS (
  SELECT s."branchId", s."productId", s.quantity
  FROM "InventoryStock" s JOIN branches b ON b.id = s."branchId"
), tender AS (
  SELECT o.id, o."branchId", o."completedAt", o."cancelledAt", o."totalAmount" AS total,
    o."refundedAmount" AS refunded,
    CASE WHEN count(p."salesOrderId")=0 THEN CASE WHEN o."paymentMethod"='CASH' THEN o."totalAmount" ELSE 0 END
         ELSE coalesce(sum(p.amount) FILTER (WHERE p.method='CASH'),0) END AS cash,
    CASE WHEN count(p."salesOrderId")=0 THEN CASE WHEN o."paymentMethod"='GIFT_CARD' THEN o."totalAmount" ELSE 0 END
         ELSE coalesce(sum(p.amount) FILTER (WHERE p.method='GIFT_CARD'),0) END AS gift
  FROM "SalesOrder" o JOIN branches b ON b.id=o."branchId"
  LEFT JOIN "SalesOrderPayment" p ON p."salesOrderId"=o.id
  WHERE o."storeId"=$1 AND o."completedAt" IS NOT NULL
  GROUP BY o.id,o."branchId",o."completedAt",o."cancelledAt",o."totalAmount",o."refundedAmount",o."paymentMethod"
), cash_basis AS (
  SELECT t.*, greatest(0,t.refunded-r.recorded) AS legacy,
    greatest(0,t.refunded-r.recorded) + r.paid_back AS returned_cash_first
  FROM tender t CROSS JOIN LATERAL (
    SELECT coalesce(sum(amount),0) recorded, coalesce(sum(amount) FILTER (WHERE NOT "toGiftCard"),0) paid_back
    FROM "SalesRefund" WHERE "salesOrderId"=t.id
  ) r
), cash_returns AS (
  SELECT c."branchId", r."createdAt", c.cash, r.amount,
    c.legacy + sum(r.amount) OVER (PARTITION BY c.id ORDER BY r."createdAt",r.id) AS running
  FROM cash_basis c JOIN "SalesRefund" r ON r."salesOrderId"=c.id WHERE NOT r."toGiftCard"
), cash_events AS (
  SELECT "branchId", "completedAt" AS at_time, greatest(cash-legacy,0) AS delta FROM cash_basis
  UNION ALL
  SELECT "branchId","createdAt", least(cash,running-amount)-least(cash,running) FROM cash_returns
  UNION ALL
  SELECT "branchId","cancelledAt", -least(greatest(cash-returned_cash_first,0), greatest(total-refunded-gift,0))
  FROM cash_basis WHERE "cancelledAt" IS NOT NULL
), drawers AS (
  SELECT s.id,s."branchId",s."countedCash",s."expectedCash",s.variance,
    round(s."openingFloat" + coalesce(sum(e.delta),0) + coalesce((
      SELECT sum(CASE WHEN m.type='CASH_IN' THEN m.amount ELSE -m.amount END)
      FROM "CashShiftMovement" m WHERE m."cashShiftId"=s.id
    ),0),2) AS expected
  FROM "CashShift" s JOIN branches b ON b.id=s."branchId"
  LEFT JOIN cash_events e ON e."branchId"=s."branchId" AND e.at_time BETWEEN s."openedAt" AND s."closedAt"
  WHERE s.status='CLOSED'
  GROUP BY s.id,s."branchId",s."countedCash",s."expectedCash",s.variance,s."openingFloat"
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
  UNION ALL
  SELECT CASE WHEN l.ambiguous THEN 'STOCK_AMBIGUOUS'
              WHEN s.quantity IS NULL THEN 'STOCK_MISSING' ELSE 'STOCK_BALANCE' END,
         "branchId", "productId", CASE WHEN NOT coalesce(l.ambiguous,false) THEN coalesce(l.balance,0) END, s.quantity
  FROM ledger l FULL JOIN stock s USING ("branchId","productId")
  WHERE l.ambiguous OR s.quantity IS DISTINCT FROM coalesce(l.balance,0) OR s.quantity < 0
  UNION ALL
  -- Cards belong to a store, not to any one of its branches. ISSUE also covers top-ups.
  SELECT 'CARD_BALANCE', NULL, c.id, coalesce(sum(t.amount),0), c.balance
  FROM "GiftCard" c LEFT JOIN "GiftCardTransaction" t ON t."giftCardId" = c.id
  WHERE c."storeId" = $1 AND $2 IS NULL
  GROUP BY c.id, c.balance
  HAVING coalesce(sum(t.amount),0) <> c.balance OR c.balance < 0
      OR bool_or(CASE WHEN t.type = 'REDEEM' THEN t.amount >= 0
                      WHEN t.type IN ('ISSUE','REFUND_CREDIT') THEN t.amount < 0 ELSE false END)
  UNION ALL
  SELECT 'CARD_EXPIRED_USE', NULL, c.id, 0, -sum(t.amount)
  FROM "GiftCard" c JOIN "GiftCardTransaction" t ON t."giftCardId" = c.id
  WHERE c."storeId" = $1 AND $2 IS NULL AND t.type = 'REDEEM' AND t."createdAt" > c."expiresAt"
  GROUP BY c.id
  UNION ALL
  SELECT 'SHIFT_EXPECTED',"branchId",id,expected,"expectedCash"
  FROM drawers WHERE expected IS DISTINCT FROM "expectedCash"
  UNION ALL
  SELECT 'SHIFT_VARIANCE',"branchId",id,"countedCash"-expected,variance
  FROM drawers WHERE "countedCash" IS NULL OR variance IS DISTINCT FROM "countedCash"-expected
), sample AS (
  SELECT code, branch, subject, expected::text, actual::text
  FROM findings ORDER BY code, branch, subject LIMIT $3
)
SELECT (SELECT count(*)::int FROM branches) branches, (SELECT count(*)::int FROM orders) orders,
       (SELECT count(*)::int FROM findings) count,
       coalesce(json_agg(sample ORDER BY code, branch, subject), '[]') findings FROM sample;
