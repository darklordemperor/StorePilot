-- When money changed hands, so a cash shift counts a sale, refund or
-- cancellation that happened in it, however old the order is.
ALTER TABLE "SalesOrder"
    ADD COLUMN "completedAt" TIMESTAMPTZ(3),
    ADD COLUMN "cancelledAt" TIMESTAMPTZ(3);
ALTER TABLE "SalesRefund" ADD COLUMN "toGiftCard" BOOLEAN NOT NULL DEFAULT false;

UPDATE "SalesOrder" AS sale SET "completedAt" = COALESCE(
    (SELECT MIN(movement."createdAt") AT TIME ZONE 'UTC' FROM "StockMovement" AS movement
     WHERE movement."salesOrderId" = sale."id" AND movement."type" = 'SALE'),
    CASE WHEN sale."status" IN ('COMPLETED', 'REFUNDED') THEN sale."createdAt" AT TIME ZONE 'UTC' END
);

UPDATE "SalesOrder" AS sale SET "cancelledAt" = COALESCE(
    (SELECT MAX(movement."createdAt") AT TIME ZONE 'UTC' FROM "StockMovement" AS movement
     WHERE movement."salesOrderId" = sale."id" AND movement."type" = 'RETURN' AND movement."salesRefundId" IS NULL),
    sale."updatedAt" AT TIME ZONE 'UTC'
) WHERE sale."status" = 'CANCELLED';

UPDATE "SalesRefund" AS refund SET "toGiftCard" = true
WHERE EXISTS (
    SELECT 1 FROM "GiftCardTransaction" AS entry
    WHERE entry."salesOrderId" = refund."salesOrderId"
      AND entry."type" = 'REFUND_CREDIT'
      AND entry."note" LIKE 'Store credit refund for %'
      AND entry."amount" = refund."amount"
      AND ABS(EXTRACT(EPOCH FROM entry."createdAt" - refund."createdAt")) < 10
);

CREATE INDEX "SalesOrder_branchId_completedAt_idx" ON "SalesOrder"("branchId", "completedAt");
CREATE INDEX "SalesOrder_branchId_cancelledAt_idx" ON "SalesOrder"("branchId", "cancelledAt");
