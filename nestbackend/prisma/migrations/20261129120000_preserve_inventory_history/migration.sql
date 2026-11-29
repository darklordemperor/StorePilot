BEGIN;

ALTER TABLE "Branch" ADD COLUMN "archivedAt" TIMESTAMPTZ(3);
ALTER TABLE "Product" ADD COLUMN "archivedAt" TIMESTAMPTZ(3);

ALTER TABLE "InventoryStock"
    DROP CONSTRAINT "InventoryStock_productId_fkey",
    DROP CONSTRAINT "InventoryStock_branchId_fkey",
    ADD CONSTRAINT "InventoryStock_productId_fkey"
        FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "InventoryStock_branchId_fkey"
        FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StockMovement"
    DROP CONSTRAINT "StockMovement_productId_fkey",
    DROP CONSTRAINT "StockMovement_branchId_fkey",
    ADD CONSTRAINT "StockMovement_productId_fkey"
        FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "StockMovement_branchId_fkey"
        FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
