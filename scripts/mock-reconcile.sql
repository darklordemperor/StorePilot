-- The scenario uses one line per order, no drafts and no legacy reversals.
WITH ledger AS (
 SELECT m.*, b."storeId", (m."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Bangkok')::date AS day,
 CASE WHEN m.type IN ('OUT','SALE') THEN -m.quantity ELSE m.quantity-coalesce(c.expected,0) END delta
 FROM "StockMovement" m JOIN "Branch" b ON b.id=m."branchId"
 LEFT JOIN "StockCountLine" c USING ("stockCountId","productId")
), balances AS (
 SELECT "branchId","productId",sum(delta) qty FROM ledger GROUP BY 1,2
), paid AS (
 SELECT o.*, coalesce((SELECT sum(amount) FROM "SalesOrderPayment" WHERE "salesOrderId"=o.id),o."totalAmount") tender
 FROM "SalesOrder" o
), events AS (
 SELECT "storeId","branchId",("completedAt" AT TIME ZONE 'Asia/Bangkok')::date AS day,
 tender,0 returned,0 received,0 delta FROM paid
 UNION ALL
 SELECT o."storeId",r."branchId",(r."createdAt" AT TIME ZONE 'Asia/Bangkok')::date,0,r.amount,0,0
 FROM "SalesRefund" r JOIN paid o ON o.id=r."salesOrderId"
 UNION ALL
 SELECT "storeId","branchId",day,0,0,CASE WHEN "purchaseReceiptId" IS NOT NULL THEN quantity ELSE 0 END,delta FROM ledger
), daily AS (
 SELECT "storeId","branchId",day,sum(tender) paid,sum(returned) refunded,sum(tender-returned) net,
 sum(received) received,sum(delta) stock_delta FROM events GROUP BY 1,2,3
), problems(reason) AS (
 SELECT 'stock' FROM balances FULL JOIN "InventoryStock" USING ("branchId","productId")
 WHERE qty IS DISTINCT FROM quantity OR qty<0
 UNION ALL
 SELECT 'movement' FROM ledger m JOIN "Product" p ON p.id=m."productId"
 LEFT JOIN "User" u ON u.id=m."userId"
 WHERE p."storeId"<>m."storeId" OR u."storeId" IS DISTINCT FROM m."storeId"
 UNION ALL
 SELECT 'receipt' FROM "PurchaseReceiptLine" l JOIN "PurchaseReceipt" r ON l."purchaseReceiptId"=r.id
 JOIN "PurchaseOrder" o ON o.id=r."purchaseOrderId"
 WHERE l.quantity IS DISTINCT FROM (SELECT sum(quantity) FROM ledger WHERE "purchaseReceiptId"=r.id
 AND "productId"=l."productId" AND "branchId"=o."branchId" AND type='IN' AND day=(r."createdAt" AT TIME ZONE 'Asia/Bangkok')::date)
 UNION ALL
 SELECT 'unlinked movement' FROM ledger m
 WHERE (type='SALE' AND "salesOrderId" IS NULL)
 OR (type='RETURN' AND ("salesRefundId" IS NULL OR "salesOrderId" IS NULL))
 OR (type='IN' AND "stockTransferId" IS NULL AND "purchaseReceiptId" IS NULL)
 OR ("purchaseReceiptId" IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM "PurchaseReceiptLine" l WHERE l."purchaseReceiptId"=m."purchaseReceiptId" AND l."productId"=m."productId"))
 UNION ALL
 SELECT 'transfer'  FROM "StockTransfer" t LEFT JOIN ledger m ON m."stockTransferId"=t.id
 GROUP BY t.id HAVING count(m.id)<>2 OR sum(delta)<>0 OR count(DISTINCT m."productId")<>1
 OR count(*) FILTER (WHERE (delta=-5 AND m."branchId"=t."sourceBranchId") OR (delta=5 AND m."branchId"=t."destinationBranchId"))<>2
 UNION ALL
 SELECT 'sale' FROM paid o JOIN "Branch" b ON b.id=o."branchId" LEFT JOIN "User" u ON u.id=o."userId"
 LEFT JOIN "Customer" c ON c.id=o."customerId"
 WHERE o."storeId"<>b."storeId" OR u."storeId" IS DISTINCT FROM o."storeId" OR c."storeId"<>o."storeId"
 OR o.tender<>o."totalAmount" OR o.subtotal-o."discountAmount"+o."taxAmount"<>o."totalAmount"
 OR o."refundedAmount"<>coalesce((SELECT sum(amount) FROM "SalesRefund" WHERE "salesOrderId"=o.id),0)
 OR (SELECT count(*) FROM "SalesOrderItem" WHERE "salesOrderId"=o.id)<>1
 UNION ALL
 SELECT 'line' FROM "SalesOrderItem" i JOIN paid o ON o.id=i."salesOrderId"
 WHERE i."refundedQuantity">i.quantity
 OR i.quantity IS DISTINCT FROM (SELECT sum(quantity) FROM ledger WHERE "salesOrderId"=o.id AND type='SALE'
 AND "branchId"=o."branchId" AND "productId"=i."productId"
 AND day=(o."completedAt" AT TIME ZONE 'Asia/Bangkok')::date)
 OR i."refundedQuantity"<>coalesce((SELECT sum(quantity) FROM "SalesRefundLine" WHERE "salesOrderItemId"=i.id),0)
 UNION ALL
 SELECT 'refund' FROM "SalesRefund" r LEFT JOIN paid o ON o.id=r."salesOrderId"
 LEFT JOIN "SalesRefundLine" l ON l."salesRefundId"=r.id LEFT JOIN "SalesOrderItem" i ON l."salesOrderItemId"=i.id
 LEFT JOIN "User" u ON u.id=r."userId"
 WHERE o.id IS NULL OR i.id IS NULL OR u."storeId" IS DISTINCT FROM o."storeId"
 OR r."branchId"<>o."branchId" OR i."salesOrderId"<>o.id OR l."productId"<>i."productId"
 OR r.amount<>l.amount OR l.amount<>round(o."totalAmount"*l.quantity/i.quantity,2)
 OR l.quantity IS DISTINCT FROM (SELECT sum(quantity) FROM ledger WHERE "salesRefundId"=r.id AND "salesOrderId"=o.id
 AND "productId"=l."productId" AND "branchId"=r."branchId" AND type='RETURN' AND day=(r."createdAt" AT TIME ZONE 'Asia/Bangkok')::date)
 UNION ALL
 SELECT 'report' FROM (SELECT "storeId",day,sum(net) revenue FROM daily GROUP BY 1,2) d
 FULL JOIN "BusinessStatistic" s ON s."storeId"=d."storeId" AND s.date=d.day
 WHERE coalesce(d.revenue,0)<>coalesce(s.revenue,0)
 UNION ALL
 SELECT 'tenant' FROM "Store" s LEFT JOIN paid o ON o."storeId"=s.id AND o."orderNumber" LIKE 'K6-%'
 GROUP BY s.id HAVING count(o.id)<>9 OR count(*) FILTER (WHERE o.status='REFUNDED')<>6
)
SELECT (SELECT count(*)::int FROM problems) errors,
 (SELECT json_agg(reason ORDER BY reason DESC) FROM problems) reasons,
 json_agg(d ORDER BY "storeId","branchId",day) AS "byDay" FROM daily d
