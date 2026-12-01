BEGIN;

CREATE TYPE "StockCountStatus" AS ENUM ('COUNTING', 'PENDING_REVIEW', 'RECONCILED', 'RECOUNT_REQUIRED');

CREATE TABLE "StockCount" (
    "id" TEXT PRIMARY KEY,
    "branchId" TEXT NOT NULL REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "status" "StockCountStatus" NOT NULL DEFAULT 'COUNTING',
    "openedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "submittedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "reviewedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "reviewReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittedAt" TIMESTAMPTZ(3),
    "reviewedAt" TIMESTAMPTZ(3),
    CONSTRAINT "StockCount_review_metadata" CHECK (
        ("status" = 'COUNTING' AND "submittedAt" IS NULL AND "reviewedAt" IS NULL AND "reviewReason" IS NULL) OR
        ("status" = 'PENDING_REVIEW' AND "submittedAt" IS NOT NULL AND "reviewedAt" IS NULL AND "reviewReason" IS NULL) OR
        ("status" IN ('RECONCILED', 'RECOUNT_REQUIRED') AND "submittedAt" IS NOT NULL AND "reviewedAt" IS NOT NULL
            AND "reviewReason" IS NOT NULL AND length(btrim("reviewReason")) BETWEEN 1 AND 500)
    )
);
CREATE INDEX "StockCount_createdAt_id_idx" ON "StockCount"("createdAt", "id");
CREATE INDEX "StockCount_status_createdAt_id_idx" ON "StockCount"("status", "createdAt", "id");
CREATE INDEX "StockCount_branchId_createdAt_id_idx" ON "StockCount"("branchId", "createdAt", "id");
CREATE INDEX "StockCount_openedById_idx" ON "StockCount"("openedById");
CREATE INDEX "StockCount_submittedById_idx" ON "StockCount"("submittedById");
CREATE INDEX "StockCount_reviewedById_idx" ON "StockCount"("reviewedById");

CREATE TABLE "StockCountLine" (
    "stockCountId" TEXT NOT NULL REFERENCES "StockCount"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "productId" TEXT NOT NULL REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "expected" INTEGER NOT NULL CHECK ("expected" >= 0),
    "movementCount" INTEGER NOT NULL CHECK ("movementCount" >= 0),
    "counted" INTEGER CHECK ("counted" >= 0),
    PRIMARY KEY ("stockCountId", "productId")
);
CREATE INDEX "StockCountLine_productId_idx" ON "StockCountLine"("productId");

ALTER TABLE "StockMovement"
    ADD COLUMN "stockCountId" TEXT REFERENCES "StockCount"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "StockMovement_stock_count_type" CHECK (
        "stockCountId" IS NULL OR (
            "type" = 'ADJUSTMENT' AND "quantity" >= 0 AND "salesOrderId" IS NULL
            AND "stockTransferId" IS NULL AND "purchaseReceiptId" IS NULL
        )
    );
CREATE UNIQUE INDEX "StockMovement_stockCountId_productId_key" ON "StockMovement"("stockCountId", "productId");
CREATE INDEX "StockMovement_branchId_productId_idx" ON "StockMovement"("branchId", "productId");

COMMIT;
