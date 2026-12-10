-- CreateEnum
CREATE TYPE "ExpenseCategory" AS ENUM ('RENT', 'UTILITIES', 'PAYROLL', 'SUPPLIES', 'MARKETING', 'OTHER');

-- AlterTable Product (variants + bundles)
ALTER TABLE "Product"
  ADD COLUMN "parentProductId" TEXT,
  ADD COLUMN "variantAttributes" JSONB,
  ADD COLUMN "isBundle" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "Product_parentProductId_idx" ON "Product"("parentProductId");

ALTER TABLE "Product"
  ADD CONSTRAINT "Product_parentProductId_fkey"
  FOREIGN KEY ("parentProductId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable ProductBundleItem
CREATE TABLE "ProductBundleItem" (
  "id" TEXT NOT NULL,
  "bundleProductId" TEXT NOT NULL,
  "componentProductId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  CONSTRAINT "ProductBundleItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductBundleItem_bundleProductId_componentProductId_key"
  ON "ProductBundleItem"("bundleProductId", "componentProductId");
CREATE INDEX "ProductBundleItem_componentProductId_idx"
  ON "ProductBundleItem"("componentProductId");

ALTER TABLE "ProductBundleItem"
  ADD CONSTRAINT "ProductBundleItem_bundleProductId_fkey"
  FOREIGN KEY ("bundleProductId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductBundleItem"
  ADD CONSTRAINT "ProductBundleItem_componentProductId_fkey"
  FOREIGN KEY ("componentProductId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable SalesOrderPayment
CREATE TABLE "SalesOrderPayment" (
  "id" TEXT NOT NULL,
  "salesOrderId" TEXT NOT NULL,
  "method" "PaymentMethod" NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "reference" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SalesOrderPayment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SalesOrderPayment_salesOrderId_idx" ON "SalesOrderPayment"("salesOrderId");

ALTER TABLE "SalesOrderPayment"
  ADD CONSTRAINT "SalesOrderPayment_salesOrderId_fkey"
  FOREIGN KEY ("salesOrderId") REFERENCES "SalesOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable Expense
CREATE TABLE "Expense" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "branchId" TEXT,
  "category" "ExpenseCategory" NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "description" TEXT NOT NULL,
  "incurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "recordedById" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Expense_storeId_incurredAt_idx" ON "Expense"("storeId", "incurredAt");
CREATE INDEX "Expense_branchId_incurredAt_idx" ON "Expense"("branchId", "incurredAt");

ALTER TABLE "Expense"
  ADD CONSTRAINT "Expense_storeId_fkey"
  FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Expense"
  ADD CONSTRAINT "Expense_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Expense"
  ADD CONSTRAINT "Expense_recordedById_fkey"
  FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
