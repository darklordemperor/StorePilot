-- Why stock left without a sale, what it cost, and the supplier it went back to.
CREATE TYPE "StockMovementReason" AS ENUM ('DAMAGED', 'EXPIRED', 'LOST', 'SUPPLIER_RETURN');

ALTER TABLE "StockMovement"
  ADD COLUMN "reason" "StockMovementReason",
  ADD COLUMN "unitCost" DECIMAL(18,2),
  ADD COLUMN "supplierId" TEXT;

CREATE INDEX "StockMovement_supplierId_idx" ON "StockMovement"("supplierId");
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_supplierId_fkey"
  FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;
