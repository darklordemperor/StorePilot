BEGIN;

CREATE TABLE "CustomerSegment" (
    "id" TEXT PRIMARY KEY,
    "storeId" TEXT NOT NULL REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "name" TEXT NOT NULL CHECK (length(btrim("name")) BETWEEN 1 AND 80),
    "minimumPurchases" INTEGER NOT NULL DEFAULT 0 CHECK ("minimumPurchases" >= 0),
    "minimumNetSpend" DECIMAL(18,2) NOT NULL DEFAULT 0 CHECK ("minimumNetSpend" >= 0),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL
);

CREATE UNIQUE INDEX "CustomerSegment_storeId_name_key" ON "CustomerSegment"("storeId", "name");
CREATE INDEX "SalesOrder_customerId_status_createdAt_id_idx" ON "SalesOrder"("customerId", "status", "createdAt", "id");

COMMIT;
