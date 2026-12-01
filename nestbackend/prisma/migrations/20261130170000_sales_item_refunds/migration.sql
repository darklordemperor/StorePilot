BEGIN;

ALTER TABLE "SalesOrder" ADD COLUMN "refundedAmount" DECIMAL(65,30) NOT NULL DEFAULT 0;
ALTER TABLE "SalesOrderItem" ADD COLUMN "refundedQuantity" INTEGER NOT NULL DEFAULT 0;

UPDATE "SalesOrder" SET "refundedAmount" = "totalAmount" WHERE "status" = 'REFUNDED';
UPDATE "SalesOrderItem" AS item SET "refundedQuantity" = item."quantity"
FROM "SalesOrder" AS sale WHERE sale."id" = item."salesOrderId" AND sale."status" = 'REFUNDED';

ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_refundedAmount_bounds"
    CHECK ("refundedAmount" BETWEEN 0 AND "totalAmount");
ALTER TABLE "SalesOrderItem" ADD CONSTRAINT "SalesOrderItem_refundedQuantity_bounds"
    CHECK ("refundedQuantity" BETWEEN 0 AND "quantity");

CREATE TABLE "SalesRefund" (
    "id" TEXT PRIMARY KEY,
    "salesOrderId" TEXT REFERENCES "SalesOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "orderNumber" TEXT NOT NULL,
    "branchId" TEXT NOT NULL REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "userId" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "amount" DECIMAL(65,30) NOT NULL CHECK ("amount" >= 0),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "SalesRefund_salesOrderId_createdAt_id_idx" ON "SalesRefund"("salesOrderId", "createdAt", "id");
CREATE INDEX "SalesRefund_branchId_createdAt_id_idx" ON "SalesRefund"("branchId", "createdAt", "id");
CREATE INDEX "SalesRefund_userId_idx" ON "SalesRefund"("userId");

CREATE TABLE "SalesRefundLine" (
    "id" TEXT PRIMARY KEY,
    "salesRefundId" TEXT NOT NULL REFERENCES "SalesRefund"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "salesOrderItemId" TEXT REFERENCES "SalesOrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "productId" TEXT NOT NULL REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
    "amount" DECIMAL(65,30) NOT NULL CHECK ("amount" >= 0)
);
CREATE UNIQUE INDEX "SalesRefundLine_salesRefundId_salesOrderItemId_key" ON "SalesRefundLine"("salesRefundId", "salesOrderItemId");
CREATE INDEX "SalesRefundLine_salesOrderItemId_idx" ON "SalesRefundLine"("salesOrderItemId");
CREATE INDEX "SalesRefundLine_productId_idx" ON "SalesRefundLine"("productId");

ALTER TABLE "StockMovement"
    ADD COLUMN "salesRefundId" TEXT REFERENCES "SalesRefund"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "StockMovement_sales_refund_type" CHECK (
        "salesRefundId" IS NULL OR (
            "type" = 'RETURN' AND "quantity" > 0 AND "stockTransferId" IS NULL
            AND "purchaseReceiptId" IS NULL AND "stockCountId" IS NULL
        )
    );
CREATE INDEX "StockMovement_salesRefundId_idx" ON "StockMovement"("salesRefundId");

COMMIT;
