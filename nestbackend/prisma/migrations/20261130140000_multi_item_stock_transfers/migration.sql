BEGIN;

ALTER TYPE "StockTransferStatus" ADD VALUE 'CANCELLED';

CREATE TABLE "StockTransferLine" (
    "stockTransferId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    CONSTRAINT "StockTransferLine_pkey" PRIMARY KEY ("stockTransferId", "productId"),
    CONSTRAINT "StockTransferLine_positive_quantity" CHECK ("quantity" > 0),
    CONSTRAINT "StockTransferLine_stockTransferId_fkey" FOREIGN KEY ("stockTransferId") REFERENCES "StockTransfer"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StockTransferLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

INSERT INTO "StockTransferLine" ("stockTransferId", "productId", "quantity")
SELECT "id", "productId", "quantity" FROM "StockTransfer";

CREATE INDEX "StockTransferLine_productId_idx" ON "StockTransferLine"("productId");

ALTER TABLE "StockTransfer"
    DROP COLUMN "productId",
    DROP COLUMN "quantity",
    DROP CONSTRAINT "StockTransfer_status_dates",
    ADD COLUMN "cancelledById" TEXT,
    ADD COLUMN "cancelledAt" TIMESTAMPTZ(3),
    ADD CONSTRAINT "StockTransfer_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "StockTransfer_status_dates" CHECK (
        ("status" = 'REQUESTED' AND "approvedAt" IS NULL AND "receivedAt" IS NULL AND "cancelledAt" IS NULL) OR
        ("status" = 'APPROVED' AND "approvedAt" IS NOT NULL AND "receivedAt" IS NULL AND "cancelledAt" IS NULL) OR
        ("status" = 'RECEIVED' AND "approvedAt" IS NOT NULL AND "receivedAt" IS NOT NULL AND "cancelledAt" IS NULL) OR
        ("status"::TEXT = 'CANCELLED' AND "receivedAt" IS NULL AND "cancelledAt" IS NOT NULL)
    );

CREATE INDEX "StockTransfer_cancelledById_idx" ON "StockTransfer"("cancelledById");
DROP INDEX "StockMovement_stockTransferId_type_key";
CREATE UNIQUE INDEX "StockMovement_stockTransferId_productId_type_key" ON "StockMovement"("stockTransferId", "productId", "type");

COMMIT;
