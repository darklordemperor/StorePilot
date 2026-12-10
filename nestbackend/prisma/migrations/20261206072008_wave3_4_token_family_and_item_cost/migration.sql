-- AlterTable RefreshToken: add familyId with safe backfill for existing sessions
ALTER TABLE "RefreshToken" ADD COLUMN "familyId" TEXT;
UPDATE "RefreshToken" SET "familyId" = gen_random_uuid()::text WHERE "familyId" IS NULL;
ALTER TABLE "RefreshToken" ALTER COLUMN "familyId" SET NOT NULL;

-- CreateIndex
CREATE INDEX "RefreshToken_familyId_idx" ON "RefreshToken"("familyId");
CREATE INDEX "RefreshToken_expiresAt_idx" ON "RefreshToken"("expiresAt");

-- AlterTable SalesOrderItem: snapshot unitCost at sale time and backfill from Product.cost
ALTER TABLE "SalesOrderItem" ADD COLUMN "unitCost" DECIMAL(18,2) NOT NULL DEFAULT 0;
UPDATE "SalesOrderItem" AS item
SET "unitCost" = COALESCE(product."cost", 0)
FROM "Product" AS product
WHERE product."id" = item."productId" AND item."unitCost" = 0;
