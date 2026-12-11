BEGIN;

CREATE TYPE "StockTransferStatus" AS ENUM ('REQUESTED', 'APPROVED', 'RECEIVED');

CREATE TABLE "StockTransfer" (
    "id" TEXT NOT NULL,
    "status" "StockTransferStatus" NOT NULL DEFAULT 'REQUESTED',
    "quantity" INTEGER NOT NULL,
    "productId" TEXT NOT NULL,
    "sourceBranchId" TEXT NOT NULL,
    "destinationBranchId" TEXT NOT NULL,
    "requestedById" TEXT,
    "approvedById" TEXT,
    "receivedById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedAt" TIMESTAMPTZ(3),
    "receivedAt" TIMESTAMPTZ(3),
    CONSTRAINT "StockTransfer_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StockTransfer_positive_quantity" CHECK ("quantity" > 0),
    CONSTRAINT "StockTransfer_distinct_branches" CHECK ("sourceBranchId" <> "destinationBranchId"),
    CONSTRAINT "StockTransfer_status_dates" CHECK (
        ("status" = 'REQUESTED' AND "approvedAt" IS NULL AND "receivedAt" IS NULL) OR
        ("status" = 'APPROVED' AND "approvedAt" IS NOT NULL AND "receivedAt" IS NULL) OR
        ("status" = 'RECEIVED' AND "approvedAt" IS NOT NULL AND "receivedAt" IS NOT NULL)
    )
);

CREATE INDEX "StockTransfer_createdAt_id_idx" ON "StockTransfer"("createdAt", "id");
CREATE INDEX "StockTransfer_productId_idx" ON "StockTransfer"("productId");
CREATE INDEX "StockTransfer_sourceBranchId_idx" ON "StockTransfer"("sourceBranchId");
CREATE INDEX "StockTransfer_destinationBranchId_idx" ON "StockTransfer"("destinationBranchId");
CREATE INDEX "StockTransfer_requestedById_idx" ON "StockTransfer"("requestedById");
CREATE INDEX "StockTransfer_approvedById_idx" ON "StockTransfer"("approvedById");
CREATE INDEX "StockTransfer_receivedById_idx" ON "StockTransfer"("receivedById");

ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_sourceBranchId_fkey" FOREIGN KEY ("sourceBranchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_destinationBranchId_fkey" FOREIGN KEY ("destinationBranchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StockTransfer" ADD CONSTRAINT "StockTransfer_receivedById_fkey" FOREIGN KEY ("receivedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "StockMovement" ADD COLUMN "stockTransferId" TEXT;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_stockTransferId_fkey" FOREIGN KEY ("stockTransferId") REFERENCES "StockTransfer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_transfer_type" CHECK ("stockTransferId" IS NULL OR ("type" IN ('IN', 'OUT') AND "salesOrderId" IS NULL));
CREATE UNIQUE INDEX "StockMovement_stockTransferId_type_key" ON "StockMovement"("stockTransferId", "type");

COMMIT;
