BEGIN;

CREATE TYPE "PurchaseOrderStatus" AS ENUM ('ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED');

CREATE TABLE "Supplier" (
    "id" TEXT PRIMARY KEY,
    "storeId" TEXT NOT NULL REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE UNIQUE INDEX "Supplier_storeId_name_key" ON "Supplier"("storeId", "name");

CREATE TABLE "PurchaseOrder" (
    "id" TEXT PRIMARY KEY,
    "orderNumber" TEXT NOT NULL,
    "status" "PurchaseOrderStatus" NOT NULL DEFAULT 'ORDERED',
    "branchId" TEXT NOT NULL REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "supplierId" TEXT NOT NULL REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "orderedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE UNIQUE INDEX "PurchaseOrder_branchId_orderNumber_key" ON "PurchaseOrder"("branchId", "orderNumber");
CREATE INDEX "PurchaseOrder_status_createdAt_id_idx" ON "PurchaseOrder"("status", "createdAt", "id");
CREATE INDEX "PurchaseOrder_createdAt_id_idx" ON "PurchaseOrder"("createdAt", "id");
CREATE INDEX "PurchaseOrder_supplierId_idx" ON "PurchaseOrder"("supplierId");
CREATE INDEX "PurchaseOrder_orderedById_idx" ON "PurchaseOrder"("orderedById");

CREATE TABLE "PurchaseOrderLine" (
    "purchaseOrderId" TEXT NOT NULL REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "productId" TEXT NOT NULL REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "quantity" INTEGER NOT NULL,
    "receivedQuantity" INTEGER NOT NULL DEFAULT 0,
    "unitCost" DECIMAL(18,2) NOT NULL,
    PRIMARY KEY ("purchaseOrderId", "productId"),
    CONSTRAINT "PurchaseOrderLine_quantities" CHECK ("quantity" > 0 AND "receivedQuantity" BETWEEN 0 AND "quantity"),
    CONSTRAINT "PurchaseOrderLine_nonnegative_cost" CHECK ("unitCost" >= 0)
);
CREATE INDEX "PurchaseOrderLine_productId_idx" ON "PurchaseOrderLine"("productId");

CREATE TABLE "PurchaseReceipt" (
    "id" TEXT PRIMARY KEY,
    "purchaseOrderId" TEXT NOT NULL REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "receivedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PurchaseReceipt_purchaseOrderId_createdAt_id_idx" ON "PurchaseReceipt"("purchaseOrderId", "createdAt", "id");
CREATE INDEX "PurchaseReceipt_receivedById_idx" ON "PurchaseReceipt"("receivedById");

CREATE TABLE "PurchaseReceiptLine" (
    "purchaseReceiptId" TEXT NOT NULL REFERENCES "PurchaseReceipt"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "productId" TEXT NOT NULL REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "quantity" INTEGER NOT NULL,
    PRIMARY KEY ("purchaseReceiptId", "productId"),
    CONSTRAINT "PurchaseReceiptLine_positive_quantity" CHECK ("quantity" > 0)
);
CREATE INDEX "PurchaseReceiptLine_productId_idx" ON "PurchaseReceiptLine"("productId");

ALTER TABLE "StockMovement"
    ADD COLUMN "purchaseReceiptId" TEXT REFERENCES "PurchaseReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "StockMovement_purchase_receipt_type" CHECK (
        "purchaseReceiptId" IS NULL OR (
            "type" = 'IN' AND "quantity" > 0 AND "salesOrderId" IS NULL AND "stockTransferId" IS NULL
        )
    );
CREATE UNIQUE INDEX "StockMovement_purchaseReceiptId_productId_key" ON "StockMovement"("purchaseReceiptId", "productId");

COMMIT;
