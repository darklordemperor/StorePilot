-- CreateEnum
CREATE TYPE "PromoDiscountType" AS ENUM ('PERCENTAGE', 'FIXED');

-- CreateEnum
CREATE TYPE "CashShiftMovementType" AS ENUM ('CASH_IN', 'CASH_OUT', 'SAFE_DROP');

-- CreateEnum
CREATE TYPE "PointEntryType" AS ENUM ('EARN', 'REDEEM', 'REVERSAL', 'ADJUSTMENT');

-- AlterTable Product: add barcode
ALTER TABLE "Product" ADD COLUMN "barcode" TEXT;

-- AlterTable SalesOrder: add promoCodeId & pointsRedeemed
ALTER TABLE "SalesOrder"
ADD COLUMN "promoCodeId" TEXT,
ADD COLUMN "pointsRedeemed" INTEGER NOT NULL DEFAULT 0;

-- CreateTable CashShiftMovement
CREATE TABLE "CashShiftMovement" (
    "id" TEXT NOT NULL,
    "cashShiftId" TEXT NOT NULL,
    "type" "CashShiftMovementType" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reason" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashShiftMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable PromoCode
CREATE TABLE "PromoCode" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "type" "PromoDiscountType" NOT NULL,
    "value" DECIMAL(18,2) NOT NULL,
    "minOrderAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "maxUses" INTEGER,
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "startsAt" TIMESTAMPTZ(3),
    "expiresAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PromoCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable CustomerPointEntry
CREATE TABLE "CustomerPointEntry" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "salesOrderId" TEXT,
    "type" "PointEntryType" NOT NULL,
    "points" INTEGER NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerPointEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Product_storeId_barcode_key" ON "Product"("storeId", "barcode");
CREATE INDEX "SalesOrder_promoCodeId_idx" ON "SalesOrder"("promoCodeId");
CREATE INDEX "CashShiftMovement_cashShiftId_createdAt_idx" ON "CashShiftMovement"("cashShiftId", "createdAt");
CREATE UNIQUE INDEX "PromoCode_storeId_code_key" ON "PromoCode"("storeId", "code");
CREATE INDEX "PromoCode_storeId_isActive_idx" ON "PromoCode"("storeId", "isActive");
CREATE INDEX "CustomerPointEntry_customerId_createdAt_idx" ON "CustomerPointEntry"("customerId", "createdAt");
CREATE INDEX "CustomerPointEntry_salesOrderId_idx" ON "CustomerPointEntry"("salesOrderId");

-- AddForeignKey
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_promoCodeId_fkey" FOREIGN KEY ("promoCodeId") REFERENCES "PromoCode"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CashShiftMovement" ADD CONSTRAINT "CashShiftMovement_cashShiftId_fkey" FOREIGN KEY ("cashShiftId") REFERENCES "CashShift"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CashShiftMovement" ADD CONSTRAINT "CashShiftMovement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PromoCode" ADD CONSTRAINT "PromoCode_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CustomerPointEntry" ADD CONSTRAINT "CustomerPointEntry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CustomerPointEntry" ADD CONSTRAINT "CustomerPointEntry_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "SalesOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;
