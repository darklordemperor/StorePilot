-- AlterTable
ALTER TABLE "SalesOrder" ADD COLUMN     "giftCardId" TEXT,
ADD COLUMN     "idempotencyKey" TEXT,
ADD COLUMN     "requestHash" TEXT;

-- CreateIndex
CREATE INDEX "SalesOrder_giftCardId_idx" ON "SalesOrder"("giftCardId");

-- CreateIndex
CREATE UNIQUE INDEX "SalesOrder_storeId_idempotencyKey_key" ON "SalesOrder"("storeId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_giftCardId_fkey" FOREIGN KEY ("giftCardId") REFERENCES "GiftCard"("id") ON DELETE SET NULL ON UPDATE CASCADE;
