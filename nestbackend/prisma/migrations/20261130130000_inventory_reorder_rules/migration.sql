BEGIN;

CREATE TABLE "InventoryReorderRule" (
    "productId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "minimum" INTEGER NOT NULL,
    "target" INTEGER NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "InventoryReorderRule_pkey" PRIMARY KEY ("productId", "branchId"),
    CONSTRAINT "InventoryReorderRule_levels_check" CHECK ("minimum" >= 0 AND "target" > "minimum"),
    CONSTRAINT "InventoryReorderRule_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "InventoryReorderRule_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "InventoryReorderRule_branchId_idx" ON "InventoryReorderRule"("branchId");

COMMIT;
