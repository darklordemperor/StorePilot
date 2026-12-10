-- AlterEnum
ALTER TYPE "ActivityAction" ADD VALUE 'CASH_SHIFT_OPENED';
ALTER TYPE "ActivityAction" ADD VALUE 'CASH_SHIFT_CLOSED';

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'CARD', 'QR', 'TRANSFER');

-- CreateEnum
CREATE TYPE "CashShiftStatus" AS ENUM ('OPEN', 'CLOSED');

-- AlterTable SalesOrder
ALTER TABLE "SalesOrder"
  ADD COLUMN "subtotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "discountAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "paymentMethod" "PaymentMethod" NOT NULL DEFAULT 'CASH';

UPDATE "SalesOrder" SET "subtotal" = "totalAmount" WHERE "subtotal" = 0 AND "totalAmount" <> 0;

-- CreateTable CashShift
CREATE TABLE "CashShift" (
  "id" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "status" "CashShiftStatus" NOT NULL DEFAULT 'OPEN',
  "openingFloat" DECIMAL(18,2) NOT NULL,
  "expectedCash" DECIMAL(18,2),
  "countedCash" DECIMAL(18,2),
  "variance" DECIMAL(18,2),
  "note" TEXT,
  "openedById" TEXT,
  "closedById" TEXT,
  "openedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedAt" TIMESTAMPTZ(3),
  CONSTRAINT "CashShift_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CashShift_branchId_status_openedAt_idx" ON "CashShift"("branchId", "status", "openedAt");
CREATE INDEX "CashShift_openedAt_id_idx" ON "CashShift"("openedAt", "id");

-- AddForeignKey
ALTER TABLE "CashShift" ADD CONSTRAINT "CashShift_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CashShift" ADD CONSTRAINT "CashShift_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CashShift" ADD CONSTRAINT "CashShift_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
