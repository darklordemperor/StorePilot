-- Keep the B-tree for ordered and multi-key reads. Run outside a transaction.
CREATE INDEX CONCURRENTLY "SalesOrderItem_order_hash" ON "SalesOrderItem" USING HASH ("salesOrderId");
