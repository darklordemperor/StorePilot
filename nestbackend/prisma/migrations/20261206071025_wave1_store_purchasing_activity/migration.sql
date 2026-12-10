-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ActivityAction" ADD VALUE 'USER_BANNED';
ALTER TYPE "ActivityAction" ADD VALUE 'USER_UNBANNED';
ALTER TYPE "ActivityAction" ADD VALUE 'USER_DELETED';
ALTER TYPE "ActivityAction" ADD VALUE 'PURCHASE_ORDERED';
ALTER TYPE "ActivityAction" ADD VALUE 'PURCHASE_RECEIVED';
ALTER TYPE "ActivityAction" ADD VALUE 'PURCHASE_CANCELLED';
ALTER TYPE "ActivityAction" ADD VALUE 'STOCK_COUNT_RECONCILED';
ALTER TYPE "ActivityAction" ADD VALUE 'STOCK_COUNT_RECOUNT_REQUESTED';
ALTER TYPE "ActivityAction" ADD VALUE 'PRODUCT_ARCHIVED';
ALTER TYPE "ActivityAction" ADD VALUE 'BRANCH_ARCHIVED';
ALTER TYPE "ActivityAction" ADD VALUE 'SUPPLIER_ARCHIVED';

-- AlterEnum
ALTER TYPE "PurchaseOrderStatus" ADD VALUE 'CANCELLED';

-- AlterTable
ALTER TABLE "PurchaseOrder" ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMPTZ(3),
ADD COLUMN     "cancelledById" TEXT;

-- AlterTable
ALTER TABLE "Store" ADD COLUMN     "currency" TEXT NOT NULL DEFAULT 'USD',
ADD COLUMN     "timezone" TEXT NOT NULL DEFAULT 'Asia/Bangkok';

-- AlterTable
ALTER TABLE "Supplier" ADD COLUMN     "archivedAt" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "PurchaseOrder_cancelledById_idx" ON "PurchaseOrder"("cancelledById");

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
